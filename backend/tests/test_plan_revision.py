"""Offline draft revisions using synthetic cards and a stubbed gateway."""
import json
import unittest
from unittest.mock import patch

from pydantic import ValidationError

from app import planner


class RevisionTests(unittest.TestCase):
    def setUp(self):
        self.cards = {i: {
            "id": i, "created_at": "today", "status": "done", "title": f"Video {i}",
            "entries": [{"id": f"key-{j}", "name": f"Place {j}", "description": "",
                         "fields": {}, "source": "video"} for j in range(30)],
        } for i in range(1, 9)}
        self.enterContext(patch.object(planner.library, "get_card", side_effect=lambda i, **kw: self.cards.get(i)))
        self.enterContext(patch.object(planner.settings, "mock_ai", False))
        self.gateway = self.enterContext(patch.object(planner.tasks, "_gateway")).return_value
        self.sources = [{"item_id": i, "created_at": "today"} for i in (1, 2)]
        self.steps = [{"item_id": i, "entry_id": "key-29", "action": f"Edited {i}"} for i in (2, 1)]
        self.revision = {"instruction": "Reverse order", "draft": {"title": "Edited", "steps": self.steps}}

    def request(self):
        return planner.DraftRequest(goal="Plan trip", sources=self.sources, revision=self.revision)

    def test_repeated_revision_uses_current_edits_and_anonymous_refs(self):
        def revise(messages, **kwargs):
            body = json.loads(messages[-1]["content"])
            self.assertEqual(body["goal"], "Plan trip")
            self.assertEqual(body["revision_instruction"], "Reverse order")
            self.assertNotIn("item_id", messages[-1]["content"])
            self.assertNotIn("key-29", messages[-1]["content"])
            draft = body["current_draft"]
            self.assertEqual(draft["title"], self.revision["draft"]["title"])
            self.assertEqual([s["action"] for s in draft["steps"]], [s["action"] for s in self.steps])
            return json.dumps({"title": "Revised", "steps": draft["steps"][::-1]})

        self.gateway.chat.side_effect = revise
        first = planner.draft(self.request())
        self.assertEqual(first["steps"], self.steps[::-1])
        self.steps = first["steps"]
        self.steps[0]["action"] = "Manual change"
        self.revision["draft"] = {"title": "Manual title", "steps": self.steps}
        self.assertEqual(planner.draft(self.request())["steps"], self.steps[::-1])

    def test_no_unselected_unknown_or_duplicate_steps(self):
        for invalid in ({"item_id": 3}, {"entry_id": "missing"}, {"item_id": 1}, {"action": " "}):
            with self.subTest(invalid=invalid), self.assertRaises(planner.DraftError):
                self.revision["draft"]["steps"] = [{**self.steps[0], **invalid}, self.steps[1]]
                planner.draft(self.request())
        self.gateway.chat.assert_not_called()

    def test_instruction_limits(self):
        for invalid in ("", "x" * 501, "  "):
            self.revision["instruction"] = invalid
            with self.assertRaises((ValidationError, planner.DraftError)):
                planner.draft(self.request())
        self.gateway.chat.assert_not_called()

    def test_pin_nine_references_from_one_video_with_eight_sources(self):
        self.sources = [{"item_id": i, "created_at": "today"} for i in self.cards]
        self.steps.extend([{**self.steps[0], "entry_id": f"key-{j}"} for j in range(19, 27)])
        with patch.object(planner.settings, "mock_ai", True):
            result = planner.draft(self.request())
        self.assertEqual(result, {"mode": "mock", "title": "Reverse order", "steps": self.steps})
        self.gateway.chat.assert_not_called()

    def test_incomplete_revision_not_silently_applied(self):
        self.gateway.chat.return_value = json.dumps({"steps": [
            {"ref": ref, "action": "Review"} for ref in ("e1", "e17", "fake")]})
        with self.assertRaises(planner.DraftError) as error:
            planner.draft(self.request())
        self.assertEqual(error.exception.status, 502)

    def test_original_source_changed_during_revision(self):
        def change(*args, **kwargs):
            self.cards[1]["entries"].pop()
            return json.dumps({"steps": [{"ref": ref, "action": "Review"} for ref in ("e2", "e18")]})

        self.gateway.chat.side_effect = change
        with self.assertRaises(planner.DraftError) as error:
            planner.draft(self.request())
        self.assertEqual(error.exception.status, 409)
