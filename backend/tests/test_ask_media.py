"""Offline coverage of multimodal Ask, including provenance and attachment privacy."""
import io
import json
import subprocess
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi import HTTPException, UploadFile
from fastapi.testclient import TestClient

from app import db, library, main, photo_ask, voice
from app.ai import tasks
from app.config import settings
from app.pipeline.media import FFMPEG


def photo(codec="png"):
    return subprocess.run([FFMPEG, "-v", "error", "-f", "lavfi", "-i", "color=red:s=64x48",
                           "-frames:v", "1", "-c:v", codec, "-f", "image2pipe", "pipe:1"],
                          capture_output=True, check=True, timeout=12).stdout


def recording(seconds=1):
    data = io.BytesIO()
    with wave.open(data, "wb") as out:
        out.setparams((1, 2, 16000, 0, "NONE", "NONE"))
        out.writeframes(bytes(round(16000 * seconds) * 2))
    return data.getvalue()


class AskMediaTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.image = photo()

    def setUp(self):
        temp = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(settings, "db_path", temp / "test.db"))
        self.enterContext(patch.object(settings, "tmp_dir", temp))
        self.enterContext(patch.object(settings, "mock_ai", False))
        self.enterContext(patch.object(settings, "app_key", "local-test-key"))
        db.init_db()
        self.addCleanup(library.reset_user, library.set_user("qa-user"))
        self.client = TestClient(main.app, headers={"X-App-Key": "local-test-key", "X-User-Id": "qa-user"})
        self.gateway = Mock()
        self.enterContext(patch.object(tasks, "_gateway", return_value=self.gateway))

    def add_card(self, owner="qa-user"):
        with db.tx() as conn:
            vid = conn.execute("INSERT INTO videos(url_key,platform,duration) "
                               "VALUES (hex(randomblob(8)),'upload',60)").lastrowid
            iid = conn.execute("INSERT INTO items(user_id,video_id,status,instruction,custom_answer) "
                               "VALUES (?,?,'done','my private note','private response')", (owner, vid)).lastrowid
        library.save_video_analysis(vid, {"title": "A red kite", "type": "other",
                                        "entries": [{"name": "Kite", "kind": "moment", "t": "00:04"}],
                                        "key_points": [{"t": "00:09", "text": "Kite over trees"}]},
                                    "private transcript", "full", [])
        library.index_item(iid)
        return iid

    def send(self, payload=None, count=1):
        return self.client.post("/api/ask/images", data={"payload": json.dumps(payload or {})},
                                files=[("images", ("private_name.png", self.image, "image/png"))] * count)

    def test_images_only_no_library_access(self):
        self.gateway.chat.return_value = '{"answer":"Both are red","evidence":"photos","citations":[]}'
        with patch.object(library, "qa_context", side_effect=AssertionError()):
            response = self.send({"photos_only": True, "question": "Compare both."}, count=2)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["searched"], 0)
        self.assertTrue(response.json()["found"])
        sent = self.gateway.chat.call_args.args[0][1]["content"]
        self.assertEqual(len([p for p in sent if p["type"] == "image_url"]), 2)
        self.assertNotIn("private_name", str(sent))

    def test_no_library_no_question(self):
        self.gateway.chat.return_value = '{"answer":"Red","evidence":"photos","citations":[]}'
        result = self.send().json()
        self.assertTrue(result["found"])
        self.assertEqual(result["searched"], 0)
        self.assertEqual(result["citations"], [])
        self.assertEqual(library.list_cards(), [])

    def test_citations_validated_without_sending_notes(self):
        iid = self.add_card()
        self.gateway.chat.return_value = json.dumps({"answer": "A match", "evidence": "mixed",
                                                    "citations": [{"item_id": iid, "t": "00:09"}]})
        result = self.send({"question": "Find the kite", "scope": [{"item_id": iid}],
                            "history": [{"question": "Where?", "answer": "Park"}]}).json()
        self.assertEqual(result["citations"][0]["t"], "00:09")
        sent = self.gateway.chat.call_args.args[0][1]["content"][0]["text"]
        self.assertIn("Park", sent)
        self.assertNotIn("private", sent)

    def test_owner_isolation_and_conflicting_modes(self):
        iid = self.add_card("someone-else")
        payload = {"scope": [{"item_id": iid}]}
        self.assertEqual(self.send(payload).status_code, 404)
        self.assertEqual(self.send({**payload, "photos_only": True}).status_code, 400)
        self.gateway.chat.assert_not_called()

    def test_phantom_references_are_not_accepted(self):
        iid = self.add_card()
        for refs in ([], [{"item_id": iid + 1}], [{"item_id": iid, "entry_id": "invented"}],
                     [{"item_id": True}], [{"item_id": iid, "t": {"invalid": True}}],
                     [{"item_id": iid, "t": "00:42"}],
                     [{"item_id": iid, "t": "00:09"}, {"item_id": iid, "t": "00:42"}]):
            self.gateway.chat.return_value = json.dumps({"answer": "False claim", "evidence": "mixed",
                                                        "citations": refs})
            reply = self.send().json()
            self.assertFalse(reply["found"])
            self.assertNotIn("False claim", reply["answer"])

    def test_invalid_file_and_limits_rejected_before_ai(self):
        self.assertEqual(self.send(count=4).status_code, 400)
        self.assertEqual(self.send({"question": "X"*1001}).status_code, 422)
        self.assertEqual(self.send({"history": [{"question": "q", "answer": "a"}]*4}).status_code, 422)
        for blob in (b"not a jpeg", b"\xff\xd8\xffinvalid", b"<svg>"):
            with self.assertRaises(photo_ask.PhotoError):
                photo_ask._jpeg(blob)
        with self.assertRaises(HTTPException) as error:
            main.ask_images("{}", [UploadFile(io.BytesIO(bytes(photo_ask.MAX_BYTES + 1)))])
        self.assertEqual(error.exception.status_code, 413)
        self.gateway.chat.assert_not_called()

    def test_supported_codecs_decode(self):
        for codec in ("png", "mjpeg", "libwebp"):
            self.assertTrue(photo_ask._jpeg(photo(codec)).startswith(b"\xff\xd8"))

    def test_mock_does_not_claim_to_see_photos(self):
        with patch.object(settings, "mock_ai", True):
            result = self.send().json()
            self.assertFalse(result["found"])
            self.gateway.chat.assert_not_called()

    def test_invalid_scopes_are_reported_before_inference(self):
        refs = [{"item_id": self.add_card()}, {"item_id": self.add_card()}]
        self.assertEqual(self.send({"scope": refs}).status_code, 400)
        self.gateway.chat.assert_not_called()

    def test_text_gateway_outage_preserves_retry(self):
        self.add_card()
        with patch.object(tasks, "answer", side_effect=TimeoutError("private details")):
            response = self.client.post("/api/ask", json={"question": "Where?"})
        self.assertEqual(response.status_code, 503)
        self.assertIn("retry", response.json()["detail"])
        self.assertNotIn("private details", response.text)

    def test_error_is_safe(self):
        self.gateway.chat.side_effect = TimeoutError("do not expose upstream failure")
        response = self.send()
        self.assertEqual(response.status_code, 503)
        self.assertNotIn("upstream", response.text)

    def test_audio_only_transcribes_without_adding_a_save_or_asking(self):
        with patch.object(tasks, "transcribe", return_value="  画面在哪里？  ") as transcribe:
            response = self.client.post("/api/ask/transcribe", data={"language": "zh"},
                                        files={"audio": ("q.wav", recording(), "audio/wav")})
            self.assertEqual(response.json(), {"text": "画面在哪里？"})
            path, language = transcribe.call_args.args
            self.assertEqual(language, "zh")
            self.assertFalse(path.parent.exists())
        self.gateway.chat.assert_not_called()
        self.assertFalse(library.list_cards())

    def test_bad_audio_does_not_reach_ai(self):
        with patch.object(tasks, "transcribe") as call:
            for data, language in [(recording(), "invalid"), (b"abc", "zh"), (recording(0.1), "en"),
                                   (recording(91), "zh"), (bytes(voice.MAX_BYTES + 1), "en")]:
                with self.assertRaises(voice.VoiceError):
                    voice.transcribe(data, language)
            call.assert_not_called()

    def test_transcription_failure_cleans_files(self):
        with patch.object(tasks, "transcribe", side_effect=TimeoutError("private")) as transcribe:
            with self.assertRaises(HTTPException) as caught:
                main.transcribe_question(UploadFile(io.BytesIO(recording())), "zh")
            self.assertEqual(caught.exception.status_code, 503)
            self.assertNotIn("private", caught.exception.detail)
            self.assertFalse(transcribe.call_args.args[0].parent.exists())
