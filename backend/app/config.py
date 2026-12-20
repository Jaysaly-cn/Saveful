"""Settings read from environment variables (and backend/.env if present)."""
import os
from pathlib import Path

from dotenv import load_dotenv

from .model_config import Models, ModelStore

BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env")


def _env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


class Settings:
    def __init__(self):
        try:
            defaults = Models(
                mock_ai=_env("MOCK_AI") == "1" or (_env("MOCK_AI") == "" and not _env("LLM_TOKEN")),
                gateway_base_url=_env("GATEWAY_BASE_URL"), llm_token=_env("LLM_TOKEN"),
                chat_model=_env("CHAT_MODEL"), video_model=_env("VIDEO_MODEL"),
                video_input=_env("VIDEO_INPUT", "frames"),
                video_base_url=_env("VIDEO_BASE_URL"), video_token=_env("VIDEO_TOKEN"),
                enable_transcribe=_env("ENABLE_TRANSCRIBE", "0") == "1",
                transcribe_model=_env("TRANSCRIBE_MODEL"), transcribe_language=_env("TRANSCRIBE_LANGUAGE"),
                output_language=_env("OUTPUT_LANGUAGE", "English"),
                auto_routes=_env("SAVEFUL_AUTO_ROUTES", "0") == "1",
            )
        except ValueError:
            raise RuntimeError("Check the model configuration in the backend environment.") from None
        self.models = ModelStore(self.data_dir, defaults)

    def __getattr__(self, name):
        if name in Models.model_fields:
            return getattr(self.models.active, name)
        raise AttributeError(name)

    max_video_seconds = int(_env("MAX_VIDEO_SECONDS", "1200"))
    chunk_seconds = int(_env("CHUNK_SECONDS", "180"))
    # Card pictures. "moments": at the video model's key moments (no extra call). "model": a chat
    # model picks from thumbnails (+6-10 s). "auto": moments for one-part videos, model for long ones.
    frame_picker = _env("FRAME_PICKER", "auto")
    parallel_parts = int(_env("PARALLEL_PARTS", "3"))   # long videos: parts sent to the video model at once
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
