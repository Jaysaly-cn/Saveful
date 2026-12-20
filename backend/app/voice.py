"""Short audio files are transcribed into editable questions, never saved as videos."""
import subprocess
import tempfile
import wave
from pathlib import Path

from .ai import tasks
from .config import settings
from .pipeline.media import FFMPEG

MAX_BYTES = 12 * 1024 * 1024
MAX_SECONDS = 90


class VoiceError(ValueError):
    pass


def _format(data):
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return "wav"
    if data[:3] == b"ID3" or (len(data) >= 2 and data[0] == 255 and data[1] & 224 == 224):
        return "mp3"
    if data[4:8] == b"ftyp":
        return "mov"
    if data[:4] == b"OggS":
        return "ogg"
    if data[:4] == b"\x1aE\xdf\xa3":
        return "matroska"
    raise VoiceError("Use an MP3, WAV, M4A, Ogg or WebM recording.")


def transcribe(data: bytes, language: str):
    if language not in ("en", "zh"):
        raise VoiceError("Choose English or Chinese.")
    if len(data) > MAX_BYTES:
        raise VoiceError("Choose a recording up to 12 MB.")
    fmt = _format(data)
    with tempfile.TemporaryDirectory(prefix="voice_", dir=settings.tmp_dir) as folder:
        original, audio = Path(folder) / "voice", Path(folder) / "question.wav"
        original.write_bytes(data)
        try:
            result = subprocess.run([FFMPEG, "-nostdin", "-v", "error", "-protocol_whitelist", "file",
                                     "-f", fmt, "-i", str(original), "-vn", "-sn", "-t", str(MAX_SECONDS + 1),
                                     "-ac", "1", "-ar", "16000", "-map_metadata", "-1", "-c:a", "pcm_s16le",
                                     str(audio)], capture_output=True, timeout=20)
            if result.returncode:
                raise VoiceError("Could not read this recording. Try another audio file.")
            with wave.open(str(audio), "rb") as stream:
                seconds = stream.getnframes() / stream.getframerate()
        except (OSError, subprocess.TimeoutExpired, wave.Error, EOFError) as exc:
            raise VoiceError("Could not open this recording.") from exc
        if not 0.2 <= seconds <= MAX_SECONDS:
            raise VoiceError("Choose a recording between 0.2 and 90 seconds.")
        if settings.mock_ai:
            raise VoiceError("Audio transcription needs a live AI connection. Type your question instead.")
        text = tasks.transcribe(audio, language)
    if not isinstance(text, str) or not text.strip():
        raise VoiceError("No speech was detected. Try another recording.")
    return text.strip()
