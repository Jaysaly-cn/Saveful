"""Replay the public sample set and exercise save/evidence lifetimes without a gateway."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import db, library, main
from app.config import settings
from scripts import eval_recall

FIXTURES = Path(__file__).resolve().parents[1] / "scripts/recall_fixtures"


class MomentTests(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(settings, "db_path", Path(tmp) / "app.db"))
        self.addCleanup(library.reset_user, library.set_user("alice"))
        db.init_db()

    def seed(self):
        data = json.loads((FIXTURES / "public_clips.json").read_text(encoding="utf8"))
        eval_recall.seed(data["cards"], db, library)

    def test_frozen_moments(self):
        self.seed()
        cases = json.loads((FIXTURES / "moment_baseline.json").read_text(encoding="utf8"))
        self.assertEqual(sum(len(c["baseline"]) for c in cases.values()), 32)
        for case in cases.values():
            with self.subTest(q=case["query"]):
                cards = library.list_cards(case["query"])
                hit = cards[0]["matches"][0]
                if case["expected"] is None:
                    self.assertTrue(all(m["strength"] == "related" and not m["t"] and not m["frame_url"]
                                        for c in cards for m in c["matches"]))
                else:
                    self.assertEqual(cards[0]["title"], case["baseline"][0]["title"])
                    self.assertEqual(hit["t"], "00:%02d" % case["expected"])
                    self.assertEqual(hit["strength"], "moment")
        with patch.dict(os.environ, SAVEFUL_MOMENT_RANKING="0"):
            self.assertEqual(library.list_cards("40 feet")[0]["matches"][0]["kind"], "entry")

    def test_reanalysis_invalidates_citation(self):
        self.seed()
        ctx = library.qa_context("bus")
        iid = ctx[0]["item_id"]
        refs = [{"item_id": iid, "t": "00:02"}]
        self.assertTrue(library.enrich_citations(refs, ctx)[0]["source_version"])
        with db.tx() as c:
            c.execute("UPDATE items SET status='queued' WHERE id=?", (iid,))
        self.assertFalse(library.enrich_citations(refs, ctx))

    @patch.object(main.worker, "enqueue")
    def test_duplicate_link_and_retry(self, enqueue):
        link = main.SaveLink(url="https://youtu.be/dQw4w9WgXcQ")
        first = main.save_link(link)
        self.assertEqual(first["receipt"], "added")
        self.assertEqual(main.save_link(link)["receipt"], "reused")
        self.assertEqual(main.retry_item(first["id"])["receipt"], "reused")
        enqueue.assert_called_once()
        with db.tx() as c:
            c.execute("UPDATE items SET status='failed'")
        self.assertEqual(main.save_link(link)["receipt"], "resumed")
        self.assertEqual(main.retry_item(first["id"])["receipt"], "reused")
        self.assertEqual(enqueue.call_count, 2)
        other = main.save_link(main.SaveLink(url=link.url, instruction="Find the steps"))
        self.assertNotEqual(first["id"], other["id"])
        self.addCleanup(library.reset_user, library.set_user("bob"))
        self.assertNotEqual(first["id"], main.save_link(link)["id"])

    def test_stale_source_is_not_silently_replaced(self):
        self.seed()
        with self.assertRaises(LookupError):
            library.scoped_context("bus", [{"item_id": 3, "source_version": "previous"}])

    def test_answer_in_chinese_can_locate_an_english_measurement(self):
        self.seed()
        card = library.list_cards("40ft")[0]
        ctx = library.scoped_context("水深", [{"item_id": card["id"]}])
        refs = [{"item_id": card["id"], "t": "00:04"}]
        hit = library.enrich_citations(refs, ctx, "水深", "水深40英尺。")[0]
        self.assertEqual(hit["t"], "00:09")
        self.assertFalse(hit["seekable"])
        self.assertEqual(hit["frame_url"], next(f["url"] for f in card["frames"] if f["t"] == hit["t"]))

    def test_no_time_inference_for_summary_or_wrong_quantity(self):
        eval_recall.seed([{"id": "baking", "analysis": {
            "title": "Bread", "summary": "Allow 15 minutes",
            "key_points": [{"t": "00:20", "text": "Use 115 grams, bake for 2.5 minutes."}]
        }}], db, library)
        for q, label in [("15 minutes", "overview"), ("5 minutes", "related"), ("15 grams", "related")]:
            with self.subTest(q=q):
                hit = library.list_cards(q)[0]["matches"][0]
                self.assertEqual(hit["strength"], label)
                self.assertIsNone(hit["t"])
