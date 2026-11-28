"""Bluetooth device battery: reading the PnP property, matching it to a device, the refresh schedule and the status messages.
PowerShell is never started here (subprocess.run / the readers are faked)."""
import json
import types

import pytest

from engine.features.stats import bt_battery as bb
from engine.features.stats import status_watch as sw

ADDR = 0xAABBCCDDEEFF


# ── instance id -> address ─────────────────────────────────────────────────────────────────────
def test_address_from_classic_and_le_instance_ids():
    assert bb.address_from_instance_id(r"BTHENUM\DEV_AABBCCDDEEFF\7&1A2B3C4D&0&BLUETOOTHDEVICE_AABBCCDDEEFF") == ADDR
    assert bb.address_from_instance_id(r"BTHLE\DEV_aabbccddeeff\8&2B3C4D5E&0&AABBCCDDEEFF") == ADDR


def test_address_from_service_node():
    iid = r"BTHENUM\{0000111E-0000-1000-8000-00805F9B34FB}_VID&0001004C_PID&200E\9&1D2B4C&0&AABBCCDDEEFF_C00000000"
    assert bb.address_from_instance_id(iid) == ADDR


def test_address_missing():
    assert bb.address_from_instance_id("") is None
    assert bb.address_from_instance_id(None) is None
    assert bb.address_from_instance_id(r"USB\VID_046D&PID_C52B\5&1") is None


# ── percent ────────────────────────────────────────────────────────────────────────────────────
@pytest.mark.parametrize("raw, want", [(0, 0), (85, 85), (100, 100), ("72", 72), (63.4, 63), (None, None),
                                       (-1, None), (101, None), (True, None), ("n/a", None), ([], None)])
def test_clamp_percent(raw, want):
    assert bb.clamp_percent(raw) == want


# ── PowerShell output ──────────────────────────────────────────────────────────────────────────
def test_parse_rows_array_object_and_junk():
    row = {"id": r"BTHENUM\DEV_AABBCCDDEEFF\x", "name": "AirPods", "battery": 80}
    assert bb.parse_rows(json.dumps([row])) == [row]
    assert bb.parse_rows(json.dumps(row)) == [row]          # one object instead of an array
    assert bb.parse_rows("\ufeff" + json.dumps([row])) == [row]   # BOM from Console.OutputEncoding
    for junk in ("", "   ", "[]", "null", "not json", '"text"', "42"):
        assert bb.parse_rows(junk) == []
    assert bb.parse_rows(json.dumps([row, 5, "x", None])) == [row]


# ── matching ───────────────────────────────────────────────────────────────────────────────────
def test_match_by_address():
    rows = [{"id": r"BTHENUM\DEV_AABBCCDDEEFF\x", "name": "Something else", "battery": 64}]
    assert bb.match_batteries(rows, {ADDR: "WH-1000XM4"}) == {ADDR: 64}


def test_match_falls_back_to_the_exact_name():
    rows = [{"id": r"SWD\WEIRD\ID", "name": "wh-1000xm4", "battery": 51}]
    assert bb.match_batteries(rows, {ADDR: "WH-1000XM4"}) == {ADDR: 51}
    assert bb.match_batteries(rows, {ADDR: "WH-1000XM5"}) == {ADDR: None}


def test_match_unknown_and_out_of_range_are_none():
    rows = [{"id": r"BTHENUM\DEV_AABBCCDDEEFF\x", "name": "X", "battery": 255}]
    assert bb.match_batteries(rows, {ADDR: "X"}) == {ADDR: None}
    assert bb.match_batteries([], {ADDR: "X"}) == {ADDR: None}


def test_match_two_devices_do_not_mix():
    other = 0x112233445566
    rows = [{"id": r"BTHENUM\DEV_112233445566\x", "name": "Buds", "battery": 30},
            {"id": r"BTHENUM\DEV_AABBCCDDEEFF\x", "name": "Cans", "battery": 90}]
    assert bb.match_batteries(rows, {ADDR: "Cans", other: "Buds"}) == {ADDR: 90, other: 30}


def test_first_valid_node_of_a_device_wins():
    rows = [{"id": r"BTHENUM\DEV_AABBCCDDEEFF\a", "name": "X", "battery": 255},
            {"id": r"BTHENUM\DEV_AABBCCDDEEFF\b", "name": "X", "battery": 70},
            {"id": r"BTHENUM\DEV_AABBCCDDEEFF\c", "name": "X", "battery": 40}]
    assert bb.match_batteries(rows, {ADDR: "X"}) == {ADDR: 70}


# ── running PowerShell (faked) ─────────────────────────────────────────────────────────────────
def test_no_devices_never_starts_powershell(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("PowerShell must not start without a connected device")
    monkeypatch.setattr(bb.subprocess, "run", boom)
    assert bb.read_batteries({}) == {}


def test_read_rows_decodes_the_output(monkeypatch):
    payload = ("\ufeff" + json.dumps([{"id": r"BTHENUM\DEV_AABBCCDDEEFF\x", "name": "Écouteurs", "battery": 88}])).encode("utf-8")
    seen = {}

    def fake_run(cmd, **kw):
        seen["cmd"], seen["kw"] = cmd, kw
        return types.SimpleNamespace(stdout=payload)
    monkeypatch.setattr(bb.os, "name", "nt")
    monkeypatch.setattr(bb, "NATIVE", False)                             # this test is about the PowerShell fallback
    monkeypatch.setattr(bb.subprocess, "run", fake_run)
    assert bb.read_batteries({ADDR: "Écouteurs"}) == {ADDR: 88}
    assert bb.PNP_KEY in seen["cmd"][-1] and "-NoProfile" in seen["cmd"]
    assert seen["kw"]["timeout"] <= 20 and seen["kw"]["creationflags"] == 0x08000000


def test_script_asks_both_keys_only_for_the_connected_addresses_and_has_no_double_quotes():
    script = bb._script(["5CEB6871501A", "AABBCCDDEEFF"])
    # the HFP key (a headset's Hands-Free node, class System) AND the documented GATT key
    assert bb.PNP_KEY in script and bb.PNP_KEY_GATT in script and bb.PNP_KEY != bb.PNP_KEY_GATT
    assert "5CEB6871501A|AABBCCDDEEFF" in script
    # never all ~50 Bluetooth nodes (that took ~55 s): only the Hands-Free / LE / main device nodes
    assert "0000111[EF]" in script and "BTHLE" in script and "BTHENUM" in script
    assert '"' not in script


def test_hands_free_node_row_is_matched_to_its_device_by_address():
    # the real node of a headset whose Windows Settings page shows 40 %: class System, name "... Hands-Free AG"
    rows = [{"id": r"BTHENUM\{0000111E-0000-1000-8000-00805F9B34FB}_LOCALMFG&0002\7&8B14DC9&0&5CEB6871501A_C00000000",
             "name": "Plattan 2 BT Hands-Free AG", "battery": 40}]
    addr = 0x5CEB6871501A
    assert bb.match_batteries(rows, {addr: "Plattan 2 BT"}) == {addr: 40}


def test_powershell_failure_gives_unknown_not_an_exception(monkeypatch):
    def fail(*a, **k):
        raise bb.subprocess.TimeoutExpired("powershell", 8)
    monkeypatch.setattr(bb.os, "name", "nt")
    monkeypatch.setattr(bb, "NATIVE", False)
    monkeypatch.setattr(bb.subprocess, "run", fail)
    assert bb.read_batteries({ADDR: "X"}) == {ADDR: None}


# ── BatteryBook: when does it look again ───────────────────────────────────────────────────────
class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


def make_book(levels):
    """A book whose reader returns the next value of `levels` (a list of dicts), and counts the reads."""
    clock, calls = Clock(), []

    def reader(devs):
        calls.append(dict(devs))
        return levels[min(len(calls) - 1, len(levels) - 1)]
    return bb.BatteryBook(reader=reader, clock=clock), clock, calls


def test_reads_once_on_connect_then_every_60_seconds():
    book, clock, calls = make_book([{ADDR: 80}, {ADDR: 78}])
    assert book.update({ADDR: "X"}) is True and book.level(ADDR) == 80 and len(calls) == 1
    clock.t += 30
    assert book.update({ADDR: "X"}) is False and len(calls) == 1          # not due yet
    clock.t += 31
    assert book.update({ADDR: "X"}) is True and book.level(ADDR) == 78 and len(calls) == 2
    clock.t += 59
    book.update({ADDR: "X"})
    assert len(calls) == 2


def test_unreported_battery_is_retried_quickly_a_few_times_then_every_minute():
    book, clock, calls = make_book([{ADDR: None}])
    book.update({ADDR: "X"})
    assert book.level(ADDR) is None and len(calls) == 1
    for n in (2, 3, 4):                       # QUICK_TRIES = 3 quick retries, QUICK_S apart
        clock.t += bb.QUICK_S + 0.1
        book.update({ADDR: "X"})
        assert len(calls) == n
    clock.t += bb.QUICK_S + 0.1               # quick retries used up: now only once a minute
    book.update({ADDR: "X"})
    assert len(calls) == 4
    clock.t += bb.REFRESH_S
    book.update({ADDR: "X"})
    assert len(calls) == 5


def test_late_report_shows_up_and_changes_are_flagged():
    book, clock, calls = make_book([{ADDR: None}, {ADDR: 55}])
    book.update({ADDR: "X"})
    clock.t += bb.QUICK_S + 0.1
    assert book.update({ADDR: "X"}) is True and book.level(ADDR) == 55


def test_look_now_reads_at_once_and_restarts_the_quick_retries():
    book, clock, calls = make_book([{ADDR: None}, {ADDR: None}, {ADDR: 77}])
    book.update({ADDR: "X"})
    book.update({ADDR: "X"})
    assert len(calls) == 1                                               # not due yet
    book.look_now()
    book.update({ADDR: "X"})
    assert len(calls) == 2 and book.level(ADDR) is None
    book.look_now()
    assert book.update({ADDR: "X"}) is True and len(calls) == 3 and book.level(ADDR) == 77


def test_a_failed_read_keeps_the_last_known_level():
    book, clock, calls = make_book([{ADDR: 66}, {ADDR: None}])
    book.update({ADDR: "X"})
    clock.t += bb.REFRESH_S + 1
    book.update({ADDR: "X"})
    assert book.level(ADDR) == 66


def test_disconnect_drops_the_device_and_does_not_read():
    book, clock, calls = make_book([{ADDR: 66}])
    book.update({ADDR: "X"})
    assert book.update({}) is True and book.levels == {}
    assert len(calls) == 1                    # nothing connected: PowerShell is not started
    clock.t += 500
    book.update({})
    assert len(calls) == 1


def test_second_device_triggers_an_immediate_read():
    other = 0x112233445566
    book, clock, calls = make_book([{ADDR: 60}, {ADDR: 59, other: 30}])
    book.update({ADDR: "A"})
    clock.t += 5
    book.update({ADDR: "A", other: "B"})
    assert len(calls) == 2 and book.levels == {ADDR: 59, other: 30}


def test_devices_list_for_the_island():
    other = 0x112233445566
    book, clock, calls = make_book([{ADDR: 60, other: None}])
    conn = {ADDR: "Cans", other: ""}
    book.update(conn)
    assert book.devices(conn) == [{"id": "AABBCCDDEEFF", "name": "Cans", "battery": 60},
                                  {"id": "112233445566", "name": "Bluetooth audio", "battery": None}]


# ── the status messages (BluetoothWatch in status_watch.py) ────────────────────────────────────
@pytest.fixture
def watch(monkeypatch):
    monkeypatch.setitem(sw._state, "bluetooth", [])
    audio = {"now": {}}
    monkeypatch.setattr(sw, "read_bluetooth_audio", lambda: audio["now"])
    sent = []
    clock = Clock()
    levels = {"now": {}}
    book = bb.BatteryBook(reader=lambda devs: {a: levels["now"].get(a) for a in devs}, clock=clock)
    w = sw.BluetoothWatch(sent.append, book=book)
    return types.SimpleNamespace(w=w, audio=audio, levels=levels, sent=sent, clock=clock)


def kinds(sent):
    return [m["kind"] for m in sent]


def test_start_up_is_a_baseline_without_a_popup(watch):
    watch.audio["now"] = {ADDR: "AirPods"}
    watch.levels["now"] = {ADDR: 80}
    watch.w.step()
    assert kinds(watch.sent) == ["bluetooth_devices"]                    # the list, but no connect pop-up
    assert watch.sent[0]["devices"] == [{"id": "AABBCCDDEEFF", "name": "AirPods", "battery": 80}]
    assert sw.snapshot()["bluetooth"] == watch.sent[0]["devices"]


def test_connect_popup_carries_name_and_battery(watch):
    watch.w.step()                                                       # baseline: nothing connected
    watch.audio["now"] = {ADDR: "WH-1000XM4"}
    watch.levels["now"] = {ADDR: 85}
    watch.w.step()
    pop = [m for m in watch.sent if m["kind"] == "bluetooth"]
    assert len(pop) == 1                                                 # ONE message: the charge is read before the pop-up is built, no second message needed
    assert pop[0]["text"] == "WH-1000XM4 connected" and pop[0]["name"] == "WH-1000XM4"
    assert pop[0]["connected"] is True and pop[0]["battery"] == 85 and pop[0]["type"] == "status" and "update" not in pop[0]
    assert "bluetooth_devices" in kinds(watch.sent)


def test_connect_popup_is_instant_and_stays_without_bar_when_the_device_reports_none(watch, monkeypatch):
    watch.w.step()
    watch.audio["now"] = {ADDR: "Speaker"}
    watch.w.step()
    pop = [m for m in watch.sent if m["kind"] == "bluetooth"]
    assert len(pop) == 1 and pop[0]["battery"] is None and pop[0]["text"] == "Speaker connected"
    real_time = sw.time.time
    monkeypatch.setattr(sw.time, "time", lambda: real_time() + sw.BluetoothWatch.HOLD_S + 1)
    watch.w.step()
    assert len([m for m in watch.sent if m["kind"] == "bluetooth"]) == 1  # gave up waiting: no refresh


def test_charge_that_arrives_late_refreshes_the_popup_once(watch):
    watch.w.step()
    watch.audio["now"] = {ADDR: "Plattan 2 BT"}                          # connected, but it reports nothing yet
    watch.w.step()
    pop = [m for m in watch.sent if m["kind"] == "bluetooth"]
    assert len(pop) == 1 and pop[0]["battery"] is None
    watch.levels["now"] = {ADDR: 40}                                     # the next poll finds it (the book is asked to look at once)
    watch.w.step()
    pop = [m for m in watch.sent if m["kind"] == "bluetooth"]
    assert len(pop) == 2 and pop[1]["battery"] == 40 and pop[1]["update"] is True and pop[1]["text"] == "Plattan 2 BT connected"
    assert [m for m in watch.sent if m["kind"] == "bluetooth_devices"][-1]["devices"][0]["battery"] == 40
    watch.w.step()
    assert len([m for m in watch.sent if m["kind"] == "bluetooth"]) == 2  # refreshed once only


def test_disconnect_popup_and_empty_list(watch, monkeypatch):
    watch.w.step()
    watch.audio["now"] = {ADDR: "Buds"}
    watch.levels["now"] = {ADDR: 40}
    watch.w.step()
    watch.sent.clear()
    real_time = sw.time.time
    monkeypatch.setattr(sw.time, "time", lambda: real_time() + 100)     # past the 15 s anti-flap window
    watch.audio["now"] = {}
    watch.w.step()
    pop = [m for m in watch.sent if m["kind"] == "bluetooth"][0]
    assert pop["text"] == "Buds disconnected" and pop["connected"] is False and pop["battery"] is None
    assert [m for m in watch.sent if m["kind"] == "bluetooth_devices"][0]["devices"] == []


def test_list_is_only_sent_when_something_changed(watch):
    watch.audio["now"] = {ADDR: "Buds"}
    watch.levels["now"] = {ADDR: 40}
    watch.w.step()
    watch.w.step()
    watch.w.step()
    assert kinds(watch.sent).count("bluetooth_devices") == 1
    watch.clock.t += bb.REFRESH_S + 1                                    # the 60 s re-read finds a new level
    watch.levels["now"] = {ADDR: 39}
    watch.w.step()
    sent = [m for m in watch.sent if m["kind"] == "bluetooth_devices"]
    assert len(sent) == 2 and sent[-1]["devices"][0]["battery"] == 39 and sent[-1]["soft"] is True


def test_no_bluetooth_radio_sends_nothing(watch, monkeypatch):
    monkeypatch.setattr(sw, "read_bluetooth_audio", lambda: None)
    watch.w.step()
    assert watch.sent == []


# ── the ring is in the connect pop-up at once: the last known level is reused on a reconnect ────
def test_last_known_survives_a_disconnect_and_is_none_for_a_device_never_read():
    book, clock, calls = make_book([{ADDR: 66}])
    assert book.last_known(ADDR) is None                                 # never read
    book.update({ADDR: "X"})
    assert book.level(ADDR) == 66 and book.last_known(ADDR) == 66
    book.update({})                                                      # the device leaves
    assert book.level(ADDR) is None and book.last_known(ADDR) == 66      # still remembered for the next connect


def test_a_level_the_device_never_reported_is_not_remembered():
    book, clock, calls = make_book([{ADDR: None}])
    book.update({ADDR: "X"})
    assert book.last_known(ADDR) is None


def test_reconnect_popup_carries_the_last_level_at_once_and_the_late_read_corrects_it(watch, monkeypatch):
    watch.w.step()                                                       # baseline
    watch.audio["now"] = {ADDR: "Plattan 2 BT"}
    watch.levels["now"] = {ADDR: 40}
    watch.w.step()                                                       # first connect: the level is read (and remembered)
    real_time = sw.time.time
    monkeypatch.setattr(sw.time, "time", lambda: real_time() + 100)     # past the 15 s anti-flap window
    watch.audio["now"] = {}
    watch.w.step()                                                       # disconnect
    watch.sent.clear()
    monkeypatch.setattr(sw.time, "time", lambda: real_time() + 200)
    watch.audio["now"] = {ADDR: "Plattan 2 BT"}                          # reconnect: Windows has no level yet
    watch.levels["now"] = {}
    watch.w.step()
    pop = [m for m in watch.sent if m["kind"] == "bluetooth"]
    assert len(pop) == 1 and pop[0]["connected"] is True and "update" not in pop[0]
    assert pop[0]["battery"] == 40                                       # the ring is in the FIRST message: no wait for PowerShell
    watch.levels["now"] = {ADDR: 38}                                     # the headset reports its real charge a moment later
    watch.w.step()
    pop = [m for m in watch.sent if m["kind"] == "bluetooth"]
    assert len(pop) == 2 and pop[1]["battery"] == 38 and pop[1]["update"] is True   # the late update only corrects it


def test_reconnect_popup_does_not_wait_for_the_update_when_the_level_is_unchanged(watch, monkeypatch):
    watch.w.step()
    watch.audio["now"] = {ADDR: "Buds"}
    watch.levels["now"] = {ADDR: 55}
    watch.w.step()
    real_time = sw.time.time
    monkeypatch.setattr(sw.time, "time", lambda: real_time() + 100)
    watch.audio["now"] = {}
    watch.w.step()
    watch.sent.clear()
    monkeypatch.setattr(sw.time, "time", lambda: real_time() + 200)
    watch.audio["now"] = {ADDR: "Buds"}
    watch.levels["now"] = {ADDR: 55}                                     # the read finds the same level at once
    watch.w.step()
    pop = [m for m in watch.sent if m["kind"] == "bluetooth"]
    assert len(pop) == 1 and pop[0]["battery"] == 55 and "update" not in pop[0]   # instant ring in the first (and only) message


# ── instant: the in-process reader, LE ids, the stored levels, quick reconnects ──────────────────
def test_address_from_le_instance_id_written_with_Dev_and_a_trailing_address():
    assert bb.address_from_instance_id(r"BTHLE\Dev_55f9daf7f80e\7&1f669731&0&55f9daf7f80e") == 0x55F9DAF7F80E
    assert bb.address_from_instance_id(r"BTHENUM\{0000111e-0000-1000-8000-00805f9b34fb}_LOCALMFG&0002\7&8b14dc9&0&5CEB6871501A_C00000000") == 0x5CEB6871501A


def test_native_reader_picks_the_hands_free_node_of_each_connected_device(monkeypatch):
    other = 0x55F9DAF7F80E
    ids = [r"BTHLE\Dev_55f9daf7f80e\7&1f669731&0&55f9daf7f80e",
           r"BTHENUM\DEV_5CEB6871501A\7&8b14dc9&0&BLUETOOTHDEVICE_5CEB6871501A",
           r"BTHENUM\{0000111e-0000-1000-8000-00805f9b34fb}_LOCALMFG&0002\7&8b14dc9&0&5CEB6871501A_C00000000",
           r"BTHENUM\DEV_112233445566\7&8b14dc9&0&BLUETOOTHDEVICE_112233445566"]      # not connected: never read
    levels = {ids[0]: 29, ids[1]: 11, ids[2]: 40, ids[3]: 99}
    asked = []

    def level(iid):
        asked.append(iid)
        return levels[iid]
    monkeypatch.setattr(bb, "_native_ready", lambda: True)
    monkeypatch.setattr(bb, "_native_ids", lambda: ids)
    monkeypatch.setattr(bb, "_native_level", level)
    got = bb.read_batteries({0x5CEB6871501A: "Plattan 2 BT", other: "Band"})
    assert got == {0x5CEB6871501A: 40, other: 29}                        # the Hands-Free node wins over the stale main node
    assert ids[3] not in asked                                           # a device that is not connected is never read


def test_native_reader_never_starts_powershell(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("the fast reader must not start PowerShell")
    monkeypatch.setattr(bb, "_native_ready", lambda: True)
    monkeypatch.setattr(bb, "_native_ids", lambda: [])
    monkeypatch.setattr(bb.subprocess, "run", boom)
    assert bb.read_batteries({ADDR: "X"}) == {ADDR: None}


def test_native_unavailable_falls_back_to_powershell(monkeypatch):
    monkeypatch.setattr(bb, "_native_ready", lambda: False)
    payload = json.dumps([{"id": r"BTHENUM\DEV_AABBCCDDEEFF\x", "name": "X", "battery": 61}]).encode("utf-8")
    monkeypatch.setattr(bb.os, "name", "nt")
    monkeypatch.setattr(bb.subprocess, "run", lambda *a, **k: types.SimpleNamespace(stdout=payload))
    assert bb.read_batteries({ADDR: "X"}) == {ADDR: 61}


def test_remembered_levels_are_stored_and_loaded_by_the_next_engine_run(tmp_path):
    store = str(tmp_path / "Lyra" / "bt_levels.json")
    book = bb.BatteryBook(reader=lambda devs: {a: 72 for a in devs}, clock=Clock(), store=store)
    book.update({ADDR: "X"})
    again = bb.BatteryBook(reader=lambda devs: {}, clock=Clock(), store=store)
    assert again.last_known(ADDR) == 72 and again.level(ADDR) is None


def test_broken_or_missing_store_is_ignored(tmp_path):
    p = tmp_path / "bt.json"
    p.write_text("not json", encoding="utf-8")
    assert bb.BatteryBook(store=str(p)).remembered == {}
    assert bb.BatteryBook(store=str(tmp_path / "nope.json")).remembered == {}
    p.write_text(json.dumps({"AABBCCDDEEFF": 300, "zz": 5, "112233445566": 30}), encoding="utf-8")
    assert bb.BatteryBook(store=str(p)).remembered == {0x112233445566: 30}


def test_first_connect_after_an_engine_restart_shows_the_stored_ring_at_once(tmp_path, monkeypatch):
    store = str(tmp_path / "bt.json")
    old = bb.BatteryBook(reader=lambda devs: {a: 44 for a in devs}, clock=Clock(), store=store)
    old.update({ADDR: "Buds"})                                           # an earlier engine run saw 44 %
    monkeypatch.setitem(sw._state, "bluetooth", [])
    audio = {"now": {}}
    monkeypatch.setattr(sw, "read_bluetooth_audio", lambda: audio["now"])
    sent = []
    book = bb.BatteryBook(reader=lambda devs: {}, clock=Clock(), store=store)      # Windows has no level yet
    w = sw.BluetoothWatch(sent.append, book=book)
    w.step()
    audio["now"] = {ADDR: "Buds"}
    w.step()
    pop = [m for m in sent if m["kind"] == "bluetooth"]
    assert len(pop) == 1 and pop[0]["battery"] == 44


def test_a_device_that_reconnects_a_few_seconds_later_is_announced_again(watch, monkeypatch):
    watch.w.step()
    watch.audio["now"] = {ADDR: "Buds"}
    watch.levels["now"] = {ADDR: 40}
    watch.w.step()
    real_time = sw.time.time
    monkeypatch.setattr(sw.time, "time", lambda: real_time() + 3)       # the old 15 s anti-flap window is gone: 3 s is enough
    watch.audio["now"] = {}
    watch.w.step()
    monkeypatch.setattr(sw.time, "time", lambda: real_time() + 6)
    watch.audio["now"] = {ADDR: "Buds"}
    watch.w.step()
    texts = [m["text"] for m in watch.sent if m["kind"] == "bluetooth"]
    assert texts == ["Buds connected", "Buds disconnected", "Buds connected"]


def test_the_bluetooth_watch_polls_fast_in_its_own_thread():
    assert sw.BT_POLL_S <= 0.25 and sw._bluetooth_loop
