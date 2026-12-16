"""Exercise Access renewal offline without storing any real credentials."""
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError

from runner import Client, access_token


class AccessTests(unittest.TestCase):
    @patch("runner.subprocess.run")
    def test_cached_session(self, run):
        run.return_value = Mock(returncode=0, stdout=b"demo.test.cached")
        self.assertEqual(access_token("cf", "https://example.invalid"), "demo.test.cached")
        self.assertEqual(run.call_count, 1)

    @patch("runner.subprocess.run")
    def test_login_if_expired(self, run):
        run.side_effect = [Mock(returncode=1, stdout=b""), Mock(returncode=0),
                           Mock(returncode=0, stdout=b"demo.test.fresh")]
        self.assertEqual(access_token("cf", "https://example.invalid"), "demo.test.fresh")
        self.assertEqual([c.args[0][2] for c in run.call_args_list], ["token", "login", "token"])

    @patch("runner.access_token", side_effect=["old", "new"])
    @patch.object(Client, "request")
    def test_finish_renews_csrf_and_keeps_result(self, request, token):
        request.side_effect = [{"csrf": "first"}, HTTPError("", 302, "", {}, None),
                               {"csrf": "second"}, {"ok": True}]
        client = Client("https://example.invalid", "cf")
        result = {"schedule": {}}
        self.assertTrue(client.call("/solver/5/finish", result)["ok"])
        self.assertEqual(request.call_args_list[1], request.call_args_list[3])
        self.assertEqual(client.headers["X-CSRF-Token"], "second")
        self.assertEqual(client.headers["Cookie"], "CF_Authorization=new")

    @patch("runner.access_token", return_value="old")
    @patch.object(Client, "request")
    def test_no_retry_on_denial_or_server_error(self, request, token):
        for code in (403, 500):
            request.side_effect = [{"csrf": "first"}, HTTPError("", code, "", {}, None)]
            client = Client("https://example.invalid", "cf")
            with self.assertRaises(HTTPError) as denied:
                client.call("/solver/claim", {})
            denied.exception.close()
        self.assertEqual(token.call_count, 2)
