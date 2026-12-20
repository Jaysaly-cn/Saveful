import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app.ai import gateway
from app.config import settings


class PublicAdapterTests(unittest.TestCase):
    def test_missing_endpoint_never_uses_an_implicit_host(self):
        with patch.object(settings, "gateway_base_url", ""), self.assertRaises(RuntimeError):
            gateway._client()

    def test_video_url_is_explicit_and_does_not_send_file_name(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(settings, "video_input", "video_url"), \
                patch.object(gateway, "_complete", return_value="ok") as request:
            src = Path(temp) / "private-name.mp4"
            src.write_bytes(b"mp4")
            self.assertEqual(gateway.analyze_video(src, "describe"), "ok")
            self.assertIn("data:video/mp4;base64,", str(request.call_args))
            self.assertNotIn(src.name, str(request.call_args))

    def test_sampled_frames_have_relative_times_and_no_audio_claim(self):
        def frame(src, t, out, width):
            out.write_bytes(b"jpeg")
            return out

        with patch.object(settings, "video_input", "frames"), \
                patch.object(gateway.media, "probe_duration", return_value=120), \
                patch.object(gateway.media, "frame_at", side_effect=frame), \
                patch.object(gateway, "_complete", return_value="ok") as request:
            gateway.analyze_video(Path("local.mp4"), "describe")
            parts = request.call_args.args[0][0]["content"]
            self.assertEqual(len([p for p in parts if p["type"] == "image_url"]), 12)
            self.assertIn("Do not infer speech", parts[0]["text"])
            self.assertEqual(parts[1]["text"], "Clip time 5.00 seconds")
            self.assertEqual(parts[-2]["text"], "Clip time 115.00 seconds")
