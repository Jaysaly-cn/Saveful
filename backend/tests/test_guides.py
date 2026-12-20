"""Offline coverage for self-paced guides and their source identities."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import db, library, main
from app.config import settings


class GuideTests(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(settings, "db_path", Path(tmp) / "app.db"))
        self.addCleanup(library.reset_user, library.set_user("reader"))
        db.init_db()
        with db.tx() as c:
            c.execute("INSERT INTO videos(id,url_key,duration) VALUES(1,'upload:guide',30)")
            c.execute("INSERT INTO items(id,video_id,user_id,status,created_at) "
                      "VALUES(7,1,'reader','done','2026-12-01')")
        self.analysis = {
            "title": "Fruit bowl", "type": "recipe",
            "type_fields": {"steps": ["Fill bowl", "Add fruit", "Garnish"],
                            "ingredients": ["Yogurt", "Mango", "Blackberries", " Mint ", "", None]},
            "entries": [{"kind": "recipe", "name": "Fruit bowl", "t": "00:01"}],
            "key_points": [{"t": t, "text": action} for t, action in [
                ("00:01", "Fill the bowl with yogurt."),
                ("00:08", "Add diced mango beside the yogurt."),
                ("00:16", "Place whole blackberries into the center of the bowl."),
                ("00:23", "Garnish with mint leaves.")]],
        }
        self.frames = [{"start_s": s, "caption": text, "path": f"frames/{s}.jpg"} for s, text in [
            (1, "Yogurt in the bowl"), (8, "Diced mango"),
            (16, "A different bowl on the table"), (17, "Fresh blackberries by the mango"),
            (25, "Mint leaves on top")]]

    def read(self, depth="full"):
        library.save_video_analysis(1, self.analysis, "", depth, self.frames)
        return main.get_item(7)

    def test_one_entry_splits_into_four_points_preserving_distinct_times(self):
        card = self.read()
        self.assertEqual(len(card["entries"]), 1)
        self.assertEqual(card["tool"], "guide")
        guide = card["guide"]
        self.assertEqual(guide["prep"], ["Yogurt", "Mango", "Blackberries", "Mint"])
        self.assertEqual([step["point_index"] for step in guide["steps"]], [0, 1, 2, 3])
        self.assertEqual([step["frame_index"] for step in guide["steps"]], [0, 1, 3, None])
        step = guide["steps"][2]
        point = card["key_points"][step["point_index"]]
        self.assertEqual(step["action"], point["text"])
        self.assertEqual(point["t"], "00:16")
        self.assertEqual(card["frames"][step["frame_index"]]["t"], "00:17")
        self.assertEqual(guide, main.list_items()[0]["guide"])
        self.assertEqual(guide, main._receipt(7, "reused")["guide"])

    def test_link_to_frame_uses_its_own_time(self):
        with db.tx() as c:
            c.execute("UPDATE videos SET platform='bilibili',source_url='https://www.bilibili.com/video/test?t=99'")
        card = self.read()
        self.assertTrue(card["key_points"][2]["open_url"].endswith("?t=16"))
        self.assertTrue(card["frames"][3]["open_url"].endswith("?t=17"))

    def test_changed_sources_invalidate_progress_but_filing_does_not(self):
        first = self.read()["guide"]["version"]
        library.set_item_collections(7, ["Ideas"])
        self.assertEqual(first, main.get_item(7)["guide"]["version"])
        self.frames[3]["caption"] = "Someone is holding a bowl"
        second = self.read()["guide"]
        self.assertIsNone(second["steps"][2]["frame_index"])
        self.assertNotEqual(first, second["version"])
        self.analysis["key_points"][2]["t"] = "00:15"
        self.assertNotEqual(second["version"], self.read()["guide"]["version"])

    def test_incomplete_saves_never_suggest_steps(self):
        self.assertNotIn("guide", self.read("caption"))
        self.analysis["title_only"] = True
        self.assertNotIn("guide", self.read())
        self.analysis.pop("title_only")
        for status in ("queued", "analyzing", "partial", "failed"):
            with db.tx() as c:
                c.execute("UPDATE items SET status=?", (status,))
            self.assertNotIn("guide", self.read())

    def test_invalid_times_or_a_missing_instruction_do_not_make_an_incomplete_guide(self):
        point = self.analysis["key_points"][1]
        for t in (None, "00:01", "00:30"):
            with self.subTest(t=t):
                point["t"] = t
                self.assertNotIn("guide", self.read())
        point.update(t="00:08", text="A good alternative is unavailable.")
        self.assertNotIn("guide", self.read())

    def test_tutorial_outside_recipes_can_work_without_images(self):
        self.frames = []
        self.analysis = {"title": "纸飞机折叠教程", "type": "knowledge",
                         "key_points": [{"t": "00:00", "text": "先将纸张对折"},
                                        {"t": "00:02", "text": "再展开机翼"}]}
        guide = self.read()["guide"]
        self.assertNotIn("prep", guide)
        self.assertEqual([step["frame_index"] for step in guide["steps"]], [None, None])
        self.frames = [{"start_s": 2, "path": "frames/2.jpg", "caption": "展开纸飞机的机翼"}]
        self.assertEqual(self.read()["guide"]["steps"][1]["frame_index"], 0)

    def test_commands_alone_do_not_make_a_tutorial(self):
        self.analysis.update(title="Two quick scenes", type="other")
        self.assertNotIn("guide", self.read())
        self.analysis.update(title="Dance routine", type="workout")
        self.assertNotIn("guide", self.read())
        self.analysis.update(title="Party presentation tutorial with dry ice", type="other")
        self.assertNotIn("guide", self.read())
        self.analysis.update(title="Cooking on a gas flame", type="recipe")
        self.assertNotIn("guide", self.read())

    def test_review_with_a_tip_keeps_comparison_and_exact_text_only_evidence(self):
        self.analysis.update(title="手机评测与操作教程", type="product", entries=[
            {"name": "A phone", "kind": "product", "t": "00:01"},
            {"name": "Gesture", "kind": "tip", "t": "00:07"}])
        self.analysis["key_points"][1].update(t="00:09", text="Tap to open settings.")
        card = self.read()
        self.assertEqual(card["tool"], "compare")
        self.assertNotIn("guide", card)
        self.assertEqual(card["key_points"][1]["t"], "00:09")
        self.assertEqual(card["entries"][1]["t"], "00:07")
        self.assertNotIn("00:09", [f["t"] for f in card["frames"]])
