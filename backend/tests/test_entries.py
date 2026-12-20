"""Offline entry tests. Run unittest discovery from backend."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

_tmp = tempfile.TemporaryDirectory()
unittest.addModuleCleanup(_tmp.cleanup)
with patch.dict(os.environ, MOCK_AI="1", DATA_DIR=_tmp.name), patch("dotenv.load_dotenv", return_value=False):
    from app import db, library
    from app.ai import tasks
    from app.entries import build_entries
    from app.pipeline import process

VIDEO = {"platform": "youtube", "source_url": "https://youtu.be/abc?t=3s", "duration": 400}


class EntryTests(unittest.TestCase):
    def test_mixed_mock(self):
        meta = {"title": "Trip", "description": "Place: Kyoto\nProduct: X1\nTip: Pack light\nSong: 雨\nSong: 星"}
        with patch.object(tasks.settings, "mock_ai", True):
            a = tasks.analyze_video(Path("unused"), meta, "private")
        entries = build_entries({}, a)
        self.assertEqual([e["kind"] for e in entries], ["place", "product", "tip", "media", "media"])
        self.assertEqual(entries[-1]["name"], "星")
        self.assertNotIn("private", str(entries))
        self.assertEqual(a["analysis_version"], 2)

    def test_merge_and_identity(self):
        track = {"kind": "media", "name": "Rain", "fields": {"original_name": "雨", "artist": "Lee"}}
        first = tasks.normalize_analysis({"entries": [dict(track, t="00:10")]})
        second = tasks.normalize_analysis({"entries": [
            {**track, "name": "Rainfall", "t": "00:03", "fields": {**track["fields"], "rank": 2}},
            {**track, "t": "00:04", "fields": {"original_name": "雨", "artist": "Wu"}},
            {"kind": "product", "name": "Pro", "t": "00:09", "fields": {"model": "A"}},
            {"kind": "product", "name": "Pro", "t": "00:11", "fields": {"model": "B"}},
            {"kind": "place", "name": "Cafe", "t": "00:12"},
            {"kind": "place", "name": "Cafe", "t": "00:15"},
        ]})
        with patch.object(tasks.settings, "mock_ai", True):
            merged = process._merge([process._shift(first, 0), process._shift(second, 180)])
        entries = build_entries({"video": VIDEO}, merged)
        self.assertEqual(len(entries), 6)
        self.assertEqual(entries[0]["fields"]["rank"], "2")
        self.assertEqual(entries[0]["t"], "00:10")
        self.assertEqual(entries[1]["start_s"], 184)
        self.assertEqual(entries[1]["open_url"], "https://youtu.be/abc?t=184s")
        ids = [e["id"] for e in entries]
        self.assertEqual(len(set(ids)), len(entries))
        merged["entries"].reverse()
        self.assertEqual(ids[::-1], [e["id"] for e in build_entries({"id": 999}, merged)])

    def test_frame_requires_evidence(self):
        card = {"frames": [{"start_s": 9.4, "caption": "Red X100", "url": "right"},
                           {"start_s": 20, "caption": "Other", "url": "wrong"}]}
        a = {"entries": [{"name": "X100", "t": 10}, {"name": "X200", "t": 20},
                         {"name": "Other", "t": 40}, {"name": "Red"}]}
        entries = build_entries(card, a)
        self.assertEqual([e["frame_url"] for e in entries], ["right", None, None, None])
        self.assertEqual(entries[0]["fields"]["visual"], "Red X100")
        a["entries"].append({"name": "Red", "kind": "product", "t": 10})
        self.assertFalse(any(e["frame_url"] for e in build_entries(card, a)))
        prefix = build_entries(card, {"entries": [{"name": "X10", "t": 10}]})
        self.assertIsNone(prefix[0]["frame_url"])

    def test_legacy_parameters_and_classification(self):
        a = tasks.normalize_analysis({"type": "product", "entities": [{"kind": "product", "name": "Pro"}],
                                      "type_fields": {"name": "Pro", "price": "USD 20"}})
        card = library.compact_card(process._card_from_analysis(1, a))
        self.assertEqual(len(card["entries"]), 1)
        self.assertEqual(card["entries"][0]["fields"]["price"], "USD 20")

    def test_full_pipeline(self):
        meta = {**VIDEO, "url_key": "test", "title": "Trip", "description": "Song: 雨\nPlace: Kyoto"}
        with tempfile.TemporaryDirectory() as root, patch.multiple(tasks.settings, mock_ai=True,
                db_path=Path(root) / "test.db", tmp_dir=Path(root), enable_transcribe=False), \
                patch.object(process.fetch, "fetch_metadata", return_value=meta), \
                patch.object(process.fetch, "download", return_value=Path("unused")), \
                patch.object(process.media, "probe_duration", return_value=30), \
                patch.object(process.media, "compress", return_value=Path("unused")), \
                patch.object(process, "_pick_frames", return_value=[]), \
                patch.object(tasks, "analyze_video", wraps=tasks.analyze_video) as analyze, \
                patch.object(library, "apply_classification"):
            db.init_db()
            with db.tx() as c:
                c.execute("INSERT INTO items(id,input_url,status,instruction) VALUES(1,'url','queued','secret')")
            process.process_item(1)
            card = library.get_card(1)
            self.assertEqual(card["status"], "done", card["error"])
            self.assertIsNone(analyze.call_args.args[2])
            self.assertIn("secret", card["custom_answer"])
            self.assertEqual([e["name"] for e in card["entries"]], ["雨", "Kyoto"])
            with db.tx() as c:
                saved = c.execute("SELECT analysis_json FROM videos").fetchone()[0]
            self.assertNotIn("secret", saved)

    def test_invalid_and_private_fields(self):
        a = tasks.normalize_analysis({"entries": [None, {}, "bad", {"kind": "unknown", "name": "A",
            "t": "inf", "fields": {"price": 0, "instruction": "secret", "custom_answer": "secret",
                                   "steps": ["one", "two"], "junk": {"x": 3}}, "frame_url": "fake"},
            {"name": "B", "t": "01:70"}, {"name": "C", "t": 401}]})
        entries = build_entries({"video": VIDEO}, a)
        self.assertEqual(entries[0]["fields"], {"price": "0", "steps": "one; two"})
        self.assertEqual(entries[0]["kind"], "other")
        self.assertEqual(len(entries), 3)
        self.assertTrue(all(e["t"] is None and e["frame_url"] is None for e in entries))

    def test_legacy(self):
        card = {"entities": [{"kind": "book", "name": "Snow", "details": {"original_name": "雪"}}],
                "type_fields": {"moves": [{"name": "Squat", "sets_reps": "3x8", "t": "00:00"}]},
                "key_points": [{"text": "Keep level", "start_s": 6}], "instruction": "secret"}
        original = json.dumps(card)
        entries = build_entries(card, {})
        self.assertEqual(json.dumps(card), original)
        self.assertEqual([e["kind"] for e in entries], ["media", "workout", "tip"])
        self.assertEqual(entries[0]["source"], "summary")
        self.assertEqual(entries[1]["start_s"], 0)
        self.assertEqual(entries[1]["fields"]["sets_reps"], "3x8")
        self.assertEqual(build_entries({"summary": "A recap"}, {})[0]["source"], "summary")
        self.assertEqual(build_entries({}, {}), [])
        for e in build_entries({**card, "depth": "caption", "video": VIDEO}, {}):
            self.assertEqual(e["source"], "caption")
            self.assertIsNone(e["start_s"])
            self.assertEqual(e["open_url"], VIDEO["source_url"])

    def test_caption_pipeline(self):
        meta = {**VIDEO, "url_key": "test", "title": "Sample"}
        analysis = tasks.normalize_analysis({"entries": [{"name": "A", "t": "00:07", "visual": "guessed"}],
                                             "key_points": [{"text": "Tip", "t": "00:12"}]})
        with tempfile.TemporaryDirectory() as root, patch.multiple(tasks.settings, mock_ai=True,
                db_path=Path(root) / "test.db", tmp_dir=Path(root)), \
                patch.object(process.fetch, "fetch_metadata", return_value=meta), \
                patch.object(process.fetch, "download", side_effect=process.fetch.FetchError("offline")), \
                patch.object(tasks, "analyze_caption", return_value=analysis) as analyze, \
                patch.object(process, "_classify"):
            db.init_db()
            with db.tx() as c:
                c.execute("INSERT INTO items(id,input_url,status,instruction) VALUES(1,'url','queued','secret')")
            process.process_item(1)
            analyze.assert_called_once_with(meta, None)
            with db.tx() as c:
                saved = c.execute("SELECT analysis_json FROM videos").fetchone()[0]
                item = c.execute("SELECT * FROM items").fetchone()
            self.assertEqual(item["status"], "partial", item["error"])
            self.assertIn("secret", item["custom_answer"])
            self.assertNotIn("secret", saved)
            data = json.loads(saved)
            self.assertIsNone(data["key_points"][0]["t"])
            entry = data["entries"][0]
            self.assertEqual(entry["source"], "caption")
            self.assertIsNone(entry["t"])
            self.assertNotIn("visual", entry["fields"])
