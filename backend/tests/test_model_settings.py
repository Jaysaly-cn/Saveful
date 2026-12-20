"""Local-only configuration, credential boundaries and provider selection."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app import main
from app.ai import gateway
from app.config import settings
from app.model_config import Models, ModelStore


class LocalModelTests(unittest.TestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = ModelStore(self.folder, Models())
        self.enterContext(patch.object(settings, "models", self.store))
        self.enterContext(patch.object(settings, "app_key", "local-test"))
        self.headers = {"X-Saveful-Local": "1", "X-App-Key": "local-test", "Origin": "http://localhost:8081"}
        self.client = TestClient(main.app, base_url="http://127.0.0.1:8000", headers=self.headers,
                                 client=("127.0.0.1", 3030))
        self.url = "/local/models"
        self.live = dict(mock_ai=False, gateway_base_url="https://chat.example/v1/",
                         llm_token="sample-credential", chat_model="ask", output_language="简体中文")

    def test_access_only_on_local_server(self):
        self.assertEqual(self.client.get(self.url).status_code, 200)
        for headers in ({"Origin": "https://example.org"}, {"Origin": "null"},
                        {"Host": "untrusted.example"}, {"X-Saveful-Local": ""}, {"X-Forwarded-For": "127.0.0.1"}):
            with self.subTest(headers=headers):
                self.assertEqual(self.client.put(self.url, headers=headers, json=self.live).status_code, 403)
        self.assertEqual(self.client.get(self.url, headers={"X-App-Key": ""}).status_code, 401)
        remote = TestClient(main.app, base_url="http://localhost", headers=self.headers, client=("192.0.2.2", 1234))
        self.assertEqual(remote.get(self.url).status_code, 403)
        self.assertFalse(self.store.path.exists())

    def test_write_only_keys_and_reload(self):
        payload = dict(self.live, video_base_url="https://video.example/v2", video_model="vision",
                       video_token="sample-vision")
        result = self.client.put(self.url, json=payload)
        self.assertEqual(result.status_code, 200)
        self.assertTrue(result.json()["has_key"] and result.json()["has_video_key"])
        for r in (result, self.client.get(self.url)):
            self.assertNotIn("sample-", r.text)
            self.assertNotIn("token", r.text)
            self.assertEqual(r.headers["cache-control"], "no-store")
        self.assertEqual(settings.output_language, "简体中文")
        self.assertEqual(ModelStore(self.folder, Models()).current, self.store.current)
        del payload["llm_token"], payload["video_token"]
        self.assertEqual(self.client.put(self.url, json=payload).status_code, 200)
        self.assertEqual(settings.video_token, "sample-vision")
        for name in ["gateway_base_url", "video_base_url"]:
            self.assertEqual(self.client.put(self.url, json={**payload, name: "https://new.example/v1"}).status_code, 400)
        payload.update(mock_ai=True, llm_token="", video_token="")
        self.assertEqual(self.client.put(self.url, json=payload).status_code, 200)
        self.assertNotIn("sample-", self.store.path.read_text())
        self.assertFalse(settings.llm_token or settings.video_token)
        self.assertTrue(settings.mock_ai)

    def test_no_secret_echo_or_partial_writes(self):
        for patch_data in [
            {"video_input": "unknown"}, {"llm_token": ["sample-credential"]}, {"enable_transcribe": True},
            {"gateway_base_url": "https://sample-credential@example.org"},
            {"gateway_base_url": "https://example.org?key=sample-credential"},
            {"gateway_base_url": "http://external.example.org"}, {"extra": "sample-credential"},
        ]:
            response = self.client.put(self.url, json={**self.live, **patch_data})
            self.assertEqual(response.status_code, 400)
            self.assertNotIn("sample-credential", response.text)
        with patch("app.model_config.os.replace", side_effect=OSError):
            self.assertEqual(self.client.put(self.url, json=self.live).status_code, 500)
        self.assertEqual(list(self.folder.iterdir()), [])
        self.assertTrue(settings.mock_ai)

    def test_preserve_environment_and_running_snapshot(self):
        initial = Models(**self.live)
        store = ModelStore(self.folder, initial)
        with store.use():
            update = dict(self.live, mock_ai=True)
            del update["llm_token"]
            store.save(update)
            self.assertFalse(store.active.mock_ai)
        self.assertTrue(store.active.mock_ai)
        self.assertNotIn("sample-credential", store.path.read_text())
        self.assertEqual(ModelStore(self.folder, initial).active.llm_token, initial.llm_token)
        store.save(dict(update, mock_ai=False))
        after_removal = ModelStore(self.folder, Models()).active
        self.assertFalse(after_removal.llm_token)
        self.assertTrue(after_removal.mock_ai)

    def test_probe_uses_candidate_without_saving(self):
        data = dict(self.live, video_model="vision", video_input="video_url",
                    video_base_url="http://localhost:9000/v1", video_token="vision-credential")
        with patch.object(gateway, "OpenAI") as client, patch.object(gateway, "DefaultHttpxClient"):
            reply = client.return_value.__enter__.return_value.chat.completions.create
            reply.return_value.choices[0].message.content = "blue"
            result = self.client.post(self.url + "/test", json=data)
            self.assertEqual(result.status_code, 200)
            self.assertEqual([c.kwargs["api_key"] for c in client.call_args_list],
                             ["sample-credential", "vision-credential"])
            self.assertEqual([c.kwargs["model"] for c in reply.call_args_list], ["ask", "vision"])
            self.assertIn("data:video/mp4;base64,", str(reply.call_args))
            reply.side_effect = RuntimeError("sample-credential")
            failed = self.client.post(self.url + "/test", json=data)
            self.assertEqual(failed.status_code, 502)
            self.assertNotIn("sample-credential", failed.text)
        self.assertTrue(settings.mock_ai)
        self.assertFalse(self.store.path.exists())
