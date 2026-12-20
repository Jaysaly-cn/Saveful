import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

from app import db, journeys as j, library, maps
from app.config import settings
from app.pipeline import process


def feature(name, lon=1, **extra):
    return {"properties": {"name": name, "city": "York", **extra},
            "geometry": {"coordinates": [lon, 52]}}


class RouteTests(unittest.TestCase):
    def test_match_requires_unique_local_venue(self):
        row = {"city": "York", "name": "Hall", "address": ""}
        with patch.object(j, "_features") as query:
            for missing in (dict(row, city=""), dict(row, name="My house")):
                self.assertEqual(j.resolve(missing)["status"], "review")
            query.assert_not_called()
            query.side_effect = [[feature("York", lon, type="city", osm_value="city") for lon in (1, 12)],
                                 [feature("Hall")]]
            self.assertEqual(j.resolve(row)["status"], "review")
            for hits, expected in [
                ([feature("Hall", osm_value="bus_stop")], "review"),
                ([feature("Hall", city="Leeds")], "review"),
                ([feature("Hall", street="East"), feature("Hall", 1.01, street="West")], "review"),
                ([feature("Hall"), feature("Hall", 1.00001)], "matched"),
                ([feature("East Hall"), feature("HALL")], "matched"),
            ]:
                query.side_effect = [[], hits]
                self.assertEqual(j.resolve(row)["status"], expected)
            query.side_effect = [[], [feature("Hall", street="East"), feature("Hall", 1.01, street="West")]]
            self.assertEqual(j.resolve(dict(row, address="West"))["pin"]["lon"], 1.01)

    def test_same_venue_parts_station_labels_and_scenic_suffix(self):
        row = {"city": "York", "name": "Hall", "address": ""}
        with patch.object(j, "_features") as query:
            # A venue with its ticket office and map board counts as one place...
            query.side_effect = [[], [feature("Hall", osm_value="ticket"), feature("Hall", 1.001, osm_value="museum"),
                                      feature("Hall", 1.002, osm_value="map")]]
            self.assertEqual(j.resolve(row)["pin"]["lon"], 1.001)
            # ...but two real venues, or parts far apart, stay for review.
            for hits in ([feature("Hall", osm_value="museum"), feature("Hall", 1.001, osm_value="cafe")],
                         [feature("Hall", osm_value="museum"), feature("Hall", 1.02, osm_value="ticket")]):
                query.side_effect = [[], hits]
                self.assertEqual(j.resolve(row)["status"], "review")
            # A station mapped without 站, as a station and its stop positions.
            query.side_effect = [[], [feature("龙翔桥", osm_value="stop"), feature("龙翔桥", 1.002, osm_value="station")]]
            self.assertEqual(j.resolve(dict(row, name="龙翔桥站"))["pin"]["lon"], 1.002)
            # "飞来峰景区" retries as "飞来峰"; a city written without 市 still counts.
            query.side_effect = [[], [], [feature("飞来峰", city="杭州")]]
            self.assertEqual(j.resolve(dict(row, name="飞来峰景区", city="杭州市"))["status"], "matched")

    def test_chapters_alternatives_and_repeat_visits(self):
        stops = [{"name": name, "id": str(i), "day": day, "city": "York", "address": "", "time": ""}
                 for i, (name, day) in enumerate([("Pier & Mill", 1), ("Pier", 1), ("Museum", None),
                                                  ("Park", 2), ("Mill", 2)])]
        entries = [{"id": s["id"], "name": s["name"], "fields": {}} for s in stops]
        entries[3]["fields"]["role"] = "alternative"
        rows = j._rows({"travel": {"stops": stops}, "entries": entries,
                        "transcript": "Day 1 Pier and Mill. Day 2 Museum or Park. Mill."})
        self.assertEqual([(r["name"], r["day"]) for r in rows],
                         [("Pier", 1), ("Mill", 1), ("Museum", 2), ("Park", 2), ("Mill", 2)])
        self.assertEqual(rows[0]["sources"], ["0", "1"])
        self.assertTrue(rows[3]["optional"])

    def test_walk_keeps_appointments_and_origin(self):
        x = [0, 4, 2, 6, 10, 7]
        costs = [[abs(a - b) for b in x] for a in x]
        self.assertEqual(j.best_order(costs, {3}), [0, 2, 1, 3, 5, 4])
        self.assertEqual(j.best_order(costs, {1, 3, 4}), list(range(6)))

    def test_distance_fallback_never_claims_unverified_improvement(self):
        rows = [{"pin": {"lat": 52, "lon": x}, "fixed": False, "visited": False} for x in (1, 1.02, 1.01)]
        base = {"walk": {"metres": 3000}}
        with patch.object(maps, "_public", side_effect=TimeoutError()), patch.object(j, "_area") as area:
            for length in (None, 3200, 3000, 2500):
                area.return_value = {"walk": {"metres": length} if length else None}
                picked, _, result = j._optimize(rows, base)
                self.assertEqual(result == "shorter", length == 2500)
                self.assertEqual(picked[1] == rows[2], length == 2500)
        rows[-1]["pin"]["lon"] = 2
        with patch.object(maps, "area") as area:
            j._area(rows)
            self.assertFalse(area.call_args.args[0].route)

    def test_parse_hook_skips_bulk_and_handles_unavailable_service(self):
        with patch.object(process, "_set"), patch.object(process._late_pool, "submit"), \
                patch.object(settings, "auto_routes", True), patch.object(settings, "mock_ai", False), \
                patch.object(j, "schedule", side_effect=TimeoutError()) as schedule:
            process._finished(1, {"import_meta": "batch"}, "done")
            process._finished(2, {}, "partial")
            process._finished(3, {}, "done")
            schedule.assert_called_once_with(3)


class JourneyDatabaseTests(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(settings, "db_path", Path(tmp) / "app.db"))
        self.enterContext(patch.object(settings, "mock_ai", False))
        self.enterContext(patch.object(settings, "auto_routes", True))
        self.addCleanup(library.reset_user, library.set_user("reader"))
        db.init_db()
        data = {"type": "place", "title": "Walking itinerary", "entries": [
            {"kind": "place", "name": name, "t": "00:0" + str(i),
             "fields": {"city": "York", "day": "1"}} for i, name in enumerate(("Hall", "East", "Gate"))]}
        with db.tx() as conn:
            conn.execute("INSERT INTO videos(id,url_key,analysis_json) VALUES(1,'upload:trip',?)", (json.dumps(data),))
            conn.execute("INSERT INTO items(id,video_id,user_id,status,created_at) VALUES(7,1,'reader','done','now')")
        self.version = library.get_card(7)["travel"]["version"]
        self.enterContext(patch.object(j._pool, "submit", side_effect=lambda fn, *args: fn(*args)))

    def test_background_cache_confirmation_and_isolation(self):
        self.enterContext(patch.object(j, "_features", side_effect=lambda q, day:
                          [] if q == "York" else [feature(q.split()[0])]))
        self.enterContext(patch.object(maps, "_public", side_effect=TimeoutError()))
        area = self.enterContext(patch.object(j, "_area", return_value={"walk": {"metres": 1234}}))
        j.schedule(7)
        state = j.journey(7, j.Request(version=self.version))
        self.assertEqual([r["status"] for r in state["rows"]], ["matched"] * 3)
        area.assert_called_once()
        req = j.DayRequest(version=self.version, day=1)
        self.assertEqual(len(j.day_map(7, req)["ids"]), 3)
        area.assert_called_once()
        action = j.Decision(version=self.version, generation=state["generation"], id=state["rows"][0]["id"], include=False)
        updated = j.decision(7, action)
        self.assertTrue(updated["rows"][0]["optional"])
        self.assertEqual(len(j.day_map(7, req)["ids"]), 2)
        with self.assertRaises(HTTPException) as conflict:
            j.decision(7, action)
        self.assertEqual(conflict.exception.status_code, 409)
        with self.assertRaises(HTTPException) as stale:
            j.journey(7, j.Request(version="new"))
        self.assertEqual(stale.exception.status_code, 409)
        self.addCleanup(library.reset_user, library.set_user("stranger"))
        with self.assertRaises(HTTPException) as hidden:
            j.day_map(7, req)
        self.assertEqual(hidden.exception.status_code, 404)

    def test_off_switch_and_manual_pin(self):
        with patch.object(settings, "auto_routes", False), patch.object(j, "resolve") as resolve:
            state = j.journey(7, j.Request(version=self.version))
            resolve.assert_not_called()
        self.assertTrue(all(r["status"] == "review" for r in state["rows"]))
        d = j.Decision(version=self.version, generation=0, id=state["rows"][0]["id"], pin={"lat": 52, "lon": 1})
        j.decision(7, d)
        self.assertEqual(j.journey(7, j.Request(version=self.version))["rows"][0]["status"], "confirmed")
