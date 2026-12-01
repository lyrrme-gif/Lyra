"""Tests for the Discord RPC client (engine/features/discord/rpc_client.py): frame codec and the RpcSession state
machine, driven by a fake pipe (no Discord, no sockets). From the repo root:

    python -m pytest engine/tests/features/test_discord_rpc.py -q
"""
import unittest

from engine.features.discord import rpc_client as rc


def ev(evt, data):
    return (rc.OP_FRAME, {"cmd": "DISPATCH", "evt": evt, "data": data})


def user(uid, name, avatar="av"):
    return {"id": uid, "username": name, "avatar": avatar}


class Codec(unittest.TestCase):
    def test_roundtrip_and_partial(self):
        raw = rc.encode_frame(1, {"a": 1}) + rc.encode_frame(3, {"b": "é"})
        r = rc.FrameReader()
        self.assertEqual(r.feed(raw[:5]), [])
        self.assertEqual(r.feed(raw[5:12]), [])
        self.assertEqual(r.feed(raw[12:]), [(1, {"a": 1}), (3, {"b": "é"})])

    def test_bad_length_raises(self):
        import struct
        with self.assertRaises(ValueError):
            rc.FrameReader().feed(struct.pack("<ii", 1, 10 ** 9))

    def test_bad_json_skipped(self):
        import struct
        bad = struct.pack("<ii", 1, 3) + b"{{{"
        self.assertEqual(rc.FrameReader().feed(bad + rc.encode_frame(1, {"ok": 1})), [(1, {"ok": 1})])


class Session(unittest.TestCase):
    def setUp(self):
        self.sent, self.changes, self.notices, self.codes, self.rejected = [], [], [], [], []
        self.errors, self.debug, self.declined = [], [], []
        self.make()

    def make(self, token="", **kw):
        args = dict(
            on_change=self.changes.append, on_notice=lambda t, c: self.notices.append((t, c)),
            on_authorize_code=self.codes.append, on_token_rejected=lambda: self.rejected.append(1),
            on_error=self.errors.append, on_debug=lambda evt, data: self.debug.append((evt, data)),
            on_extended_declined=lambda: self.declined.append(1))
        args.update(kw)
        self.s = rc.RpcSession("123", lambda op, p: self.sent.append((op, p)), token=token, **args)

    def cmds(self, name):
        return [p for _, p in self.sent if p.get("cmd") == name]

    def respond(self, cmd, data):
        """Answer the newest pending command named `cmd`."""
        nonce = [p["nonce"] for _, p in self.sent if p.get("cmd") == cmd][-1]
        self.s.handle(rc.OP_FRAME, {"cmd": cmd, "nonce": nonce, "data": data})

    def login(self):
        self.make(token="tok")
        self.s.start()
        self.s.handle(*ev("READY", {}))
        self.respond("AUTHENTICATE", {"user": user("me", "Me")})
        self.respond("GET_VOICE_SETTINGS", {"mute": False, "deaf": False})

    def join(self, members):
        self.respond("GET_SELECTED_VOICE_CHANNEL", {
            "id": "c1", "name": "General",
            "voice_states": [{"user": user(u, n), "voice_state": {}} for u, n in members]})

    def test_handshake(self):
        self.s.start()
        self.assertEqual(self.sent[0], (rc.OP_HANDSHAKE, {"v": 1, "client_id": "123"}))

    def test_first_run_authorize_then_authenticate(self):
        self.s.start()
        self.s.handle(*ev("READY", {}))
        self.assertEqual(len(self.cmds("AUTHORIZE")), 1)
        self.assertEqual(self.cmds("AUTHORIZE")[0]["args"]["scopes"], rc.SCOPES + rc.OPTIONAL_SCOPES)
        self.respond("AUTHORIZE", {"code": "abc"})
        self.assertEqual(self.codes, ["abc"])
        self.s.authenticate("tok")
        self.assertEqual(self.cmds("AUTHENTICATE")[0]["args"], {"access_token": "tok"})

    def test_stored_token_skips_authorize(self):
        self.login()
        self.assertEqual(self.cmds("AUTHORIZE"), [])
        self.assertTrue(self.s.state.connected)
        self.assertEqual(self.s.state.self_id, "me")
        subs = [p["evt"] for p in self.cmds("SUBSCRIBE")]
        self.assertEqual(subs, list(rc.GLOBAL_EVENTS))

    def test_rejected_token_falls_back_to_authorize(self):
        self.make(token="old")
        self.s.start()
        self.s.handle(*ev("READY", {}))
        nonce = self.cmds("AUTHENTICATE")[0]["nonce"]
        self.s.handle(rc.OP_FRAME, {"cmd": "AUTHENTICATE", "evt": "ERROR", "nonce": nonce,
                                    "data": {"code": 4009, "message": "bad token"}})
        self.assertEqual(self.rejected, [1])
        self.assertEqual(len(self.cmds("AUTHORIZE")), 1)
        self.assertEqual(self.s.token, "")

    def test_channel_members_speaking(self):
        self.login()
        self.s.handle(*ev("VOICE_CHANNEL_SELECT", {"channel_id": "c1"}))
        self.assertEqual(len(self.cmds("GET_SELECTED_VOICE_CHANNEL")), 2)       # one at login, one on select
        self.join([("me", "Me"), ("u2", "Sara")])
        snap = self.changes[-1]
        self.assertTrue(snap["inVoice"])
        self.assertEqual(snap["channel"], "General")
        self.assertEqual([m["name"] for m in snap["members"]], ["Me", "Sara"])
        self.assertIn("cdn.discordapp.com/avatars/u2/av.png", snap["members"][1]["avatar"])
        chan_subs = [p["evt"] for p in self.cmds("SUBSCRIBE") if p["args"].get("channel_id") == "c1"]
        self.assertEqual(chan_subs, list(rc.CHANNEL_EVENTS))
        self.s.handle(*ev("SPEAKING_START", {"user_id": "u2"}))
        self.assertTrue(self.changes[-1]["members"][1]["speaking"])
        self.s.handle(*ev("SPEAKING_STOP", {"user_id": "u2"}))
        self.assertFalse(self.changes[-1]["members"][1]["speaking"])

    def test_join_leave_notices_skip_self(self):
        self.login()
        self.join([("me", "Me")])
        self.s.handle(*ev("VOICE_STATE_CREATE", {"user": user("u3", "Omar"), "voice_state": {}}))
        self.s.handle(*ev("VOICE_STATE_UPDATE", {"user": user("u3", "Omar"), "voice_state": {"self_mute": True}}))
        self.s.handle(*ev("VOICE_STATE_DELETE", {"user": user("u3", "Omar"), "voice_state": {}}))
        self.s.handle(*ev("VOICE_STATE_DELETE", {"user": user("me", "Me"), "voice_state": {}}))
        self.assertEqual(self.notices, [("Omar joined", "General"), ("Omar left", "General")])

    def test_leave_channel_unsubscribes_and_clears(self):
        self.login()
        self.join([("me", "Me"), ("u2", "Sara")])
        self.s.handle(*ev("VOICE_CHANNEL_SELECT", {"channel_id": None}))
        self.assertFalse(self.changes[-1]["inVoice"])
        self.assertEqual(self.changes[-1]["members"], [])
        self.assertEqual(len(self.cmds("UNSUBSCRIBE")), len(rc.CHANNEL_EVENTS))

    def test_voice_settings_and_controls(self):
        self.login()
        self.s.handle(*ev("VOICE_SETTINGS_UPDATE", {"mute": True, "deaf": False}))
        self.assertTrue(self.changes[-1]["selfMute"])
        self.s.set_mute(False)
        self.s.set_deaf(True)
        self.s.leave_channel()
        self.assertEqual(self.cmds("SET_VOICE_SETTINGS")[-2]["args"], {"mute": False})
        self.assertEqual(self.cmds("SET_VOICE_SETTINGS")[-1]["args"], {"deaf": True})
        self.assertEqual(self.cmds("SELECT_VOICE_CHANNEL")[-1]["args"], {"channel_id": None})

    def test_unread_counter(self):
        self.login()
        self.s.handle(*ev("NOTIFICATION_CREATE", {"title": "x"}))
        self.s.handle(*ev("NOTIFICATION_CREATE", {"title": "y"}))
        self.assertEqual(self.changes[-1]["unread"], 2)

    def test_call_notification_triggers_on_call_not_unread(self):
        seen, calls = [], []
        self.make(token="tok")
        self.s.on_notification = lambda t, b: seen.append((t, b))
        self.s.on_call = lambda t, b: calls.append((t, b))
        self.s.handle(*ev("READY", {}))
        self.respond("AUTHENTICATE", {"user": user("me", "Me")})
        self.s.handle(*ev("NOTIFICATION_CREATE", {"title": "Ann", "body": "hey there"}))
        self.s.handle(*ev("NOTIFICATION_CREATE", {"title": "Ann", "body": "Ann is calling you"}))
        self.assertEqual(seen, [("Ann", "hey there"), ("Ann", "Ann is calling you")])     # every one is reported
        self.assertEqual(calls, [("Ann", "Ann is calling you")])                          # only the call rings
        self.assertEqual(self.s.state.unread, 1)                                          # the message counts, the call does not

    def test_debug_hook_sees_events_but_not_speaking(self):
        seen = []
        self.login()
        self.s.on_debug = lambda evt, data: seen.append(evt)
        self.s.handle(*ev("NOTIFICATION_CREATE", {"title": "x"}))
        self.s.handle(*ev("SPEAKING_START", {"user_id": "u2"}))
        self.s.on_debug = lambda evt, data: 1 / 0                      # a broken hook must not break the session
        self.s.handle(*ev("NOTIFICATION_CREATE", {"title": "y"}))
        self.assertEqual(seen, ["NOTIFICATION_CREATE"])
        self.assertEqual(self.s.state.unread, 2)

    def test_first_run_without_extended_asks_for_the_basic_scopes_only(self):
        self.make(ask_extended=False)
        self.s.start()
        self.s.handle(*ev("READY", {}))
        self.assertEqual(self.cmds("AUTHORIZE")[0]["args"]["scopes"], rc.SCOPES)

    def _ready_with_scopes(self, scopes, **kw):
        self.make(token="tok", **kw)
        self.s.start()
        self.s.handle(*ev("READY", {}))
        self.respond("AUTHENTICATE", {"user": user("me", "Me"), "scopes": scopes})

    def test_token_without_extra_scopes_reauthorizes_once_then_gives_up(self):
        self._ready_with_scopes(rc.SCOPES)
        self.assertEqual(len(self.cmds("AUTHORIZE")), 1)
        self.assertEqual(self.cmds("AUTHORIZE")[0]["args"]["scopes"], rc.SCOPES + rc.OPTIONAL_SCOPES)
        self.assertTrue(self.s.state.connected)                     # keeps working while the user decides
        self.assertEqual(self.declined, [])
        self.respond("AUTHORIZE", {"code": "abc"})
        self.s.authenticate("tok2")
        self.respond("AUTHENTICATE", {"user": user("me", "Me"), "scopes": rc.SCOPES})   # Discord still did not grant them
        self.assertEqual(len(self.cmds("AUTHORIZE")), 1)            # not asked a second time
        self.assertEqual(self.declined, [1])

    def test_granted_extra_scopes_or_ask_extended_off_never_reauthorize(self):
        self._ready_with_scopes(rc.SCOPES + rc.OPTIONAL_SCOPES)
        self.assertEqual(self.cmds("AUTHORIZE"), [])
        self.assertEqual(self.declined, [])
        self.sent.clear()
        self._ready_with_scopes(rc.SCOPES, ask_extended=False)
        self.assertEqual(self.cmds("AUTHORIZE"), [])
        self.assertEqual(self.declined, [])

    def test_refused_reauthorize_is_declined_not_an_error(self):
        self._ready_with_scopes(rc.SCOPES)
        nonce = self.cmds("AUTHORIZE")[0]["nonce"]
        self.s.handle(rc.OP_FRAME, {"cmd": "AUTHORIZE", "evt": "ERROR", "nonce": nonce,
                                    "data": {"code": 5000, "message": "cancelled"}})
        self.assertEqual(self.declined, [1])
        self.assertEqual(self.errors, [])
        self.assertTrue(self.s.state.connected)

    def _refuse_subscription(self, evt, message):
        nonce = [p["nonce"] for p in self.cmds("SUBSCRIBE") if p["evt"] == evt][0]
        self.s.handle(rc.OP_FRAME, {"cmd": "SUBSCRIBE", "evt": "ERROR", "nonce": nonce,
                                    "data": {"code": 4006, "message": message}})

    def test_refused_optional_subscription_is_logged_not_shown(self):
        self.login()
        self._refuse_subscription("NOTIFICATION_CREATE", "Missing scope")
        self.assertEqual(self.s.sub_errors, {"NOTIFICATION_CREATE": "Missing scope"})
        self.assertIn(("SUBSCRIBE_REFUSED", {"event": "NOTIFICATION_CREATE", "message": "Missing scope"}), self.debug)
        self.assertEqual(self.errors, [])

    def test_refused_essential_subscription_is_shown(self):
        self.login()
        self._refuse_subscription("VOICE_CHANNEL_SELECT", "Nope")
        self.assertEqual(self.errors, ["VOICE_CHANNEL_SELECT: Nope"])

    def test_reauthenticated_token_only_subscribes_what_was_not_accepted(self):
        self.login()
        for p in self.cmds("SUBSCRIBE"):                              # Discord accepts all but NOTIFICATION_CREATE
            if p["evt"] == "NOTIFICATION_CREATE":
                self._refuse_subscription("NOTIFICATION_CREATE", "Missing scope")
            else:
                self.s.handle(rc.OP_FRAME, {"cmd": "SUBSCRIBE", "nonce": p["nonce"], "data": {"evt": p["evt"]}})
        self.sent.clear()
        self.s.authenticate("tok2")
        self.respond("AUTHENTICATE", {"user": user("me", "Me"), "scopes": rc.SCOPES + rc.OPTIONAL_SCOPES})
        self.assertEqual([p["evt"] for p in self.cmds("SUBSCRIBE")], ["NOTIFICATION_CREATE"])

    def test_voice_connection_status_gives_ping_and_resets_on_disconnect(self):
        self.login()
        self.s.handle(*ev("VOICE_CONNECTION_STATUS", {"state": "VOICE_CONNECTED", "pings": [40, 44],
                                                      "average_ping": 42.4, "last_ping": 44}))
        self.assertEqual(self.changes[-1]["connection"], {"state": "VOICE_CONNECTED", "ping": 44, "avgPing": 42})
        self.s.handle(*ev("VOICE_CONNECTION_STATUS", {"state": "VOICE_CONNECTED", "pings": [51]}))   # no last_ping
        self.assertEqual(self.changes[-1]["connection"]["ping"], 51)
        self.s.handle(*ev("VOICE_CONNECTION_STATUS", {"state": "DISCONNECTED"}))
        self.assertEqual(self.changes[-1]["connection"], {"state": "DISCONNECTED", "ping": None, "avgPing": None})

    def test_title_is_the_channel_for_a_server_and_the_other_person_for_a_dm(self):
        self.login()
        voice = [{"user": user("me", "Me"), "voice_state": {}}, {"user": user("u2", "Sara"), "voice_state": {}}]
        self.respond("GET_SELECTED_VOICE_CHANNEL", {"id": "c1", "name": "General", "type": 2, "voice_states": voice})
        self.assertEqual((self.changes[-1]["title"], self.changes[-1]["channelType"]), ("General", 2))
        self.respond("GET_SELECTED_VOICE_CHANNEL", {"id": "d1", "type": 1, "voice_states": voice})
        self.assertEqual((self.changes[-1]["title"], self.changes[-1]["channelType"]), ("Sara", 1))

    def _in_call_with_messages(self):
        self._ready_with_scopes(rc.SCOPES + rc.OPTIONAL_SCOPES)
        self.respond("GET_SELECTED_VOICE_CHANNEL", {
            "id": "c1", "name": "General", "type": 2,
            "voice_states": [{"user": user("me", "Me"), "voice_state": {}}, {"user": user("u2", "Sara"), "voice_state": {}}]})

    def test_message_backlog_and_live_lines_are_merged_oldest_first(self):
        self._in_call_with_messages()
        self.assertEqual(self.cmds("GET_CHANNEL")[0]["args"], {"channel_id": "c1"})
        self.s.handle(*ev("MESSAGE_CREATE", {"channel_id": "c1", "message": {
            "id": "30", "content": "live   text", "author": user("u2", "Sara"), "timestamp": "t3"}}))
        self.respond("GET_CHANNEL", {"id": "c1", "messages": [                       # Discord sends newest first
            {"id": "20", "content": "b", "author": user("me", "Me")},
            {"id": "10", "content": "a", "author": user("u2", "Sara")}]})
        lines = self.changes[-1]["messages"]
        self.assertEqual([m["text"] for m in lines], ["a", "b", "live text"])
        self.assertEqual([m["mine"] for m in lines], [False, True, False])
        self.assertEqual(lines[0]["author"], "Sara")

    def test_messages_of_other_channels_are_ignored_capped_and_cleared_on_leave(self):
        self._in_call_with_messages()
        self.s.handle(*ev("MESSAGE_CREATE", {"channel_id": "other", "message": {
            "id": "1", "content": "x", "author": user("u2", "Sara")}}))
        self.assertEqual(self.changes[-1]["messages"], [])
        for i in range(12):
            self.s.handle(*ev("MESSAGE_CREATE", {"channel_id": "c1", "message": {
                "id": str(100 + i), "content": f"m{i}", "author": user("u2", "Sara")}}))
        texts = [m["text"] for m in self.changes[-1]["messages"]]
        self.assertEqual(len(texts), rc.MAX_MESSAGES)
        self.assertEqual(texts[-1], "m11")
        self.s.handle(*ev("VOICE_CHANNEL_SELECT", {"channel_id": None}))
        self.assertEqual(self.changes[-1]["messages"], [])

    def test_no_backlog_request_without_the_messages_scope(self):
        self._ready_with_scopes(rc.SCOPES, ask_extended=False)
        self.respond("GET_SELECTED_VOICE_CHANNEL", {"id": "c1", "name": "General", "voice_states": []})
        self.assertEqual(self.cmds("GET_CHANNEL"), [])

    def test_a_call_is_a_notification_whose_message_type_is_3(self):
        calls = []
        self.login()
        self.s.on_call = lambda t, b: calls.append((t, b))
        self.s.handle(*ev("NOTIFICATION_CREATE", {"title": "Ann", "body": "", "message": {"id": "9", "type": 3}}))
        self.assertEqual(calls, [("Ann", "")])
        self.assertEqual(self.s.state.unread, 0)

    def test_ping_pong_and_close(self):
        self.login()
        self.s.handle(rc.OP_PING, {"n": 1})
        self.assertEqual(self.sent[-1], (rc.OP_PONG, {"n": 1}))
        self.s.handle(rc.OP_CLOSE, {})
        self.assertFalse(self.changes[-1]["connected"])


class Runner(unittest.TestCase):
    """DiscordRpc over a fake transport: reads scripted frames, then EOF."""

    def test_runs_session_over_fake_pipe(self):
        frames = rc.encode_frame(rc.OP_FRAME, {"cmd": "DISPATCH", "evt": "READY", "data": {}})
        written = []

        class Fake:
            def __init__(self):
                self.chunks = [frames]

            def open(self):
                pass

            def write(self, data):
                written.append(data)

            def read(self, n=4096):
                return self.chunks.pop(0) if self.chunks else b""

            def close(self):
                pass

        statuses = []
        d = rc.DiscordRpc("123", lambda: "", lambda t: None, lambda c: "", on_status=statuses.append,
                          transport_factory=Fake)
        d._stop.wait = lambda t=None: d._stop.set()       # no real sleeping: one pass, then stop
        d._run()
        self.assertGreaterEqual(len(written), 2)          # handshake + AUTHORIZE
        self.assertIn("Disconnected", statuses)

    def test_command_from_another_thread_is_written_while_the_pipe_is_quiet(self):
        """Mute / deafen / leave come from the bridge's threads. They must reach the pipe even when Discord sends nothing
        (the old blocking read held the handle, so the write waited for the next incoming frame)."""
        import threading
        import time

        written = []
        wrote = threading.Event()
        ready = rc.encode_frame(rc.OP_FRAME, {"cmd": "DISPATCH", "evt": "READY", "data": {}})

        class Quiet:
            def __init__(self):
                self.first = True

            def open(self):
                pass

            def write(self, data):
                written.append(data)
                if b"SET_VOICE_SETTINGS" in data:
                    wrote.set()

            def read(self, n=4096):
                if self.first:
                    self.first = False
                    return ready
                time.sleep(0.01)
                return None                                # quiet pipe: nothing to read

            def close(self):
                pass

        d = rc.DiscordRpc("123", lambda: "tok", lambda t: None, lambda c: "", transport_factory=Quiet)
        d.start()
        try:
            for _ in range(200):                           # wait until the session is up and authenticated
                if d.session is not None:
                    break
                time.sleep(0.01)
            self.assertIsNotNone(d.session)
            d.session.state.connected = True               # as if AUTHENTICATE had been answered
            d.mute(True)                                   # from THIS thread, not the RPC thread
            self.assertTrue(wrote.wait(2.0), "mute was not written to a quiet pipe")
        finally:
            d.stop()


if __name__ == "__main__":
    unittest.main()
