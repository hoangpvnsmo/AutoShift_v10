"""Exercise Access renewal offline without storing any real credentials."""
import subprocess
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError

from runner import Client, access_token, reconnect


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


class ReconnectTests(unittest.TestCase):
    def setUp(self):
        self.sleep = self.enterContext(patch("runner.time.sleep"))
        self.client = Mock(spec=Client)
        self.proc = self.enterContext(patch("runner.subprocess.Popen")).return_value.__enter__.return_value
        self.proc.poll.return_value = self.proc.returncode = 0
        self.done = (b'{"schedule":{}}', b"")
        self.timeout = subprocess.TimeoutExpired("test", 3)
        self.job = {"job": {"id": 5, "workflow": "repair"}}
        self.active = {"running": True}
        self.closed = {"running": False}

    def run_job(self, responses):
        self.client.call.side_effect = [self.job, *responses]
        Client.once(self.client)
        return [c.args for c in self.client.call.call_args_list if c.args[0].endswith("/finish")]

    def test_idle_backoff_and_reconnect(self):
        self.client.call.side_effect = [TimeoutError()] * 5 + [{"job": None}]
        self.assertFalse(Client.once(self.client))
        self.assertEqual([c.args[0] for c in self.sleep.call_args_list], [5, 10, 30, 60, 60])

    def test_keep_same_repair_and_retry_delivery(self):
        self.proc.communicate.side_effect = [self.timeout, self.done]
        writes = self.run_job([ConnectionResetError(), self.active, self.active,
                               TimeoutError(), self.active, {"ok": True}])
        self.assertEqual(writes, [("/solver/5/finish", {"schedule": {}})] * 2)
        self.assertIsNone(self.proc.communicate.call_args_list[1].args[0])
        self.proc.kill.assert_not_called()

    def test_cancel_while_offline_stops_computation(self):
        self.proc.poll.return_value = None
        self.proc.communicate.side_effect = [self.timeout]
        self.assertEqual(self.run_job([HTTPError("", 503, "", {}, None), self.closed]), [])
        self.proc.kill.assert_called_once()

    def test_lost_ack_does_not_duplicate_finish(self):
        self.proc.communicate.return_value = self.done
        self.assertEqual(len(self.run_job([self.active, ConnectionResetError(), self.closed])), 1)

    def test_no_retry_on_forbidden_or_single_run(self):
        for error, enabled in [(HTTPError("", 403, "", {}, None), True), (TimeoutError(), False)]:
            with self.assertRaises(type(error)):
                reconnect(Mock(side_effect=error), "test", enabled)
            if isinstance(error, HTTPError):
                error.close()
        self.sleep.assert_not_called()

    @patch("runner.access_token", side_effect=["old", "new"])
    @patch.object(Client, "request")
    def test_disconnect_during_session_refresh(self, request, token):
        request.side_effect = [{"csrf":"first"}, HTTPError("", 401, "", {}, None),
                               TimeoutError(), {"csrf":"second"}, self.active]
        client = Client("https://example.invalid", "cf")
        self.assertEqual(reconnect(lambda: client.call("/solver/5/heartbeat", {}), "test"), self.active)
        self.assertEqual(client.headers["X-CSRF-Token"], "second")
