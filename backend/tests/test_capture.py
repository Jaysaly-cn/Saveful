"""Phone-link fallback and multilingual speech evidence, isolated from the network."""
import tempfile
import unittest
from concurrent.futures import Future
from pathlib import Path
from unittest.mock import patch

from app import db, library, main
from app.ai import tasks
from app.config import settings
from app.pipeline import fetch, process


class SpeechTests(unittest.TestCase):
    def test_multilingual_hint_is_aligned_once(self):
        data = {"key_points": [
            {"t": "00:02", "text": "Press the shutter", "spoken_hint": "按下 快门"},
            {"t": "00:08", "text": "Clean", "spoken_hint": "clean"},
            {"t": "00:23", "text": "Late", "spoken_hint": "超出范围"},
            {"t": "00:12", "text": "Unexpected field", "spoken_hint": ["text"]},
        ]}
        points = process._shift(data, 180, 20)["key_points"]
        self.assertEqual(points[0], {"t": "03:02", "text": "Press the shutter · 按下 快门"})
        self.assertEqual(points[1]["text"], "Clean")
        self.assertIsNone(points[2]["t"])
        self.assertTrue(all("spoken_hint" not in p for p in points))

    def test_every_audio_window_fits_and_reaches_the_tail(self):
        for length in (12, 720, 720.25, 1199, 1200, 1440, 1802.5):
            windows = list(process._audio_windows(length))
            self.assertEqual(windows[0][0], 0)
            self.assertEqual(sum(windows[-1]), length)
            self.assertEqual(sum(duration for _, duration in windows), length)
            self.assertTrue(all(0 < duration <= 720 for _, duration in windows))

    def test_failed_window_does_not_hide_later_speech(self):
        jobs = [Future() for _ in range(3)]
        jobs[0].set_result(Path("start.wav"))
        jobs[1].set_exception(OSError())
        jobs[2].set_result(Path("end.wav"))
        with patch.object(tasks, "transcribe", side_effect=["开始", "片尾的提示"]) as transcribe:
            result = process._transcribe_windows(417, jobs, "zh")
            self.assertEqual(result, "开始\n片尾的提示")
            transcribe.assert_called_with(Path("end.wav"), "zh")


class BookmarkTests(unittest.TestCase):
    def setUp(self):
        path = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(settings, "db_path", path / "test.db"))
        self.enterContext(patch.object(settings, "tmp_dir", path / "tmp"))
        self.enterContext(patch.object(settings, "mock_ai", True))
        self.addCleanup(library.reset_user, library.set_user("tester"))
        db.init_db()
        self.url = "https://youtu.be/YE7VzlLtp-4?si=only-for-sharing"
        self.get = self.enterContext(patch.object(fetch.requests, "get"))
        self.get.return_value.json.return_value = {"title": "A public title", "author_name": "Studio"}

    def test_bookmark_only_sends_canonical_id(self):
        for url in (self.url, "https://youtube.com/shorts/YE7VzlLtp-4",
                    "https://www.youtube.com/watch?v=YE7VzlLtp-4&t=83"):
            meta = fetch._youtube_title(url)
            self.assertTrue(meta["_title_only"])
            self.assertEqual(meta["source_url"], "https://www.youtube.com/watch?v=YE7VzlLtp-4")
            self.assertNotIn("only-for-sharing", str(self.get.call_args))

    def test_no_title_no_fake_content(self):
        self.assertIsNone(fetch._youtube_title("https://youtu.be/invalid"))
        self.get.assert_not_called()
        self.get.return_value.json.return_value = {"title": "   "}
        self.assertIsNone(fetch._youtube_title(self.url))
        self.get.side_effect = fetch.requests.Timeout()
        self.assertIsNone(fetch._youtube_title(self.url))

    def test_no_raw_provider_message_and_no_external_fallback_for_other_sites(self):
        with patch.object(fetch.yt_dlp, "YoutubeDL") as ydl:
            ydl.return_value.__enter__.return_value.extract_info.side_effect = fetch.yt_dlp.utils.DownloadError("private traceback")
            with self.assertRaises(fetch.FetchError) as e:
                fetch.fetch_metadata("https://example.org/media")
            self.assertNotIn("traceback", str(e.exception))
            self.get.assert_not_called()
            self.assertTrue(fetch.fetch_metadata(self.url)["_title_only"])

    def test_bookmark_is_searchable_but_no_invented_video_evidence(self):
        iid = main._new_item(self.url, "private")
        meta = fetch._youtube_title(self.url)
        with patch.object(fetch, "fetch_metadata", return_value=meta), patch.object(fetch, "download") as download, \
                patch.object(tasks, "analyze_caption") as analyze:
            process.process_item(iid)
            download.assert_not_called()
            analyze.assert_not_called()
        card = library.get_card(iid)
        self.assertTrue(card["title_only"])
        self.assertEqual(card["status"], "partial")
        self.assertEqual((card["entries"], card["frames"], card["key_points"]), ([], [], []))
        self.assertEqual(library.list_cards(q="public title")[0]["id"], iid)
        self.assertEqual(library.qa_context("public title"), [])
        with self.assertRaises(ValueError):
            library.scoped_context("what happened", [{"item_id": iid}])
