"""Bring many saved videos in at once, without analyzing them yet.

Each imported link becomes an item with status "imported" that holds only what a list needs:
the video's page link, its title, the source site and a cover (items.import_meta). Titles are
searchable right away; the user then picks which videos to analyze.

Two sources:
- a pasted list of links. Titles are looked up in the background (oEmbed for YouTube and TikTok,
  bilibili's public video API, yt-dlp for the rest).
- a bilibili account's public favorites, read without logging in through the same public API the
  profile page uses. The user first sees the newest few and confirms the account is theirs.
"""
import http.cookiejar
import json
import logging
import re
import threading
import time
import urllib.parse
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor

from . import library
from .db import loads, now, tx
from .pipeline import fetch

log = logging.getLogger(__name__)

URL_RE = re.compile(r"https?://[^\s\"'<>，。、）)]+")
SITES = ("youtube", "tiktok", "instagram", "bilibili")
MAX_LINKS = 500
MAX_FAVORITES = 2000
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36"
HIDDEN = ("Your favorites are private. Make them public in bilibili's privacy settings, "
          "then import. You can make them private again once the import is done.")


class ImportFailed(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


class FavoritesHidden(ImportFailed):
    def __init__(self):
        super().__init__(HIDDEN, 409)


# ---------------------------------------------------------------- one key per video

_ID = {
    "bilibili": re.compile(r"(BV[0-9A-Za-z]{10})"),
    "youtube": re.compile(r"(?:[?&]v=|youtu\.be/|/shorts/|/embed/|/live/)([\w-]{11})"),
    "tiktok": re.compile(r"/video/(\d+)"),
    "instagram": re.compile(r"/(?:p|reels?|tv)/([\w-]+)"),
}


def video_key(url: str) -> str:
    """A comparison key only. Keep the actual URL, including signed queries, unchanged."""
    p = fetch.platform_of(url)
    parsed = urllib.parse.urlsplit(url)
    query = urllib.parse.parse_qs(parsed.query)
    if p == "youtube" and parsed.path.rstrip("/") == "/watch":
        vid = query.get("v", [""])[0]
        if re.fullmatch(r"[\w-]{11}", vid):
            return f"youtube:{vid}"
    m = _ID[p].search(parsed.netloc + parsed.path) if p in _ID else None
    if m:
        key = f"{p}:{m.group(1)}"
        if p == "bilibili":
            part = query.get("p", ["1"])[0]
            if re.fullmatch(r"[1-9]\d*", part) and part != "1":
                key += "_p" + part
        return key
    # Short or unrecognized URLs may still have meaningful query parameters.
    kept = [s for s in parsed.query.split("&")
            if not re.match(r"^(?:utm_\w+|spm_id_from|vd_source|fbclid|gclid)=", s, re.I)]
    return "url:" + parsed._replace(query="&".join(kept), fragment="").geturl().rstrip("/")


def _norm_key(url_key: str) -> str:
    return url_key.removesuffix("_p1") if url_key.startswith("bilibili:") else url_key


def _links(c, user: str):
    for r in c.execute("SELECT i.id, i.status, i.input_url, i.import_meta, v.url_key FROM items i "
                       "LEFT JOIN videos v ON v.id=i.video_id WHERE i.user_id=? "
                       "ORDER BY i.status='done' DESC, i.status='partial' DESC, i.id DESC", (user,)):
        url = r["input_url"] or ""
        key = video_key(url) if url.startswith("http") else None
        if key:
            yield key, r
            if key.startswith("bilibili:"):
                # Old imported metadata erased the part number. Trust the explicit URL.
                continue
        resolved = r["url_key"] or (loads(r["import_meta"], {}) or {}).get("key")
        if resolved:
            yield _norm_key(resolved), r


def _existing_keys(c, user: str) -> set[str]:
    return {k for k, _ in _links(c, user)}


def existing_save(c, user: str, url: str):
    target = video_key(url)
    return next((row for key, row in _links(c, user) if key == target), None)


def add_stubs(user: str, entries: list[dict]) -> tuple[list[int], int]:
    """Insert imported items (oldest first, so the newest gets the highest id and shows first).
    Returns (new item ids, how many were already in the library)."""
    ids, skipped = [], 0
    with tx() as c:
        c.execute("BEGIN IMMEDIATE")
        have = _existing_keys(c, user)
        for e in entries:
            if e["key"] in have:
                skipped += 1
                continue
            have.add(e["key"])
            meta = {k: e.get(k) for k in ("key", "platform", "title", "author", "thumbnail_url", "duration",
                                          "source", "folder", "fav_time") if e.get(k) is not None}
            cur = c.execute("INSERT INTO items(user_id, input_url, status, import_meta, created_at, updated_at) "
                            "VALUES (?,?,?,?,?,?)", (user, e["url"], "imported",
                                                     json.dumps(meta, ensure_ascii=False), now(), now()))
            ids.append(cur.lastrowid)
    for i in ids:
        library.index_item(i)   # titles are searchable before anything is analyzed
    return ids, skipped


# ---------------------------------------------------------------- import jobs (in memory)

_jobs: dict[str, dict] = {}
_lock = threading.Lock()


def _new_job(user: str, kind: str, **fields) -> dict:
    job = {"id": uuid.uuid4().hex[:12], "user": user, "kind": kind, "state": "running", "total": 0,
           "done": 0, "found": 0, "added": 0, "skipped": 0, "unsupported": 0, "error": None,
           "created_at": now()} | fields
    with _lock:
        _jobs[job["id"]] = job
    return job


def job_status(job_id: str, user: str) -> dict | None:
    job = _jobs.get(job_id)
    if not job or job["user"] != user:
        return None
    return {k: v for k, v in job.items() if k != "user"}


def _run(job: dict, fn) -> None:
    """Run fn(job) in a thread, acting for the job's user."""
    def go():
        token = library.set_user(job["user"])
        try:
            fn(job)
            job["state"] = "done"
        except ImportFailed as e:
            job["state"], job["error"] = "failed", str(e)
        except Exception as e:  # noqa: BLE001 - shown to the user, never crashes the server
            log.exception("import job %s failed", job["id"])
            job["state"], job["error"] = "failed", f"{type(e).__name__}: {e}"[:300]
        finally:
            library.reset_user(token)
    threading.Thread(target=go, name=f"import-{job['id']}", daemon=True).start()


# ---------------------------------------------------------------- small HTTP helpers

def _opener(direct: bool, cookies: http.cookiejar.CookieJar | None = None):
    handlers = [urllib.request.ProxyHandler({})] if direct else []   # direct: skip the system proxy
    if cookies is not None:
        handlers.append(urllib.request.HTTPCookieProcessor(cookies))
    op = urllib.request.build_opener(*handlers)
    op.addheaders = [("User-Agent", UA)]
    return op


def _json(url: str, timeout: float = 8) -> dict | None:
    """GET JSON, directly first, then through the system proxy."""
    for direct in (True, False):
        try:
            with _opener(direct).open(url, timeout=timeout) as r:
                return json.loads(r.read())
        except Exception as e:  # noqa: BLE001 - the next route, or no title
            log.debug("GET %s (%s) failed: %s", url[:80], "direct" if direct else "proxy", e)
    return None


def _https(u: str | None) -> str | None:
    return ("https:" + u[5:] if u and u.startswith("http:") else u) or None


# ---------------------------------------------------------------- bilibili public API

class _Bili:
    """bilibili's web API. A visit to the home page first gets the cookies it expects."""
    API = "https://api.bilibili.com"

    def __init__(self):
        self.op = _opener(direct=True, cookies=http.cookiejar.CookieJar())
        self.op.addheaders += [("Referer", "https://space.bilibili.com/")]
        try:
            self.op.open("https://www.bilibili.com/", timeout=10).read()
        except Exception as e:  # noqa: BLE001 - the API calls below say what is wrong
            log.info("bilibili home page: %s", e)

    def get(self, path: str, **params):
        try:
            with self.op.open(self.API + path + "?" + urllib.parse.urlencode(params), timeout=15) as r:
                data = json.loads(r.read())
        except Exception as e:  # noqa: BLE001
            raise ImportFailed(f"Couldn't reach bilibili ({type(e).__name__}). Try again in a moment.", 502) from e
        code = data.get("code")
        if code in (-412, -352, -799):
            raise ImportFailed("bilibili is limiting requests right now. Try again in a minute.", 429)
        if code != 0:
            raise ImportFailed(f"bilibili said: {data.get('message') or code}", 502)
        return data.get("data")

    def resolve(self, account: str) -> dict:
        """A UID, a space.bilibili.com link or a username -> {mid, name, avatar}."""
        a = account.strip()
        m = re.search(r"space\.bilibili\.com/(\d+)", a) or re.fullmatch(r"(?:uid[:：\s]*)?(\d{1,20})", a, re.I)
        if m:
            mid = int(m.group(1))
        else:
            found = (self.get("/x/web-interface/search/type", search_type="bili_user", keyword=a) or {})
            users = [u for u in (found.get("result") or []) if u.get("mid")]
            if not users:
                raise ImportFailed(f'No bilibili user called "{a}". Try the UID from the profile page.', 404)
            plain = lambda s: re.sub(r"<[^>]+>", "", str(s or "")).casefold()  # noqa: E731
            exact = [u for u in users if plain(u.get("uname")) == a.casefold()]
            mid = int((exact or users)[0]["mid"])
        with self.op.open(self.API + "/x/web-interface/card?" + urllib.parse.urlencode({"mid": mid}),
                          timeout=15) as r:
            card = json.loads(r.read())
        if card.get("code") == -404:
            raise ImportFailed(f"No bilibili user with UID {mid}.", 404)
        info = ((card.get("data") or {}).get("card") or {})
        return {"mid": mid, "name": info.get("name") or str(mid), "avatar": _https(info.get("face"))}

    def public_folders(self, mid: int) -> tuple[list[dict], int]:
        """(public folders, number of private ones). Hidden favorites -> FavoritesHidden."""
        data = self.get("/x/v3/fav/folder/created/list-all", up_mid=mid)
        folders = (data or {}).get("list") or []
        public = [f for f in folders if not f.get("attr", 0) & 1]   # bit 0 = private folder
        if not public:
            raise FavoritesHidden()
        return public, len(folders) - len(public)

    def page(self, folder_id: int, pn: int, ps: int = 20) -> dict:
        return self.get("/x/v3/fav/resource/list", media_id=folder_id, pn=pn, ps=ps,
                        order="mtime", platform="web") or {}


def _fav_entry(m: dict, folder: str) -> dict | None:
    """A favorited bilibili video -> import entry. Skips removed videos, audio and other kinds."""
    bvid = m.get("bvid")
    if m.get("type") != 2 or m.get("attr", 0) != 0 or not bvid:
        return None
    return {"url": f"https://www.bilibili.com/video/{bvid}", "key": f"bilibili:{bvid}", "platform": "bilibili",
            "title": m.get("title"), "author": (m.get("upper") or {}).get("name"),
            "thumbnail_url": _https(m.get("cover")), "duration": m.get("duration"),
            "source": "bilibili favorites", "folder": folder, "fav_time": m.get("fav_time")}


def preview_favorites(platform: str, account: str) -> dict:
    """Who the account is and its newest favorites, so the user can confirm it is theirs."""
    if platform != "bilibili":
        name = {"tiktok": "TikTok", "instagram": "Instagram", "youtube": "YouTube"}.get(platform, platform)
        raise ImportFailed(f"{name} doesn't show favorites to other apps without a login. "
                           "Paste the links instead.", 400)
    if not account.strip():
        raise ImportFailed("Enter your bilibili username or UID.")
    bili = _Bili()
    who = bili.resolve(account)
    folders, private = bili.public_folders(who["mid"])
    latest: list[dict] = []
    for f in folders[:6]:
        for m in bili.page(f["id"], 1, ps=10).get("medias") or []:
            e = _fav_entry(m, f["title"])
            if e:
                latest.append(e)
        time.sleep(0.2)
    latest.sort(key=lambda e: e.get("fav_time") or 0, reverse=True)
    seen, newest = set(), []
    for e in latest:
        if e["key"] not in seen:
            seen.add(e["key"])
            newest.append({k: e[k] for k in ("title", "url", "thumbnail_url", "author", "fav_time", "folder")})
    return {"platform": platform, "account": who, "private_folders": private,
            "folders": [{"id": f["id"], "title": f["title"], "count": f.get("media_count", 0)} for f in folders],
            "total": sum(f.get("media_count", 0) for f in folders), "latest": newest[:5]}


def start_favorites_import(platform: str, mid: int) -> dict:
    if platform != "bilibili":
        raise ImportFailed("Only bilibili favorites can be imported by account.")
    job = _new_job(library.current_user(), "favorites", account=mid)

    def work(job: dict) -> None:
        bili = _Bili()
        folders, _ = bili.public_folders(mid)
        entries, seen = [], set()
        for f in folders:
            pn = 1
            while len(entries) < MAX_FAVORITES:
                d = bili.page(f["id"], pn)
                for m in d.get("medias") or []:
                    e = _fav_entry(m, f["title"])
                    if e and e["key"] not in seen:
                        seen.add(e["key"])
                        entries.append(e)
                job["found"] = len(entries)
                if not d.get("has_more"):
                    break
                pn += 1
                time.sleep(0.4)   # be gentle: bilibili answers -412 to fast clients
            time.sleep(0.3)
        entries.sort(key=lambda e: e.get("fav_time") or 0)   # oldest first: newest ends on top
        job["state"] = "saving"
        ids, skipped = add_stubs(job["user"], entries[:MAX_FAVORITES])
        job.update(total=len(entries), done=len(entries), added=len(ids), skipped=skipped, item_ids=ids)

    _run(job, work)
    return job_status(job["id"], job["user"])


# ---------------------------------------------------------------- pasted links

def _lookup(url: str, platform: str) -> dict:
    """Title, author, cover (and length when known) without downloading anything."""
    q = urllib.parse.quote(url, safe="")
    if platform == "bilibili":
        if "b23.tv" in url:   # short link: follow the redirect to find the BV id
            try:
                with _opener(True).open(url, timeout=8) as r:
                    url = r.geturl()
            except Exception:  # noqa: BLE001
                pass
        m = _ID["bilibili"].search(url)
        d = _json(f"https://api.bilibili.com/x/web-interface/view?bvid={m.group(1)}") if m else None
        v = (d or {}).get("data") or {}
        if v.get("title"):
            return {"title": v["title"], "author": (v.get("owner") or {}).get("name"),
                    "thumbnail_url": _https(v.get("pic")), "duration": v.get("duration"),
                    "key": video_key(url)}
    elif platform in ("youtube", "tiktok"):
        base = "https://www.youtube.com/oembed?format=json&url=" if platform == "youtube" \
            else "https://www.tiktok.com/oembed?url="
        d = _json(base + q)
        if d and d.get("title") is not None:
            return {"title": d.get("title") or None, "author": d.get("author_name"),
                    "thumbnail_url": d.get("thumbnail_url")}
    try:   # Instagram (no public oEmbed), short links, anything else: ask yt-dlp, still no download
        meta = fetch.fetch_metadata(url)
        return {"title": meta.get("title") or None, "author": meta.get("author"),
                "thumbnail_url": meta.get("thumbnail_url"), "duration": meta.get("duration"),
                "key": _norm_key(meta["url_key"])}
    except Exception as e:  # noqa: BLE001 - the item keeps its link; analysis will try again
        log.info("no title for %s: %s", url[:80], str(e)[:120])
        return {}


_lookups = ThreadPoolExecutor(max_workers=4, thread_name_prefix="title")


def _fill_title(job: dict, item_id: int, url: str, platform: str) -> None:
    try:
        found = _lookup(url, platform)
        if not found:
            return
        with tx() as c:
            row = c.execute("SELECT import_meta, status FROM items WHERE id=? AND user_id=?",
                            (item_id, job["user"])).fetchone()
            if not row or row["status"] != "imported":
                return   # deleted, or the user already started analyzing it
            meta = loads(row["import_meta"], {}) or {}
            new_key = found.pop("key", None)
            if new_key and new_key != meta.get("key"):
                # a short link turned out to be a video that is already in the library
                others = _existing_keys(c, job["user"]) - {meta.get("key")}
                c.execute("UPDATE items SET import_meta=? WHERE id=?",
                          (json.dumps(meta | {"key": new_key}, ensure_ascii=False), item_id))
                if new_key in others:
                    c.execute("DELETE FROM items_fts WHERE item_id=?", (item_id,))
                    c.execute("DELETE FROM items WHERE id=?", (item_id,))
                    job["added"] -= 1
                    job["skipped"] += 1
                    return
                meta["key"] = new_key
            meta |= {k: v for k, v in found.items() if v not in (None, "")}
            c.execute("UPDATE items SET import_meta=?, updated_at=? WHERE id=?",
                      (json.dumps(meta, ensure_ascii=False), now(), item_id))
        library.index_item(item_id)
    finally:
        with _lock:
            job["done"] += 1


def import_links(text: str) -> dict:
    urls = list(dict.fromkeys(u.rstrip(").,!?\"'") for u in URL_RE.findall(text or "")))
    if not urls:
        raise ImportFailed("No links found. Paste one video link per line.")
    if len(urls) > MAX_LINKS:
        raise ImportFailed(f"That's {len(urls)} links. Import up to {MAX_LINKS} at a time.")
    supported = [u for u in urls if fetch.platform_of(u) in SITES]
    entries = [{"url": u, "key": video_key(u), "platform": fetch.platform_of(u), "source": "links"}
               for u in supported]
    user = library.current_user()
    ids, skipped = add_stubs(user, entries[::-1])   # first line ends on top
    job = _new_job(user, "links", total=len(ids), added=len(ids), skipped=skipped,
                   unsupported=len(urls) - len(supported), item_ids=ids)
    if not ids:
        job["state"] = "done"
        return job_status(job["id"], user)
    with tx() as c:
        rows = {r["id"]: r["input_url"] for r in c.execute(
            f"SELECT id, input_url FROM items WHERE id IN ({','.join('?' * len(ids))})", ids)}
    futures = [_lookups.submit(_fill_title, job, i, rows[i], fetch.platform_of(rows[i])) for i in ids]

    def wait(job: dict) -> None:
        for f in futures:
            f.result()
    _run(job, wait)
    return job_status(job["id"], user)
