"""Re-file saved videos with the current classifier.

    python -m app.reclassify                    # every finished item the user has not filed by hand
    python -m app.reclassify --drop "Inbox" ... # also delete these collections first (not built-in ones)
    python -m app.reclassify --forget-corrections  # also drop hand-filing history (test data)
"""
import argparse

from . import library
from .db import init_db, tx
from .pipeline.process import _classify


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--drop", nargs="*", default=[], help="collection names to delete first")
    ap.add_argument("--forget-corrections", action="store_true")
    args = ap.parse_args()
    init_db()
    library.seed_default_collections()
    with tx() as c:
        for name in args.drop:
            row = c.execute("SELECT id, builtin FROM collections WHERE user_id=? AND name=? COLLATE NOCASE",
                            (library.current_user(), name)).fetchone()
            if not row or row["builtin"]:
                print(f"skip {name!r} (missing or built-in)")
                continue
            c.execute("DELETE FROM item_collections WHERE collection_id=?", (row["id"],))
            c.execute("DELETE FROM collections WHERE id=?", (row["id"],))
            print(f"dropped {name!r}")
        if args.forget_corrections:
            c.execute("DELETE FROM corrections WHERE user_id=?", (library.current_user(),))
        ids = [r["id"] for r in c.execute("SELECT id FROM items WHERE user_id=? AND status IN ('done','partial')",
                                          (library.current_user(),))]
    for i in ids:
        _classify(i)
        card = library.get_card(i, include_transcript=False)
        print(i, card["title"][:50], "->", [(x["name"], round(x["confidence"], 2)) for x in card["collections"]])


if __name__ == "__main__":
    main()
