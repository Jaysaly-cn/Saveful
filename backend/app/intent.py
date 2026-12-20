"""Stateless routing for one save. Model output is never used as evidence."""
import logging
import math
import re
from typing import Literal

from .ai import tasks
from .config import settings
from .search import Query

Purpose = Literal["frames", "objects", "settings", "guide", "compare", "moments", "replay", "frame"]

log = logging.getLogger(__name__)
_SETTING = re.compile(
    r"(?:tone|color|colour|palette|色调|色彩|调色板|颜色|ISO|感光度|白平衡|white balance|wb)\s*[:=]?\s*[-−+]?\d"
    r"|\b1\s*/\s*[1-9]\d{0,5}\b|\bf\s*/?\s*\d+(?:\.\d+)?\b", re.I)


def _evidence(card, instruction, options):
    """Keep the original p/f indices even when filtering or shortening a long video."""
    duration = card["video"].get("duration")

    def timed(row):
        s = row.get("start_s")
        return (row.get("t") and isinstance(s, (int, float)) and math.isfinite(s)
                and 0 <= s and (duration is None or s < duration))

    frames, points, entries = {}, {}, {}
    seen = set()
    for i, f in enumerate(card["frames"]):
        if f.get("url") and f["url"] not in seen and timed(f):
            frames[f"f{i}"] = f.get("reading") or f.get("caption") or "Frame"
            seen.add(f["url"])
    for i, p in enumerate(card["key_points"]):
        if p.get("text") and timed(p):
            points[f"p{i}"] = p["text"]
    for e in card["entries"]:
        if e["source"] == "video" and timed(e):
            entries["entry:" + e["id"]] = " · ".join(filter(None, (
                e["name"], e["fields"].get("original_name"), e["description"])))

    available = frames | points | entries
    support = {
        "frame": set(frames),
        "frames": set(frames) if len(frames) >= 2 else set(),
        "objects": set(frames) | set(points),
        "settings": {k for k, text in (frames | points).items() if _SETTING.search(text)},
        "guide": {f"p{s['point_index']}" for s in (card.get("guide") or {}).get("steps", [])},
        "moments": set(available),
        "compare": set(entries),
        "replay": set(available) if card["open_url"] else set(),
    }
    # Device tools may have stricter filters (e.g. unambiguous numeric groups).
    # The model can only narrow the options the device offers, never enable a tool.
    allowed = {k: support[k].intersection(available) for k in options if support[k]}
    proof_ids = set().union(*allowed.values())
    labels = {k: v[:160] for k, v in available.items() if k in proof_ids}
    if len(labels) > 100:
        query = Query(instruction)
        keep = sorted(labels, key=lambda k: (
            k not in support["settings"] and k not in frames,
            -query.passage_score(labels[k])))[:100]
        labels = {k: labels[k] for k in keep}
    return allowed, labels


def suggest(card: dict, instruction: str, options: list[Purpose]) -> dict:
    version = card["source_version"]
    fallback = {"source_version": version, "ranked": [], "excluded": [], "mode": "fallback"}
    if (not instruction or settings.mock_ai or card["status"] != "done" or card["depth"] != "full"
            or card["title_only"]):
        return fallback
    allowed, labels = _evidence(card, instruction, options)
    if not labels:
        return fallback
    try:
        result = tasks.choose_purpose(instruction, list(allowed), labels)
    except Exception as exc:
        # Gateway errors may contain the request or model text. Neither is a log field.
        log.warning("Purpose suggestion unavailable (%s)", type(exc).__name__)
        return fallback
    if not isinstance(result, dict):
        return fallback
    ranked, excluded = result.get("ranked"), result.get("excluded", [])
    if not isinstance(ranked, list) or not isinstance(excluded, list) or len(ranked) > 2:
        return fallback
    choices = ranked + excluded
    if (not choices or any(not isinstance(k, str) or k not in allowed for k in choices)
            or len(set(choices)) != len(choices)):
        return fallback
    response = {"source_version": version, "ranked": ranked, "excluded": excluded, "mode": "ai"}
    proof = result.get("proof")
    if proof is not None:
        if not isinstance(proof, str) or proof not in labels or not ranked or proof not in allowed[ranked[0]]:
            return fallback
        response["proof"] = proof
    return response
