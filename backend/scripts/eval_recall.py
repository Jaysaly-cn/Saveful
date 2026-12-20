"""Offline, segment-level evaluation of Saveful library search. See recall_fixtures/README.md."""
import argparse
import json
import math
import os
from pathlib import Path
from statistics import median
import sys
from tempfile import TemporaryDirectory
from time import perf_counter


DEFAULT = Path(__file__).resolve().parent / "recall_fixtures" / "synthetic.json"


def valid_seconds(value):
    return type(value) in (int, float) and math.isfinite(value) and value >= 0


def nonempty(value):
    return isinstance(value, str) and bool(value.strip())


def validate(data):
    for name in ("cards", "questions"):
        if not isinstance(data, dict) or not isinstance(data.get(name), list) or not data[name]:
            raise ValueError(f"Expected a nonempty {name} array")
        ids = set()
        for row in data[name]:
            if not isinstance(row, dict) or not nonempty(row.get("id")) or row["id"] in ids:
                raise ValueError(f"Missing or duplicate string id in {name}")
            ids.add(row["id"])

    videos = set()
    for card in data["cards"]:
        videos.add(card["id"])
        if (not isinstance(card.get("analysis"), dict)
                or not isinstance(card.get("transcript", ""), str)
                or not valid_seconds(card.get("duration", 0))
                or not isinstance(card.get("frames", []), list)):
            raise ValueError(f"Invalid card {card['id']}")
        for frame in card.get("frames", []):
            if (not isinstance(frame, dict) or not valid_seconds(frame.get("start_s"))
                    or not isinstance(frame.get("caption"), str)):
                raise ValueError(f"Invalid frame in {card['id']}")
    for question in data["questions"]:
        if (not nonempty(question.get("q")) or not isinstance(question.get("visual_only"), bool)
                or not nonempty(question.get("video_id")) or question["video_id"] not in videos
                or not valid_seconds(question.get("start_s")) or not valid_seconds(question.get("end_s"))
                or question["start_s"] > question["end_s"]):
            raise ValueError(f"Invalid question {question['id']}")


def seed(cards, db, library):
    mapping = {}
    for i, card in enumerate(cards):
        # Stable insert order and distinct creation dates, independent of wall time.
        created = f"2025-01-01T00:00:00.{i:06d}+00:00"
        with db.tx() as conn:
            vid = conn.execute(
                "INSERT INTO videos(url_key,platform,duration,created_at) VALUES (?,'upload',?,?)",
                (f"fixture:{i}", card.get("duration"), created)).lastrowid
            iid = conn.execute(
                "INSERT INTO items(user_id,video_id,status,created_at,updated_at) VALUES (?,?,'done',?,?)",
                (library.current_user(), vid, created, created)).lastrowid
        frames = [dict(frame, path=f"{i}-{j}.jpg") for j, frame in enumerate(card.get("frames", []))]
        library.save_video_analysis(vid, card["analysis"], card.get("transcript", ""), "full", frames)
        library.index_item(iid)
        mapping[iid] = card["id"]
    return mapping


def first_three(cards, mapping, to_seconds):
    seen = set()
    candidates = []
    for card in cards:
        video = mapping[card["id"]]
        for match in card.get("matches", []):
            t = match.get("t")
            seconds = to_seconds(t) if type(t) in (int, float, str) else None
            if not valid_seconds(seconds) or (video, seconds) in seen:
                continue
            seen.add((video, seconds))
            candidates.append({"video_id": video, "t": t, "seconds": seconds})
            if len(candidates) == 3:
                return candidates
    return candidates


def summarize(rows):
    return {
        "total": len(rows),
        "top1": sum(row["rank"] == 1 for row in rows),
        "top3": sum(row["rank"] is not None for row in rows),
        "median_ms": median(row["elapsed_ms"] for row in rows) if rows else None,
    }


def score(questions, search, mapping, to_seconds):
    rows = []
    for question in questions:
        start = perf_counter()
        cards = search(q=question["q"])
        elapsed = (perf_counter() - start) * 1000
        candidates = first_three(cards, mapping, to_seconds)
        rank = next((i for i, result in enumerate(candidates, 1)
                     if result["video_id"] == question["video_id"]
                     and question["start_s"] <= result["seconds"] <= question["end_s"]), None)
        rows.append({**question, "candidates": candidates, "rank": rank, "elapsed_ms": elapsed})
    return {"overall": summarize(rows), "visual_only": summarize([r for r in rows if r["visual_only"]]),
            "results": rows, "misses": [r["id"] for r in rows if r["rank"] is None]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=DEFAULT)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.output and args.output.resolve() == args.manifest.resolve():
        parser.error("Output must differ from manifest")
    try:
        data = json.loads(args.manifest.read_text(encoding="utf-8-sig"))
        validate(data)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))

    # CLI process only. Configure before importing anything that loads app.config.
    with TemporaryDirectory(prefix="saveful-recall-") as tmp:
        os.environ.update(DATA_DIR=tmp, PYTHON_DOTENV_DISABLED="1", MOCK_AI="1")
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
        from app.config import settings
        if settings.db_path != Path(tmp) / "app.db" or not settings.mock_ai:
            raise RuntimeError("Refusing to use non-isolated app configuration")
        from app import db, library
        from app.ai.jsonutil import to_seconds

        db.init_db()
        library.set_user("offline-eval")
        mapping = seed(data["cards"], db, library)
        report = score(data["questions"], library.list_cards, mapping, to_seconds)

    report["manifest"] = args.manifest.name
    report["card_count"] = len(mapping)
    if args.output:
        args.output.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"{args.manifest.name} ({len(mapping)} cards)")
    for group in ("overall", "visual_only"):
        stats = report[group]
        n = stats["total"]
        latency = f"{stats['median_ms']:.3f} ms" if n else "n/a"
        print(f"{group}: top1 {stats['top1']}/{n}, top3 {stats['top3']}/{n}, median {latency}")
    for row in report["results"]:
        if row["rank"] is None:
            got = ", ".join(f"{c['video_id']}@{c['seconds']:g}" for c in row["candidates"])
            print(f"MISS {row['id']} {row['q']} expected {row['video_id']} "
                  f"[{row['start_s']}, {row['end_s']}] got {got or '-'}")


if __name__ == "__main__":
    main()
