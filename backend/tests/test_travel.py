import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from fastapi import HTTPException

from app import db, library, main, travel
from app.config import settings


class TravelTests(unittest.TestCase):
    def test_legacy_matching_and_schedule(self):
        card = {"status": "done", "type": "knowledge", "title": "Photo walk itinerary",
                "source_version": "1", "entries": [
                    {"kind": "tip", "name": "Pier photo stop", "fields": {"original_name": "Pier"},
                     "start_s": 0, "id": "a", "t": "00:00"},
                    {"kind": "place", "name": "Garden", "fields": {"visual": "Slide 16:00 / Garden"},
                     "id": "b", "t": "00:05"},
                    {"kind": "place", "name": "Bridge", "fields": {"visual": "Meet at 11:00 / Garden"},
                     "id": "c", "t": "00:08"},
                    {"kind": "tip", "name": "Tripod", "fields": {}, "id": "d", "t": "00:08"}],
                "entities": [{"name": "Pier", "kind": "place", "details": {"time": "09:00"}, "start_s": 0}]}
        travel.annotate(card)
        stops = card.pop("travel")["stops"]
        self.assertEqual([s["time"] for s in stops], ["09:00", "16:00", ""])
        self.assertFalse(any(s["map"] for s in stops))
        card["title"] = "Street photography"
        travel.annotate(card)
        self.assertNotIn("travel", card)

    def test_saved_state_ownership_and_conflicts(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(settings, "db_path", Path(tmp) / "app.db"))
        self.addCleanup(library.reset_user, library.set_user("reader"))
        db.init_db()
        analysis = {"type": "place", "title": "Walking route", "entries": [
            {"kind": "place", "name": "East", "fields": {"address": "1 East Rd", "city": "York",
             "day": "Day 2", "price": "£8"}, "t": "00:10"},
            {"kind": "place", "name": "West", "fields": {"day": "1"}, "t": "00:05"}]}
        with db.tx() as conn:
            conn.execute("INSERT INTO videos(id,url_key,analysis_json) VALUES(1,'upload:trip',?)",
                         (json.dumps(analysis),))
            conn.execute("INSERT INTO items(id,video_id,user_id,status,created_at) VALUES(7,1,'reader','done','now')")
        card = library.get_card(7)
        trip = card["travel"]
        east = next(s for s in trip["stops"] if s["name"] == "East")
        self.assertIn("York", east["map"])
        self.assertEqual(east["facts"], {"price": "£8"})
        version = trip["version"]
        initial = main.itinerary(7, version)
        self.assertEqual([s["day"] for s in initial["stops"]], [1, 2])
        update = main.TripUpdate(version=version, revision=0, stops=initial["stops"][1:], visited=[east["id"]])
        saved = main.update_itinerary(7, update)
        self.assertEqual(main.itinerary(7, version), saved)
        self.assertEqual(card, library.get_card(7))
        for change, status in [({}, 409), ({"revision": 1, "visited": ["other"]}, 422),
                               ({"revision": 1, "stops": update.stops * 2}, 422),
                               ({"revision": 1, "version": "old"}, 409)]:
            with self.assertRaises(HTTPException) as ex:
                main.update_itinerary(7, update.model_copy(update=change))
            self.assertEqual(ex.exception.status_code, status)
        token = library.set_user("other")
        try:
            with self.assertRaises(HTTPException) as ex:
                main.itinerary(7, version)
            self.assertEqual(ex.exception.status_code, 404)
        finally:
            library.reset_user(token)
        with db.tx() as conn:
            conn.execute("DELETE FROM items WHERE id=7")
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM itineraries").fetchone()[0], 0)
