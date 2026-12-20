"""Read/write the knowledge base: cards, search index, collections, Q&A context."""
import hashlib
import json
import re
from contextlib import nullcontext
from contextvars import ContextVar
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from .ai.jsonutil import fmt_ts, to_seconds
from .categories import DEFAULT_COLLECTIONS, OTHER
from .config import settings
from .entries import build_entries
from . import guides, recipes, subjects, travel
from .search import Query, matches, ranked_ids
from .db import loads, now, rows, tx
from .pipeline import media

_user: ContextVar[str] = ContextVar("user", default="demo")


def current_user() -> str:
    """The user this request (or worker job) acts for. Set per request from the X-User-Id header."""
    return _user.get()


def set_user(user_id: str):
    return _user.set(user_id)


def reset_user(token) -> None:
    _user.reset(token)

CONFIRM_THRESHOLD = 0.7   # AI suggestions below this wait in "To review"


# ---------------------------------------------------------------- links

SEEKABLE = ("youtube", "bilibili")  # platforms whose links can open at a timestamp


def link_at(source_url: str | None, platform: str | None, seconds: float | None) -> str | None:
    """Open the original video, at the timestamp where the platform supports it."""
    if not source_url:
        return None
    if platform in SEEKABLE and seconds is not None:
        u = urlparse(source_url)
        t = f"{int(seconds)}s" if platform == "youtube" else str(int(seconds))  # bilibili: plain seconds
        q = [(k, v) for k, v in parse_qsl(u.query) if k != "t"] + [("t", t)]
        return urlunparse(u._replace(query=urlencode(q)))
    return source_url


# ---------------------------------------------------------------- saving analysis

def save_video_analysis(video_id: int, analysis: dict, transcript: str, depth: str,
                        frames: list[dict]) -> None:
    general = {k: v for k, v in analysis.items() if k != "custom_answer"}
    with tx() as c:
        c.execute("UPDATE videos SET analysis_json=?, transcript=?, depth=?, recap_json=NULL WHERE id=?",
                  (json.dumps(general, ensure_ascii=False), transcript or "", depth, video_id))
        for table in ("segments", "entities", "frames"):
            c.execute(f"DELETE FROM {table} WHERE video_id=?", (video_id,))
        for p in analysis.get("key_points", []):
            if isinstance(p, dict) and p.get("text"):
                c.execute("INSERT INTO segments(video_id, start_s, text) VALUES (?,?,?)",
                          (video_id, to_seconds(p.get("t")), str(p["text"])))
        for e in analysis.get("entities", []):
            if isinstance(e, dict) and e.get("name"):
                c.execute("INSERT INTO entities(video_id, kind, name, address, city, details_json, start_s)"
                          " VALUES (?,?,?,?,?,?,?)",
                          (video_id, e.get("kind") or "other", str(e["name"]), e.get("address") or "",
                           e.get("city") or "", json.dumps(e.get("details") or {}, ensure_ascii=False),
                           to_seconds(e.get("t"))))
        for f in frames:
            size = media.jpeg_size(settings.media_dir / f["path"]) or (None, None)
            c.execute("INSERT INTO frames(video_id, start_s, path, caption, width, height) VALUES (?,?,?,?,?,?)",
                      (video_id, f["start_s"], f["path"], f.get("caption") or "", *size))


def index_item(item_id: int, owner: str | None = None) -> None:
    """(Re)build the full-text search row for one item."""
    card = get_card(item_id, owner=owner)
    if not card:
        return
    v = card["video"]
    body_parts = [p["text"] for p in card["key_points"]]
    body_parts += [f"{e['name']} {e['address']} {e['city']}" for e in card["entities"]]
    body_parts += [f["caption"] for f in card["frames"]]
    body_parts += [_entry_text(e) for e in card["entries"]]
    body_parts += [card["instruction"], v.get("title")]
    body_parts += card["tags"]
    body_parts += [json.dumps(card["type_fields"], ensure_ascii=False)]
    body_parts += [card.get("custom_answer") or "", v.get("author") or "", v.get("description") or "",
                   card.get("transcript") or ""]
    with tx() as c:
        c.execute("DELETE FROM items_fts WHERE item_id=?", (item_id,))
        c.execute("INSERT INTO items_fts(item_id, title, summary, body) VALUES (?,?,?,?)",
                  (item_id, card["title"], card["summary"], "\n".join(x for x in body_parts if x)))


def _entry_text(entry: dict) -> str:
    return " ".join([entry["kind"], entry["name"], entry["description"], *entry["fields"].values()])


def upgrade_search_index() -> None:
    """Refresh legacy cards once, using cached analysis only. Safe to resume after interruption."""
    with tx() as c:
        version = c.execute("PRAGMA user_version").fetchone()[0]
        if version >= 2:
            return
        # Version 1 only indexed the first 8,000 characters. Leave short cards untouched.
        items = rows(c.execute(
            "SELECT i.id, i.user_id FROM items i LEFT JOIN videos v ON v.id=i.video_id "
            "WHERE i.status IN ('done','partial') AND (?=0 OR length(v.transcript)>8000)", (version,)))
    for item in items:
        index_item(item["id"], owner=item["user_id"])
    with tx() as c:
        c.execute("PRAGMA user_version=2")


# ---------------------------------------------------------------- reading cards

def _reviewed_readings():
    # Optional, locally reviewed screen values keyed by relative media path.
    # Only load annotations from the dataset, never from model output or the public media folder.
    try:
        data = json.loads((settings.data_dir / "frame_readings.json").read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


_READINGS = _reviewed_readings()


def _reading(path):
    record = _READINGS.get(path)
    if not isinstance(record, dict) or not isinstance(record.get("text"), str):
        return None
    try:
        image = (settings.media_dir / path).resolve()
        if image.is_relative_to(settings.media_dir.resolve()) and image.is_file():
            if hashlib.sha256(image.read_bytes()).hexdigest() == record.get("sha256"):
                return record["text"].strip()
    except OSError:
        pass
    return None


def _frames(c, video_id) -> list[dict]:
    out = rows(c.execute("SELECT id, start_s, path, caption, width, height FROM frames WHERE video_id=? ORDER BY start_s",
                         (video_id,)))
    for f in out:
        if reading := _reading(f["path"]):
            f["reading"] = reading
        f["url"] = "/media/" + f.pop("path")
        f["t"] = fmt_ts(f["start_s"])
    return out


def _link_label(url: str | None) -> str:
    """What an imported link is called before its title is known."""
    u = urlparse(url or "")
    return (u.netloc.removeprefix("www.") + u.path).rstrip("/")[:80] or "Video link"


def get_card(item_id: int, include_transcript: bool = True, owner: str | None = None, *, connection=None) -> dict | None:
    """Share a read connection while building a list, including frames and entries."""
    with (nullcontext(connection) if connection is not None else tx()) as c:
        return _read_card(c, item_id, include_transcript, owner)


def _read_card(c, item_id: int, include_transcript: bool, owner: str | None) -> dict | None:
    it = c.execute("SELECT * FROM items WHERE id=? AND user_id=?", (item_id, owner or current_user())).fetchone()
    if not it:
        return None
    it = dict(it)
    v = dict(c.execute("SELECT * FROM videos WHERE id=?", (it["video_id"],)).fetchone() or {}) \
        if it["video_id"] else {}
    a = loads(v.get("analysis_json"), {}) or {}
    segs = rows(c.execute("SELECT start_s, text FROM segments WHERE video_id=? ORDER BY start_s",
                          (it["video_id"],))) if v else []
    ents = rows(c.execute("SELECT kind, name, address, city, details_json, start_s FROM entities "
                          "WHERE video_id=?", (it["video_id"],))) if v else []
    frames = _frames(c, it["video_id"]) if v else []
    cols = rows(c.execute(
        "SELECT col.id, col.name, ic.confidence, ic.confirmed FROM item_collections ic "
        "JOIN collections col ON col.id=ic.collection_id WHERE ic.item_id=? ORDER BY col.name", (item_id,)))
    stub = loads(it.get("import_meta"), {}) or {}
    if not v and stub:  # imported, not analyzed yet: show what the import found
        v = {"platform": stub.get("platform"), "source_url": it["input_url"], "title": stub.get("title"),
             "author": stub.get("author"), "thumbnail_url": stub.get("thumbnail_url"),
             "duration": stub.get("duration")}
    platform, src = v.get("platform"), v.get("source_url")
    for s in segs:
        s["t"] = fmt_ts(s["start_s"])
        s["open_url"] = link_at(src, platform, s["start_s"])
    for e in ents:
        e["details"] = loads(e.pop("details_json"), {})
        e["t"] = fmt_ts(e["start_s"])
        q = " ".join(x for x in (e["name"], e["address"], e["city"]) if x)
        e["maps_url"] = ("https://www.google.com/maps/search/?api=1&" + urlencode({"query": q})) \
            if e["kind"] == "place" else None
    card = {
        "id": it["id"],
        "status": it["status"],
        "error": it["error"],
        "instruction": it["instruction"],
        "custom_answer": it["custom_answer"],
        "created_at": it["created_at"],
        "title": a.get("title") or v.get("title")
                 or (_link_label(it["input_url"]) if stub else (it["input_url"] or "").removeprefix("file:"))
                 or "Processing…",
        "type": a.get("type") or "other",
        "spoken_language": a.get("spoken_language"),  # what the video is in; the card is always in English
        "summary": a.get("summary") or "",
        "tags": a.get("tags") or [],
        "type_fields": a.get("type_fields") or {},
        "key_points": [{"t": s["t"], "start_s": s["start_s"], "text": s["text"], "open_url": s["open_url"]}
                       for s in segs],
        "entities": ents,
        "frames": frames,
        "collections": cols,
        "depth": v.get("depth"),
        "title_only": bool(a.get("title_only")),
        "imported": ({k: stub.get(k) for k in ("source", "folder", "fav_time") if stub.get(k)} or {"source": "links"})
                    if stub else None,
        "video": {k: v.get(k) for k in ("id", "platform", "source_url", "title", "author", "description",
                                         "thumbnail_url", "duration")},
        "open_url": link_at(src, platform, None),
    }
    # Keep the identity stable across collection edits, but invalidate stale evidence.
    # Frame dimensions are presentation metadata backfilled on upgrade. Keep pre-upgrade
    # saved entries, plans and guides valid without ever ignoring edits to the actual evidence.
    proof_frames = [{k: v for k, v in f.items() if k not in ("width", "height")} for f in frames]
    evidence = [it["created_at"], it["video_id"], it["status"], v.get("analysis_json"),
                v.get("source_url"), card["key_points"], proof_frames, it["custom_answer"]]
    card["source_version"] = hashlib.sha256(json.dumps(evidence, ensure_ascii=False).encode()).hexdigest()[:24]
    # Derived playback links do not change the identity of saved evidence.
    for frame in frames:
        frame["open_url"] = link_at(src, platform, frame["start_s"])
    card["entries"] = build_entries(card, a) if a or it["status"] in ("done", "partial") else []
    subjects.annotate(card["entries"])
    recipes.annotate(card)
    travel.annotate(card)
    guides.annotate(card)
    if include_transcript:
        card["transcript"] = v.get("transcript") or ""
    return card


def list_cards(q: str | None = None, type_: str | None = None, collection_id: int | None = None,
               pending: bool = False, status: str | None = None) -> list[dict]:
    """status: "imported" = not analyzed yet, "analyzed" = everything else, or one exact status."""
    query = Query(q) if q and q.strip() else None
    if status == "imported":
        return _imported_cards(q)
    with tx() as c:
        if query:
            ids = ranked_ids(c, current_user(), query, -1, collection_id, pending)
        else:
            sql = ("SELECT DISTINCT items.id FROM items "
                   "LEFT JOIN item_collections ic ON ic.item_id = items.id WHERE items.user_id=?")
            args: list = [current_user()]
            if collection_id:
                sql += " AND ic.collection_id=?"
                args.append(collection_id)
            if pending:
                sql += " AND ic.confirmed=0"
            if status == "analyzed":
                sql += " AND items.status != 'imported'"
            elif status:
                sql += " AND items.status=?"
                args.append(status)
            ids = [r["id"] for r in c.execute(sql + " ORDER BY items.id DESC", args)]
        cards = []
        for iid in ids:
            card = get_card(iid, include_transcript=bool(query), connection=c)
            if not card or (type_ and card["type"] != type_):
                continue
            if query:
                card["matches"] = matches(card, query)
                card.pop("transcript", None)
            cards.append(card)
    return cards


def _imported_cards(q: str | None) -> list[dict]:
    """Imported videos not analyzed yet. They have no analysis to search, so a query only matches the
    title, author or link the import found (a plain "contains" match, which also works for Chinese)."""
    sql, args = "SELECT id FROM items WHERE user_id=? AND status='imported'", [current_user()]
    for word in (q or "").split():
        sql += " AND (import_meta LIKE ? OR input_url LIKE ?)"
        args += [f"%{word}%"] * 2
    with tx() as c:
        ids = [r["id"] for r in c.execute(sql + " ORDER BY id DESC", args)]
        return [card for card in (get_card(i, include_transcript=False, connection=c) for i in ids) if card]


def _terms(q: str) -> list[str]:
    """Flat aliases for the offline answer provider."""
    return Query(q).terms



def search_ids(q: str, limit: int = 30) -> list[int]:
    with tx() as c:
        return ranked_ids(c, current_user(), Query(q), limit)


# ---------------------------------------------------------------- Q&A context

def _pick(items: list[dict], text_of, query: Query, limit: int) -> list[dict]:
    """Up to `limit` items, those mentioning the question's words first, kept in video order."""
    if len(items) <= limit:
        return items
    ranked = sorted(range(len(items)), key=lambda i: -query.passage_score(text_of(items[i])))[:limit]
    return [items[i] for i in sorted(ranked)]


def compact_entry(entry: dict) -> dict:
    return {k: entry[k] for k in ("id", "name", "kind", "description", "fields", "source", "t")}


def compact_card(card: dict, question: str = "", max_points: int = 12, max_entities: int = 10) -> dict:
    """What the model sees for one saved video. Long videos have many key points, so only
    the ones that fit are sent, preferring those that match the question."""
    query = Query(question or "")
    points = [{"t": p["t"], "text": p["text"]} for p in card["key_points"]]
    ents = [{k: e[k] for k in ("kind", "name", "address", "city", "t") if e.get(k)} for e in card["entities"]]
    visuals = [{"t": f["t"], "text": f["caption"]} for f in card.get("frames", []) if f["caption"]]
    return {
        "item_id": card["id"], "source_version": card.get("source_version"),
        "depth": card.get("depth"),
        "entries": [compact_entry(e) for e in _pick(card.get("entries", []), _entry_text, query, max_entities)],
        "visuals": _pick(visuals, lambda f: f["text"], query, min(8, max_points)),
        "saved_for": card.get("instruction"),
        "title": card["title"],
        "type": card["type"],
        "summary": card["summary"],
        "key_points": _pick(points, lambda p: p["text"], query, max_points),
        "entities": _pick(ents, lambda e: " ".join(str(v) for v in e.values()), query, max_entities),
        "type_fields": card["type_fields"],
        "tags": card["tags"],
        "collections": [c["name"] for c in card["collections"]],
        "my_note": card.get("custom_answer"),
    }


def qa_context(question: str, small_library: int = 60) -> list[dict]:
    with tx() as c:
        ids = [r["id"] for r in c.execute(
            "SELECT id FROM items WHERE user_id=? AND status IN ('done','partial') ORDER BY id DESC LIMIT ?",
            (current_user(), max(10, small_library + 1)))]
    hits = search_ids(question, limit=25)
    ids = list(dict.fromkeys(hits + (ids[:10] if len(ids) > small_library else ids)))
    # Keep the prompt roughly the same size: few cards get all their points, many get fewer.
    n = max(len(ids), 1)
    max_points = 80 if n <= 5 else 40 if n <= 15 else 15
    max_entities = 40 if n <= 5 else 20 if n <= 15 else 10
    with tx() as c:
        cards = (get_card(i, include_transcript=False, connection=c) for i in ids)
        return [compact_card(x, question, max_points, max_entities) for x in cards if x and not x.get("title_only")]


def _quantities(text: str) -> set[str]:
    """Conservative literal matches only. Never convert units or conflate bare numbers."""
    text = re.sub(r"(?<=\d)\s*英尺", " feet ", text)
    values = re.findall(r"(?<![a-z0-9_.])\d+(?:[.,]\d+)?[\s-]*(?:feet|foot|ft|meters?|km|cm|mm|kg|grams?|g|ml|oz|"
                        r"lbs?|inches|seconds?|minutes?|hours?|fps|mph|usd|eur|gbp|cny|gb|tb)\b", text, re.I)
    return {re.sub(r"(?:foot|ft)$", "feet", re.sub(r"[\s-]", "", value.lower())) for value in values}


def _mentions(card, entry, text):
    """Resolve nested names before assigning a passage to one subject."""
    hits = subjects.mentions(card, text)
    return hits <= subjects.related(card, entry) if hits else None


def _entry_points(card: dict, entry: dict, question: str) -> list[dict]:
    """An entry first appears at one instant, but its price or specs may be stated later."""
    if entry["source"] != "video" and not (entry["kind"] == "author" and card["depth"] == "full"):
        return []

    # A later point may repeat the subject and measurement without its full name.
    quantities = _quantities(_entry_text(entry))
    for other in card["entries"]:
        if other["id"] != entry["id"]:
            quantities -= _quantities(_entry_text(other))
    subjects = set(re.findall(r"[a-z]{4,}", entry["name"].lower())) - {"this", "that", "with", "from"}
    evidence = []
    for point in card["key_points"]:
        if not point["t"]:
            continue
        match = _mentions(card, entry, point["text"])
        if match is False:
            continue
        if match is None:
            if not (quantities & _quantities(point["text"]) and
                    subjects.intersection(re.findall(r"[a-z]{4,}", point["text"].lower()))):
                continue
        evidence.append({"t": point["t"], "text": point["text"]})
    return _pick(evidence, lambda p: p["text"], Query(question), 10)


def scoped_context(question: str, targets: list[dict]) -> list[dict]:
    """A selected entry is a hard boundary, even when its video contains other products."""
    if not targets:
        return qa_context(question)
    cards, chosen = [], {}
    explicit = all(t.get("compare") for t in targets)
    groups = set()
    for target in targets:
        card = get_card(target["item_id"], include_transcript=False)
        if not card or card["status"] not in ("done", "partial"):
            raise LookupError("That saved video is no longer available.")
        if target.get("source_version") and target["source_version"] != card["source_version"]:
            raise LookupError("The source changed. Please choose it again.")
        if card.get("title_only"):
            raise ValueError("Only the link was saved. Upload a video file to ask about it.")
        eid = target.get("entry_id")
        key = card["video"].get("id") or ("card", card["id"])
        entry = next((e for e in card["entries"] if e["id"] == eid), None)
        groups.add(subjects.review_key(entry) or (key, eid))
        if len(groups) > 6:
            raise ValueError("Choose up to six comparison targets.")
        previous = chosen.setdefault(key, set())
        identity = subjects.anchor(entry) if explicit and entry else eid
        if identity in previous or (previous and (None in previous or not eid)):
            raise ValueError("Choose different items, or the whole video once.")
        previous.add(identity)
        if eid is None:
            if len(targets) > 1 and not explicit:
                raise ValueError("Choose Compare to include multiple whole videos.")
            full = compact_card(card, question, 80 if len(targets) == 1 else 16, 16 if len(targets) > 1 else 40)
            if len(targets) > 1:
                for field in ("my_note", "saved_for", "collections"):
                    full.pop(field, None)
                full["comparison"] = True
            cards.append(full)
            continue
        if not entry:
            raise LookupError("This entry has changed. Please select it again.")
        if cards and not explicit and cards[0].get("selected") and cards[0]["entries"][0]["kind"] != entry["kind"]:
            raise ValueError("Choose a comparison in the selector to mix entry types.")
        # A timestamp by itself cannot tell two co-occurring products apart.
        visuals = []
        if entry["source"] == "video" and card["depth"] == "full":
            for frame in card["frames"]:
                text = (frame["caption"] or "").lower()
                if text and (_mentions(card, entry, text) or len(card["entries"]) == 1):
                    visuals.append({"t": frame["t"], "text": frame["caption"]})
        members = subjects.members(card, entry) if explicit else [entry]
        cards.append({"item_id": card["id"], "source_version": card["source_version"], "title": entry["name"], "depth": card["depth"],
                      **({"reviewer": card["video"].get("author"), "video_title": card["title"]}
                         if explicit and len(targets) > 1 else {}),
                      "selected": eid, "entries": [compact_entry(e) for e in members], "comparison": len(targets) > 1,
                      "visuals": _pick(visuals, lambda p: p["text"], Query(question), 8),
                      "key_points": _entry_points(card, entry, question)})
    if explicit and len(targets) > 1:
        from .comparison import include_matrix
        include_matrix(cards, targets)
    return cards


def citation_source(context, iid, eid):
    options = [c for c in context if c["item_id"] == iid]
    if len(options) == 1 and (not options[0].get("selected") or not eid):
        return options[0]
    return next((c for c in options if eid and c.get("selected") and
                 any(e["id"] == eid for e in c["entries"])), None)


def covers_scope(citations, context):
    return all(any(c["item_id"] == src["item_id"] and
                   (not src.get("selected") or c.get("entry_id") == src["selected"])
                   for c in citations) for src in context)


def enrich_citations(citations: list[dict], context: list[dict], question: str = "", answer: str = "") -> list[dict]:
    """Resolve IDs and moments against the precise evidence sent to the model."""
    query = Query(question)
    out, cards, seen = [], {}, set()
    claims = _quantities(answer)
    pending = list(citations)
    while pending:
        cit = pending.pop(0)
        try:
            iid = int(cit.get("item_id"))
        except (TypeError, ValueError, OverflowError):
            continue
        source = citation_source(context, iid, cit.get("entry_id"))
        if not source:
            continue
        if iid not in cards:
            cards[iid] = get_card(iid, include_transcript=False)
        card = cards[iid]
        if not card or (source.get("source_version") and source["source_version"] != card["source_version"]):
            continue
        entries = source["entries"]
        eid = source.get("selected") or cit.get("entry_id")
        secs = to_seconds(cit.get("t"))
        entry = next((e for e in entries if e["id"] == eid), None)
        if source.get("selected") and secs is not None and len(entries) > 1:
            entry = next((e for e in entries if to_seconds(e["t"]) == secs), entry)
        if eid and not entry:
            continue
        if not entry and secs is not None:
            exact = [e for e in entries if to_seconds(e["t"]) == secs]
            entry = exact[0] if len(exact) == 1 else None
        if entry and claims and secs == to_seconds(entry["t"]) and not cit.get("_resolved"):
            # A generic first appearance may hide several later, separately documented facts.
            facts = _entry_points(card, entry, answer)
            relevant = [p for p in source.get("key_points", []) if p in facts
                        and claims & _quantities(p["text"]) & _quantities(_entry_text(entry))]
            if relevant:
                pending[:0] = [{"item_id": iid, "entry_id": entry["id"], "t": p["t"], "_resolved": True}
                               for p in relevant]
                continue
        evidence = [p for key in ("key_points", "visuals", "entities") for p in source.get(key, [])]
        at_time = [p for p in evidence if secs is not None and to_seconds(p.get("t")) == secs]
        point = max(at_time, key=lambda p: query.passage_score(p.get("text") or p.get("name")), default=None)
        if entry and at_time:
            facts = _entry_points(card, entry, question)
            point = next((p for p in at_time if p in facts), point)
            specific = point in facts or (source.get("selected") and
                                          (point in source.get("visuals", []) or point.get("matrix_source")))
        else:
            specific = False
        if entry and not specific:
            if source.get("comparison") and secs is not None and secs != to_seconds(entry["t"]):
                continue
            secs = to_seconds(entry["t"])
        elif not entry and not point:
            secs = None
        duration = card["video"].get("duration")
        if card["depth"] == "caption" or (duration and secs is not None and secs >= duration):
            secs = None
        eid = source.get("selected") or (entry["id"] if entry else None)
        key = (iid, eid, secs)
        if key in seen:
            continue
        seen.add(key)
        frame = None
        v = card["video"]
        note = (point or {}).get("text") or (point or {}).get("name")
        if entry and not specific:
            note = entry["name"]
        kind = "overview"
        if secs is not None:
            if entry and not specific:
                kind = "entry"
            elif point in source.get("visuals", []):
                kind = "visual"
            else:
                kind = "point"
            frame = next((f["url"] for f in card["frames"] if f["start_s"] == secs), None)
        if cit.get("t") is not None and secs is None:
            kind = "unverified"
        out.append({
            "item_id": iid, "entry_id": eid, "title": card["title"], "t": fmt_ts(secs), "start_s": secs,
            "source_version": card["source_version"], "kind": kind,
            "seekable": bool(secs is not None and v.get("source_url") and v.get("platform") in SEEKABLE),
            "note": note or card["title"], "platform": v.get("platform"), "author": v.get("author"),
            "cover_url": card["frames"][0]["url"] if card["frames"] else v.get("thumbnail_url"),
            "frame_url": frame, "open_url": link_at(v.get("source_url"), v.get("platform"), secs),
        })
    return out


def recap(item_id: int, make) -> dict | None:
    """Short takeaway + questions to ask, for an analyzed item. Made once per video by
    make(compact_card) and kept until the video is analyzed again. None = no such item."""
    card = get_card(item_id, include_transcript=False)
    if not card:
        return None
    vid = card["video"].get("id")
    if card["status"] not in ("done", "partial") or not vid or card.get("title_only"):
        return {"ready": False}
    with tx() as c:
        cached = loads(c.execute("SELECT recap_json FROM videos WHERE id=?", (vid,)).fetchone()["recap_json"])
    # A video is shared by multiple accounts. Discard legacy recaps that may contain
    # personal instructions, collection names or private answers.
    if isinstance(cached, dict) and cached.get("public_v1"):
        return {"ready": True, **cached["public_v1"]}
    compact = compact_card(card, max_points=20, max_entities=12)
    public = {k: compact[k] for k in ("title", "type", "depth", "summary", "key_points", "entities",
                                      "entries", "visuals", "type_fields", "tags")}
    result = make(public)
    with tx() as c:
        c.execute("BEGIN IMMEDIATE")
        current = get_card(item_id, include_transcript=False, connection=c)
        if not current or current["source_version"] != card["source_version"]:
            return {"ready": False}
        c.execute("UPDATE videos SET recap_json=? WHERE id=?",
                  (json.dumps({"public_v1": result}, ensure_ascii=False), vid))
    return {"ready": True, **result}


# ---------------------------------------------------------------- collections

def seed_default_collections() -> None:
    """Give the user the built-in collections (idempotent; keeps any the user renamed or added)."""
    with tx() as c:
        for name, desc in DEFAULT_COLLECTIONS:
            row = c.execute("SELECT id FROM collections WHERE user_id=? AND name=? COLLATE NOCASE",
                            (current_user(), name)).fetchone()
            if row:
                c.execute("UPDATE collections SET builtin=1 WHERE id=?", (row["id"],))
            else:
                c.execute("INSERT INTO collections(user_id, name, description, builtin, created_at) "
                          "VALUES (?,?,?,1,?)", (current_user(), name, desc, now()))


_ORDER = {name: i for i, (name, _) in enumerate(DEFAULT_COLLECTIONS)}


def list_collections() -> list[dict]:
    """The user's own collections first (newest first), then the built-in ones in their fixed order."""
    with tx() as c:
        out = rows(c.execute(
            "SELECT col.id, col.name, col.description, col.rule, col.builtin, "
            "COUNT(ic.item_id) AS count, COALESCE(SUM(CASE WHEN ic.confirmed=0 THEN 1 ELSE 0 END),0) AS pending "
            "FROM collections col LEFT JOIN item_collections ic ON ic.collection_id=col.id "
            "WHERE col.user_id=? GROUP BY col.id", (current_user(),)))
    return sorted(out, key=lambda x: (x["builtin"], _ORDER.get(x["name"], 0), -x["id"]))


def ensure_collection(c, name: str, description: str = "") -> int:
    name = name.strip()[:60]
    row = c.execute("SELECT id FROM collections WHERE user_id=? AND name=? COLLATE NOCASE", (current_user(), name)).fetchone()
    if row:
        return row["id"]
    cur = c.execute("INSERT INTO collections(user_id, name, description, created_at) VALUES (?,?,?,?)",
                    (current_user(), name, description, now()))
    return cur.lastrowid


def user_curated(item_id: int) -> bool:
    """True once the user has set this item's collections by hand: the AI no longer touches them."""
    with tx() as c:
        return c.execute("SELECT 1 FROM corrections WHERE item_id=? AND user_id=? LIMIT 1",
                         (item_id, current_user())).fetchone() is not None


def apply_classification(item_id: int, result: dict) -> None:
    """Replace the AI's filing of this item. Only existing collections are used; nothing fits -> Other."""
    with tx() as c:
        known = {r["name"].lower(): (r["name"], r["builtin"]) for r in
                 c.execute("SELECT name, builtin FROM collections WHERE user_id=?", (current_user(),))}
        picks = []
        for a in result.get("assign", []):
            hit = known.get(str(a.get("name", "")).strip().lower())
            if hit and hit[0] not in [p[0] for p in picks]:
                picks.append((hit[0], hit[1], float(a.get("confidence", 0.5))))
        if any(not builtin for _, builtin, _ in picks):  # the user's own collections win
            picks = [p for p in picks if not p[1]]
        else:
            picks = [p for p in picks if p[0] != OTHER][:2] or [(OTHER, 1, 1.0)]
        c.execute("DELETE FROM item_collections WHERE item_id=?", (item_id,))
        for name, _, conf in picks[:3]:
            cid = ensure_collection(c, name)
            c.execute("INSERT INTO item_collections(item_id, collection_id, confidence, confirmed) VALUES (?,?,?,?)",
                      (item_id, cid, conf, 1 if conf >= CONFIRM_THRESHOLD or name == OTHER else 0))


def set_item_collections(item_id: int, names: list[str]) -> None:
    """User decision: exactly these collections, all confirmed. Logged as a correction for learning
    (a plain confirmation too, so reprocessing never overrides the user)."""
    card = get_card(item_id, include_transcript=False)
    before = sorted(c["name"] for c in card["collections"]) if card else []
    after = sorted({n.strip() for n in names if n.strip()}) or [OTHER]
    with tx() as c:
        c.execute("DELETE FROM item_collections WHERE item_id=?", (item_id,))
        for n in after:
            cid = ensure_collection(c, n)
            c.execute("INSERT INTO item_collections(item_id, collection_id, confidence, confirmed) VALUES (?,?,1,1)",
                      (item_id, cid))
        if card:
            c.execute("INSERT INTO corrections(user_id, item_id, item_title, before_names, after_names, created_at)"
                      " VALUES (?,?,?,?,?,?)", (current_user(), item_id, card["title"], json.dumps(before),
                                               json.dumps(after), now()))


def classification_inputs() -> tuple[list[dict], list[dict]]:
    with tx() as c:
        cols = rows(c.execute("SELECT name, description, rule, builtin FROM collections WHERE user_id=?", (current_user(),)))
        corr = rows(c.execute("SELECT item_title, before_names, after_names FROM corrections WHERE user_id=? "
                              "ORDER BY id DESC LIMIT 10", (current_user(),)))
    for x in cols:
        x["builtin"] = bool(x["builtin"])
    for x in corr:
        x["before"] = loads(x.pop("before_names"), [])
        x["after"] = loads(x.pop("after_names"), [])
    return cols, corr
