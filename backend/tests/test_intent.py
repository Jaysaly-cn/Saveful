"""Offline checks for returning to a save with another purpose."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError

from app import db, importer, library, main
from app.ai import tasks
from app.config import settings


class PurposeTests(unittest.TestCase):
    url = "https://www.bilibili.com/video/BV1cSec6tEux/"

    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(settings, "db_path", Path(directory) / "app.db"))
        self.enterContext(patch.object(settings, "mock_ai", False))
        self.addCleanup(library.reset_user, library.set_user("alice"))
        db.init_db()
        self.enqueue = self.enterContext(patch.object(main.worker, "enqueue"))
        with db.tx() as c:
            vid = c.execute("INSERT INTO videos(url_key,platform,source_url,duration) "
                            "VALUES ('bilibili:BV1cSec6tEux_p1','bilibili',?,1300)", (self.url,)).lastrowid
            self.iid = c.execute(
                "INSERT INTO items(user_id,video_id,input_url,status,instruction,custom_answer) "
                "VALUES ('alice',?,?,'done','private original','private answer')",
                (vid, self.url + "?spm_id_from=old")).lastrowid
        analysis = {
            "title": "Camera review", "type": "product",
            "key_points": [{"text": "No timestamp"},
                           {"t": "04:53", "text": "Two-finger gesture clears badges"},
                           {"t": "18:29", "text": "Photographic Styles: Tone 20, Color -28, Palette 80"},
                           {"t": "30:00", "text": "Beyond the end"}],
            "entries": [{"kind": "product", "name": "One", "t": "00:01"},
                        {"kind": "product", "name": "Two", "t": "00:05"}],
        }
        library.save_video_analysis(vid, analysis, "raw transcript", "full", [
            {"path": "a.jpg", "start_s": 2, "caption": "Pink handbag"},
            {"path": "b.jpg", "start_s": 5, "caption": "Yellow backdrop"}])
        self.card = library.get_card(self.iid)
        self.request = main.IntentBody(source_version=self.card["source_version"],
                                       instruction="不要选手机，只记摄影风格",
                                       options=["compare", "settings", "moments", "objects", "frames"])

    def save(self, url):
        return main.save_link(main.SaveLink(url=url, instruction="new request", reuse_existing=True))

    def test_new_purpose_reuses_only_this_owner_and_part(self):
        card = self.save(self.url + "?p=1&vd_source=new")
        self.assertEqual(card["receipt"], "reused")
        for field in ("id", "instruction", "custom_answer", "source_version"):
            self.assertEqual(self.card[field], card[field])
        self.enqueue.assert_not_called()
        second = self.save(self.url + "?p=2")
        self.assertNotEqual(second["id"], card["id"])
        self.assertEqual(self.save(self.url + "?spm_id_from=old&p=2")["id"], second["id"])
        self.enqueue.assert_called_once()
        self.addCleanup(library.reset_user, library.set_user("bob"))
        self.assertEqual(self.save(self.url)["receipt"], "added")
        self.assertEqual(self.enqueue.call_count, 2)

    def test_imported_second_part_is_queued_once(self):
        second = self.url + "?p=2"
        stub = {"url": second, "key": importer.video_key(second), "source": "links"}
        ids, skipped = importer.add_stubs("alice", [stub, stub])
        self.assertEqual((len(ids), skipped), (1, 1))
        card = self.save(second + "&t=123")
        self.assertEqual(card["id"], ids[0])
        self.assertEqual(card["status"], "queued")
        self.assertEqual(card["instruction"], "new request")
        self.assertEqual(self.save(second)["receipt"], "reused")
        self.enqueue.assert_called_once_with(ids[0])

    def test_short_and_shared_urls(self):
        first = self.save("https://www.youtube.com/watch?si=123&v=dQw4w9WgXcQ")
        for url in ["https://youtu.be/dQw4w9WgXcQ?t=5", "https://youtube.com/shorts/dQw4w9WgXcQ"]:
            self.assertEqual(self.save(url)["id"], first["id"])
        self.assertEqual(self.save("https://example.com/clip?id=a&utm_source=foo")["id"],
                         self.save("https://example.com/clip?id=a")["id"])
        self.assertNotEqual(self.save("https://example.com/clip?id=b")["id"],
                            self.save("https://example.com/clip?id=a")["id"])

    @patch.object(tasks, "_gateway")
    def test_model_payload_and_result_stay_private_and_grounded(self, gateway):
        gateway.return_value.chat.return_value = json.dumps({
            "ranked": ["settings"], "excluded": ["compare"], "proof": "p2", "value": 999, "t": "99:00"})
        result = main.item_intent(self.iid, self.request)
        self.assertEqual(result, {"ranked": ["settings"], "excluded": ["compare"], "proof": "p2",
                                  "mode": "ai", "source_version": self.card["source_version"]})
        call = gateway.return_value.chat.call_args
        self.assertLessEqual(call.kwargs["timeout"], 10)
        payload = json.loads(call.args[0][-1]["content"])
        self.assertEqual(payload["request"], self.request.instruction)
        self.assertIn("-28", payload["evidence"]["p2"])
        self.assertNotIn("p0", payload["evidence"])
        self.assertNotIn("p3", payload["evidence"])
        self.assertNotIn("private", str(payload))
        self.assertNotIn("raw transcript", str(payload))
        self.assertEqual(library.get_card(self.iid), self.card)

    @patch.object(tasks, "choose_purpose")
    def test_visual_and_text_routes(self, choose):
        for ranked, proof in [(["objects", "frames"], "f0"), (["moments"], "p1"),
                              (["compare"], "entry:" + self.card["entries"][0]["id"])]:
            choose.return_value = {"ranked": ranked, "proof": proof}
            answer = main.item_intent(self.iid, self.request)
            self.assertEqual((answer["ranked"], answer["proof"]), (ranked, proof))

    @patch.object(tasks, "choose_purpose")
    def test_reject_unavailable_options_fabricated_evidence_and_timeouts(self, choose):
        for result in [{"ranked": ["frames"], "proof": "p2"}, {"ranked": ["settings"], "proof": "f0"},
                       {"ranked": ["guide"]}, {"ranked": ["compare"], "excluded": ["compare"]},
                       {"ranked": ["moments"], "proof": "p55"}, {"ranked": ["moments"], "proof": "entry:fake"},
                       {"ranked": [["moments"]]}, None, TimeoutError()]:
            with self.subTest(result=result):
                choose.side_effect = [result]
                answer = main.item_intent(self.iid, self.request)
                self.assertEqual(answer["mode"], "fallback")
                self.assertEqual(answer["ranked"], [])
                self.assertNotIn("proof", answer)
        with self.assertRaises(ValidationError):
            main.IntentBody(source_version="x", instruction="test", options=["invented"])

    @patch.object(tasks, "choose_purpose")
    def test_no_request_on_blank_wrong_account_title_or_caption(self, choose):
        empty = self.request.model_copy(update={"instruction": "   "})
        self.assertEqual(main.item_intent(self.iid, empty)["mode"], "fallback")
        with db.tx() as c:
            c.execute("UPDATE videos SET depth='caption'")
        self.assertEqual(main.item_intent(self.iid, self.request)["mode"], "fallback")
        with db.tx() as c:
            c.execute("UPDATE videos SET depth='full',analysis_json=?", ('{"title_only":true}',))
        item = library.get_card(self.iid)
        req = self.request.model_copy(update={"source_version": item["source_version"]})
        self.assertEqual(main.item_intent(self.iid, req)["mode"], "fallback")
        self.addCleanup(library.reset_user, library.set_user("bob"))
        with self.assertRaises(HTTPException) as caught:
            main.item_intent(self.iid, req)
        self.assertEqual(caught.exception.status_code, 404)
        choose.assert_not_called()

    @patch.object(tasks, "choose_purpose")
    def test_stale_context_before_and_during_model_call(self, choose):
        def reanalyze(*_):
            with db.tx() as c:
                c.execute("UPDATE frames SET caption='Updated'")
            return {"ranked": ["frames"], "proof": "f0"}

        choose.side_effect = reanalyze
        for _ in range(2):
            with self.assertRaises(HTTPException) as caught:
                main.item_intent(self.iid, self.request)
            self.assertEqual(caught.exception.status_code, 409)
        choose.assert_called_once()
