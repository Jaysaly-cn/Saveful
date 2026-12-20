"""Settings read from environment variables (and backend/.env if present)."""
import os
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env")


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


class Settings:
    llm_token = _env("LLM_TOKEN")
    gateway_base_url = _env("GATEWAY_BASE_URL").rstrip("/")
    chat_model = _env("CHAT_MODEL")
    video_model = _env("VIDEO_MODEL") or chat_model
    video_input = _env("VIDEO_INPUT", "frames")
    transcribe_model = _env("TRANSCRIBE_MODEL")

    # Mock when explicitly asked, or when no token is configured.
    mock_ai = _env("MOCK_AI") == "1" or (_env("MOCK_AI") == "" and not _env("LLM_TOKEN"))

    auto_routes = _env("SAVEFUL_AUTO_ROUTES", "1") == "1"

    output_language = _env("OUTPUT_LANGUAGE", "English")
    max_video_seconds = int(_env("MAX_VIDEO_SECONDS", "1200"))
    chunk_seconds = int(_env("CHUNK_SECONDS", "180"))
    # Card pictures. "moments": at the video model's key moments (no extra call). "model": a chat
    # model picks from thumbnails (+6-10 s). "auto": moments for one-part videos, model for long ones.
    frame_picker = _env("FRAME_PICKER", "auto")
    parallel_parts = int(_env("PARALLEL_PARTS", "3"))   # long videos: parts sent to the video model at once
    enable_transcribe = _env("ENABLE_TRANSCRIBE", "1") == "1"
    app_key = _env("APP_KEY")

    # How yt-dlp reaches video sites. "auto" (default): try a direct connection first, fall back
    # to the system proxy (HTTPS_PROXY) if the site refuses, and remember what worked per platform.
    # "direct": never use a proxy. "system": always the system proxy. Anything else: that proxy URL.
    download_proxy = _env("DOWNLOAD_PROXY", "auto").lower() or "auto"

    data_dir = Path(_env("DATA_DIR") or BACKEND_DIR / "data")   # DATA_DIR: e.g. a separate folder for benchmarks
    db_path = data_dir / "app.db"
    media_dir = data_dir / "media"      # kept: frames only
    tmp_dir = data_dir / "tmp"          # deleted after each job


settings = Settings()
for d in (settings.data_dir, settings.media_dir / "frames", settings.tmp_dir):
    d.mkdir(parents=True, exist_ok=True)
