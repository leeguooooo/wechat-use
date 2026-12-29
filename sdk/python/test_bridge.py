import json
import os
import re
import subprocess
import unittest
from pathlib import Path
from urllib.request import urlopen
from unittest.mock import patch

from bridge import AmbiguousSendError, BridgeHttpError, WechatUseBridgeClient


class BridgeTests(unittest.TestCase):
    def setUp(self):
        root = Path(__file__).resolve().parents[2]
        proc = subprocess.Popen(["node", "tools/mock-bridge/server.mjs", "--port", "0"],
                                cwd=root, env={**os.environ, "WECHAT_BRIDGE_BEARER": "mock-key" if self._testMethodName in ("test_http", "test_receipts") else "", "WECHAT_BRIDGE_SHAPE": "native"}, stdout=subprocess.PIPE, text=True)
        self.addCleanup(proc.stdout.close)
        self.addCleanup(proc.wait, 5)
        self.addCleanup(proc.terminate)
        self.url = re.search(r"http://\S+", proc.stdout.readline()).group()
        self.client = WechatUseBridgeClient(self.url, timeout=4)

    def test_unknown_is_not_retried(self):
        for mode in ("empty", "malformed", "drop"):
            with self.assertRaises(AmbiguousSendError):
                self.client.send_text("wxid_mock_" + mode, "test")
        with urlopen(self.url + "/__mock/sent", timeout=4) as r:
            self.assertEqual(len(json.load(r)["sent"]), 3)

    def test_request_id(self):
        with self.assertRaises(ValueError):
            self.client.send_text("wxid_mock_bob", "hi", request_id="bad id")
        result = self.client.send_text("wxid_mock_bob", "hi", request_id="case-122")
        self.assertEqual(result["request_id"], "case-122")
        with urlopen(self.url + "/__mock/sent", timeout=4) as r:
            self.assertEqual(len(json.load(r)["sent"]), 1)

    def test_http(self):
        with self.assertRaises(BridgeHttpError) as err:
            self.client.send_text("wxid_mock_bob", "hi")
        self.assertEqual(err.exception.status, 401)

    def test_stream(self):
        with urlopen(self.url + "/chats", timeout=4) as r:
            last = max(x["last_timestamp"] or 0 for x in json.load(r)["rows"])

        for sender in ("wxid_mock_alice", "wxid_mock_bob"):
            if sender == "wxid_mock_bob":
                self.assertEqual(self.client.send_text(sender, "hello")["status"], "delivered")
            with urlopen(self.url + "/__mock/inject", json.dumps({"chatId": sender, "body": "test"}).encode(), timeout=4):
                pass
        with patch("bridge.time.time", return_value=last):
            stream = self.client.stream_messages()
            self.addCleanup(stream.close)
            self.assertEqual([next(stream)["message_content"] for _ in range(2)], ["test", "test"])

    def test_receipts(self):
        client = WechatUseBridgeClient(self.url, "mock-key", expected_account="wxid_mock_self")
        with self.assertRaises(ValueError):
            client.send_text("wxid_mock_bob", "hi", expected_account="other")
        with self.assertRaises(ValueError):
            client.send_receipt("id", expected_account="other")
        with self.assertRaises(AmbiguousSendError):
            client.send_text("wxid_mock_drop", "hi", request_id="a:1")
        self.assertEqual(client.send_receipt("a:1")["receipt"]["submission_state"], "unknown")
        self.assertIsNone(client.send_receipt("a:2")["receipt"])
        client.send_text("wxid_mock_bob", "hi", request_id="a:2")
        self.assertTrue(client.send_receipt("a:2")["receipt"]["delivered_verified"])

    def test_replay(self):
        row = {"chatId": "a", "messageId": "1", "timestamp": 15}
        second = dict(row, messageId="2")
        newer = dict(row, timestamp=16, fromSelf=True)
        with patch.object(self.client, "_stream_once", side_effect=[
                [row], [newer, row, second], BridgeHttpError(401, "")]) as fetch, patch("bridge.time.sleep"):
            it = self.client.stream_messages(10, reconnect=True)
            self.assertEqual([next(it), next(it)], [row, second])
            with self.assertRaises(BridgeHttpError):
                next(it)
            self.assertEqual([c.args[0] for c in fetch.call_args_list], [10, 14, 15])

    def test_reject_mismatched_receipt(self):
        from io import BytesIO
        client = WechatUseBridgeClient(self.url, "key", expected_account="self")
        with patch.object(client, "_request") as request:
            for data in [{"account_id": "self", "request_id": "x", "receipt": {"account_id": "other"}},
                         {"account_id": "self", "request_id": "y", "receipt": None},
                         {"account_id": "self", "request_id": "x"}]:
                request.return_value.__enter__.return_value = BytesIO(json.dumps(data).encode())
                with self.assertRaises(ValueError):
                    client.send_receipt("x")
            with self.assertRaises(AmbiguousSendError):
                request.return_value.__enter__.return_value = BytesIO(b'{"account_id":"other","request_id":"x"}')
                client.send_text("peer", "hi", request_id="x")
