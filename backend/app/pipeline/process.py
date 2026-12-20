"""One job = one saved item.  link/file -> metadata -> download -> analyze -> frames -> classify.

Status flow: queued -> fetching -> analyzing -> done | partial (caption only) | failed.
The downloaded video and every temp file are deleted at the end of the job, whatever happens.
"""
import contextvars
import gc
import json
import logging
import math
import shutil
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .. import library, recipes
from ..ai import tasks
from ..ai.jsonutil import fmt_ts, to_seconds
from ..config import settings
from ..db import loads, now, tx
from ..entries import build_entries, normalize_entries
from . import fetch, media

log = logging.getLogger(__name__)

TIMINGS: dict[int, dict[str, float]] = {}   # item_id -> seconds per stage (latest run), for benchmarks


class _timer:
    """with _timer(item_id, "download"): ...  -> adds the elapsed seconds to TIMINGS[item_id]["download"]."""
    def __init__(self, item_id: int, stage: str):
        self.item_id, self.stage = item_id, stage

    def __enter__(self):
        self.t0 = time.perf_counter()

    def __exit__(self, *exc):
        d = TIMINGS.setdefault(self.item_id, {})
        d[self.stage] = round(d.get(self.stage, 0) + time.perf_counter() - self.t0, 2)


def _set(item_id: int, **fields) -> None:
    fields["updated_at"] = now()
    cols = ", ".join(f"{k}=?" for k in fields)
    with tx() as c:
        c.execute(f"UPDATE items SET {cols} WHERE id=?", (*fields.values(), item_id))


def job_dir(item_id: int) -> Path:
    return settings.tmp_dir / f"job_{item_id}"


def upload_path(item_id: int) -> Path | None:
    files = list(job_dir(item_id).glob("upload.*"))
    return files[0] if files else None


def remove_dir(path: Path, attempts: int = 5) -> bool:
    """Delete a job folder. On Windows a failed download can keep its .part file open for
    a moment, so collect garbage and try again before giving up."""
    for i in range(attempts):
        shutil.rmtree(path, ignore_errors=True)
        if not path.exists():
            return True
        gc.collect()
        time.sleep(1 + i)
    log.warning("could not delete %s; it will be removed on the next start", path)
    return False


def _is_mock(analysis: dict) -> bool:
    return bool(analysis.get("mock")) or "(mock analysis)" in (analysis.get("summary") or "")


def _upsert_video(meta: dict) -> tuple[int, dict | None]:
    """Return (video_id, cached_analysis_or_None)."""
    with tx() as c:
        row = c.execute("SELECT id, analysis_json, depth FROM videos WHERE url_key=?",
                        (meta["url_key"],)).fetchone()
        if row:
            c.execute("UPDATE videos SET title=COALESCE(NULLIF(?,''),title), description=COALESCE(NULLIF(?,''),"
                      "description), thumbnail_url=COALESCE(NULLIF(?,''),thumbnail_url) WHERE id=?",
                      (meta.get("title"), meta.get("description"), meta.get("thumbnail_url"), row["id"]))
            cached = loads(row["analysis_json"])
            if cached and not settings.mock_ai and _is_mock(cached):
                cached = None  # made in mock mode: analyze again for real
            if cached and row["depth"] == "caption":
                cached = None  # the download failed last time: try the full video again
            return row["id"], cached
        cur = c.execute(
            "INSERT INTO videos(url_key, source_url, platform, title, author, description, thumbnail_url, duration,"
            " created_at) VALUES (?,?,?,?,?,?,?,?,?)",
            (meta["url_key"], meta.get("source_url"), meta.get("platform"), meta.get("title"), meta.get("author"),
             meta.get("description"), meta.get("thumbnail_url"), meta.get("duration"), now()))
        return cur.lastrowid, None


def _shift(analysis: dict, offset: float, duration: float | None = None) -> dict:
    """Convert clip-relative MM:SS timestamps to seconds in the original video."""
    def fix(obj):
        if isinstance(obj, dict) and "t" in obj:
            s = to_seconds(obj.get("t"))
            valid = s is not None and math.isfinite(s) and (not duration or s < duration)
            obj["t"] = fmt_ts(s + offset) if valid else None
        return obj
    analysis["entries"] = normalize_entries(analysis.get("entries"), offset=offset, duration=duration)
    for key in ("key_points", "entities", "key_moments"):
        analysis[key] = [fix(x) for x in analysis.get(key, []) if isinstance(x, dict)]
    # Keep original speech searchable at its actual moment alongside the translated point.
    for point in analysis["key_points"]:
        hint = point.pop("spoken_hint", None)
        text = point.get("text")
        if isinstance(hint, str) and isinstance(text, str) and text.strip() and point.get("t"):
            hint = " ".join(hint.split())[:96]
            if hint and hint.casefold() not in text.casefold():
                point["text"] = f"{text} · {hint}"
    for move in (analysis.get("type_fields") or {}).get("moves", []) or []:
        fix(move)
    return analysis


def _entity_key(e: dict) -> tuple:
    details = e.get("details") if isinstance(e.get("details"), dict) else {}
    name = str(details.get("original_name") or e.get("name") or "").strip().lower()
    return (str(e.get("kind") or "").lower(), name)


def _merge_type_fields(parts: list[dict], typ: str) -> dict:
    """Combine the per-part templates: lists are joined (no duplicates), text keeps the
    first value, and differing names (several dishes in one video) are joined with '; '."""
    if typ == "recipe" and (dishes := recipes.merge_parts(parts)):
        return {"recipes": dishes}
    out: dict = {}
    for p in parts:
        if p.get("type") != typ:
            continue
        for k, v in (p.get("type_fields") or {}).items():
            if v in (None, "", [], {}):
                continue
            cur = out.get(k)
            if cur is None:
                out[k] = v
            elif isinstance(cur, list) and isinstance(v, list):
                seen = {json.dumps(x, sort_keys=True, ensure_ascii=False) for x in cur}
                out[k] = cur + [x for x in v if json.dumps(x, sort_keys=True, ensure_ascii=False) not in seen]
            elif k in ("dish", "name", "title") and isinstance(cur, str) and isinstance(v, str) \
                    and v.lower() not in cur.lower():
                out[k] = f"{cur}; {v}"
    return out


def _merge(parts: list[dict]) -> dict:
    if len(parts) == 1:
        return parts[0]
    first = parts[0]
    merged = dict(first)
    merged["entries"] = normalize_entries([e for p in parts for e in p.get("entries", [])])
    for key in ("key_points", "key_moments"):
        merged[key] = [x for p in parts for x in p.get(key, [])]
    ents: dict = {}
    for e in (x for p in parts for x in p.get("entities", [])):
        ents.setdefault(_entity_key(e), e)  # first mention wins (earliest timestamp)
    merged["entities"] = list(ents.values())
    merged["tags"] = list(dict.fromkeys(t for p in parts for t in p.get("tags", [])))[:8]
    types = [p["type"] for p in parts if p.get("type") != "other"]
    merged["type"] = max(set(types), key=types.count) if types else "other"
    merged["type_fields"] = _merge_type_fields(parts, merged["type"])
    merged["summary"] = tasks.merge_summaries(first["title"], [p["summary"] for p in parts if p.get("summary")])
    langs = [p["spoken_language"] for p in parts if p.get("spoken_language")]
    merged["spoken_language"] = max(set(langs), key=langs.count) if langs else None
    answers = [p["custom_answer"] for p in parts if p.get("custom_answer")]
    merged["custom_answer"] = "\n".join(answers) or None
    return merged


class _Lazy:
    """Future-like: runs fn on the first result() call."""
    def __init__(self, fn):
        self.fn, self.done, self.value = fn, False, None

    def result(self):
        if not self.done:
            self.value, self.done = self.fn(), True
        return self.value


def _submit(pool: ThreadPoolExecutor, fn, *args, **kwargs):
    """pool.submit that keeps the current user (a ContextVar) in the worker thread."""
    return pool.submit(contextvars.copy_context().run, fn, *args, **kwargs)


def _timed(item_id: int, stage: str, fn, *args, **kwargs):
    with _timer(item_id, stage):
        return fn(*args, **kwargs)


def _card_from_analysis(item_id: int, analysis: dict) -> dict:
    """The card fields classification reads, before anything is saved."""
    return {"id": item_id, "title": analysis["title"], "type": analysis["type"], "summary": analysis["summary"],
            "entries": build_entries({}, analysis), "frames": [], "depth": "full", "instruction": None,
            "key_points": [p for p in analysis["key_points"] if isinstance(p, dict) and p.get("text")],
            "entities": [e for e in analysis["entities"] if isinstance(e, dict)],
            "type_fields": analysis["type_fields"], "tags": analysis["tags"], "collections": [],
            "custom_answer": analysis.get("custom_answer")}


def _classify_analysis(item_id: int, analysis: dict) -> dict | None:
    if library.user_curated(item_id):
        return None
    cols, corr = library.classification_inputs()
    return tasks.classify(library.compact_card(_card_from_analysis(item_id, analysis)), cols, corr)


def _evidence_times(analysis: dict, usable: float, limit: int = 6) -> list[tuple[float, str]]:
    """Prioritize visible entry subjects, retain other distinctive moments and spread long clips."""
    moments = {}
    for row in analysis.get("key_moments", []):
        t = to_seconds(row.get("t")) if isinstance(row, dict) else None
        if t is not None and 0 <= t < usable:
            moments[t] = str(row.get("why") or "").strip()[:240]
    subjects = {}
    for entry in analysis.get("entries", []):
        if entry.get("source") != "video":
            continue
        t = to_seconds(entry.get("t"))
        visual = entry.get("fields", {}).get("visual")
        if not visual or t is None or not 0 <= t < usable:
            continue
        # Attach the name only to an observation at the SAME second. An adjacent shot may be unrelated.
        caption = f"{entry['name']} — {visual}"
        if t in subjects:
            continue
        subjects[t] = caption[:240]
    picks = dict(subjects)
    for t, caption in moments.items():
        if t in picks:
            if caption and caption.casefold() not in picks[t].casefold():
                picks[t] = (picks[t] + " · " + caption)[:360]
        elif all(abs(t - other) >= 1 for other in picks):
            picks[t] = caption
    if len(picks) <= limit:
        return sorted(picks.items())
    # Reserve coverage at the ends. Fill the largest time gaps; prefer an entry on ties.
    chosen = {min(picks), max(picks)}
    while len(chosen) < limit:
        chosen.add(max(picks.keys() - chosen,
                       key=lambda t: (min(abs(t - other) for other in chosen), t in subjects, -t)))
    return [(t, picks[t]) for t in sorted(chosen)]


MIN_FRAMES, MAX_FRAMES = 3, 10


def _pick_frames(item_id: int, video_id: int, src: Path, analysis: dict, usable: float, scene_f,
                 one_part: bool = True) -> list[dict]:
    """3 to 10 pictures for the card, one per distinct moment, each captured at the named second itself
    (never relabel a sharper frame across a cut). Fill up from scene changes if fewer than three."""
    if settings.frame_picker == "model" or (settings.frame_picker == "auto" and not one_part):
        try:
            frames = _pick_frames_with_model(item_id, video_id, src, analysis, usable, scene_f)
            if frames:
                return frames
        except Exception as exc:
            log.warning("Frame selection unavailable (%s), using video observations", type(exc).__name__)
    work = job_dir(item_id)
    usable = max(usable or 0, 0.1)
    moments = _evidence_times(analysis, usable, MAX_FRAMES)
    if len(moments) < MIN_FRAMES:
        for t in media.candidate_times(usable, scene_f.result(), [x for x, _ in moments], max_count=8):
            if len(moments) >= MIN_FRAMES:
                break
            if 0 <= t < usable and all(abs(t - x) >= 1 for x, _ in moments):
                moments.append((t, ""))
        moments.sort()
    with _timer(item_id, "grab_frames"), ThreadPoolExecutor(max_workers=5) as grab:
        shots = list(grab.map(lambda m: media.frame_at(src, m[1][0], work / f"moment{m[0]}.jpg"),
                              enumerate(moments)))
    frames = []
    for path, (t, why) in zip(shots, moments):
        if not path:
            continue
        rel = f"frames/v{video_id}_{len(frames)}.jpg"
        shutil.copyfile(path, settings.media_dir / rel)
        frames.append({"start_s": t, "path": rel, "caption": why})
    return frames


def _pick_frames_with_model(item_id: int, video_id: int, src: Path, analysis: dict, usable: float,
                            scene_f) -> list[dict]:
    """FRAME_PICKER=model: the chat model looks at candidate thumbnails and captions 3 to 10 of them,
    about as many as the video observations name, never more than 10."""
    work = job_dir(item_id)
    hinted = [t for t, _ in _evidence_times(analysis, usable, MAX_FRAMES)]
    count = min(MAX_FRAMES, max(MIN_FRAMES, len(hinted)))
    times = media.candidate_times(usable, scene_f.result(), hinted, max_count=min(16, count + 6))
    with _timer(item_id, "grab_frames"), ThreadPoolExecutor(max_workers=4) as grab:
        shots = list(grab.map(lambda nt: (nt[1], media.frame_at(src, nt[1], work / f"cand{nt[0]}.jpg",
                                                                thumb=work / f"cand{nt[0]}_s.jpg")),
                              enumerate(times)))
    candidates = [(t, f) for t, f in shots if f]
    thumbs = [(t, f.with_name(f.stem + "_s.jpg")) for t, f in candidates]
    with _timer(item_id, "choose_frames"):
        picks = tasks.choose_frames(analysis, thumbs, count=count)
    frames = []
    for k, p in enumerate(sorted(picks, key=lambda x: candidates[x["index"]][0])):
        t, path = candidates[p["index"]]
        rel = f"frames/v{video_id}_{k}.jpg"
        shutil.copyfile(path, settings.media_dir / rel)
        frames.append({"start_s": t, "path": rel, "caption": p.get("caption")})
    return frames


def _audio_windows(usable: float):
    # 16 kHz mono WAV stays below 25 MB per upload. Do not lose the tail of long videos.
    for start in range(0, math.ceil(usable), 720):
        yield start, min(usable - start, 720)


def _transcribe_windows(item_id, windows, spoken) -> str:
    chunks = []
    for audio in windows:
        try:
            wav = audio.result()
            if wav:
                with _timer(item_id, "transcribe"):
                    text = tasks.transcribe(wav, spoken)
                    if isinstance(text, str) and text.strip():
                        chunks.append(text.strip())
        except Exception as exc:
            log.warning("Speech window unavailable for item %s (%s)", item_id, type(exc).__name__)
    return "\n".join(chunks)


def _analyze_file(item_id: int, video_id: int, src: Path, meta: dict):
    """Returns (analysis, transcript job to run later or None, frames, classification or None).

    Work that does not depend on the video model runs beside it (scene detection, audio
    extraction); after the model answers, transcription, frame picking and classification
    run at the same time. Long videos analyze their parts in parallel."""
    work = job_dir(item_id)
    with _timer(item_id, "probe"):
        duration = media.probe_duration(src) or float(meta.get("duration") or 0)
    usable = min(duration, settings.max_video_seconds) if duration else settings.max_video_seconds
    meta = {**meta, "duration": round(duration, 1) if duration else meta.get("duration")}
    with tx() as c:
        c.execute("UPDATE videos SET duration=COALESCE(duration, ?) WHERE id=?", (duration, video_id))

    chunk = settings.chunk_seconds
    starts = [0.0] if usable <= chunk * 1.5 else [float(s) for s in range(0, int(usable), chunk)]
    with ThreadPoolExecutor(max_workers=8) as pool:
        if len(starts) > 1:  # long video: the thumbnail picker needs scene changes, start now
            scene_f = _submit(pool, _timed, item_id, "scene_detect", media.scene_times, src, length=usable)
        else:  # short video: only needed if the model named < 3 moments; don't compete with compress
            scene_f = _Lazy(lambda: _timed(item_id, "scene_detect", media.scene_times, src, length=usable))
        audio_jobs = []
        if settings.enable_transcribe:
            for start, length in _audio_windows(usable):
                audio_jobs.append(_submit(pool, _timed, item_id, "extract_audio", media.extract_audio, src,
                                          work / f"audio_{start}.wav", length=length, start=start))

        # 1. long videos were split (gateway timeout): compress each part, analyze - parts in parallel

        # One-part videos are filed in the same model call (saves a round trip); the user's own
        # filing is never overridden.
        filing = library.classification_inputs() if len(starts) == 1 and not library.user_curated(item_id) else None

        def part(i: int, start: float) -> dict:
            length = None if len(starts) == 1 else min(chunk, usable - start)
            with _timer(item_id, "compress"):
                small = media.compress(src, work / f"part{i}.mp4", start=start,
                                       length=length or (usable if duration > usable else None))
            with _timer(item_id, "analyze_video"):
                a = tasks.analyze_video(small, meta, None, clip_start=start, clip_len=length, filing=filing)
            return _shift(a, start, length or usable)

        with ThreadPoolExecutor(max_workers=settings.parallel_parts) as parts_pool:
            futures = [_submit(parts_pool, part, i, start) for i, start in enumerate(starts)]
            parts = [future.result() for future in futures]
        with _timer(item_id, "merge"):
            analysis = _merge(parts)
        filed = analysis.pop("assign", None)  # per-user: never stored with the shared analysis
        analysis.pop("custom_answer", None)

        # 2. transcript (optional, fail-soft): makes search and Q&A better.
        # Use a detected language when available.
        # No speech detected -> skip (music-only clips).
        spoken = analysis.get("spoken_language") or tasks.language_code(meta.get("language"))

        def transcript_job() -> str:
            return _transcribe_windows(item_id, audio_jobs, spoken)

        # The transcript only improves search and Q&A, so it does not hold up the card:
        # the caller runs it after the item is marked done (see _finish_transcript).
        late = transcript_job if audio_jobs and (spoken or settings.mock_ai or settings.video_input == "frames") else None
        # 3. frames: candidates from model hints + scene changes, then the model picks the best 3
        frames_f = _submit(pool, _pick_frames, item_id, video_id, src, analysis, usable, scene_f,
                           one_part=len(starts) == 1)
        # 4. classification needs only the analysis, so it does not wait for frames or transcript
        if filed:
            cls_f = None
        elif filing is not None or len(starts) > 1:
            cls_f = _submit(pool, _timed, item_id, "classify", _classify_analysis, item_id, analysis)
        else:
            cls_f = None  # one part, user-curated: keep the user's filing

        frames = frames_f.result()
        classification = {"assign": filed} if filed else None
        if cls_f is not None:
            try:
                classification = cls_f.result()
            except Exception as e:  # noqa: BLE001 - filed again below from the saved card
                log.warning("classify failed for item %s: %s", item_id, e)
                classification = "retry"
    return analysis, late, frames, classification


# Transcripts finish after the card is shown; two at a time, outside the single job worker.
_late_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="transcript")
LATE: dict[int, object] = {}   # item_id -> Future of its transcript job (benchmarks wait on it)


def _finish_transcript(item_id: int, video_id: int, job) -> None:
    try:
        t0 = time.perf_counter()
        transcript = job()
        if transcript:
            with tx() as c:
                c.execute("UPDATE videos SET transcript=? WHERE id=?", (transcript, video_id))
                items = c.execute("SELECT id, user_id FROM items WHERE video_id=?", (video_id,)).fetchall()
            for item in items:
                library.index_item(item["id"], owner=item["user_id"])
        TIMINGS.setdefault(item_id, {})["transcript_after_done"] = round(time.perf_counter() - t0, 2)
    except Exception:  # noqa: BLE001
        log.exception("late transcript failed for item %s", item_id)
    finally:
        remove_dir(job_dir(item_id))


def _warm_recap(item_id: int) -> None:
    try:
        library.recap(item_id, tasks.recap)
    except Exception as e:  # noqa: BLE001 - made again when the user opens the card
        log.warning("recap failed for item %s: %s", item_id, e)


def _finished(item_id: int, it: dict, status: str) -> None:
    """Mark the item finished. A video saved on its own gets its recap (takeaway + questions)
    right away, so it is ready when the user looks; imported videos analyzed in bulk get theirs
    when they are opened, which saves a model call per video nobody looks at. With MOCK_AI there is
    no wait to hide, so it is made when asked for (no background work left running)."""
    _set(item_id, status=status)
    if status == "done" and settings.auto_routes and not settings.mock_ai and not it.get("import_meta"):
        from .. import journeys
        try:
            journeys.schedule(item_id)
        except Exception as exc:
            log.warning("Deferred route preparation for %s (%s)", item_id, type(exc).__name__)
    if not it.get("import_meta") and not settings.mock_ai:
        _late_pool.submit(contextvars.copy_context().run, _warm_recap, item_id)


def _classify(item_id: int) -> None:
    if library.user_curated(item_id):  # the user filed it by hand: keep their choice
        return
    card = library.get_card(item_id, include_transcript=False)
    cols, corr = library.classification_inputs()
    result = tasks.classify(library.compact_card(card), cols, corr)
    library.apply_classification(item_id, result)


def process_item(item_id: int) -> None:
    with tx() as c:
        it = c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone()
    if not it:
        return
    it = dict(it)
    token = library.set_user(it["user_id"])  # library calls below act for this item's owner
    try:
        if it.get("source_share_id") and it["video_id"]:  # copied from a shared collection: already analyzed
            library.index_item(item_id)
            _classify(item_id)
            _set(item_id, status="done")
            return
        _process(item_id, it)
    finally:
        library.reset_user(token)


def _personal_answer(analysis, transcript, instruction):
    """Personalization is optional. A gateway timeout must not strand a usable video."""
    if not instruction:
        return None
    try:
        return tasks.apply_instruction(analysis, transcript, instruction)
    except Exception as exc:
        log.warning("personal answer unavailable (%s)", type(exc).__name__)
        return None


def _process(item_id: int, it: dict) -> None:
    instruction = (it["instruction"] or "").strip() or None
    work = job_dir(item_id)
    work.mkdir(parents=True, exist_ok=True)
    handed_off = False
    try:
        _set(item_id, status="fetching", error=None)
        local = upload_path(item_id)
        if local:  # user shared a video file
            name = (it["input_url"] or "file:video").removeprefix("file:").rsplit(".", 1)[0]
            meta = {"url_key": fetch.file_key(local), "platform": "upload",
                    "title": name.replace("_", " ").replace("-", " ").strip(), "source_url": None}
        else:
            with _timer(item_id, "metadata"):
                meta = fetch.fetch_metadata(it["input_url"])
        video_id, cached = _upsert_video(meta)
        _set(item_id, video_id=video_id)

        if cached:  # someone already processed this video: reuse, only answer this user's instruction
            custom = None
            if instruction:
                with tx() as c:
                    tr = c.execute("SELECT transcript FROM videos WHERE id=?", (video_id,)).fetchone()["transcript"]
                custom = _personal_answer(cached, tr or "", instruction)
            _set(item_id, custom_answer=custom)
            library.index_item(item_id)
            _classify(item_id)
            _finished(item_id, it, "done")
            return

        if meta.get("_title_only"):
            # An oEmbed title is not a transcript. Do not ask the model to guess the content.
            analysis = tasks.normalize_analysis({"title": meta["title"], "title_only": True})
            library.save_video_analysis(video_id, analysis, "", "caption", [])
            _set(item_id, status="partial", custom_answer=None,
                 error="YouTube provided only a title and link. Upload a file for video analysis.")
            library.index_item(item_id)
            return

        src = local
        if not src:
            try:
                with _timer(item_id, "download"):
                    src = fetch.download(meta["source_url"], work, "video", meta.get("duration"),
                                         info=meta.get("_info"), route=meta.get("_route"))
            except fetch.FetchError as e:
                log.warning("download failed for item %s: %s - falling back to caption", item_id, e)
                _set(item_id, status="analyzing")
                analysis = tasks.analyze_caption(meta, None)
                analysis["entries"] = normalize_entries(analysis.get("entries"), caption=True)
                analysis["key_moments"] = []
                for rows in (analysis["key_points"], analysis["entities"], analysis["type_fields"].get("moves")):
                    for row in rows or []:
                        if isinstance(row, dict):
                            row["t"] = None
                            row.pop("start_s", None)
                analysis.pop("custom_answer", None)
                library.save_video_analysis(video_id, analysis, "", "caption", [])
                _set(item_id, custom_answer=_personal_answer(analysis, "", instruction),
                     error="Video could not be downloaded; card built from the caption only.")
                library.index_item(item_id)
                _classify(item_id)
                _finished(item_id, it, "partial")
                return

        _set(item_id, status="analyzing")
        analysis, late, frames, classification = _analyze_file(item_id, video_id, src, meta)
        with _timer(item_id, "save"):
            library.save_video_analysis(video_id, analysis, "", "full", frames)
            _set(item_id, custom_answer=_personal_answer(analysis, "", instruction))
            if classification == "retry":
                _classify(item_id)
            elif classification is not None and not library.user_curated(item_id):
                library.apply_classification(item_id, classification)
            library.index_item(item_id)
        _finished(item_id, it, "done")
        if late:  # the job folder (audio) now belongs to the transcript job, which deletes it
            LATE[item_id] = _late_pool.submit(contextvars.copy_context().run, _finish_transcript,
                                              item_id, video_id, late)
            handed_off = True
    except fetch.FetchError as e:
        _set(item_id, status="failed", error=str(e))
    except Exception as e:  # noqa: BLE001 - surface any failure on the card, keep the worker alive
        log.exception("item %s failed", item_id)
        _set(item_id, status="failed", error=f"{type(e).__name__}: {e}"[:500])
    finally:
        if not handed_off:
            remove_dir(work)  # the video file never outlives the job
