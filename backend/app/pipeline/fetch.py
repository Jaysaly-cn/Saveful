"""Link -> metadata -> video file, with yt-dlp.

The downloaded file lives in data/tmp only for the length of one job; the worker deletes it.
"""
import hashlib
import logging
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import requests
import yt_dlp

from ..config import settings
from .media import FFMPEG_DIR

log = logging.getLogger(__name__)
# Mirrored in app/src/lib/shareLink.ts. Do not decode or rebuild signed queries.
URL_RE = re.compile(
    r'(?:^|[^a-zA-Z0-9_+./-])((?i:https?)://[^\s<>"“”‘’「」『』【】（）《》、，。！？；：…\u200b-\u200f\ufeff]+)'
)
PLATFORMS = {
    "youtube": ("youtube.com", "youtu.be", "youtube-nocookie.com"),
    "tiktok": ("tiktok.com",),
    "instagram": ("instagram.com", "instagr.am"),
    "bilibili": ("bilibili.com", "b23.tv", "bili2233.cn"),
}


class FetchError(Exception):
    pass


def clean_url(text: str) -> str:
    """Find the first HTTP(S) link with a DNS hostname, without any surrounding prose."""
    for match in URL_RE.finditer(text or ""):
        raw = match[1]
        end = len(raw)
        extra = raw.count(")") - raw.count("(")
        while end:
            if raw[end - 1] == ")" and extra > 0:
                extra -= 1
            elif raw[end - 1] not in "]}.,!?;'`":
                break
            end -= 1
        url = raw[:end]
        if re.search(r"[\\\x00-\x1f\x7f]|%(?![a-fA-F0-9]{2})", url):
            continue
        parts = re.match(r"https?://([a-z0-9.-]+)(?::([0-9]{1,5}))?(?:[/?#]|$)", url, re.I | re.ASCII)
        if not parts or not 1 <= int(parts[2] or 443) <= 65535:
            continue
        host = parts[1].lower()
        if len(host) > 253 or not re.search(r"\.[a-z]{2,63}$", host) or host.endswith((".localhost", ".local", ".internal")):
            continue
        if all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in host.split(".")):
            scheme, rest = url.split(":", 1)
            return scheme.lower() + ":" + rest
    raise FetchError("Paste a valid http:// or https:// video link or upload a video file.")


def platform_of(url: str) -> str:
    host = urlparse(url).hostname or ""
    for platform, domains in PLATFORMS.items():
        if any(host == domain or host.endswith("." + domain) for domain in domains):
            return platform
    return "web"


def _base_opts(proxy: str | None = None) -> dict:
    """proxy: None = the system proxy (HTTPS_PROXY), "" = connect directly, else a proxy URL."""
    opts = {"quiet": True, "no_warnings": True, "noplaylist": True, "ffmpeg_location": FFMPEG_DIR,
            "socket_timeout": 30}
    if proxy is not None:
        opts["proxy"] = proxy
    return opts


# platform -> route that worked last time (None = system proxy, "" = direct)
_route: dict[str, str | None] = {}


def _routes(platform: str) -> list[str | None]:
    """Which connections to try, in order."""
    mode = settings.download_proxy
    if mode == "direct":
        return [""]
    if mode == "system":
        return [None]
    if mode != "auto":
        return [mode]
    if platform in _route:
        first = _route[platform]
        return [first] + [r for r in ("", None) if r != first]
    return ["", None]


def _youtube_title(url: str) -> dict | None:
    """A public bookmark when YouTube won't provide the video. Send only its canonical ID."""
    parsed = urlparse(url)
    parts = parsed.path.strip("/").split("/")
    if parsed.hostname in ("youtu.be", "www.youtu.be"):
        key = parts[0]
    elif parts[0] in ("shorts", "embed", "live") and len(parts) > 1:
        key = parts[1]
    else:
        key = parse_qs(parsed.query).get("v", [""])[0]
    if not re.fullmatch(r"[a-zA-Z0-9_-]{11}", key):
        return None
    link = f"https://www.youtube.com/watch?v={key}"
    try:
        result = requests.get("https://www.youtube.com/oembed", params={"url": link, "format": "json"},
                              timeout=6, allow_redirects=False)
        result.raise_for_status()
        data = result.json()
    except (requests.RequestException, ValueError):
        return None
    if not isinstance(data, dict) or not isinstance(data.get("title"), str) or not data["title"].strip():
        return None
    # Keep this record separate so a failed import cannot replace a richer shared analysis.
    return {"url_key": f"youtube-title:{key}", "source_url": link, "platform": "youtube",
            "title": data["title"].strip()[:200], "author": str(data.get("author_name") or "")[:150],
            "description": "", "thumbnail_url": "", "duration": None, "_title_only": True}


def fetch_metadata(url: str) -> dict:
    """Title, caption, author, thumbnail, duration and a stable key, without downloading.

    meta["_info"] keeps yt-dlp's extracted info so download() can reuse it instead of
    asking the site again (that second extraction cost 2-10 s per link)."""
    info, route, error = None, None, None
    for route in _routes(platform_of(url)):
        try:
            with yt_dlp.YoutubeDL(_base_opts(route)) as ydl:
                info = ydl.extract_info(url, download=False)
            break
        except yt_dlp.utils.DownloadError as e:
            error = e
            log.info("%s via %s failed: %s", platform_of(url), "direct" if route == "" else "proxy", str(e)[:120])
    if info is None:
        if platform_of(url) == "youtube":
            title = _youtube_title(url)
            if title:
                return title
        raise FetchError("The platform did not provide video details. Check the public link or upload a file.") from error
    _route[platform_of(info.get("webpage_url") or url)] = route
    if info.get("_type") == "playlist":
        entries = [e for e in (info.get("entries") or []) if e]
        if not entries:
            raise FetchError("Playlist has no videos")
        info = entries[0]
    extractor = (info.get("extractor_key") or info.get("extractor") or "web").lower()
    vid = info.get("id") or hashlib.sha256(url.encode()).hexdigest()[:16]
    return {
        "url_key": f"{extractor}:{vid}",
        "source_url": info.get("webpage_url") or url,
        "platform": platform_of(info.get("webpage_url") or url),
        "title": info.get("title") or "",
        "author": info.get("uploader") or info.get("channel") or "",
        "description": (info.get("description") or "")[:4000],
        "thumbnail_url": info.get("thumbnail") or "",
        "duration": info.get("duration"),
        "language": info.get("language") or "",  # often missing; the video analysis is the main source
        "_info": info,
        "_route": route,  # the connection that worked; the download must use the same one
    }


# Shortest side <= 540 (yt-dlp's "res"), then the smallest file: TikTok and Instagram serve
# vertical video, so a "height<=480" filter matched nothing there and fell back to full 1080p.
FORMAT = "bv*+ba/b"
FORMAT_SORT = ["lang", "res:540", "+size", "+br"]   # "lang" first: original audio, never a dubbed track
PARALLEL_CONNECTIONS = 8          # the proxy limits each connection, not the total
PARALLEL_MAX_BYTES = 200 * 1024 * 1024


def _download_opts(out_dir: Path, name: str, proxy: str | None = None) -> dict:
    return _base_opts(proxy) | {
        "format": FORMAT,
        "format_sort": FORMAT_SORT,
        "merge_output_format": "mp4",
        "outtmpl": str(out_dir / f"{name}.%(ext)s"),
        "max_filesize": 500 * 1024 * 1024,
        "noprogress": True,
        # Connections through a proxy can drop mid-file: retry, resume, and fetch in
        # 10 MB pieces so a drop only costs one piece.
        "retries": 10,
        "fragment_retries": 10,
        "http_chunk_size": 10 * 1024 * 1024,
        "continuedl": True,
        "concurrent_fragment_downloads": PARALLEL_CONNECTIONS,
    }


def _ranged_get(ydl, fmt: dict, dst: Path) -> None:
    """Fetch one direct-file format over several connections at once (byte ranges).
    Uses yt-dlp's own opener, so the site's cookies, headers and the proxy all apply."""
    from yt_dlp.networking import Request

    url, headers = fmt["url"], dict(fmt.get("http_headers") or {})

    def get(start: int, end: int) -> bytes:
        for attempt in range(3):
            try:
                with ydl.urlopen(Request(url, headers=headers | {"Range": f"bytes={start}-{end}"})) as r:
                    data = r.read()
                if len(data) == end - start + 1:
                    return data
            except Exception:  # noqa: BLE001 - retried, then the caller falls back to yt-dlp
                if attempt == 2:
                    raise
        raise FetchError("short read")

    with ydl.urlopen(Request(url, headers=headers | {"Range": "bytes=0-0"})) as r:
        content_range = r.headers.get("Content-Range") or ""
        r.read()
    if "/" not in content_range or not content_range.rsplit("/", 1)[1].isdigit():
        raise FetchError("server does not report the size")
    total = int(content_range.rsplit("/", 1)[1])
    if total > PARALLEL_MAX_BYTES:
        raise FetchError("too big for a ranged download")
    n = max(1, min(PARALLEL_CONNECTIONS, total // (256 * 1024)))
    bounds = [(total * i // n, total * (i + 1) // n - 1) for i in range(n)]
    with ThreadPoolExecutor(max_workers=n) as pool:
        chunks = list(pool.map(lambda ab: get(*ab), bounds))
    with open(dst, "wb") as f:
        for c in chunks:
            f.write(c)


def _fast_download(ydl, info: dict, out_dir: Path, name: str) -> Path:
    """Select the format, then fetch the file(s) in parallel and merge audio into video."""
    from .media import _run

    chosen = ydl.process_ie_result(dict(info), download=False)
    fmts = chosen.get("requested_formats") or [chosen]
    if not all(f.get("protocol") in ("http", "https") and f.get("url") for f in fmts):
        raise FetchError("not a direct file")
    files = []
    for i, f in enumerate(fmts):
        dst = out_dir / f"{name}.part{i}.{f.get('ext') or 'mp4'}"
        _ranged_get(ydl, f, dst)
        files.append(dst)
    if len(files) == 1:
        return files[0].rename(out_dir / f"{name}.{fmts[0].get('ext') or 'mp4'}")
    out = out_dir / f"{name}.mp4"
    args = ["-y"]
    for f in files:
        args += ["-i", str(f)]
    r = _run(args + ["-map", "0:v:0", "-map", "1:a:0?", "-c", "copy", str(out)])
    if r.returncode != 0 or not out.exists():  # e.g. vp9/opus into mp4: let the analysis read mkv
        out = out_dir / f"{name}.mkv"
        r = _run(args + ["-map", "0:v:0", "-map", "1:a:0?", "-c", "copy", str(out)])
        if r.returncode != 0 or not out.exists():
            raise FetchError("merge failed")
    for f in files:
        f.unlink(missing_ok=True)
    return out


def download(url: str, out_dir: Path, name: str, duration: float | None = None, info: dict | None = None,
             route: str | None = None) -> Path:
    """See _download. If a direct connection got the metadata but not the file, try the proxy once."""
    try:
        return _download(url, out_dir, name, duration, info, route)
    except FetchError:
        if route != "" or settings.download_proxy != "auto":
            raise
        log.info("direct download failed for %s; retrying through the proxy", url)
        for f in out_dir.glob(f"{name}*"):
            f.unlink(missing_ok=True)
        _route[platform_of(url)] = None
        return _download(url, out_dir, name, duration, None, None)


def _download(url: str, out_dir: Path, name: str, duration: float | None = None, info: dict | None = None,
              route: str | None = None) -> Path:
    """Download a small (shortest side <=540) video. Raises FetchError on failure.
    info: the result of fetch_metadata (meta["_info"]); reused so the site is not asked twice.
    Direct files are fetched over several connections; anything else goes through yt-dlp."""
    out_dir.mkdir(parents=True, exist_ok=True)
    # Use the connection the metadata came through: some sites (YouTube) tie file URLs to the IP.
    opts = _download_opts(out_dir, name, route)
    if duration and duration > 300:  # long video: 360p is plenty for the model and halves the download
        opts["format_sort"] = ["lang", "res:360", "+size", "+br"]
    long_video = bool(duration and duration > settings.max_video_seconds)
    if long_video:
        # Long video: fetch only the part the pipeline analyzes. This goes through ffmpeg
        # and is slower, so other videos are downloaded whole (unknown length is usually a
        # short reel; max_filesize still caps it).
        opts["download_ranges"] = yt_dlp.utils.download_range_func(None, [(0, settings.max_video_seconds)])
        opts["force_keyframes_at_cuts"] = False
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            if info and not long_video:
                try:
                    return _fast_download(ydl, info, out_dir, name)
                except Exception as e:  # noqa: BLE001 - the normal path below still works
                    log.info("parallel download not used (%s); using yt-dlp", e)
                    for f in out_dir.glob(f"{name}.*"):
                        f.unlink(missing_ok=True)
            done = False
            if info:
                try:
                    ydl.process_ie_result(dict(info), download=True)
                    done = True
                except yt_dlp.utils.DownloadError:
                    for f in out_dir.glob(f"{name}.*"):
                        f.unlink(missing_ok=True)
            if not done:  # no info, or stale format URLs: extract again
                ydl.download([url])
    except yt_dlp.utils.DownloadError as e:
        raise FetchError(str(e).replace("ERROR: ", "")[:300]) from e
    files = sorted(out_dir.glob(f"{name}.*"), key=lambda p: p.stat().st_size, reverse=True)
    files = [f for f in files if f.suffix.lower() in (".mp4", ".mkv", ".webm", ".mov")]
    if not files:
        raise FetchError("Download produced no video file")
    return files[0]


def file_key(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return "upload:" + h.hexdigest()[:32]
