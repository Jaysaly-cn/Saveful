"""Server-side adapter for a user-configured Chat Completions endpoint."""
import base64
import os
import tempfile
from pathlib import Path

from openai import OpenAI

from ..config import settings
from ..pipeline import media


def _client() -> OpenAI:
    if not settings.gateway_base_url or not settings.llm_token:
        raise RuntimeError("Set GATEWAY_BASE_URL and LLM_TOKEN or enable MOCK_AI.")
    return OpenAI(base_url=settings.gateway_base_url, api_key=settings.llm_token,
                  timeout=180.0, max_retries=1)


def _complete(messages: list[dict], model: str, limit: int, timeout: float) -> str:
    if not model:
        raise RuntimeError("Configure a model for this operation in backend/.env.")
    response = _client().chat.completions.create(
        model=model, messages=messages, max_tokens=limit, timeout=timeout, stream=False)
    return response.choices[0].message.content or ""


def chat(messages: list[dict], max_tokens: int = 2000, *, timeout: float | None = None) -> str:
    return _complete(messages, settings.chat_model, max_tokens, timeout or 180.0)


def image_part(path: Path) -> dict:
    data = base64.b64encode(Path(path).read_bytes()).decode("ascii")
    return {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{data}"}}


def _frames(video: Path) -> list[dict]:
    duration = media.probe_duration(video)
    if not duration or duration <= 0:
        raise ValueError("Cannot sample a clip without a duration.")
    count = min(12, max(1, int(duration + 0.5)))
    parts = []
    with tempfile.TemporaryDirectory(dir=settings.tmp_dir) as tmp:
        for index in range(count):
            t = duration * (index + 0.5) / count
            frame = media.frame_at(video, t, Path(tmp) / f"{index}.jpg", width=640)
            if frame:
                parts.extend([{"type": "text", "text": f"Clip time {t:.2f} seconds"}, image_part(frame)])
    if not parts:
        raise ValueError("No readable video frames.")
    return parts


def analyze_video(video_path: Path, prompt: str) -> str:
    if settings.video_input == "frames":
        prompt += ("\nOnly sampled images follow. Use the supplied clip times. Do not infer speech, "
                   "events between samples or unreadable text. Omit unsupported details.")
        parts = _frames(video_path)
    elif settings.video_input == "video_url":
        data = base64.b64encode(video_path.read_bytes()).decode("ascii")
        parts = [{"type": "video_url", "video_url": {"url": f"data:video/mp4;base64,{data}"}}]
    else:
        raise ValueError("VIDEO_INPUT must be frames or video_url.")
    content = [{"type": "text", "text": prompt}, *parts]
    return _complete([{"role": "user", "content": content}], settings.video_model, 6000, 300)


def transcribe(audio_path: Path, language: str | None = None) -> str:
    if not settings.transcribe_model:
        raise RuntimeError("Set TRANSCRIBE_MODEL to enable speech recognition.")
    lang = language or os.environ.get("TRANSCRIBE_LANGUAGE", "").strip()
    with audio_path.open("rb") as stream:
        result = _client().audio.transcriptions.create(
            model=settings.transcribe_model, file=stream, **({"language": lang} if lang else {}))
    return result.text
