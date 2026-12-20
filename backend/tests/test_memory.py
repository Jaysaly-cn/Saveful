"""Frame evidence and opt-in AI query expansion, no network."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi import HTTPException
from app import main
from app.ai import tasks
from app.config import settings
from app.pipeline import process


class MemoryTests(unittest.TestCase):
    def test_expansion_is_bounded_and_does_not_see_the_library(self):
        gateway = Mock()
        gateway.chat.return_value = """{"terms":["White","white","blue sky", 42,"dog","https://foo",
          "every thing and other things","train","cat","tree","street","cloud","garden"]}"""
        with patch.object(settings, "mock_ai", False), patch.object(tasks, "_gateway", return_value=gateway), \
                patch.object(main.library, "list_cards", return_value=[{"instruction": "personal words"}]) as find:
            reply = main.recall(main.RecallBody(q="dog", type="place", collection_id=5, pending=True))
            self.assertEqual(reply["terms"], ["White", "blue sky", "train", "cat", "tree", "street"])
            self.assertTrue(reply["expanded"])
            self.assertNotIn("personal words", str(gateway.chat.call_args))
            gateway.chat.assert_called_once()
            find.assert_called_once_with(q="dog White blue sky train cat tree street",
                                         collection_id=5, type_="place", pending=True)

    def test_unavailable_model_and_malformed_responses_keep_local_search(self):
        with patch.object(settings, "mock_ai", False), patch.object(tasks, "_gateway") as gateway, \
                patch.object(main.library, "list_cards", return_value=[]) as find:
            gateway.return_value.chat.side_effect = [TimeoutError(), 'not JSON', '{"terms":"wrong"}', '[]']
            for _ in range(4):
                self.assertFalse(main.recall(main.RecallBody(q="rice"))["expanded"])
                self.assertEqual(find.call_args.kwargs["q"], "rice")
            with self.assertRaises(HTTPException):
                main.recall(main.RecallBody(q="  "))
            self.assertEqual(gateway.return_value.chat.call_count, 4)

    def test_expansion_requires_explicit_request(self):
        with patch.object(tasks, "_gateway") as gateway, patch.object(main.library, "list_cards", return_value=[]):
            main.list_items(q="steam")
            with patch.object(settings, "mock_ai", True):
                self.assertFalse(main.recall(main.RecallBody(q="steam"))["expanded"])
            gateway.assert_not_called()

    def test_visible_subjects_fill_missing_moments_without_using_caption_only(self):
        a = {"entries": [{"name": "Desk", "source": "video", "fields": {"visual": "Oak"}, "t": "00:02"},
                         {"name": "Cat", "source": "caption", "fields": {"visual": "White"}, "t": "00:04"}],
             "key_moments": [{"t": "00:02", "why": "A lamp"}, {"t": 12, "why": "too late"}]}
        self.assertEqual(process._evidence_times(a, 12), [(2, "Desk — Oak · A lamp")])

    def test_distinct_frames_are_bounded_and_spread(self):
        a = {"key_moments": [{"t": n, "why": f"at {n}"} for n in range(50)]}
        times = [t for t, _ in process._evidence_times(a, 50)]
        self.assertEqual(len(times), 6)
        self.assertEqual((times[0], times[-1]), (0, 49))
        self.assertEqual(times, sorted(set(times)))

    def test_frame_picker_failure_recovers_exact_moments(self):
        a = {"key_moments": [{"t": n, "why": f"shot {n}"} for n in (0, 3, 6)]}
        def frame_at(src, time, dest):
            dest.write_text(str(time))
            return dest
        with tempfile.TemporaryDirectory() as d, patch.multiple(settings, frame_picker="model", media_dir=Path(d)), \
                patch.object(process, "_pick_frames_with_model", side_effect=TimeoutError), \
                patch.object(process, "job_dir", return_value=Path(d)), patch.object(process.media, "frame_at", frame_at):
            (Path(d) / "frames").mkdir()
            frames = process._pick_frames(10, 2, Path("unused"), a, 9, None)
            self.assertEqual([f["start_s"] for f in frames], [0, 3, 6])
            for f in frames:
                self.assertEqual(float((Path(d) / f["path"]).read_text()), f["start_s"])

    def test_short_clip_gets_real_captions_with_the_model_picker(self):
        payload = {"picks": [None, {"index": 9}, {"index": 1, "caption": "Metal whisk"},
                             {"index": 1, "caption": "Duplicate"}]}
        with patch.object(settings, "mock_ai", False), patch.object(tasks, "_chat_json", return_value=payload):
            self.assertEqual(tasks.choose_frames({}, [(2, Path("frame.jpg"))]), [
                {"index": 0, "caption": "Metal whisk"}])

    def test_missing_timestamps_cannot_become_evidence(self):
        data = {"key_points": [{"t": "inf"}, {"t": "00:20"}, {"t": "00:05"}]}
        result = process._shift(data, 30, duration=10)
        self.assertEqual([x["t"] for x in result["key_points"]], [None, None, "00:35"])
