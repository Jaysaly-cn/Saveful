"""Local server-wide model preferences. Never serialize credentials to a client."""
import json
import os
import tempfile
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from threading import Lock
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator


def endpoint(value: str) -> str:
    if not value:
        return ""
    url = urlsplit(value)
    if (not url.hostname or url.username is not None or url.password is not None
            or url.query or url.fragment or "\\" in value or "?" in value or "#" in value
            or any(c.isspace() or not c.isprintable() for c in value)
            or not (url.scheme == "https" or (url.scheme == "http" and
                    url.hostname in {"localhost", "127.0.0.1", "::1"})) or url.port == 0):
        raise ValueError("Invalid API base URL")
    return value.rstrip("/")


class Models(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, str_strip_whitespace=True, strict=True)
    mock_ai: bool = True
    gateway_base_url: str = Field(default="", max_length=500)
    llm_token: str = Field(default="", max_length=4096, repr=False)
    chat_model: str = Field(default="", max_length=200)
    video_model: str = Field(default="", max_length=200)
    video_base_url: str = Field(default="", max_length=500)
    video_token: str = Field(default="", max_length=4096, repr=False)
    video_input: Literal["frames", "video_url"] = "frames"
    enable_transcribe: bool = False
    transcribe_model: str = Field(default="", max_length=200)
    transcribe_language: str = Field(default="", max_length=32)
    output_language: str = Field(default="English", min_length=1, max_length=64)
    auto_routes: bool = False

    @field_validator("gateway_base_url", "video_base_url")
    @classmethod
    def valid_url(cls, value: str) -> str:
        return endpoint(value)

    @field_validator("llm_token", "video_token")
    @classmethod
    def valid_key(cls, value: str) -> str:
        if value and (not value.isascii() or not value.isprintable() or " " in value):
            raise ValueError("Invalid key")
        return value

    def public(self) -> dict:
        return dict(self.model_dump(exclude={"llm_token", "video_token"}),
                    has_key=bool(self.llm_token), has_video_key=bool(self.video_token))

    def check(self) -> None:
        if not self.mock_ai:
            if not self.gateway_base_url or not self.chat_model or not self.llm_token:
                raise ValueError("Enter a base URL, an API key and a chat model.")
            if self.video_base_url and not (self.video_model and self.video_token):
                raise ValueError("Enter a model and a new key for the separate video service.")
            if self.enable_transcribe and not self.transcribe_model:
                raise ValueError("Enter a transcription model or turn off transcription.")


CREDENTIALS = (("llm_token", "gateway_base_url"), ("video_token", "video_base_url"))


class ModelStore:
    """Publish a complete configuration at once. Running jobs keep their snapshot."""
    def __init__(self, folder: Path, defaults: Models):
        self.path = folder / "saveful-models.local.json"
        self.defaults = defaults
        self.current = defaults
        self.lock = Lock()
        self._snapshot = ContextVar("models", default=None)
        if self.path.exists():
            try:
                saved = json.loads(self.path.read_text(encoding="utf8"))
                # Omitted keys refer to environment credentials at the same endpoint only.
                if isinstance(saved, dict) and any(
                    key not in saved and (not getattr(defaults, key) or saved.get(url) != getattr(defaults, url))
                    for key, url in CREDENTIALS
                ):
                    # An environment key was removed or moved. Let the owner repair it in the UI.
                    saved["mock_ai"] = True
                self.current = self.candidate(saved, defaults)
            except (ValueError, TypeError, OSError):
                raise RuntimeError("Invalid local model settings. Check saveful-models.local.json.") from None

    @property
    def active(self) -> Models:
        return self._snapshot.get() or self.current

    @contextmanager
    def use(self, config: Models | None = None):
        token = self._snapshot.set(config or self.current)
        try:
            yield
        finally:
            self._snapshot.reset(token)

    def candidate(self, data: dict, previous: Models) -> Models:
        if not isinstance(data, dict) or "mock_ai" not in data:
            raise ValueError("Invalid model settings.")
        try:
            cfg = Models.model_validate(data)
        except ValidationError as exc:
            field = exc.errors(include_input=False, include_context=False)[0]["loc"]
            if field in [("gateway_base_url",), ("video_base_url",)]:
                raise ValueError("Use an HTTPS base URL without credentials or query parameters. HTTP is local only.") from None
            raise ValueError("Check model settings, key format and language.") from None
        updates = {}
        for key, url in CREDENTIALS:
            if key not in data and getattr(cfg, url) and getattr(cfg, url) == getattr(previous, url):
                updates[key] = getattr(previous, key)
            if not getattr(cfg, url):
                updates[key] = ""
        cfg = cfg.model_copy(update=updates)
        cfg.check()
        return cfg

    def save(self, data: dict) -> Models:
        with self.lock:
            cfg = self.candidate(data, self.current)
            saved = cfg.model_dump()
            for key, url in CREDENTIALS:
                if (saved[key] and saved[key] == getattr(self.defaults, key)
                        and saved[url] == getattr(self.defaults, url)):
                    del saved[key]
            tmp = tempfile.NamedTemporaryFile(mode="w", encoding="utf8", dir=self.path.parent,
                                              prefix=".saveful-models-", delete=False)
            path = Path(tmp.name)
            try:
                with tmp:
                    json.dump(saved, tmp)
                    tmp.flush()
                    os.fsync(tmp.fileno())
                os.replace(path, self.path)
            finally:
                path.unlink(missing_ok=True)
            self.current = cfg
            return cfg
