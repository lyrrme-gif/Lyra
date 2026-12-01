"""Discord desktop RPC client: frame codec + a pure state machine (RpcSession) + a thin pipe runner (DiscordRpc).

NOT verified against the current Discord developer docs (the protocol notes came from another session): the opcodes,
event names and payload shapes below are the commonly documented ones; check them when the real connection is first
tried. Everything that talks to the pipe is isolated in `PipeTransport` / `DiscordRpc`; `RpcSession` does no I/O
(it gets a `send(op, payload)` callable) so it is tested with a fake pipe (tests/features/test_discord_rpc.py).

Frame = int32 LE opcode + int32 LE length + UTF-8 JSON. Opcodes: 0 handshake, 1 frame, 2 close, 3 ping, 4 pong.
Flow: handshake {v:1, client_id} -> READY -> (stored token ? AUTHENTICATE : AUTHORIZE -> code -> exchange -> AUTHENTICATE)
-> SUBSCRIBE events -> GET_SELECTED_VOICE_CHANNEL + GET_VOICE_SETTINGS. Only the local Discord app is used (no user token).
"""
from __future__ import annotations

import json
import queue
import re
import struct
import threading
import time
import uuid
from typing import Callable, Optional

OP_HANDSHAKE, OP_FRAME, OP_CLOSE, OP_PING, OP_PONG = 0, 1, 2, 3, 4
SCOPES = ["rpc", "rpc.voice.read", "rpc.voice.write"]
# Asked for on top of SCOPES (one extra approval in Discord): notifications (a ringing call / DM may arrive as one) and the
# text of the call's channel. If Discord refuses them the connection keeps working with SCOPES only.
OPTIONAL_SCOPES = ["rpc.notifications.read", "messages.read"]
MAX_FRAME = 1 << 20
MAX_MESSAGES = 8                                   # newest chat lines kept for the expanded island

GLOBAL_EVENTS = ("VOICE_CHANNEL_SELECT", "VOICE_SETTINGS_UPDATE", "VOICE_CONNECTION_STATUS", "NOTIFICATION_CREATE")
CHANNEL_EVENTS = ("VOICE_STATE_CREATE", "VOICE_STATE_UPDATE", "VOICE_STATE_DELETE", "SPEAKING_START", "SPEAKING_STOP",
                  "MESSAGE_CREATE")
OPTIONAL_EVENTS = ("NOTIFICATION_CREATE", "VOICE_CONNECTION_STATUS", "MESSAGE_CREATE")   # a refusal is only logged
# NOT verified against a real call: the wording Discord puts in NOTIFICATION_CREATE for a ringing call is a guess
# (the service logs every notification so the real text can be seen and this pattern fixed).
CALL_RE = re.compile(r"\b(is calling|calling you|incoming (?:voice |video )?call|started a (?:voice |video )?call|ringing)\b",
                     re.IGNORECASE)


# ---------------------------------------------------------------- frame codec
def encode_frame(op: int, payload: dict) -> bytes:
    data = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    return struct.pack("<ii", op, len(data)) + data


class FrameReader:
    """Feed raw bytes, get complete (opcode, payload) frames back; partial frames wait for more bytes."""

    def __init__(self):
        self._buf = b""

    def feed(self, chunk: bytes) -> list:
        self._buf += chunk
        out = []
        while len(self._buf) >= 8:
            op, n = struct.unpack("<ii", self._buf[:8])
            if n < 0 or n > MAX_FRAME:
                self._buf = b""
                raise ValueError(f"bad frame length {n}")
            if len(self._buf) < 8 + n:
                break
            raw, self._buf = self._buf[8:8 + n], self._buf[8 + n:]
            try:
                out.append((op, json.loads(raw.decode("utf-8")) if raw else {}))
            except ValueError:
                continue                                  # one bad frame must not kill the connection
        return out


# ---------------------------------------------------------------- state
def _avatar_url(user_id: str, avatar: Optional[str]) -> str:
    return f"https://cdn.discordapp.com/avatars/{user_id}/{avatar}.png?size=64" if user_id and avatar else ""


def _member(entry: dict) -> Optional[dict]:
    """One voice state entry ({user, nick, voice_state:{...}, mute, deaf}) -> our flat member dict."""
    user = entry.get("user") or {}
    uid = str(user.get("id") or "")
    if not uid:
        return None
    vs = entry.get("voice_state") or {}
    name = entry.get("nick") or user.get("global_name") or user.get("username") or "Unknown"
    return {
        "id": uid,
        "name": name,
        "avatar": _avatar_url(uid, user.get("avatar")),
        "muted": bool(vs.get("self_mute") or vs.get("mute") or entry.get("mute")),
        "deafened": bool(vs.get("self_deaf") or vs.get("deaf")),
    }


def _ms(value) -> Optional[int]:
    """A ping from Discord (number, maybe a float) -> whole milliseconds, None when missing / not a number."""
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return None


def _channel_type(value) -> int:
    """Discord channel type number (1 DM, 2 server voice, 3 group DM); 0 when missing / not a number."""
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def _message(msg: dict, self_id: str = "") -> Optional[dict]:
    """One Discord message object -> our flat chat line {id, author, avatar, text, ts, mine}. None without an id."""
    if not isinstance(msg, dict) or not msg.get("id"):
        return None
    author = msg.get("author") or {}
    aid = str(author.get("id") or "")
    text = " ".join(str(msg.get("content") or "").split())
    if not text:
        if msg.get("type") == 3:
            text = "Call"
        elif msg.get("attachments"):
            text = "(attachment)"
        elif msg.get("embeds"):
            text = "(embed)"
    return {
        "id": str(msg["id"]),
        "author": author.get("global_name") or author.get("username") or "Unknown",
        "avatar": _avatar_url(aid, author.get("avatar")),
        "text": text if len(text) <= 300 else text[:299] + "…",
        "ts": str(msg.get("timestamp") or ""),
        "mine": bool(aid and aid == self_id),
    }


class DiscordState:
    def __init__(self):
        self.reset()

    def reset(self):
        self.connected = False            # pipe + authenticated
        self.self_id = ""
        self.channel_id = ""
        self.channel_name = ""
        self.channel_type = 0             # Discord channel type: 1 DM, 2 server voice, 3 group DM (0 = unknown)
        self.members: dict = {}
        self.speaking: set = set()
        self.self_mute = False
        self.self_deaf = False
        self.unread = 0                   # NOTIFICATION_CREATE counter (reset by the UI / bridge)
        self.conn_state = ""              # VOICE_CONNECTION_STATUS: VOICE_CONNECTED, ...
        self.ping: Optional[int] = None
        self.avg_ping: Optional[int] = None
        self.messages: list = []          # newest chat lines of the call's channel (MESSAGE_CREATE), oldest first

    def title(self) -> str:
        """What the expanded island calls the call: the server channel name, or the other person in a DM."""
        if self.channel_type in (1, 3) or not self.channel_name:
            others = [m["name"] for m in self.members.values() if m["id"] != self.self_id]
            if others:
                return ", ".join(others[:3]) + (f" +{len(others) - 3}" if len(others) > 3 else "")
        return self.channel_name

    def snapshot(self) -> dict:
        return {
            "connected": self.connected,
            "inVoice": bool(self.channel_id),
            "channelId": self.channel_id,
            "channel": self.channel_name,
            "title": self.title(),
            "channelType": self.channel_type,
            "members": [dict(m, speaking=(m["id"] in self.speaking)) for m in self.members.values()],
            "selfMute": self.self_mute,
            "selfDeaf": self.self_deaf,
            "unread": self.unread,
            "connection": {"state": self.conn_state, "ping": self.ping, "avgPing": self.avg_ping},
            "messages": [dict(m) for m in self.messages],
        }


# ---------------------------------------------------------------- session (no I/O)
class RpcSession:
    """Protocol state machine. `send(op, payload)` writes a frame; callbacks (all optional, called from the reader thread):
    on_change(snapshot)            state changed, push it to the UI
    on_notice(text, channel)       someone else joined / left the user's channel
    on_authorize_code(code)        the user approved in Discord: exchange the code, then call authenticate(token)
    on_token_rejected()            the stored token no longer works (forget it)
    on_error(text)                 a command failed in a way worth showing in Settings
    """

    def __init__(self, client_id: str, send: Callable[[int, dict], None], token: str = "",
                 on_change=None, on_notice=None, on_authorize_code=None, on_token_rejected=None, on_error=None,
                 on_notification=None, on_call=None, on_debug=None, ask_extended=True, on_extended_declined=None):
        self.client_id = client_id
        self.send = send
        self.token = token
        self.state = DiscordState()
        self.ask_extended = ask_extended                          # also ask for OPTIONAL_SCOPES (notifications, messages)
        self.on_extended_declined = on_extended_declined or (lambda: None)
        self.on_change = on_change or (lambda s: None)
        self.on_notice = on_notice or (lambda t, c: None)
        self.on_notification = on_notification or (lambda title, body: None)
        self.on_call = on_call or (lambda title, body: None)
        self.on_debug = on_debug or (lambda evt, data: None)     # every DISPATCH event except SPEAKING_* (diagnostics)
        self.on_authorize_code = on_authorize_code or (lambda c: None)
        self.on_token_rejected = on_token_rejected or (lambda: None)
        self.on_error = on_error or (lambda t: None)
        self._pending: dict = {}          # nonce -> command name
        self._subscribed_channel = ""
        self._subscribed: set = set()     # global events Discord accepted on this connection
        self._asked_more = False          # the stored token lacked OPTIONAL_SCOPES and we asked once to add them
        self._extended_requested = False  # the AUTHORIZE in flight asked for OPTIONAL_SCOPES too
        self.sub_errors: dict = {}        # event -> why Discord refused the subscription
        self.scopes: list = []            # scopes the token really has (AUTHENTICATE response); [] = not known yet

    def _debug(self, evt: str, data) -> None:
        try:
            self.on_debug(evt, data)
        except Exception:                 # diagnostics must never break the connection
            pass
    # ---- outgoing
    def start(self):
        self.send(OP_HANDSHAKE, {"v": 1, "client_id": self.client_id})

    def command(self, cmd: str, args: Optional[dict] = None) -> str:
        nonce = uuid.uuid4().hex
        self._pending[nonce] = cmd
        self.send(OP_FRAME, {"cmd": cmd, "args": args or {}, "nonce": nonce})
        return nonce

    def authenticate(self, token: str):
        self.token = token
        self.command("AUTHENTICATE", {"access_token": token})

    def _authorize(self, extended: Optional[bool] = None):
        ext = self.ask_extended if extended is None else extended
        self._extended_requested = bool(ext)
        self.command("AUTHORIZE", {"client_id": self.client_id, "scopes": SCOPES + (OPTIONAL_SCOPES if ext else [])})

    def set_mute(self, value: bool):
        self.command("SET_VOICE_SETTINGS", {"mute": bool(value)})

    def set_deaf(self, value: bool):
        self.command("SET_VOICE_SETTINGS", {"deaf": bool(value)})

    def leave_channel(self):
        self.command("SELECT_VOICE_CHANNEL", {"channel_id": None})

    def _subscribe(self, evt: str, args: Optional[dict] = None, unsubscribe: bool = False):
        nonce = uuid.uuid4().hex
        self._pending[nonce] = ("UNSUBSCRIBE:" if unsubscribe else "SUBSCRIBE:") + evt     # so a refusal can be named
        self.send(OP_FRAME, {"cmd": "UNSUBSCRIBE" if unsubscribe else "SUBSCRIBE", "evt": evt,
                             "args": args or {}, "nonce": nonce})

    # ---- incoming
    def handle(self, op: int, payload: dict):
        if op == OP_PING:
            self.send(OP_PONG, payload)
        elif op == OP_CLOSE:
            self.state.connected = False
            self.on_change(self.state.snapshot())
        elif op == OP_FRAME:
            if payload.get("evt") == "ERROR" or (payload.get("data") or {}).get("code") in (4000, 4001, 4002, 4003):
                self._on_error_frame(payload)
            elif payload.get("cmd") == "DISPATCH":
                self._on_event(payload.get("evt") or "", payload.get("data") or {})
            else:
                self._on_response(payload)

    def _on_error_frame(self, payload: dict):
        cmd = self._pending.pop(payload.get("nonce"), "")
        msg = (payload.get("data") or {}).get("message") or "Discord returned an error"
        if cmd.startswith(("SUBSCRIBE:", "UNSUBSCRIBE:")):
            evt = cmd.split(":", 1)[1]
            if cmd.startswith("SUBSCRIBE:"):
                self.sub_errors[evt] = msg
                self._debug("SUBSCRIBE_REFUSED", {"event": evt, "message": msg})      # logged so a refusal is never silent
                if evt not in OPTIONAL_EVENTS:
                    self.on_error(f"{evt}: {msg}")
        elif cmd == "GET_CHANNEL":
            self._debug("GET_CHANNEL_REFUSED", {"message": msg})                        # no messages.read: previews stay empty
        elif cmd == "AUTHENTICATE":
            self.token = ""
            self.on_token_rejected()
            self._authorize()                 # the stored token is stale: ask the user again
        elif cmd == "AUTHORIZE":
            if self._extended_requested and self.state.connected:
                self._debug("AUTHORIZE_REFUSED", {"extended": True, "scopes": SCOPES + OPTIONAL_SCOPES, "message": msg})   # Discord's own reason, so a refused messages.read is never a guess
                self.on_extended_declined()   # the one-time re-authorize for the extra scopes was refused: keep working
            else:
                self.on_error("Discord authorization failed: " + msg)
        else:
            self.on_error(f"{cmd or 'Discord'}: {msg}")

    def _on_event(self, evt: str, data: dict):
        st = self.state
        if evt not in ("SPEAKING_START", "SPEAKING_STOP"):
            try:
                self.on_debug(evt, data)
            except Exception:                              # diagnostics must never break the connection
                pass
        if evt == "READY":
            if self.token:
                self.authenticate(self.token)
            else:
                self._authorize()
        elif evt == "VOICE_CHANNEL_SELECT":
            cid = str(data.get("channel_id") or "")
            if cid:
                self.command("GET_SELECTED_VOICE_CHANNEL")
            else:
                self._set_channel("", "", [])
        elif evt in ("VOICE_STATE_CREATE", "VOICE_STATE_UPDATE"):
            m = _member(data)
            if m:
                new = m["id"] not in st.members
                st.members[m["id"]] = m
                if evt == "VOICE_STATE_CREATE" and new and m["id"] != st.self_id:
                    self.on_notice(f"{m['name']} joined", st.channel_name)
                self.on_change(st.snapshot())
        elif evt == "VOICE_STATE_DELETE":
            m = _member(data)
            if m:
                old = st.members.pop(m["id"], None)
                st.speaking.discard(m["id"])
                if old and m["id"] != st.self_id:
                    self.on_notice(f"{old['name']} left", st.channel_name)
                self.on_change(st.snapshot())
        elif evt in ("SPEAKING_START", "SPEAKING_STOP"):
            uid = str(data.get("user_id") or "")
            if uid:
                (st.speaking.add if evt == "SPEAKING_START" else st.speaking.discard)(uid)
                self.on_change(st.snapshot())
        elif evt == "VOICE_SETTINGS_UPDATE":
            self._apply_settings(data)
        elif evt == "VOICE_CONNECTION_STATUS":
            st.conn_state = str(data.get("state") or "")
            pings = [p for p in (data.get("pings") or []) if isinstance(p, (int, float))]
            st.ping = _ms(data.get("last_ping")) if data.get("last_ping") is not None else (_ms(pings[-1]) if pings else None)
            st.avg_ping = _ms(data.get("average_ping"))
            if st.conn_state == "DISCONNECTED" or st.conn_state.endswith("_DISCONNECTED"):
                st.ping = st.avg_ping = None
            self.on_change(st.snapshot())
        elif evt == "MESSAGE_CREATE":
            cid = str(data.get("channel_id") or "")
            line = _message(data.get("message") or {}, st.self_id)
            if line and st.channel_id and (not cid or cid == st.channel_id):
                self._add_messages([line])
                self.on_change(st.snapshot())
        elif evt == "NOTIFICATION_CREATE":
            title = str(data.get("title") or "")
            body = str(data.get("body") or "")
            self.on_notification(title, body)
            is_call = (data.get("message") or {}).get("type") == 3 or bool(CALL_RE.search(f"{title} {body}"))
            if is_call:
                self.on_call(title, body)              # a ringing call is not an unread message
            else:
                st.unread += 1
                self.on_change(st.snapshot())

    def _add_messages(self, lines: list) -> None:
        """Merge chat lines into the call's list: no duplicates, oldest first (snowflake ids grow with time), newest MAX_MESSAGES."""
        by_id = {m["id"]: m for m in self.state.messages}
        for line in lines:
            by_id[line["id"]] = line
        ordered = sorted(by_id.values(), key=lambda m: (len(m["id"]), m["id"]))
        self.state.messages = ordered[-MAX_MESSAGES:]

    def _on_response(self, payload: dict):
        cmd = self._pending.pop(payload.get("nonce"), payload.get("cmd") or "")
        data = payload.get("data") or {}
        st = self.state
        if cmd == "AUTHORIZE":
            code = data.get("code")
            if code:
                self.on_authorize_code(code)
        elif cmd == "AUTHENTICATE":
            st.self_id = str((data.get("user") or {}).get("id") or "")
            st.connected = True
            granted = data.get("scopes")
            if isinstance(granted, list):
                self.scopes = [str(s) for s in granted]
                if self.ask_extended and any(s not in self.scopes for s in OPTIONAL_SCOPES):
                    if self._asked_more or self._extended_requested:
                        self.on_extended_declined()      # asked already and still not granted: stop asking
                    else:
                        self._asked_more = True          # one-time re-authorize; the connection keeps working meanwhile
                        self._authorize(True)
            for evt in GLOBAL_EVENTS:
                if evt not in self._subscribed:
                    self._subscribe(evt)
            self.command("GET_VOICE_SETTINGS")
            self.command("GET_SELECTED_VOICE_CHANNEL")
            self.on_change(st.snapshot())
        elif cmd.startswith("SUBSCRIBE:"):
            self._subscribed.add(cmd.split(":", 1)[1])
            self.sub_errors.pop(cmd.split(":", 1)[1], None)
        elif cmd == "GET_VOICE_SETTINGS":
            self._apply_settings(data)
        elif cmd == "GET_SELECTED_VOICE_CHANNEL":
            if data and data.get("id"):
                members = [m for m in (_member(e) for e in data.get("voice_states") or []) if m]
                self._set_channel(str(data["id"]), data.get("name") or "Voice", members, _channel_type(data.get("type")))
            else:
                self._set_channel("", "", [])
        elif cmd == "GET_CHANNEL":
            if data and str(data.get("id") or "") == st.channel_id:
                lines = [m for m in (_message(x, st.self_id) for x in data.get("messages") or []) if m]
                self._add_messages(lines)                # merged with lines that arrived live while this was in flight
                self.on_change(st.snapshot())

    def _apply_settings(self, data: dict):
        st = self.state
        if "mute" in data:
            st.self_mute = bool(data["mute"])
        if "deaf" in data:
            st.self_deaf = bool(data["deaf"])
        self.on_change(st.snapshot())

    def _set_channel(self, cid: str, name: str, members: list, ctype: int = 0):
        st = self.state
        if self._subscribed_channel and self._subscribed_channel != cid:
            for evt in CHANNEL_EVENTS:
                self._subscribe(evt, {"channel_id": self._subscribed_channel}, unsubscribe=True)
            self._subscribed_channel = ""
        if cid != st.channel_id:                           # another call (or none): nothing of the old one stays
            st.messages = []
            st.conn_state, st.ping, st.avg_ping = "", None, None
        st.channel_id, st.channel_name, st.channel_type = cid, name, ctype
        st.members = {m["id"]: m for m in members}
        st.speaking.clear()
        if cid and self._subscribed_channel != cid:
            for evt in CHANNEL_EVENTS:
                self._subscribe(evt, {"channel_id": cid})
            self._subscribed_channel = cid
            if "messages.read" in self.scopes:
                self.command("GET_CHANNEL", {"channel_id": cid})   # the last lines, for the expanded island
        self.on_change(st.snapshot())


# ---------------------------------------------------------------- pipe runner (Windows named pipe)
class PipeTransport:
    """`\\\\.\\pipe\\discord-ipc-0..9`: opened like a file. Tries every index; raises OSError if Discord is not running.

    ONE thread does ALL the I/O (DiscordRpc._run): a synchronous Windows handle serializes reads and writes, so a blocking
    read in one thread makes a write from another thread wait until Discord happens to send something (mute / deafen /
    leave then never arrived while the channel was quiet). `read()` therefore only reads what `PeekNamedPipe` says is
    there and returns None after a short wait, so the owner can write in between."""

    POLL_S = 0.05                       # how long read() waits for data before returning None
    STEP_S = 0.01

    def __init__(self):
        self._f = None

    def open(self):
        last = None
        for i in range(10):
            try:
                self._f = open(rf"\\.\pipe\discord-ipc-{i}", "r+b", buffering=0)
                return
            except OSError as e:
                last = e
        raise last or OSError("Discord pipe not found")

    def write(self, data: bytes):
        self._f.write(data)

    def _available(self) -> int:
        import ctypes
        import msvcrt
        from ctypes import wintypes
        k32 = ctypes.WinDLL("kernel32", use_last_error=True)
        k32.PeekNamedPipe.argtypes = [wintypes.HANDLE, wintypes.LPVOID, wintypes.DWORD, wintypes.LPDWORD,
                                      wintypes.LPDWORD, wintypes.LPDWORD]
        k32.PeekNamedPipe.restype = wintypes.BOOL
        avail = wintypes.DWORD(0)
        if not k32.PeekNamedPipe(msvcrt.get_osfhandle(self._f.fileno()), None, 0, None, ctypes.byref(avail), None):
            raise OSError("Discord pipe closed")
        return int(avail.value)

    def read(self, n: int = 4096):
        """Bytes that are there now (up to n), None if nothing arrived within POLL_S, b"" never (a closed pipe raises OSError)."""
        deadline = time.monotonic() + self.POLL_S
        while True:
            avail = self._available()
            if avail:
                return self._f.read(min(avail, n)) or b""
            if time.monotonic() >= deadline:
                return None
            time.sleep(self.STEP_S)

    def close(self):
        try:
            if self._f:
                self._f.close()
        except OSError:
            pass
        self._f = None


class DiscordRpc:
    """Owns the reader thread: connect, run the session, reconnect with back-off while enabled. `transport_factory` is
    swappable for tests. Token storage + the OAuth code exchange are injected (plugin supplies them)."""

    def __init__(self, client_id: str, token_load: Callable[[], str], token_save: Callable[[str], None],
                 exchange_code: Callable[[str], str], on_change=None, on_notice=None, on_status=None,
                 transport_factory: Callable[[], object] = PipeTransport, on_notification=None, on_call=None,
                 on_debug=None, ask_extended: Callable[[], bool] = lambda: True, on_extended_declined=None):
        self.client_id = client_id
        self._token_load, self._token_save, self._exchange = token_load, token_save, exchange_code
        self._ask_extended = ask_extended                   # asked per connection: False once the user declined the extra scopes
        self.on_extended_declined = on_extended_declined or (lambda: None)
        self.on_change = on_change or (lambda s: None)
        self.on_notice = on_notice or (lambda t, c: None)
        self.on_status = on_status or (lambda s: None)
        self.on_notification = on_notification or (lambda title, body: None)
        self.on_call = on_call or (lambda title, body: None)
        self.on_debug = on_debug or (lambda evt, data: None)
        self._factory = transport_factory
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self.session: Optional[RpcSession] = None
        self._lock = threading.Lock()

    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="discord-rpc", daemon=True)
        self._thread.start()

    def stop(self):
        self._stop.set()

    # control (called from the bridge); no-ops when not connected
    def mute(self, value: bool):
        s = self.session
        if s and s.state.connected:
            s.set_mute(value)

    def deafen(self, value: bool):
        s = self.session
        if s and s.state.connected:
            s.set_deaf(value)

    def leave(self):
        s = self.session
        if s and s.state.connected:
            s.leave_channel()

    def clear_unread(self):
        s = self.session
        if s:
            s.state.unread = 0
            self.on_change(s.state.snapshot())

    def snapshot(self) -> dict:
        s = self.session
        return s.state.snapshot() if s else DiscordState().snapshot()

    def _queue_sender(self, out):
        """`send` for one connection: only queues the frame. The reader thread writes it (see PipeTransport: one thread
        does all the I/O). Called from any thread (the RPC thread itself, or the bridge for mute / deafen / leave)."""
        def send(op, payload):
            out.put(encode_frame(op, payload))
        return send

    @staticmethod
    def _flush(tr, out):
        while True:
            try:
                data = out.get_nowait()
            except queue.Empty:
                return
            tr.write(data)

    def _run(self):
        delay = 2.0
        while not self._stop.is_set():
            tr = self._factory()
            try:
                tr.open()
            except OSError:
                self.on_status("Discord is not running")
                self._stop.wait(delay)
                delay = min(delay * 1.5, 30.0)
                continue
            delay = 2.0
            self.on_status("Connecting")
            out = queue.SimpleQueue()                     # frames to write; a new one per connection (no stale frames)
            sess = RpcSession(
                self.client_id, self._queue_sender(out), token=self._token_load(),
                on_change=self.on_change, on_notice=self.on_notice,
                on_authorize_code=lambda code: self._finish_auth(sess, code),
                on_token_rejected=lambda: self._token_save(""),
                on_error=lambda t: self.on_status(t),
                on_notification=self.on_notification, on_call=self.on_call, on_debug=self.on_debug,
                ask_extended=bool(self._ask_extended()), on_extended_declined=self.on_extended_declined,
            )
            self.session = sess
            reader = FrameReader()
            try:
                sess.start()
                while not self._stop.is_set():
                    self._flush(tr, out)                  # writes first: mute / deafen / leave go out within one poll
                    chunk = tr.read()
                    if chunk is None:                     # nothing arrived yet (PipeTransport polls): loop, flush again
                        continue
                    if not chunk:
                        break
                    for op, payload in reader.feed(chunk):
                        sess.handle(op, payload)
                    self._flush(tr, out)
                    if sess.state.connected:
                        self.on_status("Connected")
            except (OSError, ValueError):
                pass
            finally:
                tr.close()
                sess.state.reset()
                self.on_change(sess.state.snapshot())
                self.on_status("Disconnected")
            self._stop.wait(delay)

    def _finish_auth(self, sess: RpcSession, code: str):
        try:
            token = self._exchange(code)
        except Exception as e:                            # network / bad secret: show it, keep running
            self.on_status(f"Token exchange failed: {e}")
            return
        if token:
            self._token_save(token)
            sess.authenticate(token)
