"""Standard-library client for wechat-bridge. Sending never retries."""
import http.client
import json
import re
import time
from contextlib import contextmanager
from urllib.parse import urlsplit


class BridgeHttpError(Exception):
    def __init__(self, status, body):
        self.status = status
        self.body = body
        super().__init__(f"bridge returned HTTP {status}")


class AmbiguousSendError(Exception):
    ambiguous = True


class WechatUseBridgeClient:
    def __init__(self, base_url="http://127.0.0.1:18400", bearer_token=None, timeout=60):
        url = urlsplit(base_url)
        if url.scheme not in ("http", "https") or not url.hostname or url.username is not None:
            raise ValueError("expected HTTP or HTTPS bridge URL without user info")
        self.url = url
        self.timeout = timeout
        self.headers = {"Authorization": f"Bearer {bearer_token}"} if bearer_token else {}

    @contextmanager
    def _request(self, method, path, payload=None):
        cls = http.client.HTTPSConnection if self.url.scheme == "https" else http.client.HTTPConnection
        conn = cls(self.url.hostname, self.url.port, timeout=self.timeout)
        headers = dict(self.headers)
        if payload is not None:
            headers["Content-Type"] = "application/json"
        else:
            headers["Accept"] = "text/event-stream"
        try:
            conn.request(method, self.url.path.rstrip("/") + path, payload, headers)
            with conn.getresponse() as res:
                if not 200 <= res.status < 300:
                    try:
                        body = res.read(1024).decode("utf8", "replace")
                    except (OSError, http.client.HTTPException):
                        body = ""
                    raise BridgeHttpError(res.status, body)
                yield res
        finally:
            conn.close()

    def send_text(self, wxid, text, mentions=None, *, request_id=None):
        if not isinstance(wxid, str) or not wxid.strip() or not isinstance(text, str) or not text:
            raise ValueError("wxid and text are required")
        data = {"wxid": wxid.strip(), "text": text}
        if request_id is not None:
            if not isinstance(request_id, str) or not re.fullmatch(r"[A-Za-z0-9_.:-]{1,128}", request_id):
                raise ValueError("invalid request_id")
            data["request_id"] = request_id
        if mentions is not None:
            if not isinstance(mentions, list) or not all(isinstance(x, str) and x.strip() for x in mentions):
                raise ValueError("mentions must be a list of IDs")
            data["mentions"] = mentions
        payload = json.dumps(data).encode()
        try:
            with self._request("POST", "/send", payload) as res:
                result = json.loads(res.read())
                if not isinstance(result, dict):
                    raise ValueError("expected a send result")
                return result
        except (OSError, http.client.HTTPException, ValueError) as exc:
            raise AmbiguousSendError("delivery unknown, do not retry") from exc

    def stream_messages(self, since=None, include_self=False, *, reconnect=False):
        if since is None:
            since = int(time.time())
        if type(since) is not int or since < 0:
            raise ValueError("since must be a nonnegative epoch second")
        boundary = None
        wait = 0.25
        while True:
            replay_time, replay = since, boundary
            start = since - 1 if replay is not None else since
            try:
                for row in self._stream_once(start):
                    when = row.get("create_time", row.get("timestamp"))
                    if reconnect and type(when) is int:
                        key = _stream_key(row)
                        if when == replay_time and replay is not None and key in replay:
                            continue
                        if when > since:
                            since, boundary, wait = when, set(), 0.25
                        if when == since and boundary is not None:
                            if key is None:
                                boundary = None
                            else:
                                boundary.add(key)
                                if len(boundary) >= 500:
                                    boundary = None
                    if include_self or not (row.get("sender_is_self") or row.get("fromSelf")):
                        yield row
            except (OSError, http.client.HTTPException):
                if not reconnect:
                    raise
            if not reconnect:
                return
            time.sleep(wait)
            wait = min(wait * 2, 10)

    def _stream_once(self, since):
        with self._request("GET", f"/messages/stream?since={since}") as res:
            data = []
            event = ""
            while True:
                raw = res.readline()
                line = raw.decode().rstrip("\r\n")
                if line.startswith("data:"):
                    data.append(line[5:].lstrip(" "))
                elif line.startswith("event:"):
                    event = line[6:].strip()
                elif not line:
                    if event == "error":
                        raise RuntimeError("bridge stream error")
                    if data:
                        text = "\n".join(data)
                        if text == "[DONE]":
                            return
                        obj = json.loads(text)
                        rows = obj if isinstance(obj, list) else obj.get("rows", [obj])
                        yield from rows
                    data, event = [], ""
                if not raw:
                    return


def _stream_key(row):
    chat = row.get("event_source") or row.get("chat_username") or row.get("wxid") or row.get("chatId")
    if not isinstance(chat, str) or not chat:
        return None
    for field in ("local_id", "messageId", "server_id"):
        value = row.get(field)
        if (type(value) is int and value > 0 or
                isinstance(value, str) and value.strip() and value != "0"):
            return chat, field, str(value)
    return None
