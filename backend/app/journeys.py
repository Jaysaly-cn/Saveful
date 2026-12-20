"""Non-blocking route preparation from already extracted public travel stops."""
import contextvars
import hashlib
import json
import math
import re
import threading
import time
import unicodedata
import zlib
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from . import library, maps, travel
from .config import settings
from .db import tx

router = APIRouter(prefix="/api/items/{item_id}/journey")
_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="itinerary")
_pending = set()
_lock = threading.Lock()
_private = re.compile(r"\b(home|private|my house|apartment|bedroom|residence)\b|家里|住址|小区|私宅", re.I)
_marker = re.compile(r"(?:第([一二三四五六七八九\d])天|\bday\s*([1-9])\b)", re.I)


def initial(card):
    """Fill a missing day only between corroborated chapter markers and named stops.
    Never move a stop with an explicit day or change stored user edits."""
    stops = [dict(s) for s in card["travel"]["stops"]]
    transcript = card.get("transcript") or ""
    labels = {e["id"]: e["fields"].get("original_name") or e["name"] for e in card["entries"]}
    known = {s["day"] for s in stops if s.get("day")}
    if transcript and len(known) > 1:
        markers = {}
        for m in _marker.finditer(transcript):
            token = m[1] or m[2]
            d = int(token) if token.isdigit() else "一二三四五六七八九".index(token) + 1
            if d in known and not re.search(r"结束\s*$", transcript[max(0, m.start()-6):m.start()]):
                markers[d] = m.end()
        for i, stop in enumerate(stops):
            if stop.get("day"):
                continue
            after = next((s["day"] for s in stops[i+1:] if s.get("day")), None)
            before = next((s["day"] for s in reversed(stops[:i]) if s.get("day")), 1)
            name = labels[stop["id"]]
            if not after or after != before + 1 or after not in markers or before not in markers:
                continue
            a, b = markers[before], markers[after]
            # A long official name can appear in speech under its common suffix.
            terms = [name]
            if re.fullmatch(r"[\u3400-\u9fff]{6,}", name):
                # Speakers often shorten a long venue to a distinctive word and its suffix.
                terms += [name[j:j+2] + name[-2:] for j in range(len(name) - 3)]
            if a < b and any(len(t) >= 3 and t in transcript[b:] and t not in transcript[a:b] for t in terms):
                stop["day"] = after
    return travel.initial(stops)


def _norm(s):
    return re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", s or "").casefold())


def _distance(a, b):
    return math.hypot((a["lat"] - b["lat"]) * 111200,
                      (a["lon"] - b["lon"]) * 111200 * math.cos(math.radians(a["lat"])))


def _rows(card):
    entries = {e["id"]: e for e in card["entries"]}
    days = {r["id"]: r["day"] for r in initial(card)["stops"]}
    result = []
    for stop in card["travel"]["stops"]:
        e = entries[stop["id"]]
        f = e["fields"]
        label = f.get("original_name") or stop["name"]
        alternative = f.get("role") == "alternative" or bool(re.search(
            r"\b(alternative to|alternative within|backup option|instead of)\b|备选|替代方案", e.get("description", ""), re.I))
        parts = [s.strip() for s in re.split(r"\s+[&/]\s+|、|＆", label) if s.strip()]
        for i, name in enumerate(parts):
            result.append({"id": stop["id"] + "." + str(i), "source": stop["id"], "day": days[stop["id"]],
                           "name": name, "city": stop["city"], "address": stop["address"],
                           "optional": alternative, "fixed": bool(stop["time"] or f.get("fixed_time")),
                           "pin": None, "options": [], "status": "pending"})
    # Merge repeated mentions without erasing footage. Keep distinct addresses and days apart.
    rows = []
    for r in result:
        duplicates = [p for p in rows if p["day"] == r["day"] and _norm(p["name"]) == _norm(r["name"])
                      and all(not p[k] or not r[k] or _norm(p[k]) == _norm(r[k]) for k in ("city", "address"))]
        if len(duplicates) == 1 and not r["fixed"] and not duplicates[0]["fixed"]:
            p = duplicates[0]
            p["city"] = p["city"] or r["city"]
            p["address"] = p["address"] or r["address"]
            p["optional"] = p["optional"] and r["optional"]
            p["sources"].append(r["source"])
        else:
            r["sources"] = [r["source"]]
            rows.append(r)
    return rows


@lru_cache(256)
def _features(query, day):
    return maps._public(maps.PHOTON, "/api/", q=query, limit=6)["features"]


def _candidate(feature):
    props = feature["properties"]
    lon, lat = feature["geometry"]["coordinates"]
    if not (-85 <= lat <= 85 and -180 <= lon <= 180):
        return None
    name = props.get("name") or props.get("street")
    if not name:
        return None
    fields = [props.get(k) for k in ("housenumber", "street", "district", "city", "state", "country")]
    return {"name": name, "lat": lat, "lon": lon,
            "address": ", ".join(dict.fromkeys(str(x) for x in fields if x and x != name))}


# Map data often splits one venue into its ticket office, signboards and entrances.
_AUX = {"ticket", "map", "information", "board", "guidepost", "entrance", "office", "toilets"}
_STATION_VALUES = ("station", "stop", "platform", "subway_entrance", "halt", "train_station")
_SCENIC = re.compile(r"(?<=[\u3400-\u9fff]{2})(风景名胜区|风景区|景区)$|\s+scenic\s+area$", re.I)


def _same_name(pin_name, name, props):
    """Exact name, or a station whose map label leaves out the trailing 站 / Station."""
    a, b = _norm(pin_name), _norm(name)
    if a == b:
        return True
    return props.get("osm_value") in _STATION_VALUES and len(a) >= 2 and \
        b in (a + "站", a + "station")


def _one_venue(eligible):
    """Several same-name hits next to each other count as one venue when exactly one is the
    venue itself and the rest are its ticket office, map boards or entrances."""
    main = [(pin, p) for pin, p in eligible if p.get("osm_value") not in _AUX]
    # One station is often mapped as a station, its stop positions and its building.
    if len(main) > 1 and all(p.get("osm_value") in _STATION_VALUES for _, p in main):
        main = [next(((pin, p) for pin, p in main if p.get("osm_value") == "station"), main[0])]
        limit = 400
    else:
        limit = 600
    if len(main) != 1:
        return None
    pin = main[0][0]
    return pin if all(_distance(pin, other) < limit for other, _ in eligible) else None


def resolve(row):
    city, name = row["city"].strip(), row["name"].strip()
    if not city or len(name) < 2 or len(name + city) > 155 or _private.search(name + " " + city):
        return {"status": "review"}
    tick = int(time.time() // 86400)
    city_hits = _features(city, tick)
    cities = [f for f in city_hits if f["properties"].get("type") in ("city", "locality", "district")
              and f["properties"].get("osm_value") in ("city", "town", "district", "municipality", "county")]
    exact_cities = [f for f in cities if _norm(f["properties"].get("name")) == _norm(city)]
    center = _candidate((exact_cities or cities)[0]) if cities else None
    ambiguous_city = center and any(_distance(center, p) > 45000 for f in exact_cities
                                    if (p := _candidate(f)))
    aliases = {_norm(city)}
    if center:
        aliases.add(_norm(center["name"]))
    # Map data writes the same city as "杭州市" or "杭州".
    aliases |= {a[:-1] for a in aliases if len(a) >= 3 and a.endswith("市")}
    options, eligible = [], []

    def search(target):
        for f in _features(target + " " + city, tick):
            p = f["properties"]
            pin = _candidate(f)
            if not pin or any(_norm(pin["name"]) == _norm(old["name"]) and _distance(pin, old) < 12
                              for old in options):
                continue
            if p.get("osm_value") in ("bus_stop", "stop", "parking", "platform", "station", "subway_entrance") and not re.search(
                    r"停车|车站|站$|station|parking|stop$", name, re.I):
                continue
            options.append(pin)
            within = any(_norm(p.get(k)) in aliases for k in ("city", "district", "county", "locality"))
            if center and _distance(center, pin) > 45000:
                within = False
            if within and _same_name(pin["name"], target, p) and p.get('type') not in ('city', 'country', 'state'):
                eligible.append((pin, p))

    search(name)
    # "飞来峰景区" is mapped as "飞来峰": retry once without the scenic-area suffix.
    core = _SCENIC.sub("", name).strip()
    if not eligible and core != name and len(core) >= 2:
        search(core)
    # An explicitly stated street can disambiguate two branches. Never pick the first search hit.
    street = _norm(row["address"])
    if street and len(eligible) > 1:
        matched = [x for x in eligible if street in _norm(x[0]["address"])]
        if len(matched) == 1:
            eligible = matched
    pin = eligible[0][0] if len(eligible) == 1 else _one_venue(eligible) if eligible else None
    unique = pin is not None and not ambiguous_city
    return {"status": "matched" if unique else "review", "pin": pin if unique else None,
            "options": options}


def _read(conn, item_id, version):
    row = conn.execute("SELECT data FROM journey_locations WHERE item_id=? AND version=?", (item_id, version)).fetchone()
    return json.loads(row["data"]) if row else None


def _store(conn, item_id, version, state):
    conn.execute("INSERT OR REPLACE INTO journey_locations VALUES(?,?,?)", (item_id, version, json.dumps(state)))


def _card(item_id, version, conn):
    card = library.get_card(item_id, connection=conn)
    if not card or not card.get("travel"):
        raise HTTPException(404, "Trip unavailable")
    if card["travel"]["version"] != version:
        raise HTTPException(409, "Video changed. Reopen the trip.")
    return card


def _snapshot(item_id, version, conn):
    card = _card(item_id, version, conn)
    state = _read(conn, item_id, version)
    if not state:
        return None
    itinerary = conn.execute("SELECT state_json FROM itineraries WHERE item_id=? AND version=?",
                             (item_id, version)).fetchone()
    order = json.loads(itinerary["state_json"]) if itinerary else initial(card)
    selected = {s["id"]: (i, s["day"]) for i, s in enumerate(order["stops"])}
    visible = []
    for r in state["rows"]:
        matches = [selected[i] for i in r["sources"] if i in selected]
        if matches:
            index, day = min(matches)
            visible.append({**r, "day": day, "order": index, "visited": any(i in order["visited"] for i in r["sources"])})
    return {**state, "rows": sorted(visible, key=lambda r: r["order"]), "revision": order["revision"]}


def schedule(item_id, version=None, retry=False):
    with tx() as conn:
        conn.execute("BEGIN IMMEDIATE")
        card = _card(item_id, version, conn) if version else library.get_card(item_id, connection=conn)
        if not card or not card.get("travel"):
            return
        version = card["travel"]["version"]
        state = _read(conn, item_id, version)
        if not state:
            rows = _rows(card)
            if not settings.auto_routes or settings.mock_ai:
                for row in rows:
                    row["status"] = "review"
            state = {"rows": rows, "generation": 0}
        elif retry:
            for row in state["rows"]:
                if row["status"] == "failed":
                    row["status"] = "pending"
        _store(conn, item_id, version, state)
    key = (item_id, version)
    with _lock:
        if key in _pending or not any(r["status"] == "pending" for r in state["rows"]):
            return
        _pending.add(key)
    try:
        _pool.submit(contextvars.copy_context().run, _prepare, *key)
    except Exception:
        with _lock:
            _pending.discard(key)
        raise


def _prepare(item_id, version):
    try:
        with tx() as conn:
            state = _read(conn, item_id, version)
        if not state:
            return
        for row in state["rows"]:
            if row["status"] != "pending":
                continue
            try:
                result = resolve(row) if settings.auto_routes and not settings.mock_ai else {"status": "review"}
            except Exception:
                result = {"status": "failed"}
            with tx() as conn:
                conn.execute("BEGIN IMMEDIATE")
                _card(item_id, version, conn)
                latest = _read(conn, item_id, version)
                r = next(s for s in latest["rows"] if s["id"] == row["id"])
                if r["status"] == "pending":
                    r.update(result)
                    latest["generation"] += 1
                    _store(conn, item_id, version, latest)
        with tx() as conn:
            snapshot = _snapshot(item_id, version, conn)
        for day in sorted({r["day"] for r in snapshot["rows"] if r["pin"]}):
            try:
                count = sum(1 for r in snapshot["rows"] if r["day"] == day and r["pin"] and not r["optional"])
                if 1 <= count <= 12:
                    day_map(item_id, DayRequest(version=version, day=day, optimize=count >= 3))
            except Exception:
                continue  # A missing map can be retried independently of geocoding.
    except HTTPException:
        pass  # Deleted or re-analyzed while resolving.
    finally:
        with _lock:
            _pending.discard((item_id, version))


class Request(BaseModel):
    version: str
    retry: bool = False


class Decision(Request):
    id: str
    generation: int
    pin: maps.Point | None = None
    name: str = Field(default="", max_length=180)
    address: str = Field(default="", max_length=320)
    include: bool | None = None


class DayRequest(Request):
    day: int = Field(ge=1, le=99)
    optimize: bool = False


@router.post("")
def journey(item_id: int, body: Request):
    with tx() as conn:
        state = _snapshot(item_id, body.version, conn)
    with _lock:
        running = (item_id, body.version) in _pending
    if not state or body.retry or (not running and any(r["status"] == "pending" for r in state["rows"])):
        schedule(item_id, body.version, body.retry)
        with tx() as conn:
            state = _snapshot(item_id, body.version, conn)
    return state


@router.post("/decision")
def decision(item_id: int, body: Decision):
    with tx() as conn:
        conn.execute("BEGIN IMMEDIATE")
        _card(item_id, body.version, conn)
        state = _read(conn, item_id, body.version)
        if not state or not state.get("last_edit", 0) <= body.generation <= state["generation"]:
            raise HTTPException(409, "Places changed. Refresh the route before editing.")
        row = next((s for s in state["rows"] if s["id"] == body.id), None)
        if not row or (body.pin is None and body.include is None):
            raise HTTPException(422, "Select a place or adjust your stops.")
        if body.pin:
            row.update(status="confirmed", pin={**body.pin.model_dump(), "name": body.name.strip() or row["name"],
                                               "address": body.address})
        if body.include is not None:
            row["optional"] = not body.include
        state["generation"] += 1
        state["last_edit"] = state["generation"]
        _store(conn, item_id, body.version, state)
        return _snapshot(item_id, body.version, conn)


def best_order(matrix, fixed):
    """Minimize the cost of an open walk within each block bounded by fixed stops."""
    order = list(range(len(matrix)))
    cuts = sorted({0, *fixed, len(order)})
    for start, end in zip(cuts, cuts[1:]):
        block = tuple(range(start + 1, end))
        if len(block) < 2:
            continue

        @lru_cache(None)
        def search(current, remaining):
            if not remaining:
                return (matrix[current][end] if end < len(matrix) else 0), ()
            candidates = []
            for i in remaining:
                cost, suffix = search(i, tuple(j for j in remaining if j != i))
                candidates.append((matrix[current][i] + cost, (i,) + suffix))
            return min(candidates)

        _, result = search(start, block)
        order[start+1:end] = result
        search.cache_clear()
    return order


def _optimize(rows, base):
    if not base["walk"] or len(rows) < 3:
        return rows, base, "unavailable"
    pins = [r["pin"] for r in rows]
    coords = ";".join(f"{p['lon']:.6f},{p['lat']:.6f}" for p in pins)
    try:
        data = maps._public(maps.WALK, "/table/v1/driving/" + coords, annotations="distance")
        matrix = data["distances"]
        if len(matrix) != len(rows) or any(len(line) != len(rows) or
                any(not isinstance(d, (int, float)) or d < 0 for d in line) for line in matrix):
            raise ValueError()
        exact = True
    except Exception:
        matrix = [[_distance(a, b) for b in pins] for a in pins]
        exact = False
    order = best_order(matrix, {i for i, r in enumerate(rows) if r["fixed"] or r["visited"]})
    if order != list(range(len(rows))):
        proposed = [rows[i] for i in order]
        try:
            changed = _area(proposed)
        except Exception:
            return rows, base, "unavailable"
        if changed["walk"] and changed["walk"]["metres"] < base["walk"]["metres"]:
            return proposed, changed, "shorter"
        if not changed["walk"]:
            return rows, base, "unavailable"
    return rows, base, "unchanged" if exact else "unavailable"


def _area(rows):
    pins = [s["pin"] for s in rows]
    # Long intercity journeys need transit. Don't imply they are a casual walk.
    walk = all(_distance(a, b) < 15000 for a, b in zip(pins, pins[1:]))
    return maps.area(maps.Area(points=pins, route=walk))


_route_locks = [threading.Lock() for _ in range(16)]


@router.post("/map")
def day_map(item_id: int, body: DayRequest):
    with _route_locks[hash((item_id, body.day)) % len(_route_locks)]:
        return _map(item_id, body)


def _map(item_id, body):
    args = item_id, body.version, body.day, int(body.optimize)
    with tx() as conn:
        state = _snapshot(item_id, body.version, conn)
        rows = [s for s in (state or {}).get("rows", []) if s["day"] == body.day and s["pin"] and not s["optional"]]
        if not 1 <= len(rows) <= 12:
            raise HTTPException(422, "Choose 1–12 located stops for this day.")
        key = hashlib.sha256(b"v2" + json.dumps([(s["id"], s["pin"], s["fixed"], s["visited"] if body.optimize else False)
                                         for s in rows], sort_keys=True).encode()).hexdigest()
        cached = conn.execute("SELECT payload FROM journey_maps WHERE item_id=? AND version=? AND day=? "
                              "AND optimized=? AND fingerprint=?", (*args, key)).fetchone()
        if cached and not body.retry:
            return json.loads(zlib.decompress(cached["payload"]))
    if body.optimize:
        base = _map(item_id, DayRequest(version=body.version, day=body.day, retry=body.retry))
        if base["ids"] != [r["id"] for r in rows]:
            raise HTTPException(409, "The itinerary changed. Refresh the route.")
        before = base["area"]["walk"]
        rows, area, result = _optimize(rows, base["area"])
    else:
        area = _area(rows)
        before, result = area["walk"], "original"
    payload = {"ids": [r["id"] for r in rows], "area": area, "result": result,
               "original": before["metres"] if before else None}
    with tx() as conn:
        conn.execute("BEGIN IMMEDIATE")
        latest = _snapshot(item_id, body.version, conn)
        if (latest["revision"] != state["revision"] or
                [s for s in latest["rows"] if s["day"] == body.day] !=
                [s for s in state["rows"] if s["day"] == body.day]):
            raise HTTPException(409, "Trip updated. Refresh the route.")
        if result != "unavailable":
            conn.execute("INSERT OR REPLACE INTO journey_maps VALUES(?,?,?,?,?,?)",
                         (*args, key, zlib.compress(json.dumps(payload).encode())))
    return payload
