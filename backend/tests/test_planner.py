"""Regression checks for cross-video draft generation. No network calls or user data."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi import HTTPException
from pydantic import ValidationError

from app import db, library, main, planner
from app.ai import tasks
from app.config import settings


class DraftTests(unittest.TestCase):
    def setUp(self):
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(settings, "db_path", Path(tmp) / "plans.db"))
        self.enterContext(patch.object(settings, "mock_ai", False))
        self.addCleanup(library.reset_user, library.set_user("writer"))
        db.init_db()
        self.gateway = Mock()
        self.enterContext(patch.object(tasks, "_gateway", return_value=self.gateway))
        self.sources = [self.add("Park gate"), self.add("Footbridge")]
        self.body = planner.DraftRequest(goal="Plan my shoot", sources=self.sources)
        self.output = {"title": "My shoot", "steps": [
            {"ref": "e1", "action": "Frame the gate."}, {"ref": "e2", "action": "Photograph the bridge."}]}
        self.gateway.chat.return_value = json.dumps(self.output)

    def add(self, name, owner="writer"):
        with db.tx() as conn:
            vid = conn.execute("INSERT INTO videos(url_key,platform,duration) "
                               "VALUES (hex(randomblob(8)),'upload',65)").lastrowid
            iid = conn.execute("INSERT INTO items(user_id,video_id,status,instruction,custom_answer,created_at) "
                               "VALUES (?,?,'done','private purpose','personal answer','2026-01-01')",
                               (owner, vid)).lastrowid
        library.save_video_analysis(vid, {"title": name, "entries": [
            {"name": name, "t": "00:11", "kind": "place"}]}, "secret transcript", "full", [])
        return planner.Source(item_id=iid, created_at="2026-01-01")

    def test_minimal_context_and_resolved_evidence(self):
        self.add("Not selected")
        out = main.draft_plan(self.body)
        self.assertEqual((out["mode"], out["title"]), ("ai", "My shoot"))
        self.assertEqual([row["item_id"] for row in out["steps"]], [1, 2])
        for step in out["steps"]:
            entry = library.get_card(step["item_id"])["entries"][0]
            self.assertEqual(step["entry_id"], entry["id"])
        self.gateway.chat.assert_called_once()
        sent = self.gateway.chat.call_args.args[0][-1]["content"]
        for text in ("private purpose", "personal answer", "secret transcript", "Not selected", "item_id"):
            self.assertNotIn(text, sent)
        self.assertEqual(self.gateway.chat.call_args.kwargs["timeout"], 40)

    def test_no_cross_user_stale_or_duplicate_selection(self):
        for source in (self.add("Someone else's", "outsider"),
                       planner.Source(item_id=2, created_at="later"), self.sources[0]):
            with self.assertRaises(HTTPException) as err:
                main.draft_plan(planner.DraftRequest(goal="goal", sources=[self.sources[0], source]))
            self.assertIn(err.exception.status_code, (400, 409))
        self.gateway.chat.assert_not_called()

    def test_invalid_limits_rejected_before_generation(self):
        for sources in [self.sources[:1], self.sources * 5]:
            with self.assertRaises(ValidationError):
                planner.DraftRequest(goal="plan", sources=sources)
        with self.assertRaises(ValidationError):
            planner.DraftRequest(goal="x"*501, sources=self.sources)
        with self.assertRaises(HTTPException):
            main.draft_plan(planner.DraftRequest(goal="  ", sources=self.sources))
        self.gateway.chat.assert_not_called()

    def test_invalid_refs_duplicates_and_injected_metadata_ignored(self):
        self.output["steps"].extend([
            {"ref": "e3", "action": "Fabricated", "item_id": 99},
            {"ref": "e1", "action": "Duplicate"}, {"ref": [], "action": "Broken"}, None])
        self.output["steps"][0].update(item_id=99, t="00:45", entry_id="fake")
        self.gateway.chat.return_value = json.dumps(self.output)
        out = main.draft_plan(self.body)
        self.assertEqual(len(out["steps"]), 2)
        self.assertEqual(out["steps"][0]["item_id"], 1)
        self.assertNotIn("t", out["steps"][0])

    def test_insufficient_sources_or_bad_response_never_autofill(self):
        for payload in ({"steps": []}, {"steps": self.output["steps"][:1]},
                        {"steps": self.output["steps"]*6}, {"steps": "not a list"}, []):
            self.gateway.chat.return_value = json.dumps(payload)
            with self.assertRaises(HTTPException) as err:
                main.draft_plan(self.body)
            self.assertIn(err.exception.status_code, (422, 502))

    def test_deleted_during_generation(self):
        def generate(*args, **kwargs):
            with db.tx() as conn:
                conn.execute("DELETE FROM items WHERE id=1")
            return json.dumps(self.output)
        self.gateway.chat.side_effect = generate
        with self.assertRaises(HTTPException) as err:
            main.draft_plan(self.body)
        self.assertEqual(err.exception.status_code, 409)

    def test_reanalysis_invalidates_draft_before_and_during_generation(self):
        source = self.sources[0]
        source.source_version = library.get_card(source.item_id)["source_version"]
        body = planner.DraftRequest(goal="shoot", sources=self.sources)

        def generate(*args, **kwargs):
            with db.tx() as conn:
                conn.execute("INSERT INTO segments(video_id,start_s,text) VALUES(1,12,'New source context')")
            return json.dumps(self.output)

        self.gateway.chat.side_effect = generate
        # The same ID, creation time and entry ID survive reanalysis.
        for _ in range(2):
            with self.assertRaises(HTTPException) as err:
                main.draft_plan(body)
            self.assertEqual(err.exception.status_code, 409)
        self.gateway.chat.assert_called_once()

    def test_gateway_failure_does_not_leak_or_silently_mock(self):
        self.gateway.chat.side_effect = TimeoutError("sensitive gateway info")
        with self.assertRaises(HTTPException) as err:
            main.draft_plan(self.body)
        self.assertEqual(err.exception.status_code, 503)
        self.assertNotIn("sensitive", err.exception.detail)

    def test_mock_is_labelled(self):
        with patch.object(settings, "mock_ai", True):
            out = main.draft_plan(self.body)
        self.assertEqual((out["mode"], len(out["steps"])), ("mock", 2))
        self.gateway.chat.assert_not_called()

    def test_candidate_budget_keeps_late_relevant_entries(self):
        cards = [{"id": n, "title": "Trip", "entries": [
            {"id": str(i), "name": "Bicycle" if i == 30 else f"Walk {i}", "description": "",
             "source": "video", "fields": {}} for i in range(31)]} for n in range(8)]
        refs, groups = planner._candidates(cards, "Bicycle")
        self.assertEqual(len(refs), 48)
        for group in groups:
            self.assertEqual(group["entries"][0]["name"], "Bicycle")
