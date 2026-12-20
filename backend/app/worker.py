"""Background worker: processes saved items one at a time (the gateway has concurrency limits)."""
import logging
import queue
import threading

from .db import tx
from .config import settings

log = logging.getLogger(__name__)
_q: "queue.Queue[int]" = queue.Queue()
_started = False


def enqueue(item_id: int) -> None:
    _q.put(item_id)


def _loop() -> None:
    from .pipeline.process import process_item
    while True:
        item_id = _q.get()
        try:
            with settings.models.use():
                process_item(item_id)
        except Exception:  # noqa: BLE001
            log.exception("worker crashed on item %s", item_id)
        finally:
            _q.task_done()


def start() -> None:
    global _started
    if _started:
        return
    _started = True
    threading.Thread(target=_loop, name="video-worker", daemon=True).start()
    # resume anything interrupted by a restart
    with tx() as c:
        pending = [r["id"] for r in c.execute(
            "SELECT id FROM items WHERE status IN ('queued','fetching','analyzing') ORDER BY id")]
    _sweep_tmp(set(pending))
    for i in pending:
        enqueue(i)


def _sweep_tmp(keep: set[int]) -> None:
    """Remove job folders left behind (crash, locked file). Folders of items that will be
    processed again are kept, since they may hold an uploaded video."""
    from .pipeline.process import remove_dir

    for d in settings.tmp_dir.glob("job_*"):
        try:
            item_id = int(d.name.split("_", 1)[1])
        except ValueError:
            continue
        if item_id not in keep:
            remove_dir(d, attempts=2)


def queue_size() -> int:
    return _q.qsize()
