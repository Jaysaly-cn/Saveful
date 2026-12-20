"""HTTP API for the app.  Run:  uvicorn app.main:app --host 127.0.0.1 --port 8000"""
import json
import logging
import re
import shutil
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, ValidationError, field_validator

from . import community, comparison, importer, intent, journeys, library, maps, photo_ask, planner, recipes, travel, voice, worker
from . import model_routes
from .ai import tasks
from .config import settings
from .db import init_db, now, tx
from .pipeline import fetch
from .pipeline.process import job_dir

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    library.upgrade_search_index()
    library.seed_default_collections()
    worker.start()
    yield


app = FastAPI(title="Saveful", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origin_regex=model_routes.LOCAL_ORIGIN, allow_methods=["*"], allow_headers=["*"])
app.mount("/media", StaticFiles(directory=settings.media_dir), name="media")


@app.middleware("http")
async def which_user(request: Request, call_next):
    """Every request acts for the device's user (X-User-Id). No header -> the old single demo user."""
    origin = request.headers.get("origin")
    if request.url.path.startswith("/api/") and origin and not re.fullmatch(model_routes.LOCAL_ORIGIN, origin):
        return JSONResponse({"detail": "Use the local Saveful web app."}, status_code=403)
    uid = community.valid_user_id(request.headers.get("x-user-id")) or "demo"
    token = library.set_user(uid)
    try:
        if request.url.path.startswith("/api/"):
            community.ensure_user(uid)
        with settings.models.use():
            return await call_next(request)
    finally:
        library.reset_user(token)


@app.exception_handler(community.MembersOnly)
def _members_only(_req, _exc):
    return JSONResponse({"detail": "members_only"}, status_code=403)


@app.exception_handler(importer.ImportFailed)
def _import_failed(_req, exc: importer.ImportFailed):
    return JSONResponse({"detail": str(exc), "hidden": isinstance(exc, importer.FavoritesHidden)},
                        status_code=exc.status)


@app.exception_handler(community.NotFound)
def _not_found(_req, _exc):
    return JSONResponse({"detail": "Not found"}, status_code=404)


def check_key(x_app_key: str | None = Header(default=None)) -> None:
    if settings.app_key and x_app_key != settings.app_key:
        raise HTTPException(401, "Bad or missing X-App-Key")


api = Depends(check_key)
app.include_router(model_routes.router, dependencies=[api, Depends(model_routes.local_only)])
app.include_router(maps.router, dependencies=[api])
app.include_router(journeys.router, dependencies=[api])


# ---------------------------------------------------------------- models

class SaveLink(BaseModel):
    url: str                      # a link, or any shared text that contains one
    instruction: str | None = None
    reuse_existing: bool = False  # older clients request separate extractions


class IntentBody(BaseModel):
    source_version: str = Field(min_length=1, max_length=64)
    instruction: str = Field(max_length=1000)
    options: list[intent.Purpose] = Field(min_length=1, max_length=8)


class RecallBody(BaseModel):
    q: str = Field(min_length=1, max_length=1000)
    type: str | None = None
    collection_id: int | None = Field(default=None, gt=0, le=2**63 - 1)
    pending: bool = False


class AskTarget(BaseModel):
    compare: bool = False
    reviews: bool = False
    source_version: str | None = Field(default=None, max_length=64)
    item_id: int = Field(gt=0, le=2**63 - 1)
    entry_id: str | None = Field(default=None, min_length=1, max_length=128)


class AskTurn(BaseModel):
    question: str = Field(max_length=1000)
    answer: str = Field(max_length=2000)


class AskBody(BaseModel):
    question: str = Field(max_length=1000)
    scope: list[AskTarget] = Field(default_factory=list, max_length=12)
    history: list[AskTurn] = Field(default_factory=list, max_length=3)


    @field_validator("scope")
    @classmethod
    def unique_columns(cls, value):
        if len(value) > 6 and not all(v.compare and v.reviews for v in value):
            raise ValueError("Choose up to six comparison targets.")
        if len(value) > 2 and len({(v.item_id, v.entry_id) for v in value}) < len(value):
            raise ValueError("Duplicate comparison targets")
        return value


class PhotoBody(AskBody):
    question: str = Field(default="", max_length=1000)
    photos_only: bool = False


class ImportLinksBody(BaseModel):
    text: str                      # links, one per line (any text around them is ignored)


class FavoritesPreviewBody(BaseModel):
    platform: str = "bilibili"
    account: str                   # username, UID or profile link


class FavoritesImportBody(BaseModel):
    platform: str = "bilibili"
    mid: int                       # the account the user confirmed in the preview


class AnalyzeBody(BaseModel):
    item_ids: list[int]


class CollectionBody(BaseModel):
    name: str
    description: str = ""
    rule: str = ""


class ItemCollections(BaseModel):
    names: list[str]


class NicknameBody(BaseModel):
    nickname: str


class MembershipBody(BaseModel):
    plan: str = "yearly"


class ShareBody(BaseModel):
    collection_id: int
    note: str = ""


class CommentBody(BaseModel):
    text: str


class SaveBody(BaseModel):
    item_ids: list[int] | None = None   # None = the whole collection


# ---------------------------------------------------------------- health

@app.get("/api/health")
def health():
    return {"ok": True, "mock_ai": settings.mock_ai, "queue": worker.queue_size(),
            "language": settings.output_language}


# ---------------------------------------------------------------- saving

def _new_item(url: str | None, instruction: str | None) -> int:
    with tx() as c:
        cur = c.execute("INSERT INTO items(user_id, input_url, instruction, status, created_at, updated_at) "
                        "VALUES (?,?,?,?,?,?)", (library.current_user(), url, instruction, "queued", now(), now()))
        return cur.lastrowid


def _receipt(item_id: int, state: str):
    card = library.get_card(item_id, include_transcript=False)
    if not card:
        raise HTTPException(404, "Save no longer available.")
    return {**card, "receipt": state}


@app.post("/api/items", dependencies=[api])
def save_link(body: SaveLink):
    try:
        url = fetch.clean_url(body.url)
    except fetch.FetchError as e:
        raise HTTPException(400, str(e))
    instruction = (body.instruction or "").strip() or None
    owner = library.current_user()
    # A new purpose for an existing card is transient. Only legacy clients create
    # separate extractions for the same link with different instructions.
    with tx() as c:
        c.execute("BEGIN IMMEDIATE")
        if body.reuse_existing:
            row = importer.existing_save(c, owner, url)
        else:
            row = c.execute("SELECT id,status FROM items WHERE user_id=? AND input_url=? "
                            "AND (? IS NULL OR instruction=?) ORDER BY status='done' DESC, id DESC LIMIT 1",
                            (owner, url, instruction, instruction)).fetchone()
        if not row:
            item_id = c.execute("INSERT INTO items(user_id,input_url,instruction,status,created_at,updated_at) "
                                "VALUES (?,?,?,'queued',?,?)", (owner, url, instruction, now(), now())).lastrowid
            receipt = "added"
        else:
            item_id = row["id"]
            receipt = "reused"
            if row["status"] == "imported" and body.reuse_existing:
                c.execute("UPDATE items SET status='queued',instruction=COALESCE(instruction,?),updated_at=? "
                          "WHERE id=?", (instruction, now(), item_id))
                receipt = "resumed"
            elif row["status"] == "failed":
                c.execute("UPDATE items SET status='queued',error=NULL,updated_at=? WHERE id=?", (now(), item_id))
                receipt = "resumed"
    if receipt != "reused":
        worker.enqueue(item_id)
    return _receipt(item_id, receipt)


@app.post("/api/items/upload", dependencies=[api])
def save_file(file: UploadFile = File(...), instruction: str = Form(default="")):
    item_id = _new_item("file:" + (file.filename or "video.mp4")[:200], instruction.strip() or None)
    d = job_dir(item_id)
    d.mkdir(parents=True, exist_ok=True)
    ext = (file.filename or "video.mp4").rsplit(".", 1)[-1].lower()[:5] or "mp4"
    with open(d / f"upload.{ext}", "wb") as out:
        shutil.copyfileobj(file.file, out)
    worker.enqueue(item_id)
    return _receipt(item_id, "added")


# ---------------------------------------------------------------- importing many at once

@app.post("/api/import/links", dependencies=[api])
def import_links(body: ImportLinksBody):
    """Add links as "imported" items (link, title, site only). Titles fill in in the background."""
    return importer.import_links(body.text)


@app.post("/api/import/favorites/preview", dependencies=[api])
def favorites_preview(body: FavoritesPreviewBody):
    """The account and its newest favorites, for the user to confirm. 409 = favorites are private."""
    return importer.preview_favorites(body.platform.strip().lower(), body.account)


@app.post("/api/import/favorites", dependencies=[api])
def favorites_import(body: FavoritesImportBody):
    return importer.start_favorites_import(body.platform.strip().lower(), body.mid)


@app.get("/api/import/jobs/{job_id}", dependencies=[api])
def import_job(job_id: str):
    job = importer.job_status(job_id, library.current_user())
    if not job:
        raise HTTPException(404, "Not found")
    return job


@app.post("/api/items/analyze", dependencies=[api])
def analyze_items(body: AnalyzeBody):
    """Analyze the chosen imported (or failed) items. They are processed one after another."""
    ids = list(dict.fromkeys(body.item_ids))[:1000]
    if not ids:
        return {"queued": 0}
    with tx() as c:
        ok = [r["id"] for r in c.execute(
            f"SELECT id FROM items WHERE user_id=? AND status IN ('imported','failed') "
            f"AND id IN ({','.join('?' * len(ids))}) ORDER BY id DESC", (library.current_user(), *ids))]
        c.executemany("UPDATE items SET status='queued', error=NULL, updated_at=? WHERE id=?",
                      [(now(), i) for i in ok])
    for i in ok:
        worker.enqueue(i)
    return {"queued": len(ok), "waiting": worker.queue_size()}


# ---------------------------------------------------------------- browsing

@app.get("/api/items", dependencies=[api])
def list_items(q: str | None = None, type: str | None = None, collection_id: int | None = None,
               pending: bool = False, status: str | None = None):
    """status: "imported" = not analyzed yet, "analyzed" = everything else, or one exact status."""
    return library.list_cards(q=q, type_=type, collection_id=collection_id, pending=pending, status=status)


@app.get("/api/items/counts", dependencies=[api])
def item_counts():
    """How many videos are analyzed (or being analyzed) and how many are imported, not analyzed yet."""
    with tx() as c:
        r = c.execute("SELECT SUM(status != 'imported') AS analyzed, SUM(status = 'imported') AS imported "
                      "FROM items WHERE user_id=?", (library.current_user(),)).fetchone()
    return {"analyzed": r["analyzed"] or 0, "imported": r["imported"] or 0}


@app.post("/api/recall", dependencies=[api])
def recall(body: RecallBody):
    query = body.q.strip()
    if not query:
        raise HTTPException(400, "Enter a search phrase.")
    terms = tasks.recall_terms(query)
    cards = library.list_cards(q=" ".join([query, *terms]), type_=body.type,
                               collection_id=body.collection_id, pending=body.pending)
    return {"cards": cards, "terms": terms, "expanded": bool(terms)}


@app.post("/api/plans/sources", dependencies=[api])
def plan_sources(body: planner.PlanSearch):
    try:
        return planner.retrieve(body.goal)
    except planner.DraftError as e:
        raise HTTPException(e.status, str(e)) from e


@app.post("/api/plans/draft", dependencies=[api])
def draft_plan(body: planner.DraftRequest):
    try:
        return planner.draft(body)
    except planner.DraftError as e:
        raise HTTPException(e.status, str(e)) from e


@app.get("/api/items/{item_id}", dependencies=[api])
def get_item(item_id: int):
    card = library.get_card(item_id)
    if not card:
        raise HTTPException(404, "Not found")
    return card


class TripStop(BaseModel):
    id: str
    day: int = Field(ge=1, le=99, strict=True)


class TripUpdate(BaseModel):
    version: str
    revision: int = Field(ge=0, strict=True)
    stops: list[TripStop]
    visited: list[str]


def _itinerary(item_id: int, version: str, update: TripUpdate | None = None):
    with tx() as conn:
        if update:
            conn.execute("BEGIN IMMEDIATE")
        card = library.get_card(item_id, connection=conn)
        if not card or not card.get("travel"):
            raise HTTPException(404, "Itinerary unavailable")
        trip = card["travel"]
        if version != trip["version"]:
            raise HTTPException(409, "Video changed. Reopen the itinerary.")
        row = conn.execute("SELECT state_json FROM itineraries WHERE item_id=? AND version=?",
                           (item_id, version)).fetchone()
        current = json.loads(row["state_json"]) if row else journeys.initial(card)
        if not update:
            return current
        if current["revision"] != update.revision:
            raise HTTPException(409, "Trip updated elsewhere. Refresh before editing.")
        ids = [s.id for s in update.stops]
        allowed = {s["id"] for s in trip["stops"]}
        if (len(set(ids)) != len(ids) or len(set(update.visited)) != len(update.visited)
                or not (set(ids) | set(update.visited)) <= allowed
                or any(a.day > b.day for a, b in zip(update.stops, update.stops[1:]))):
            raise HTTPException(422, "Invalid itinerary")
        # Excluding a stop changes the itinerary, not the user's visit history.
        state = {"revision": update.revision + 1, "stops": [s.model_dump() for s in update.stops],
                 "visited": update.visited}
        conn.execute("INSERT OR REPLACE INTO itineraries VALUES(?,?,?)", (item_id, version, json.dumps(state)))
        return state


@app.get("/api/items/{item_id}/itinerary", dependencies=[api])
def itinerary(item_id: int, version: str):
    return _itinerary(item_id, version)


@app.put("/api/items/{item_id}/itinerary", dependencies=[api])
def update_itinerary(item_id: int, body: TripUpdate):
    return _itinerary(item_id, body.version, body)


class RecipeUpdate(BaseModel):
    version: str
    choices: list[str] = Field(min_length=1, max_length=256)
    checked: bool


def _recipe_checks(item_id: int, version: str, update: RecipeUpdate | None = None):
    with tx() as conn:
        if update:
            conn.execute("BEGIN IMMEDIATE")
        card = library.get_card(item_id, include_transcript=False, connection=conn)
        if not card or not card.get("recipes"):
            raise HTTPException(404, "Recipe not found")
        if version != card["recipe_version"]:
            raise HTTPException(409, "This recipe changed. Reopen the video.")
        if update:
            if not set(update.choices) <= recipes.allowed_keys(card):
                raise HTTPException(422, "Unknown recipe selection")
            conn.executemany("INSERT OR REPLACE INTO recipe_checks VALUES(?,?,?,?)",
                             [(item_id, version, key, int(update.checked)) for key in update.choices])
        return {r["choice"]: bool(r["checked"]) for r in conn.execute(
            "SELECT choice, checked FROM recipe_checks WHERE item_id=? AND version=?", (item_id, version))}


@app.get("/api/items/{item_id}/kitchen", dependencies=[api])
def recipe_checks(item_id: int, version: str):
    return _recipe_checks(item_id, version)


@app.patch("/api/items/{item_id}/kitchen", dependencies=[api])
def update_recipe_checks(item_id: int, body: RecipeUpdate):
    return _recipe_checks(item_id, body.version, body)


@app.post("/api/items/{item_id}/intent", dependencies=[api])
def item_intent(item_id: int, body: IntentBody):
    def checked_card():
        card = library.get_card(item_id, include_transcript=False)
        if not card:
            raise HTTPException(404, "Save no longer available.")
        if card["source_version"] != body.source_version:
            raise HTTPException(409, "Source changed. Refresh the video before choosing a purpose.")
        return card

    result = intent.suggest(checked_card(), body.instruction.strip(), body.options)
    # No database lock spans the model call. Reject deleted/replaced sources, even
    # if the response only recommends a tool and has no individual proof.
    checked_card()
    return result


@app.get("/api/items/{item_id}/recap", dependencies=[api])
def item_recap(item_id: int):
    """A short takeaway and a few questions to ask, once the item is analyzed."""
    r = library.recap(item_id, tasks.recap)
    if r is None:
        raise HTTPException(404, "Not found")
    return r


@app.post("/api/items/{item_id}/retry", dependencies=[api])
def retry_item(item_id: int):
    with tx() as c:
        n = c.execute("UPDATE items SET status='queued', error=NULL, updated_at=? WHERE id=? AND user_id=? "
                      "AND status IN ('failed','partial')", (now(), item_id, library.current_user())).rowcount
    if n:
        worker.enqueue(item_id)
    return _receipt(item_id, "resumed" if n else "reused")


@app.delete("/api/items/{item_id}", dependencies=[api])
def delete_item(item_id: int):
    with tx() as c:
        c.execute("DELETE FROM item_collections WHERE item_id=?", (item_id,))
        c.execute("DELETE FROM items_fts WHERE item_id=?", (item_id,))
        n = c.execute("DELETE FROM items WHERE id=? AND user_id=?", (item_id, library.current_user())).rowcount
        if not n:
            raise HTTPException(404, "Not found")
    return {"ok": True}


# ---------------------------------------------------------------- collections

@app.get("/api/collections", dependencies=[api])
def collections():
    return library.list_collections()


@app.post("/api/collections", dependencies=[api])
def create_collection(body: CollectionBody):
    with tx() as c:
        cid = library.ensure_collection(c, body.name, body.description)
        c.execute("UPDATE collections SET description=?, rule=? WHERE id=?", (body.description, body.rule, cid))
    return next(x for x in library.list_collections() if x["id"] == cid)


@app.patch("/api/collections/{cid}", dependencies=[api])
def update_collection(cid: int, body: CollectionBody):
    with tx() as c:
        n = c.execute("UPDATE collections SET name=?, description=?, rule=? WHERE id=? AND user_id=?",
                      (body.name.strip(), body.description, body.rule, cid, library.current_user())).rowcount
    if not n:
        raise HTTPException(404, "Not found")
    return next(x for x in library.list_collections() if x["id"] == cid)


@app.delete("/api/collections/{cid}", dependencies=[api])
def delete_collection(cid: int):
    with tx() as c:
        row = c.execute("SELECT builtin FROM collections WHERE id=? AND user_id=?", (cid, library.current_user())).fetchone()
        if not row:
            raise HTTPException(404, "Not found")
        if row["builtin"]:
            raise HTTPException(400, "Built-in collections can't be deleted")
        c.execute("DELETE FROM item_collections WHERE collection_id=?", (cid,))
        for r in c.execute("SELECT id FROM shares WHERE collection_id=? AND user_id=?",
                           (cid, library.current_user())).fetchall():
            community.delete_share_rows(c, r["id"])  # a deleted collection is no longer shared
        c.execute("DELETE FROM collections WHERE id=? AND user_id=?", (cid, library.current_user()))
    return {"ok": True}


@app.put("/api/items/{item_id}/collections", dependencies=[api])
def set_collections(item_id: int, body: ItemCollections):
    if not library.get_card(item_id, include_transcript=False):
        raise HTTPException(404, "Not found")
    library.set_item_collections(item_id, body.names)
    library.index_item(item_id)
    return library.get_card(item_id, include_transcript=False)


# ---------------------------------------------------------------- ask

@app.post("/api/ask/transcribe", dependencies=[api])
def transcribe_question(audio: UploadFile = File(...), language: str = Form(...)):
    try:
        return {"text": voice.transcribe(audio.file.read(voice.MAX_BYTES + 1), language)}
    except voice.VoiceError as exc:
        raise HTTPException(400, str(exc)) from exc
    except Exception as exc:
        logging.getLogger(__name__).warning("Voice input failed (%s)", type(exc).__name__)
        raise HTTPException(503, "Could not transcribe the recording. Try again or type your question.") from exc


@app.post("/api/ask/images", dependencies=[api])
def ask_images(payload: str = Form(...), images: list[UploadFile] = File(...)):
    if len(images) > photo_ask.MAX_PHOTOS:
        raise HTTPException(400, "Attach at most three photos.")
    try:
        body = PhotoBody.model_validate_json(payload)
    except ValidationError as exc:
        raise HTTPException(422, "Check your question and selected sources.") from exc
    raw = []
    for image in images:
        data = image.file.read(photo_ask.MAX_BYTES + 1)
        if len(data) > photo_ask.MAX_BYTES:
            raise HTTPException(413, "Each photo must be 8 MB or smaller.")
        raw.append(data)
    try:
        return photo_ask.answer(body.question, [h.model_dump() for h in body.history],
                                [t.model_dump() for t in body.scope], body.photos_only, raw)
    except photo_ask.PhotoError as exc:
        raise HTTPException(400, str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(404, "The selected source is unavailable. Choose another video.") from exc
    except Exception as exc:
        logging.getLogger(__name__).warning("Photo question failed (%s)", type(exc).__name__)
        raise HTTPException(503, "Could not analyze the photos. Your question is ready to retry.") from exc


class CompareBody(BaseModel):
    scope: list[AskTarget] = Field(min_length=2, max_length=12)


@app.post("/api/compare", dependencies=[api])
def compare(body: CompareBody):
    try:
        return comparison.compare([target.model_dump() for target in body.scope])
    except LookupError as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@app.post("/api/ask", dependencies=[api])
def ask(body: AskBody):
    q = body.question.strip()
    if not q:
        raise HTTPException(400, "Empty question")
    history = [turn.model_dump() for turn in body.history]
    retrieval = " ".join([q, *(turn["question"] for turn in reversed(history))])
    try:
        cards = library.scoped_context(retrieval, [t.model_dump() for t in body.scope])
    except LookupError as e:
        raise HTTPException(404, str(e)) from e
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    if not cards:
        return {"answer": "Save a video first, then ask about it.", "found": False, "citations": [], "searched": 0}
    try:
        result = tasks.answer(q, cards, history)
    except Exception as exc:
        logging.getLogger(__name__).warning("Question failed (%s)", type(exc).__name__)
        raise HTTPException(503, "Could not get an answer. Your question is ready to retry.") from exc
    citations = library.enrich_citations(result["citations"], cards, q, result["answer"]) if result["found"] else []
    citations = [c for c in citations if c["kind"] != "unverified"]
    if len(body.scope) >= 2 and not library.covers_scope(citations, cards):
        citations = []
    if result["found"] and not citations:
        result["answer"] = "I couldn't verify that against the selected saves. Try a more specific question."
    return {"answer": result["answer"], "found": bool(citations),
            "citations": citations, "searched": len({card["item_id"] for card in cards})}


# ---------------------------------------------------------------- me & membership (simulated)

@app.get("/api/me", dependencies=[api])
def get_me():
    return community.me()


@app.patch("/api/me", dependencies=[api])
def patch_me(body: NicknameBody):
    return community.set_nickname(body.nickname)


class SignInBody(BaseModel):
    name: str


@app.post("/api/account/sign-in", dependencies=[api])
def sign_in(body: SignInBody):
    """Demo sign-in by username (or account id), so one library can be used on several devices."""
    try:
        return community.sign_in(body.name)
    except community.BadUsername:
        raise HTTPException(400, "Use 2-30 letters, digits, dots, dashes or underscores")


@app.post("/api/me/membership", dependencies=[api])
def start_membership(body: MembershipBody):
    return community.start_membership(body.plan)


@app.delete("/api/me/membership", dependencies=[api])
def cancel_membership():
    return community.cancel_membership()


# ---------------------------------------------------------------- community (members only)

@app.get("/api/community", dependencies=[api])
def community_feed(sort: str = "popular", mine: bool = False):
    return community.feed(sort, mine)


@app.post("/api/community", dependencies=[api])
def community_publish(body: ShareBody):
    return community.publish(body.collection_id, body.note)


@app.get("/api/community/{sid}", dependencies=[api])
def community_share(sid: int):
    return community.share_detail(sid)


@app.delete("/api/community/{sid}", dependencies=[api])
def community_unpublish(sid: int):
    community.unpublish(sid)
    return {"ok": True}


@app.put("/api/community/{sid}/like", dependencies=[api])
def community_like(sid: int):
    return community.set_like(sid, True)


@app.delete("/api/community/{sid}/like", dependencies=[api])
def community_unlike(sid: int):
    return community.set_like(sid, False)


@app.post("/api/community/{sid}/comments", dependencies=[api])
def community_comment(sid: int, body: CommentBody):
    try:
        return community.add_comment(sid, body.text)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.delete("/api/community/{sid}/comments/{comment_id}", dependencies=[api])
def community_uncomment(sid: int, comment_id: int):
    return community.delete_comment(sid, comment_id)


@app.post("/api/community/{sid}/save", dependencies=[api])
def community_save(sid: int, body: SaveBody):
    result = community.save_to_library(sid, body.item_ids)
    for item_id in result.pop("queued"):
        worker.enqueue(item_id)   # single videos are filed by the classifier
    return result
