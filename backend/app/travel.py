"""Derive stop candidates from a save. Keep the viewer's route out of the evidence."""
import hashlib
import json
import re
from urllib.parse import urlencode

_ROUTE = re.compile(r"\b(itinerar(?:y|ies)|walking route|photo walk|travel guide|day trip|stops?|city tour|food tour|road trip)\b|攻略|一日游|路线", re.I)
_CLOCK = re.compile(r"(?<!\d)(?:[01]?\d|2[0-3]):[0-5]\d(?![:\d])\s*(?:[ap]m\b)?", re.I)


def _text(v):
    return v.strip() if isinstance(v, str) else ""


def _stop(entry, entities):
    f = entry["fields"]
    name = entry["name"]
    keys = {name.casefold(), _text(f.get("original_name")).casefold()} - {""}
    matches = [e for e in entities if e["kind"] == "place" and e["name"].casefold() in keys
               and (entry.get("start_s") is None or e.get("start_s") in (None, entry["start_s"]))
               and all(not f.get(k) or not e.get(k) or f[k].casefold() == e[k].casefold()
                       for k in ("city", "address"))]
    ent = matches[0] if len(matches) == 1 else {}
    if entry["kind"] != "place" and not (ent and entry["kind"] in ("tip", "moment", "knowledge")):
        return None

    details = ent.get("details") or {}
    city = _text(f.get("city")) or _text(ent.get("city"))
    address = _text(f.get("address")) or _text(ent.get("address"))
    name = ent.get("name") or name
    # Only explicit schedule fields or a clock beside this stop on its slide.
    # Playback timestamps never supply a visit time.
    time = _text(f.get("visit_time")) or _text(details.get("time"))
    visual = _text(f.get("visual"))
    if not time:
        for clock in _CLOCK.finditer(visual):
            label = visual[clock.end():].lstrip(" /·–—-:").casefold()
            if any(label.startswith(k) for k in keys):
                time = clock.group().strip()
                break
    day = re.fullmatch(r"(?:day\s*|第)?([1-9]\d?)天?", _text(f.get("day")), re.I)
    query = ", ".join(dict.fromkeys([p for p in (name, address, city) if p]))
    return {"id": entry["id"], "name": name, "city": city, "address": address,
            "day": int(day[1]) if day else None, "time": time,
            "map": "https://www.google.com/maps/search/?api=1&" + urlencode({"query": query})
            if address and city else None,
            "facts": {k: f[k] for k in ("duration", "price", "hours", "transport", "tip") if f.get(k)}}


def annotate(card):
    if card["status"] not in ("done", "partial") or card.get("title_only"):
        return
    route = _ROUTE.search(card["title"])
    if card["type"] != "place" and not route and not any(
            e["kind"] == "place" and any(e["fields"].get(k) for k in ("day", "visit_time", "transport"))
            for e in card["entries"]):
        return
    stops = [s for e in card["entries"] if (s := _stop(e, card["entities"]))]
    if not stops or (not route and not any(s["map"] or s["day"] or s["time"] for s in stops)
                     and not (len(stops) >= 2 and card["type"] == "place")):
        return
    payload = json.dumps([card["source_version"], stops], ensure_ascii=False, sort_keys=True)
    card["travel"] = {"stops": stops, "version": hashlib.sha256(payload.encode()).hexdigest()[:24]}


def initial(stops):
    day = 1
    rows = []
    for stop in stops:
        day = stop["day"] or day
        rows.append({"id": stop["id"], "day": day})
    return {"revision": 0, "stops": sorted(rows, key=lambda row: row["day"]), "visited": []}
