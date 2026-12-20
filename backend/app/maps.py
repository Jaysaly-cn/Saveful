"""Explicit place searches and small, user-requested offline map areas."""
import math
import os
import re
import threading
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from itertools import groupby

import requests
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/maps")
AGENT = {"User-Agent": "Saveful/1.0 (https://github.com/Jaysaly-cn/Saveful)"}
PHOTON = os.getenv("SAVEFUL_PHOTON", "https://photon.komoot.io").rstrip("/")
WALK = os.getenv("SAVEFUL_WALK", "https://routing.openstreetmap.de/routed-foot").rstrip("/")
TILES = "https://tiles.openfreemap.org/planet"
_pool = ThreadPoolExecutor(max_workers=4)
_gate = threading.Lock()
_last = {}


class Point(BaseModel):
    lat: float = Field(ge=-85, le=85, allow_inf_nan=False)
    lon: float = Field(ge=-180, le=180, allow_inf_nan=False)


class Area(BaseModel):
    route: bool = True
    points: list[Point] = Field(min_length=1, max_length=12)


class Query(BaseModel):
    text: str = Field(min_length=2, max_length=180)


def _public(base, path, **params):
    with _gate:
        delay = _last.get(base, 0) + 1.05 - time.monotonic()
        if delay > 0:
            time.sleep(delay)
        _last[base] = time.monotonic()
    response = requests.get(base + path, headers=AGENT, params=params, timeout=(5, 12))
    response.raise_for_status()
    return response.json()


@lru_cache(128)
def search(text, hour):
    features = _public(PHOTON, "/api/", q=text, limit=6)["features"]
    result = []
    for feature in features:
        fields = feature["properties"]
        lon, lat = feature["geometry"]["coordinates"]
        if not (-85 <= lat <= 85 and -180 <= lon <= 180):
            continue
        label = fields.get("name") or fields.get("street") or text
        info = dict.fromkeys(str(fields[k]) for k in (
            "housenumber", "street", "district", "city", "state", "country") if fields.get(k) and fields[k] != label)
        result.append({"name": label, "address": ", ".join(info), "lat": lat, "lon": lon})
    return result


@router.post("/search")
def lookup(query: Query):
    if len(query.text.strip()) < 2:
        raise HTTPException(422, "Enter a place and city.")
    try:
        return search(query.text.strip(), int(time.time() // 3600))
    except (requests.RequestException, KeyError, TypeError, ValueError):
        raise HTTPException(503, "Place search unavailable. Enter latitude, longitude instead.") from None


def project(point, z):
    return ((point.lon + 180) / 360 * (1 << z),
            (1 - math.asinh(math.tan(math.radians(point.lat))) / math.pi) / 2 * (1 << z))


def bounds(points):
    # Keep each pack city-sized and include a margin for panning.
    for zoom in range(14, 7, -1):
        x, y = zip(*(project(p, zoom) for p in points))
        left, top = max(0, math.floor(min(x) - .19)), max(0, math.floor(min(y) - .19))
        right = min(1 << zoom, math.ceil(max(x) + .19))
        bottom = min(1 << zoom, math.ceil(max(y) + .19))
        if max(max(x) - min(x), max(y) - min(y)) <= 1.75 and (right-left)*(bottom-top) <= 6:
            return zoom, left, top, right, bottom
    raise HTTPException(422, "Choose stops in one region. Save distant cities as separate maps.")


@lru_cache(2)
def tile_base(day):
    res = requests.get(TILES, headers=AGENT, timeout=(5, 12))
    res.raise_for_status()
    url = res.json()["tiles"][0]
    if not re.fullmatch(re.escape(TILES) + r"/[\w.-]+/\{z\}/\{x\}/\{y\}\.pbf", url):
        raise ValueError("Unsupported tileset")
    return url


def _shapes(geometry):
    kind, rings = geometry["type"], geometry["coordinates"]
    if kind == "LineString":
        yield rings
    elif kind in ("MultiLineString", "Polygon"):
        yield from rings
    elif kind == "MultiPolygon":
        for polygon in rings:
            yield from polygon


@lru_cache(64)
def tile(template, z, x, y):
    import mapbox_vector_tile
    res = requests.get(template.format(z=z, x=x, y=y), headers=AGENT, timeout=(5, 16))
    res.raise_for_status()
    if len(res.content) > 6_000_000:
        raise ValueError("Tile too large")
    data = mapbox_vector_tile.decode(res.content, default_options={"y_coord_down": True})
    paths = defaultdict(list)
    names = []
    for layer in ("landcover", "landuse", "park", "water", "waterway", "building",
                  "transportation", "transportation_name", "place", "water_name"):
        if layer not in data:
            continue
        scale = 1024 / data[layer]["extent"]
        for feature in data[layer]["features"]:
            props = feature["properties"]
            kind = props.get("class", "")
            geom = feature["geometry"]
            group = layer
            if layer in ("landcover", "landuse", "park"):
                if layer != "park" and kind not in ("park", "wood", "grass", "forest", "cemetery", "recreation_ground"):
                    continue
                group = "green"
            if layer == "transportation":
                if kind in ("rail", "transit", "ferry", "aerialway"):
                    continue
                group = ("main" if kind in ("motorway", "primary", "trunk", "secondary") else
                         "trail" if kind in ("path", "track", "service") else "street")
            if layer in ("transportation_name", "place", "water_name"):
                name = props.get("name")
                if not name or len(name) > 38:
                    continue
                if geom["type"] == "Point":
                    a, b = geom["coordinates"]
                else:
                    line = next(_shapes(geom), [])
                    if not line or math.dist(line[0], line[-1]) * scale < 64:
                        continue
                    a, b = line[len(line)//2]
                rank = 0 if layer == "place" else 1 if kind in ("primary", "secondary", "trunk") else 2
                names.append([round(a*scale), round(b*scale), name, rank])
                continue
            for line in _shapes(geom):
                pts = [pt for pt, _ in groupby((round(a*scale), round(b*scale)) for a, b in line)]
                if len(pts) < 2:
                    continue
                if group == "building" and (len(pts) < 3 or max(a for a, _ in pts) - min(a for a, _ in pts) < 5):
                    continue
                paths[group].append("M" + " ".join(f"{a},{b}" for a, b in pts) +
                                    ("Z" if "Polygon" in geom["type"] else ""))
    return {"paths": {k: "".join(v) for k, v in paths.items()}, "labels": sorted(names, key=lambda n: n[3])[:200]}


@lru_cache(80)
def walking(coords, hour):
    path = "/route/v1/driving/" + ";".join(f"{lon:.6f},{lat:.6f}" for lon, lat in coords)
    data = _public(WALK, path, overview="full", geometries="geojson", steps="false")
    if data.get("code") != "Ok" or len(data["waypoints"]) != len(coords):
        return None
    if any(p.get("distance", 0) > 120 for p in data["waypoints"]):
        return None
    route = data["routes"][0]
    if len(route["legs"]) != len(coords)-1 or len(route["geometry"]["coordinates"]) < 2:
        return None
    return {"metres": round(route["distance"]), "seconds": round(route["duration"]),
            "legs": [round(s["distance"]) for s in route["legs"]],
            "line": route["geometry"]["coordinates"]}


@router.post("/area")
def area(body: Area):
    points = body.points
    z, x, y, right, bottom = bounds(points)
    try:
        template = tile_base(int(time.time() // 86400))
        jobs = [(i, j, _pool.submit(tile, template, z, i, j))
                for i in range(x, right) for j in range(y, bottom)]
        tiles = [{"x": i-x, "y": j-y, **f.result()} for i, j, f in jobs]
    except (requests.RequestException, KeyError, TypeError, ValueError, IndexError):
        raise HTTPException(503, "Could not load streets. Try saving again when connected.") from None
    # Limit device storage. Preserve through streets and water on dense maps.
    for group in ("building", "trail"):
        if sum(len(p) for t in tiles for p in t["paths"].values()) > 620000:
            for t in tiles:
                t["paths"] = {k: v for k, v in t["paths"].items() if k != group}
    walk = None
    if body.route and len(points) > 1 and z >= 11:
        try:
            walk = walking(tuple((p.lon, p.lat) for p in points), int(time.time() // 3600))
        except (requests.RequestException, KeyError, TypeError, ValueError, IndexError):
            pass
    if walk and any(not (x <= a < right and y <= b < bottom)
                    for a, b in (project(Point(lat=lat, lon=lon), z) for lon, lat in walk["line"])):
        walk = None
    return {"z": z, "x": x, "y": y, "width": right-x, "height": bottom-y,
            "tiles": tiles, "walk": walk}
