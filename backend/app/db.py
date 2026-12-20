"""SQLite storage. One file, full-text search via FTS5.

Shared per video (processed once, reused across users): videos, segments, entities, frames.
Per user: items (a user's saved card), collections, item_collections, corrections.
"""
import re
import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone

from .config import settings

SCHEMA = """
CREATE TABLE IF NOT EXISTS videos (
    id INTEGER PRIMARY KEY,
    url_key TEXT UNIQUE NOT NULL,       -- e.g. youtube:abc123, upload:<sha256>
    source_url TEXT,
    platform TEXT,                      -- youtube | tiktok | instagram | upload | web
    title TEXT, author TEXT, description TEXT, thumbnail_url TEXT,
    duration REAL,
    analysis_json TEXT,                 -- general analysis (cached, shared)
    transcript TEXT,
    depth TEXT,                         -- full | caption (caption = video could not be fetched)
    created_at TEXT
);
CREATE TABLE IF NOT EXISTS segments (
    id INTEGER PRIMARY KEY,
    video_id INTEGER NOT NULL REFERENCES videos(id),
    start_s REAL, text TEXT
);
CREATE TABLE IF NOT EXISTS entities (
    id INTEGER PRIMARY KEY,
    video_id INTEGER NOT NULL REFERENCES videos(id),
    kind TEXT, name TEXT, address TEXT, city TEXT,
    details_json TEXT, start_s REAL
);
CREATE TABLE IF NOT EXISTS frames (
    id INTEGER PRIMARY KEY,
    video_id INTEGER NOT NULL REFERENCES videos(id),
    start_s REAL, path TEXT, caption TEXT,
    width INTEGER, height INTEGER      -- pixels; the app shows each frame in this shape
);
CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'demo',
    video_id INTEGER REFERENCES videos(id),
    input_url TEXT,
    instruction TEXT,
    custom_answer TEXT,
    status TEXT NOT NULL,               -- imported | queued | fetching | analyzing | done | partial | failed
    error TEXT,
    created_at TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS journey_locations (
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    version TEXT NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (item_id, version)
);
CREATE TABLE IF NOT EXISTS journey_maps (
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    version TEXT NOT NULL,
    day INTEGER NOT NULL,
    optimized INTEGER NOT NULL,
    fingerprint TEXT NOT NULL,
    payload BLOB NOT NULL,
    PRIMARY KEY (item_id, version, day, optimized)
);
CREATE TABLE IF NOT EXISTS itineraries (
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    version TEXT NOT NULL,
    state_json TEXT NOT NULL,
    PRIMARY KEY (item_id, version)
);
CREATE TABLE IF NOT EXISTS recipe_checks (
    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    version TEXT NOT NULL,
    choice TEXT NOT NULL,
    checked INTEGER NOT NULL,
    PRIMARY KEY (item_id, version, choice)
);
CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'demo',
    name TEXT NOT NULL,
    description TEXT DEFAULT '',
    rule TEXT DEFAULT '',               -- natural-language rule, e.g. "anything in Japan"
    builtin INTEGER DEFAULT 0,          -- 1 = one of the default collections every user starts with
    created_at TEXT,
    UNIQUE(user_id, name)
);
CREATE TABLE IF NOT EXISTS item_collections (
    item_id INTEGER NOT NULL REFERENCES items(id),
    collection_id INTEGER NOT NULL REFERENCES collections(id),
    confidence REAL DEFAULT 1.0,
    confirmed INTEGER DEFAULT 1,        -- 0 = suggested by AI, waiting for the user
    PRIMARY KEY (item_id, collection_id)
);
CREATE TABLE IF NOT EXISTS corrections (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'demo',
    item_id INTEGER,
    item_title TEXT,
    before_names TEXT, after_names TEXT,
    created_at TEXT
);
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,                -- random id the app makes on first launch (no login yet)
    nickname TEXT DEFAULT '',
    is_member INTEGER DEFAULT 0,        -- membership unlocks the community (simulated, no payment)
    plan TEXT,                          -- monthly | yearly
    member_since TEXT,
    created_at TEXT
);
CREATE TABLE IF NOT EXISTS shares (     -- a collection a member published to the community
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL,
    collection_id INTEGER NOT NULL REFERENCES collections(id),
    title TEXT, note TEXT DEFAULT '',
    created_at TEXT, updated_at TEXT,
    UNIQUE(user_id, collection_id)
);
CREATE TABLE IF NOT EXISTS share_likes (
    share_id INTEGER NOT NULL REFERENCES shares(id), user_id TEXT NOT NULL, created_at TEXT,
    PRIMARY KEY (share_id, user_id)
);
CREATE TABLE IF NOT EXISTS share_comments (
    id INTEGER PRIMARY KEY,
    share_id INTEGER NOT NULL REFERENCES shares(id), user_id TEXT NOT NULL, text TEXT, created_at TEXT
);
CREATE TABLE IF NOT EXISTS share_saves (
    share_id INTEGER NOT NULL REFERENCES shares(id), user_id TEXT NOT NULL, created_at TEXT,
    PRIMARY KEY (share_id, user_id)
);
CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(
    item_id UNINDEXED, title, summary, body, tokenize = 'unicode61'
);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(settings.db_path, timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


@contextmanager
def tx():
    conn = connect()
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with tx() as c:
        c.executescript(SCHEMA)
        cols = {r["name"] for r in c.execute("PRAGMA table_info(collections)")}
        if "builtin" not in cols:  # databases made before built-in collections existed
            c.execute("ALTER TABLE collections ADD COLUMN builtin INTEGER DEFAULT 0")
        icols = {r["name"] for r in c.execute("PRAGMA table_info(items)")}
        if "source_share_id" not in icols:  # saved from someone's shared collection
            c.execute("ALTER TABLE items ADD COLUMN source_share_id INTEGER")
        if "import_meta" not in icols:  # imported link, not analyzed yet: title, site, cover (JSON)
            c.execute("ALTER TABLE items ADD COLUMN import_meta TEXT")
        fcols = {r["name"] for r in c.execute("PRAGMA table_info(frames)")}
        if "width" not in fcols:  # frames saved before sizes were kept: read them from the files
            c.execute("ALTER TABLE frames ADD COLUMN width INTEGER")
            c.execute("ALTER TABLE frames ADD COLUMN height INTEGER")
        _fill_frame_sizes(c)
        vcols = {r["name"] for r in c.execute("PRAGMA table_info(videos)")}
        if "recap_json" not in vcols:  # short takeaway + questions to ask, made after the analysis
            c.execute("ALTER TABLE videos ADD COLUMN recap_json TEXT")
        ucols = {r["name"] for r in c.execute("PRAGMA table_info(users)")}
        if "username" not in ucols:  # a name to sign in with on any device (no password: demo only)
            c.execute("ALTER TABLE users ADD COLUMN username TEXT")
            # Existing users with a nickname get it as their username, so they can sign in right away.
            taken: set[str] = set()
            for r in c.execute("SELECT id, nickname FROM users ORDER BY created_at").fetchall():
                name = (r["nickname"] or "").strip().lower()
                if re.fullmatch(r"[a-z0-9_.-]{2,30}", name) and name not in taken:
                    taken.add(name)
                    c.execute("UPDATE users SET username=? WHERE id=?", (name, r["id"]))
        c.execute("CREATE UNIQUE INDEX IF NOT EXISTS users_username ON users(username)")


def _fill_frame_sizes(c) -> None:
    from .pipeline.media import jpeg_size
    for r in c.execute("SELECT id, path FROM frames WHERE width IS NULL").fetchall():
        size = jpeg_size(settings.media_dir / r["path"])
        if size:
            c.execute("UPDATE frames SET width=?, height=? WHERE id=?", (*size, r["id"]))


def rows(cur) -> list[dict]:
    return [dict(r) for r in cur.fetchall()]


def loads(s, default=None):
    if not s:
        return default
    try:
        return json.loads(s)
    except (TypeError, ValueError):
        return default
