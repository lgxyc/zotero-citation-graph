import json
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import library
import link_paper


class DesktopTests(unittest.TestCase):
    def test_snapshot_rejects_library_change(self):
        headers = {"Total-Results": "1", "Last-Modified-Version": "8"}
        pages = [([{"key": "ABCDEFGH"}], headers), ([], {**headers, "Last-Modified-Version": "9"})]
        with patch.object(library, "page", side_effect=pages), self.assertRaises(ValueError):
            library.inventory()

    def test_remote_files_are_rejected(self):
        for url in (b"https://example.org/test.pdf", b"file://example.org/test.pdf"):
            with patch.object(library, "read", return_value=(url, {})), self.assertRaises(ValueError):
                library.pdf_path("ABCDEFGH")

    def test_unprefixed_title_and_local_pdf(self):
        title = "A study without a number"
        self.assertEqual(link_paper.normalized(title), "astudywithoutanumber")
        with TemporaryDirectory() as tmp:
            path = Path(tmp).resolve() / "a b.pdf"
            path.write_bytes(b"test")
            with patch.object(library, "read", return_value=(path.as_uri().encode(), {})):
                self.assertEqual(library.pdf_path("ABCDEFGH"), path)


class WriteTests(unittest.TestCase):
    def test_single_use_permissions_and_versioned_updates(self):
        requests = []

        def respond(method, path, body=None, headers=None):
            requests.append((method, path, body, headers))
            if method == "GET":
                return b"{}", {"Zotero-Server-ID": "test-instance"}
            self.assertEqual(headers["Zotero-Server-ID"], "test-instance")
            if method == "POST":
                self.assertEqual(path, "/api/local/authorize")
                return b'{"key":"test-only","remember":false}', {}
            self.assertEqual(headers["If-Unmodified-Since-Version"], "7")
            self.assertEqual(headers["Zotero-API-Key"], "test-only")
            self.assertEqual(json.loads(body), {"relations": {}})
            return b"", {}

        with patch.object(library, "request", side_effect=respond):
            writer = library.LocalWriter()
            for key in ("AAAAAAAA", "BBBBBBBB"):
                writer.update_item({"key": key, "version": 7, "relations": {}})
        self.assertEqual([r[0] for r in requests], ["GET", "POST", "PATCH", "POST", "PATCH"])

    def test_denial_and_version_conflict_stop_without_retry(self):
        for status, calls in [(403, 2), (412, 3)]:
            responses = [(b"", {"Zotero-Server-ID": "server"})]
            if status == 412:
                responses.append((b'{"key":"test-only"}', {}))
            responses.append(ValueError(str(status)))
            with patch.object(library, "request", side_effect=responses) as send:
                with self.assertRaisesRegex(ValueError, str(status)):
                    library.LocalWriter().update_item({"key": "AAAAAAAA", "version": 1, "relations": {}})
                self.assertEqual(send.call_count, calls)
