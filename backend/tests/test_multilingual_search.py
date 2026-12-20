"""Multilingual search over isolated, invented saves. No network or model."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app import db, library
from app.config import settings


class MultilingualSearchTests(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(settings, "db_path", Path(tmp) / "library.db"))
        self.addCleanup(library.reset_user, library.set_user("reader"))
        db.init_db()

    def save(self, transcript="", *, points=(), frames=(), owner="reader", depth="full"):
        with db.tx() as c:
            vid = c.execute("INSERT INTO videos(url_key,duration) VALUES(hex(randomblob(8)),1800)").lastrowid
            iid = c.execute("INSERT INTO items(user_id,video_id,status) VALUES(?,?,'done')", (owner, vid)).lastrowid
        analysis = {"title": "Session", "entries": [{"kind": "tip", "name": "Overview"}],
                    "key_points": [{"t": t, "text": text} for t, text in points]}
        library.save_video_analysis(vid, analysis, transcript, depth,
                                    [{"start_s": s, "path": f"{s}.jpg", "caption": text} for s, text in frames])
        library.index_item(iid, owner)
        return iid

    def first(self, query):
        return library.list_cards(query)[0]["matches"][0]

    def test_tail_beats_first_mention_without_inventing_time(self):
        target = self.save("面粉。" + "今天讲一些常识。" * 1800 + "将黄油加入面粉后慢慢搅拌。")
        self.save("面粉。" + "普通讲解。" * 90 + "黄油。" + "普通讲解。" * 90 + "搅拌。")
        self.assertEqual(library.search_ids("stir butter flour", 1), [target])
        hit = self.first("stir butter flour")
        self.assertIn("将黄油加入面粉", hit["text"])
        self.assertIsNone(hit["t"])
        self.assertIsNone(hit["frame_url"])
        self.assertLessEqual(len(hit["text"]), 242)

    def test_old_index_upgrades_long_transcripts_only_across_users(self):
        mine = self.save("filler " * 2000 + "lilacs")
        theirs = self.save("filler " * 2000 + "daffodils", owner="other")
        self.save("short")
        with db.tx() as c:
            c.execute("UPDATE items_fts SET body=substr(body,1,8000)")
            c.execute("PRAGMA user_version=1")
        self.assertFalse(library.search_ids("lilacs"))
        with patch.object(library, "index_item", wraps=library.index_item) as index:
            library.upgrade_search_index()
            library.upgrade_search_index()
            self.assertEqual(index.call_count, 2)
        self.assertEqual(library.search_ids("lilacs"), [mine])
        self.assertFalse(library.search_ids("daffodils"))
        self.addCleanup(library.reset_user, library.set_user("other"))
        self.assertEqual(library.search_ids("daffodils"), [theirs])

    def test_bilingual_subject_action_order(self):
        self.save(frames=[(20, "A dog chases a girl"), (34, "A girl chases a dog")])
        self.assertEqual(self.first("小女孩追小狗")["t"], "00:34")
        self.assertEqual(self.first("小狗追女孩")["t"], "00:20")

    def test_time_hints_choose_real_points_only_after_coverage(self):
        self.save(points=[(11, "女孩骑着自行车"), (619, "女孩骑着自行车经过学校"),
                          (1400, "女孩骑着自行车回家"), (1550, "自行车")])
        for q, t in (("girl riding bike near the end", "23:20"), ("开头女孩骑自行车", "00:11"),
                     ("10:15 girl riding bicycle", "10:19")):
            self.assertEqual(self.first(q)["t"], t)
        self.assertFalse(library.search_ids("10:15"))

    def test_quantity_with_unit_in_both_directions(self):
        self.save(points=[(5, "Bake for 15 minutes"), (900, "Bake for 30 minutes"),
                          (990, "加入一百八十克面粉"), (1150, "加入八十克面粉")])
        self.assertEqual(self.first("我记得讲到烘焙三十分钟")["t"], "15:00")
        self.assertEqual(self.first("add 80g flour")["t"], "19:10")

    def test_wrong_unit_does_not_borrow_number_from_another_measurement(self):
        self.save(points=[(30, "Add 30 grams and bake for 15 minutes"),
                          (120, "Bake for 30 minutes")])
        self.assertEqual(self.first("烘焙三十分钟")["t"], "02:00")

    def test_invalid_time_and_caption_only_never_gain_a_moment(self):
        self.save(points=[(1900, "A boy opens an umbrella")])
        self.save("带上地图去机场", points=[(90, "Airport map")], depth="caption")
        for q in ("男孩打开雨伞", "01:30 airport map"):
            hit = self.first(q)
            self.assertIsNone(hit["t"])
            self.assertIsNone(hit["frame_url"])
