"""Helpers for model output: pull JSON out of free text, parse MM:SS timestamps."""
import json
import re


def extract_json(text: str):
    """Return the first JSON object/array found in text. Raises ValueError if none parses."""
    if text is None:
        raise ValueError("empty model output")
    s = text.strip()
    s = re.sub(r"^```(?:json)?\s*|\s*```$", "", s, flags=re.IGNORECASE | re.MULTILINE).strip()
    try:
        return json.loads(s)
    except ValueError:
        pass
    for open_ch, close_ch in (("{", "}"), ("[", "]")):
        start, end = s.find(open_ch), s.rfind(close_ch)
        if start != -1 and end > start:
            try:
                return json.loads(s[start:end + 1])
            except ValueError:
                continue
    raise ValueError("no JSON found in model output: " + s[:200])


def to_seconds(t) -> float | None:
    """'01:23' -> 83.0, '1:02:03' -> 3723.0, 83 -> 83.0, None/garbage -> None."""
    if t is None:
        return None
    if isinstance(t, (int, float)):
        return float(t) if t >= 0 else None
    m = re.fullmatch(r"\s*(?:(\d+):)?(\d{1,3}):(\d{1,2}(?:\.\d+)?)\s*", str(t))
    if not m:
        try:
            v = float(str(t).strip().rstrip("s"))
            return v if v >= 0 else None
        except ValueError:
            return None
    h, mnt, sec = m.groups()
    return int(h or 0) * 3600 + int(mnt) * 60 + float(sec)


def fmt_ts(seconds: float | None) -> str | None:
    if seconds is None:
        return None
    s = int(round(seconds))
    h, rem = divmod(s, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"
