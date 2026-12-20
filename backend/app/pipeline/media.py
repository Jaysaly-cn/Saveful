"""ffmpeg helpers. Uses the ffmpeg binary bundled with imageio-ffmpeg, so nothing needs a system install."""
import os
import re
import shutil
import subprocess
from pathlib import Path

import imageio_ffmpeg

FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()


def _ffmpeg_dir() -> str:
    """A folder holding the bundled ffmpeg under the standard name ffmpeg(.exe).

    yt-dlp does not find imageio-ffmpeg's binary (named like ffmpeg-win-x86_64-v9.0.2.exe)
    for some features, such as downloading part of a video.
    """
    from ..config import settings

    name = "ffmpeg.exe" if os.name == "nt" else "ffmpeg"
    d = settings.data_dir / "bin"
    d.mkdir(parents=True, exist_ok=True)
    dst = d / name
    src = Path(FFMPEG)
    if not dst.exists() or dst.stat().st_size != src.stat().st_size:
        dst.unlink(missing_ok=True)
        try:
            os.link(src, dst)
        except OSError:
            shutil.copy2(src, dst)
    return str(d)


FFMPEG_DIR = _ffmpeg_dir()
# yt-dlp checks some features (partial downloads) against PATH only, ignoring ffmpeg_location.
if FFMPEG_DIR not in os.environ.get("PATH", "").split(os.pathsep):
    os.environ["PATH"] = FFMPEG_DIR + os.pathsep + os.environ.get("PATH", "")


def _run(args: list[str], timeout: int = 600) -> subprocess.CompletedProcess:
    return subprocess.run([FFMPEG, "-hide_banner", *args], capture_output=True, text=True,
                          encoding="utf-8", errors="replace", timeout=timeout)


def probe_duration(path: Path) -> float | None:
    out = _run(["-i", str(path)]).stderr
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", out)
    if not m:
        return None
    h, mnt, s = m.groups()
    return int(h) * 3600 + int(mnt) * 60 + float(s)


def has_audio(path: Path) -> bool:
    return "Audio:" in _run(["-i", str(path)]).stderr


def compress(src: Path, dst: Path, start: float = 0.0, length: float | None = None, height: int = 480,
             fps: int = 2) -> Path:
    """Re-encode to a small MP4 (<=480p, low bitrate, `fps` frames a second) for upload. Optionally cut a part.

    The video model samples about 1 frame a second, so 2 fps loses nothing it would read,
    while the file (upload time) and the encode shrink several times."""
    args = ["-y"]
    if start:
        args += ["-ss", f"{start:.2f}"]
    args += ["-i", str(src)]
    if length:
        args += ["-t", f"{length:.2f}"]
    args += ["-vf", f"fps={fps},scale=-2:'min({height},ih)'", "-c:v", "libx264", "-preset", "veryfast",
             "-crf", "30", "-g", str(fps * 10), "-c:a", "aac", "-b:a", "48k", "-ac", "1",
             "-movflags", "+faststart", str(dst)]
    r = _run(args, timeout=1200)
    if r.returncode != 0 or not dst.exists():
        raise RuntimeError("ffmpeg compress failed: " + r.stderr[-500:])
    return dst


def extract_audio(src: Path, dst: Path, length: float | None = None, *, start: float = 0) -> Path | None:
    """16 kHz mono WAV for speech-to-text. Returns None if the video has no audio.
    Keep length <= ~12 min: Whisper-style APIs usually cap uploads around 25 MB (32 KB/s here)."""
    if not has_audio(src):
        return None
    args = ["-y"] + (["-ss", f"{start:.2f}"] if start else [])
    args += ["-i", str(src)] + (["-t", f"{length:.2f}"] if length else [])
    r = _run(args + ["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", str(dst)])
    return dst if r.returncode == 0 and dst.exists() else None


def scene_times(src: Path, threshold: float = 0.3, limit: int = 40, length: float | None = None) -> list[float]:
    """Timestamps (seconds) where the picture changes a lot."""
    args = ["-i", str(src)] + (["-t", f"{length:.2f}"] if length else [])
    # Scene scores on small frames, 4 a second: the same cuts, a fraction of the decoding work.
    r = _run(args + ["-vf", f"fps=4,scale=160:-2,select='gt(scene,{threshold})',showinfo", "-an", "-f", "null", "-"])
    times = [float(t) for t in re.findall(r"pts_time:(\d+(?:\.\d+)?)", r.stderr)]
    return times[:limit]


# Frames keep the video's exact shape: non-square pixels (some phone and TV encodes) are first
# stretched to their display width, then the frame is scaled down (never up) to at most `width`
# px wide with the height following, so the picture is never cropped or squashed.
_SQUARE = "scale='trunc(iw*sar/2)*2':ih,setsar=1"


def frame_at(src: Path, seconds: float, dst: Path, width: int = 720, thumb: Path | None = None,
             thumb_width: int = 320) -> Path | None:
    """Save the frame at `seconds` as a JPEG in the video's own proportions (at most `width` wide);
    with `thumb`, also a small copy (for the model to look at)."""
    args = ["-y", "-ss", f"{max(seconds, 0):.2f}", "-i", str(src)]
    if thumb is None:
        args += ["-frames:v", "1", "-vf", f"{_SQUARE},scale='min({width},iw)':-1", "-q:v", "3", str(dst)]
    else:
        args += ["-filter_complex", f"[0:v]{_SQUARE},scale='min({width},iw)':-1,split[a][b];[b]scale={thumb_width}:-1[c]",
                 "-map", "[a]", "-frames:v", "1", "-q:v", "3", str(dst),
                 "-map", "[c]", "-frames:v", "1", "-q:v", "5", str(thumb)]
    r = _run(args)
    ok = r.returncode == 0 and dst.exists() and (thumb is None or thumb.exists())
    return dst if ok else None


def jpeg_size(path: Path) -> tuple[int, int] | None:
    """(width, height) of a JPEG, read from its header (no image library needed)."""
    import struct
    try:
        with open(path, "rb") as f:
            if f.read(2) != b"\xff\xd8":
                return None
            while True:
                b = f.read(1)
                while b and b != b"\xff":
                    b = f.read(1)
                marker = f.read(1)
                while marker == b"\xff":
                    marker = f.read(1)
                if not marker:
                    return None
                m = marker[0]
                if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7:
                    continue
                (seg_len,) = struct.unpack(">H", f.read(2))
                if m in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                    _, h, w = struct.unpack(">BHH", f.read(5))
                    return w, h
                f.seek(seg_len - 2, 1)
    except (OSError, struct.error):
        return None


def candidate_times(duration: float, scene: list[float], hinted: list[float], max_count: int = 8) -> list[float]:
    """Merge model-hinted moments, scene changes and evenly spaced fallbacks; drop near-duplicates."""
    duration = max(duration or 0, 1.0)
    pool = [t for t in hinted if 0 <= t < duration] + scene
    pool += [duration * f for f in (0.1, 0.3, 0.5, 0.7, 0.9)]
    picked: list[float] = []
    min_gap = max(1.0, duration / (max_count * 2))
    for t in pool:
        t = min(max(t, 0.0), max(duration - 0.2, 0.0))
        if all(abs(t - p) >= min_gap for p in picked):
            picked.append(t)
        if len(picked) >= max_count:
            break
    return sorted(picked)
