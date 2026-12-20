"""Local controls are deliberately outside the Metro /api proxy."""
import re

from fastapi import APIRouter, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool

from .config import settings

LOCAL_HOST = r"(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?"
LOCAL_ORIGIN = rf"https?://{LOCAL_HOST}"
router = APIRouter(prefix="/local/models")


def local_only(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    origin = request.headers.get("origin")
    if (not request.client or request.client.host not in {"127.0.0.1", "::1"}
            or not re.fullmatch(LOCAL_HOST, request.headers.get("host", ""))
            or (origin is not None and not re.fullmatch(LOCAL_ORIGIN, origin))
            or request.headers.get("x-saveful-local") != "1"
            or any(k in request.headers for k in ("forwarded", "x-forwarded-for", "x-forwarded-host"))):
        raise HTTPException(403, "Open Settings on the backend computer using localhost.")


@router.get("")
def read_models():
    return settings.models.current.public()


async def read_body(request: Request):
    # FastAPI's default validation error includes the submitted input, even on key fields.
    try:
        if request.headers.get("content-type", "").split(";")[0] == "application/json":
            return await request.json()
    except ValueError:
        pass
    raise HTTPException(400, "Expected model settings as JSON.")


@router.put("")
async def save_models(request: Request):
    data = await read_body(request)
    try:
        return (await run_in_threadpool(settings.models.save, data)).public()
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None
    except OSError:
        raise HTTPException(500, "Could not save. Check the backend data folder permissions.") from None


@router.post("/test")
async def test_models(request: Request):
    from .ai import gateway
    data = await read_body(request)
    try:
        cfg = settings.models.candidate(data, settings.models.current)
        if cfg.mock_ai:
            raise ValueError("Select a live service before testing.")
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from None
    with settings.models.use(cfg):
        try:
            await run_in_threadpool(gateway.probe)
        except RuntimeError as exc:
            raise HTTPException(502, str(exc)) from None
        except Exception:
            raise HTTPException(502, "Could not prepare the test clip or contact the models.") from None
    return {"ok": True}
