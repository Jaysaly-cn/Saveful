"""Scorer contract and isolated CLI integration tests, independent of ranking quality."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from scripts import eval_recall as ev


def question(name, visual=False):
    return dict(id=name, q=name, visual_only=visual, video_id="target", start_s=10, end_s=12)


def card(item_id, *times):
    return {"id": item_id, "matches": [{"t": t} for t in times]}


class EvalRecallTests(unittest.TestCase):
    def test_order_dedup_boundaries_and_fourth_place(self):
        responses = {
            "first": [card(1), card(2, None, 10)],
            "third": [card(1, 12, "00:12", 13), card(2, 12)],
            "fourth": [card(1, 10, 11), card(2, 9.99, 10)],
            "wrong": [card(1, 11), card(2, 12.01, 0)],
        }
        questions = [question(name, name in ("third", "fourth")) for name in responses]
        with patch.object(ev, "perf_counter", side_effect=[0, .001, 0, .002, 0, .004, 0, .008]):
            report = ev.score(questions, lambda *, q: responses[q], {1: "other", 2: "target"},
                              lambda t: 12 if t == "00:12" else t)
        self.assertEqual([r["rank"] for r in report["results"]], [1, 3, None, None])
        self.assertEqual(report["misses"], ["fourth", "wrong"])
        self.assertEqual(report["overall"], dict(total=4, top1=1, top3=2, median_ms=3))
        self.assertEqual(report["visual_only"], dict(total=2, top1=0, top3=1, median_ms=3))
        self.assertEqual(len(report["results"][2]["candidates"]), 3)
        self.assertEqual(report["results"][3]["candidates"][-1]["seconds"], 0)

    def test_invalid_labels(self):
        for changes in ({"start_s": 13}, {"start_s": -1}, {"end_s": float("inf")},
                        {"video_id": "unknown"}, {"visual_only": "false"}, {"q": " "}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                ev.validate({"cards": [{"id": "target", "analysis": {}}],
                             "questions": [{**question("one"), **changes}]})

    def test_frozen_dataset(self):
        data = json.loads(ev.DEFAULT.read_text(encoding="utf-8"))
        ev.validate(data)
        self.assertEqual(len(data["cards"]), 12)
        self.assertEqual(len(data["questions"]), 20)
        self.assertEqual(sum(q["visual_only"] for q in data["questions"]), 8)
        self.assertEqual({c["id"] for c in data["cards"]}, {q["video_id"] for q in data["questions"]})

    def test_custom_manifest_cli_isolation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            outside = root / "outside"
            outside.mkdir()
            manifest = root / "input.json"
            output = root / "report.json"
            manifest.write_text(json.dumps({
                "cards": [{"id": "target", "analysis": {"title": "Sample"},
                           "frames": [{"start_s": 11, "caption": "heliotrope"}]}],
                "questions": [question("heliotrope"), question("zzzznomatch")]
            }), encoding="utf-8")
            env = dict(os.environ, DATA_DIR=str(outside), PYTHON_DOTENV_DISABLED="1", MOCK_AI="1")
            run = subprocess.run([sys.executable, "-B", ev.__file__, "--manifest", manifest,
                                  "--output", output], cwd=root, env=env, capture_output=True, timeout=30)
            self.assertEqual(run.returncode, 0, run.stderr)
            self.assertEqual(list(outside.iterdir()), [])
            report = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(report["misses"], ["zzzznomatch"])
            self.assertIn(b"MISS zzzznomatch", run.stdout)
            self.assertEqual(report["results"][0]["rank"], 1)
            self.assertIsNone(report["visual_only"]["median_ms"])


if __name__ == "__main__":
    unittest.main()
