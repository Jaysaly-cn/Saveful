"""Offline parsing cases. No downloader or HTTP requests."""
import os
import tempfile
import unittest
from unittest.mock import patch

_tmp = tempfile.TemporaryDirectory()
unittest.addModuleCleanup(_tmp.cleanup)
with patch.dict(os.environ, MOCK_AI="1", PYTHON_DOTENV_DISABLED="1", DATA_DIR=_tmp.name), \
        patch("dotenv.load_dotenv", return_value=False):
    from app.pipeline.fetch import FetchError, clean_url, platform_of


CASES = [
    ("【旅行】快看！https://b23.tv/AbC12，打开哔哩哔哩。", "https://b23.tv/AbC12", "bilibili"),
    ("复制（HTTPS://VM.TIKTOK.COM/AbC/?is_from_webapp=1&lang=en）", "https://VM.TIKTOK.COM/AbC/?is_from_webapp=1&lang=en", "tiktok"),
    ("转发「https://vt.tiktok.com/Zabc/」#视频", "https://vt.tiktok.com/Zabc/", "tiktok"),
    ("看这里https://youtu.be/abc?t=10&si=A%2BB==#part。", "https://youtu.be/abc?t=10&si=A%2BB==#part", "youtube"),
    ("(https://b23.tv/Abc!).", "https://b23.tv/Abc", "bilibili"),
    ("(https://m.youtube.com/watch?v=a&list=b).", "https://m.youtube.com/watch?v=a&list=b", "youtube"),
    ("分享 https://www.instagram.com/reel/a/?igsh=abc==…", "https://www.instagram.com/reel/a/?igsh=abc==", "instagram"),
    ("'http://instagr.am/p/abc/'", "http://instagr.am/p/abc/", "instagram"),
    ("https://m.bilibili.com/video/BV12?name=中文&x=1\u200b复制", "https://m.bilibili.com/video/BV12?name=中文&x=1", "bilibili"),
    ("https://www.bili2233.cn/Abc", "https://www.bili2233.cn/Abc", "bilibili"),
    ("(https://video.example.org:8443/path_(abc))", "https://video.example.org:8443/path_(abc)", "web"),
    ("https://tiktok.com.example.org/x?src=youtu.be", "https://tiktok.com.example.org/x?src=youtu.be", "web"),
    ("https://notinstagram.com/b23.tv", "https://notinstagram.com/b23.tv", "web"),
    ("https://bad https://youtu.be/abc https://b23.tv/b", "https://youtu.be/abc", "youtube"),
]
INVALID = [
    "", "没有视频链接", "b23.tv/abc", "ftp://youtu.be/a", "https://", "https:///x",
    "javascript:alert(1)", "xhttps://b23.tv/abc", "https://user:pw@youtu.be/abc",
    "http://localhost:8000/a", "https://127.0.0.1/a", "https://[::1]/a", "https://server.local/a",
    "https://bad..com/a", "https://-bad.com", "https://b23.tv:65536/a", "https://a.com:0/",
    "https://a.com:bad/", "https://a.com/%zz", "https://a.com\\@youtube.com/a",
]


class ShareLinks(unittest.TestCase):
    def test_share_text(self):
        for text, url, platform in CASES:
            with self.subTest(text=text):
                self.assertEqual(clean_url(text), url)
                self.assertEqual(platform_of(url), platform)
                self.assertEqual(clean_url(url), url)

    def test_invalid(self):
        for text in INVALID:
            with self.subTest(text=text), self.assertRaises(FetchError):
                clean_url(text)
