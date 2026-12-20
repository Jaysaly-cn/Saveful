"""Users, (simulated) membership and the members-only community where people share collections.

A user is the random id the app creates on first launch (sent as X-User-Id). To use the same library on
another device, sign in with a username (no password: this is a demo, not real login).
Membership is simulated: starting a "trial" just sets the flag. Real billing (App Store / Google Play,
e.g. through RevenueCat) replaces start_membership() later.
"""
import json
import re
import secrets

from .db import now, rows, tx
from .library import current_user, ensure_collection, get_card, index_item

COMMENT_MAX = 500
_ID_OK = re.compile(r"^[A-Za-z0-9_-]{3,64}$")
_known: set[str] = set()


class MembersOnly(Exception):
    pass


class NotFound(Exception):
    pass


def valid_user_id(uid: str | None) -> str | None:
    return uid if uid and _ID_OK.match(uid) else None


def ensure_user(uid: str) -> None:
    """First request from a new device: create the user and give them the built-in collections."""
    if uid in _known:
        return
    from .library import seed_default_collections
    with tx() as c:
        c.execute("INSERT OR IGNORE INTO users(id, created_at) VALUES (?,?)", (uid, now()))
    seed_default_collections()
    _known.add(uid)


def display_name(uid: str, nickname: str | None) -> str:
    return (nickname or "").strip() or f"Member {uid[-4:].upper()}"


def me() -> dict:
    uid = current_user()
    with tx() as c:
        u = dict(c.execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone())
    return {"id": uid, "username": u.get("username") or "", "nickname": u["nickname"] or "",
            "display_name": display_name(uid, u["nickname"]),
            "is_member": bool(u["is_member"]), "plan": u["plan"], "member_since": u["member_since"]}


def set_nickname(nickname: str) -> dict:
    with tx() as c:
        c.execute("UPDATE users SET nickname=? WHERE id=?", (nickname.strip()[:30], current_user()))
    return me()


USERNAME_OK = re.compile(r"^[a-z0-9_.-]{2,30}$")


class BadUsername(Exception):
    pass


def sign_in(name: str) -> dict:
    """Use the library that belongs to a username (or an account id) on this device.

    An unknown username is claimed: by this device's account if it has no username yet, otherwise
    by a new empty account. Returns the account id the app should send from now on."""
    raw = (name or "").strip()
    with tx() as c:
        if _ID_OK.match(raw) and c.execute("SELECT 1 FROM users WHERE id=?", (raw,)).fetchone():
            return {"id": raw, "created": False}
        uname = raw.lower()
        if not USERNAME_OK.match(uname):
            raise BadUsername()
        hit = c.execute("SELECT id FROM users WHERE username=?", (uname,)).fetchone()
        if hit:
            return {"id": hit["id"], "created": False}
        uid = current_user()
        mine = c.execute("SELECT username FROM users WHERE id=?", (uid,)).fetchone()
        if mine and not mine["username"]:
            c.execute("UPDATE users SET username=?, nickname=COALESCE(NULLIF(nickname,''), ?) WHERE id=?",
                      (uname, raw[:30], uid))
            return {"id": uid, "created": False}
        new_id = "u_" + secrets.token_hex(8)
        c.execute("INSERT INTO users(id, username, nickname, created_at) VALUES (?,?,?,?)",
                  (new_id, uname, raw[:30], now()))
    return {"id": new_id, "created": True}


def start_membership(plan: str) -> dict:
    """Simulated purchase: no payment is taken."""
    plan = plan if plan in ("monthly", "yearly") else "yearly"
    with tx() as c:
        c.execute("UPDATE users SET is_member=1, plan=?, member_since=COALESCE(member_since, ?) WHERE id=?",
                  (plan, now(), current_user()))
    return me()


def cancel_membership() -> dict:
    with tx() as c:
        c.execute("UPDATE users SET is_member=0, plan=NULL, member_since=NULL WHERE id=?", (current_user(),))
    return me()


def require_member() -> None:
    with tx() as c:
        r = c.execute("SELECT is_member FROM users WHERE id=?", (current_user(),)).fetchone()
    if not r or not r["is_member"]:
        raise MembersOnly()


# ---------------------------------------------------------------- shares

def _share_items(c, share: dict) -> list[int]:
    return [r["id"] for r in c.execute(
        "SELECT items.id FROM item_collections ic JOIN items ON items.id = ic.item_id "
        "WHERE ic.collection_id=? AND items.user_id=? AND items.status IN ('done','partial') ORDER BY items.id DESC",
        (share["collection_id"], share["user_id"]))]


def _summary(c, share: dict, me_id: str) -> dict:
    ids = _share_items(c, share)
    covers, platforms = [], []
    for iid in ids[:4]:
        card = get_card(iid, include_transcript=False, owner=share["user_id"])
        if card:
            img = card["frames"][0]["url"] if card["frames"] else card["video"].get("thumbnail_url")
            if img:
                covers.append(img)
    for iid in ids:
        r = c.execute("SELECT v.platform FROM items i JOIN videos v ON v.id=i.video_id WHERE i.id=?", (iid,)).fetchone()
        if r and r["platform"] and r["platform"] not in platforms:
            platforms.append(r["platform"])
    owner = c.execute("SELECT nickname FROM users WHERE id=?", (share["user_id"],)).fetchone()
    sid = share["id"]
    count = lambda t: c.execute(f"SELECT COUNT(*) n FROM {t} WHERE share_id=?", (sid,)).fetchone()["n"]
    return {
        "id": sid, "title": share["title"], "note": share["note"] or "",
        "owner": {"id": share["user_id"], "name": display_name(share["user_id"], owner["nickname"] if owner else "")},
        "is_mine": share["user_id"] == me_id,
        "collection_id": share["collection_id"],
        "item_count": len(ids), "covers": covers, "platforms": platforms,
        "likes": count("share_likes"), "comments": count("share_comments"), "saves": count("share_saves"),
        "liked": c.execute("SELECT 1 FROM share_likes WHERE share_id=? AND user_id=?", (sid, me_id)).fetchone() is not None,
        "saved": c.execute("SELECT 1 FROM share_saves WHERE share_id=? AND user_id=?", (sid, me_id)).fetchone() is not None,
        "created_at": share["created_at"], "updated_at": share["updated_at"],
    }


def _get_share(c, sid: int) -> dict:
    r = c.execute("SELECT * FROM shares WHERE id=?", (sid,)).fetchone()
    if not r:
        raise NotFound()
    return dict(r)


def feed(sort: str = "popular", mine: bool = False) -> list[dict]:
    require_member()
    me_id = current_user()
    with tx() as c:
        shares = rows(c.execute("SELECT * FROM shares" + (" WHERE user_id=?" if mine else ""),
                                (me_id,) if mine else ()))
        out = [_summary(c, s, me_id) for s in shares]
    out = [s for s in out if s["item_count"] > 0 or s["is_mine"]]
    if sort == "new":
        out.sort(key=lambda s: s["updated_at"] or "", reverse=True)
    else:
        out.sort(key=lambda s: (s["likes"] + 2 * s["saves"] + s["comments"], s["updated_at"] or ""), reverse=True)
    return out


def _public_card(card: dict) -> dict:
    """What others see of a saved video: the shared analysis, never the owner's own request/answer."""
    v = card["video"]
    return {
        "item_id": card["id"], "title": card["title"], "type": card["type"], "summary": card["summary"],
        "tags": card["tags"], "type_fields": card["type_fields"],
        "key_points": [{"t": p["t"], "text": p["text"], "open_url": p["open_url"]} for p in card["key_points"]],
        "frames": [{k: f.get(k) for k in ("t", "url", "caption", "width", "height")} for f in card["frames"]],
        "platform": v.get("platform"), "author": v.get("author"), "duration": v.get("duration"),
        "cover_url": card["frames"][0]["url"] if card["frames"] else v.get("thumbnail_url"),
        "open_url": card["open_url"],
    }


def share_detail(sid: int) -> dict:
    require_member()
    me_id = current_user()
    with tx() as c:
        share = _get_share(c, sid)
        out = _summary(c, share, me_id)
        ids = _share_items(c, share)
        comments = rows(c.execute(
            "SELECT sc.id, sc.user_id, sc.text, sc.created_at, u.nickname FROM share_comments sc "
            "LEFT JOIN users u ON u.id = sc.user_id WHERE sc.share_id=? ORDER BY sc.id", (sid,)))
        mine_videos = {r["video_id"] for r in c.execute("SELECT video_id FROM items WHERE user_id=?", (me_id,))}
    items = []
    for iid in ids:
        card = get_card(iid, include_transcript=False, owner=share["user_id"])
        if card:
            pc = _public_card(card)
            pc["in_my_library"] = card["video"].get("id") in mine_videos
            items.append(pc)
    out["items"] = items
    out["comment_list"] = [{"id": x["id"], "text": x["text"], "created_at": x["created_at"],
                        "author": display_name(x["user_id"], x["nickname"]), "is_mine": x["user_id"] == me_id,
                        "can_delete": x["user_id"] == me_id or share["user_id"] == me_id} for x in comments]
    return out


def publish(collection_id: int, note: str = "") -> dict:
    require_member()
    me_id = current_user()
    with tx() as c:
        col = c.execute("SELECT id, name FROM collections WHERE id=? AND user_id=?", (collection_id, me_id)).fetchone()
        if not col:
            raise NotFound()
        c.execute("INSERT INTO shares(user_id, collection_id, title, note, created_at, updated_at) VALUES (?,?,?,?,?,?) "
                  "ON CONFLICT(user_id, collection_id) DO UPDATE SET title=excluded.title, note=excluded.note, "
                  "updated_at=excluded.updated_at",
                  (me_id, collection_id, col["name"], note.strip()[:300], now(), now()))
        sid = c.execute("SELECT id FROM shares WHERE user_id=? AND collection_id=?", (me_id, collection_id)).fetchone()["id"]
    return share_detail(sid)


def unpublish(sid: int) -> None:
    require_member()
    with tx() as c:
        share = _get_share(c, sid)
        if share["user_id"] != current_user():
            raise NotFound()
        delete_share_rows(c, sid)


def delete_share_rows(c, sid: int) -> None:
    for t in ("share_likes", "share_comments", "share_saves"):
        c.execute(f"DELETE FROM {t} WHERE share_id=?", (sid,))
    c.execute("DELETE FROM shares WHERE id=?", (sid,))


def set_like(sid: int, on: bool) -> dict:
    require_member()
    with tx() as c:
        _get_share(c, sid)
        if on:
            c.execute("INSERT OR IGNORE INTO share_likes(share_id, user_id, created_at) VALUES (?,?,?)",
                      (sid, current_user(), now()))
        else:
            c.execute("DELETE FROM share_likes WHERE share_id=? AND user_id=?", (sid, current_user()))
        return _summary(c, _get_share(c, sid), current_user())


def add_comment(sid: int, text: str) -> dict:
    require_member()
    text = text.strip()[:COMMENT_MAX]
    if not text:
        raise ValueError("Empty comment")
    with tx() as c:
        _get_share(c, sid)
        c.execute("INSERT INTO share_comments(share_id, user_id, text, created_at) VALUES (?,?,?,?)",
                  (sid, current_user(), text, now()))
    return share_detail(sid)


def delete_comment(sid: int, comment_id: int) -> dict:
    require_member()
    with tx() as c:
        share = _get_share(c, sid)
        row = c.execute("SELECT user_id FROM share_comments WHERE id=? AND share_id=?", (comment_id, sid)).fetchone()
        if not row or current_user() not in (row["user_id"], share["user_id"]):
            raise NotFound()
        c.execute("DELETE FROM share_comments WHERE id=?", (comment_id,))
    return share_detail(sid)


def save_to_library(sid: int, item_ids: list[int] | None) -> dict:
    """Copy videos from a shared collection into my library. The analysis is reused, nothing is
    downloaded again. Saving the whole collection files the videos into a collection of the same name;
    a single video is filed by the classifier like any new save (the worker does that).
    Returns the new item ids that still need classifying (for the worker) and how many were added."""
    require_member()
    me_id = current_user()
    whole = not item_ids
    with tx() as c:
        share = _get_share(c, sid)
        ids = _share_items(c, share)
        wanted = [i for i in ids if whole or i in set(item_ids or [])]
        have = {r["video_id"] for r in c.execute("SELECT video_id FROM items WHERE user_id=?", (me_id,))}
        added, to_classify = [], []
        col_id = ensure_collection(c, share["title"]) if whole else None
        for iid in wanted:
            src = c.execute("SELECT i.video_id, i.input_url, v.source_url FROM items i JOIN videos v ON v.id=i.video_id "
                            "WHERE i.id=?", (iid,)).fetchone()
            if not src or src["video_id"] in have:
                continue
            cur = c.execute("INSERT INTO items(user_id, video_id, input_url, status, source_share_id, created_at, updated_at)"
                            " VALUES (?,?,?,?,?,?,?)",
                            (me_id, src["video_id"], src["source_url"] or src["input_url"],
                             "done" if whole else "queued", sid, now(), now()))
            new_id = cur.lastrowid
            have.add(src["video_id"])
            added.append(new_id)
            if whole:
                c.execute("INSERT OR IGNORE INTO item_collections(item_id, collection_id, confidence, confirmed) "
                          "VALUES (?,?,1,1)", (new_id, col_id))
                # filed by the user's choice: the AI won't move it later
                c.execute("INSERT INTO corrections(user_id, item_id, item_title, before_names, after_names, created_at)"
                          " VALUES (?,?,?,?,?,?)", (me_id, new_id, f"saved from community: {share['title']}",
                                                   "[]", json.dumps([share["title"]]), now()))
            else:
                to_classify.append(new_id)
        if added:
            c.execute("INSERT OR IGNORE INTO share_saves(share_id, user_id, created_at) VALUES (?,?,?)",
                      (sid, me_id, now()))
    for i in added:
        if whole:
            index_item(i)
    return {"added": len(added), "queued": to_classify, "collection": share["title"] if whole else None}
