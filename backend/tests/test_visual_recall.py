"""Offline retrieval checks with invented frame captions and long-video moments."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import db, library
from app.config import settings


class VisualRecallTests(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(settings, "db_path", Path(folder) / "test.db"))
        self.addCleanup(library.reset_user, library.set_user("reader"))
        db.init_db()

    def save(self, *captions, points=(), owner="reader"):
        with db.tx() as c:
            vid = c.execute("INSERT INTO videos(url_key,duration) VALUES(hex(randomblob(8)),1800)").lastrowid
            iid = c.execute("INSERT INTO items(user_id,status,video_id) VALUES(?,'done',?)", (owner, vid)).lastrowid
        analysis = {"title": "Session", "entries": [{"name": "Overview", "kind": "tip"}],
                    "key_points": [{"text": text, "t": t} for t, text in points]}
        frames = [{"start_s": n, "path": f"{n}.jpg", "caption": text} for n, text in enumerate(captions, 1)]
        library.save_video_analysis(vid, analysis, "", "full", frames)
        library.index_item(iid, owner)
        return iid

    def first(self, q):
        return library.list_cards(q)[0]["matches"][0]

    def test_color_belongs_to_object_and_generic_color_alone_is_weak(self):
        target = self.save("A girl carrying a purple bag and a green scarf.")
        self.save("A girl carrying a purple scarf and a green bag.")
        unrelated = self.save("A purple wall.")
        cards = library.list_cards("那个女孩拿着紫色bag")
        self.assertEqual(cards[0]["id"], target)
        self.assertNotIn(unrelated, [c["id"] for c in cards])
        self.assertIn(unrelated, library.search_ids("purple"))

    def test_mixed_script_embedded_english_and_owner(self):
        mine = self.save("她戴着Orange围巾")
        self.save("她戴着Orange围巾", owner="other")
        self.assertEqual(library.search_ids("橙色"), [mine])
        self.assertEqual(self.first("orange")["terms"], ["orange"])

    def test_split_clues_still_show_the_original_evidence(self):
        self.save("A man.", "A purple object.")
        hits = library.list_cards("man purple umbrella")[0]["matches"]
        self.assertEqual({hit["t"] for hit in hits}, {"00:01", "00:02"})

    def test_passive_order_in_both_languages(self):
        self.save("A dog chases a boy.", "A dog is chased by a boy.")
        for query in ("男孩追小狗", "小狗被男孩追", "dog chased by a boy"):
            with self.subTest(query=query):
                hit = self.first(query)
                self.assertEqual((hit["t"], hit["frame_url"]), ("00:02", "/media/2.jpg"))

    def test_negation_and_opposites_before_time_hint(self):
        self.save(points=[(8, "Do not turn on the lamp."), (491, "Turn off the lamp."),
                          (1051, "Turn on the lamp."), (1500, "Do not turn off the lamp.")])
        for query, expected in (("开头打开灯", "17:31"), ("最后关掉灯", "08:11"),
                                ("不要打开灯", "00:08"), ("do not turn off the lamp", "25:00")):
            with self.subTest(query=query):
                self.assertEqual(self.first(query)["t"], expected)

    def test_chinese_object_before_verb(self):
        self.save("Woman puts down a bottle.", "Woman picks up a bottle.")
        hit = self.first("女子把瓶子拿起")
        self.assertEqual(hit["t"], "00:02")
        self.assertIn("picks up", hit["terms"])

    def test_short_alias_inside_other_words(self):
        self.save("一个人骑自行车，厨房里有黄油，桌子上放着水杯。")
        for query in ("car", "yellow", "water"):
            self.assertEqual(library.search_ids(query), [])

    def test_direction_is_not_a_substring_match(self):
        self.save("逆时针旋转", "顺时针旋转")
        self.assertEqual(self.first("clockwise")["t"], "00:02")
        self.assertEqual(self.first("counterclockwise")["t"], "00:01")
