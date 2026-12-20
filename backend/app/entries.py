"""Shared video entries. Persist evidence only, derive links and images on read."""
import hashlib
import json
import math
import re
import unicodedata

from .ai.jsonutil import fmt_ts, to_seconds

KINDS = {"place", "author", "product", "tip", "media", "recipe", "workout", "knowledge", "moment", "other"}
_ALIASES = {"writer": "author", "novelist": "author", "dish": "recipe", "exercise": "workout", "move": "workout", "step": "tip",
            **dict.fromkeys(("song", "music", "film", "movie", "show", "book", "game"), "media")}
_IDENTIFIERS = {
    "author": ("identity", "birth_year"),
    "place": ("city", "address", "branch", "country"),
    "product": ("brand", "model", "version", "variant"),
    "media": ("artist", "author", "creator", "year", "version"),
}


def _text(value):
    if isinstance(value, list):
        return "; ".join(filter(None, (_text(x) for x in value if not isinstance(x, (list, dict)))))
    if isinstance(value, (str, int, float)) and not isinstance(value, bool):
        s = str(value).strip()
        return "" if s.lower() in ("null", "none") else s
    return ""


def _canonical(s):
    return " ".join(unicodedata.normalize("NFKC", s).casefold().split())


def _seconds(row):
    value = row.get("start_s")
    if value is None:
        value = row.get("t")
    if isinstance(value, bool) or len(str(value)) > 24:
        return None
    if ":" in str(value) and re.search(r":[6-9]\d(?:\.|:|$)", str(value)):
        return None
    s = to_seconds(value)
    return s if s is not None and math.isfinite(s) else None


def _fields(row):
    out = {}
    for data in (row.get("details"), row.get("fields")):
        if not isinstance(data, dict):
            continue
        for key, value in data.items():
            key = _text(key)
            if not key or re.search(r"instruction|answer|private|prompt|assign|collection|^notes?$|my_note|url|^t$|start_s",
                                    key, re.I):
                continue
            if text := _text(value):
                out[key] = text
    for key in ("original_name", "visual", "city", "address", "artist", "author", "brand", "model", "sets_reps"):
        if text := _text(row.get(key)):
            out[key] = text
    return out


def _identity(entry):
    fields, kind = entry["fields"], entry["kind"]
    name = fields.get("original_name") or entry["name"]
    qualifiers = [_canonical(fields.get(k, "")) for k in _IDENTIFIERS.get(kind, ())]
    # A bare shop name cannot distinguish branches. Repeated steps/scenes can be intentional.
    if kind in ("moment", "workout", "tip") or (kind == "place" and not (fields.get("address") or fields.get("branch"))):
        qualifiers.append(entry["t"])
    return kind, _canonical(name), *qualifiers


def normalize_entries(rows, *, caption=False, offset=0, duration=None):
    """Validate model/legacy data, shift once, then merge matching identities in first-seen order."""
    merged = {}
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        fields = _fields(row)
        name = _text(row.get("name")) or fields.get("original_name")
        if not name:
            continue
        kind = _text(row.get("kind")).lower()
        kind = _ALIASES.get(kind, kind)
        source = "caption" if caption else row.get("source")
        if source not in ("video", "caption", "summary"):
            source = "video"
        s = _seconds(row) if source == "video" else None
        if duration and s is not None and s >= duration:
            s = None
        if source == "caption":
            fields.pop("visual", None)
        item = {"kind": kind if kind in KINDS else "other", "name": name,
                "description": _text(row.get("description")), "fields": fields,
                "t": fmt_ts(s + offset if s is not None else None), "source": source}
        key = _identity(item)
        old = merged.get(key)
        if not old:
            merged[key] = item
            continue
        if old["source"] != source:
            if source == "video":
                merged[key] = item
            continue
        if s is not None and (old["t"] is None or s + offset < to_seconds(old["t"])):
            old, item = item, old
            merged[key] = old
        old["description"] = old["description"] or item["description"]
        for k, v in item["fields"].items():
            if k != "visual" or old["t"] == item["t"]:
                old["fields"].setdefault(k, v)
    return list(merged.values())


def _legacy(data):
    tf = data.get("type_fields")
    tf = tf if isinstance(tf, dict) else {}
    entities = [dict(e) for e in data.get("entities") or [] if isinstance(e, dict) and e.get("name")]
    name = _text(tf.get("dish") or tf.get("name") or tf.get("title"))
    if name and ";" not in name:
        attrs = {k: v for k, v in tf.items() if k not in ("dish", "name", "title", "moves")}
        matches = []
        for e in entities:
            kind = _text(e.get("kind")).lower()
            if _ALIASES.get(kind, kind) == data.get("type") and _canonical(_text(e["name"])) == _canonical(name):
                matches.append(e)
        if len(matches) == 1:
            matches[0]["fields"] = {**attrs, **_fields(matches[0])}
        elif not matches:
            entities.append({"name": name, "kind": data.get("type"), "fields": attrs})
    yield from entities
    for move in tf["moves"] if isinstance(tf.get("moves"), list) else []:
        if isinstance(move, dict):
            yield {**move, "kind": "workout", "fields": {"target": tf.get("target"),
                                                        "duration": move.get("duration")}}
        elif isinstance(move, str):
            yield {"kind": "workout", "name": move}
    for point in data.get("key_points") or tf.get("points") or []:
        p = point if isinstance(point, dict) else {"text": point}
        yield {**p, "kind": "knowledge" if data.get("type") == "knowledge" else "tip", "name": p.get("text")}


def _attach_frames(entries, frames):
    # A nearby thumbnail alone is weak evidence, especially around cuts and rapid rankings.
    for frame in frames:
        if not isinstance(frame, dict) or not frame.get("url"):
            continue
        t = _seconds(frame)
        caption = _canonical(_text(frame.get("caption")))
        if t is None or not caption:
            continue
        matches = []
        for entry in entries:
            if entry["start_s"] is None or abs(t - entry["start_s"]) > 1:
                continue
            names = (entry["name"], entry["fields"].get("original_name", ""))
            if any(len(n) >= 2 and re.search(r"(?<![a-z0-9])" + re.escape(_canonical(n)) + r"(?![a-z0-9])",
                                            caption) for n in names):
                matches.append(entry)
        if len(matches) == 1 and not matches[0]["frame_url"]:
            matches[0]["frame_url"] = frame["url"]
            matches[0]["fields"].setdefault("visual", _text(frame["caption"]))


def _include_authors(entries):
    """An explicitly credited writer is distinct from both the work and the uploader."""
    credits = {}
    for e in entries:
        if e["kind"] != "media":
            continue
        for writer in re.split(r"[;；、]", e["fields"].get("author", "")):
            writer = writer.strip()
            if (not writer or len(writer) > 90 or _canonical(writer) in
                    {"unknown", "anonymous", "various", "various authors", "n/a", "未知", "佚名", "多人"}):
                continue
            credits.setdefault(_canonical(writer), (writer, []))[1].append(e)
    for key, (writer, works) in credits.items():
        named = [e for e in entries if e["kind"] == "author" and key in
                 (_canonical(e["name"]), _canonical(e["fields"].get("original_name", "")))]
        if len(named) > 1:
            continue
        if not named:
            named = [{"kind": "author", "name": writer, "fields": {}, "description": "",
                      "source": "summary", "t": None}]
            entries.extend(named)
        author = named[0]
        author["fields"]["works"] = " · ".join(dict.fromkeys(e["name"] for e in works))
        author["fields"]["work_details"] = " · ".join(
            e["name"] + ": " + e["description"] for e in works if e["description"])[:1600]


def build_entries(card: dict, analysis: dict) -> list[dict]:
    from .library import link_at

    video = card.get("video") or {}
    caption = card.get("depth") == "caption" or video.get("depth") == "caption"
    duration = _seconds({"t": video.get("duration")})
    entries = normalize_entries(analysis.get("entries"), caption=caption, duration=duration)
    if not entries:
        data = {**analysis, **card}
        rows = list(_legacy(data))
        for row in rows:
            row.setdefault("source", "video" if _seconds(row) is not None else "summary")
        entries = normalize_entries(rows, caption=caption, duration=duration)
        if not entries and data.get("summary"):
            entries = normalize_entries([{"name": data.get("title") or data["summary"], "kind": data.get("type"),
                                          "description": data["summary"], "source": "summary"}], caption=caption)
    _include_authors(entries)
    for entry in entries:
        key = json.dumps(_identity(entry), ensure_ascii=False)
        entry["id"] = hashlib.sha256(key.encode()).hexdigest()[:20]
        s = entry["start_s"] = _seconds(entry)
        entry["open_url"] = link_at(video.get("source_url"), video.get("platform"), s)
        entry["frame_url"] = None
    _attach_frames(entries, card.get("frames") or [])
    return entries
