"""Server-side adapter for a user-configured Chat Completions endpoint."""
import base64
import subprocess
from contextlib import contextmanager
import tempfile
from pathlib import Path

from openai import OpenAI, APIStatusError, DefaultHttpxClient

from ..config import settings
from ..pipeline import media


def _client(video: bool = False) -> OpenAI:
    separate = video and settings.video_base_url
    url = settings.video_base_url if separate else settings.gateway_base_url
    key = settings.video_token if separate else settings.llm_token
    if not url or not key:
        raise RuntimeError("Add a service URL and API key in Settings → AI models.")
    return OpenAI(base_url=url, api_key=key, timeout=180.0, max_retries=1,
                  http_client=DefaultHttpxClient(follow_redirects=False))


@contextmanager
def _service(video: bool = False):
    # Provider errors sometimes echo request headers. Never record their response on a card.
    try:
        with _client(video) as client:
            yield client
    except APIStatusError as exc:
        raise RuntimeError(f"Model service returned HTTP {exc.status_code}. Check the key, URL and model name.") from None
    except Exception:
        raise RuntimeError("Cannot reach the model or read its response. Check Settings → AI models.") from None


def _complete(messages: list[dict], model: str, limit: int, timeout: float, *, video=False) -> str:
    if not model:
        raise RuntimeError("Choose a model in Settings → AI models.")
    with _service(video) as client:
        response = client.chat.completions.create(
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


def analyze_video(video_path: Path, prompt: str, *, limit=6000, timeout=300) -> str:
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
    return _complete([{"role": "user", "content": content}],
                     settings.video_model or settings.chat_model, limit, timeout, video=True)


def transcribe(audio_path: Path, language: str | None = None) -> str:
    if not settings.transcribe_model:
        raise RuntimeError("Choose a transcription model in Settings → AI models.")
    lang = language or settings.transcribe_language
    with audio_path.open("rb") as stream, _service() as client:
        result = client.audio.transcriptions.create(
            model=settings.transcribe_model, file=stream, **({"language": lang} if lang else {}))
    return result.text


def probe() -> None:
    """Two small inference calls with generated input only."""
    with tempfile.TemporaryDirectory(dir=settings.tmp_dir) as tmp:
        clip = Path(tmp) / "test.mp4"
        subprocess.run([media.FFMPEG, "-v", "error", "-f", "lavfi", "-i",
                        "color=blue:s=256x256:d=1:r=2", "-c:v", "libx264", str(clip)],
                       capture_output=True, timeout=10, check=True)
        try:
            if not chat([{"role": "user", "content": "Reply with OK."}], 32, timeout=15).strip():
                raise RuntimeError("Empty response.")
        except RuntimeError as exc:
            raise RuntimeError(f"Chat model: {exc}") from None
        try:
            if not analyze_video(clip, "Name the color in one word.", limit=32, timeout=20).strip():
                raise RuntimeError("Empty response.")
        except RuntimeError as exc:
            raise RuntimeError(f"Video model: {exc}") from None
