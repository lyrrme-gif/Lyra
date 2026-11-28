"""Lyra — battery level of connected Bluetooth devices (Windows, no extra packages).

Windows keeps the charge a connected Bluetooth device reports (headphones, earbuds ... over HFP / the GATT Battery
Service) in a PnP property (a byte, 0-100). Verified on a real headset: it is NOT on the main device node but on the
"<name> Hands-Free AG" node (class System, instance id BTHENUM\\{0000111E-...}_...\\...&AABBCCDDEEFF_C00000000) under
{104EA319-6EE2-4701-BD47-8DDBF425BBE5}, 2 (LE devices: the BTHLE\\DEV_ node; the documented ...BBCC key is read too).
One PowerShell call reads those nodes for the connected devices only; the node's instance id carries
the device address, which is how a reading is matched to a device from
status_watch.read_bluetooth_audio().

Cost: starting PowerShell is not free, so it is only started while a Bluetooth audio device is connected, once when
it connects, a couple of quick retries while the device has not reported yet, then once every REFRESH_S (60 s).
A device that does not report a battery simply has level None (the island shows no bar for it).

  read_batteries(devices)  -> {address: percent | None}
  BatteryBook              remembers the levels and decides when to look again (status_watch.py uses it)
"""

from __future__ import annotations

import ctypes
import json
import os
import re
import subprocess
import time
import uuid
from typing import Callable

PNP_KEY = "{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2"        # the charge a headset / phone / LE device reports (HFP, GATT): on the "... Hands-Free AG" node (class System!) or the BTHLE\DEV_ node
PNP_KEY_GATT = "{104EA319-6EE2-4701-BD47-8DDBF425BBCC} 2"   # DEVPKEY_Bluetooth_Battery, the documented key (some drivers use it)
REFRESH_S = 60.0       # look again this often while a device is connected
QUICK_S = 8.0          # ... and this often (a few times) while a device has not reported a level yet
QUICK_TRIES = 3
_TIMEOUT_S = 15

# Only the nodes that can carry the level, and only for the connected devices: the Hands-Free node (BTHENUM\{0000111E / 111F-...}),
# the LE device node (BTHLE\DEV_...) and the main node (BTHENUM\DEV_...). Reading all ~50 Bluetooth nodes took ~55 s; this takes ~2 s.
_NODES = r"'^(BTHLE\\DEV_|BTHENUM\\DEV_|BTHENUM\\\{0000111[EF]-)'"


def _script(addresses: list[str]) -> str:
    """The PowerShell one-liner for these 12-hex-digit addresses. No double quotes (they get mangled on the way through subprocess)."""
    pattern = "|".join(addresses)
    return (
        "[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ErrorActionPreference='SilentlyContinue';"
        "$k=@('" + PNP_KEY + "','" + PNP_KEY_GATT + "');"
        "$f='PNPDeviceID LIKE '+[char]39+'BTH%'+[char]39;"
        "$r=@(Get-CimInstance Win32_PnPEntity -Filter $f | Where-Object {$i=$_.PNPDeviceID; $i -match '" + pattern + "' -and $i -match " + _NODES + "} | ForEach-Object {"
        "$id=$_.PNPDeviceID;$ps=@(Get-PnpDeviceProperty -InstanceId $id -KeyName $k | Where-Object {$null -ne $_.Data});"
        "if($ps.Count){[pscustomobject]@{id=$id;name=$_.Name;battery=[int]$ps[0].Data}}});"
        "ConvertTo-Json -InputObject $r -Compress"
    )

_ADDR_PATTERNS = (
    re.compile(r"DEV_([0-9A-F]{12})", re.I),                  # BTHENUM\DEV_AABBCCDDEEFF\...   BTHLE\Dev_aabbccddeeff\... (Windows writes "Dev_" for LE)
    re.compile(r"&([0-9A-F]{12})_C[0-9A-F]{8}", re.I),        # service nodes: ...\9&1D2B4C&0&AABBCCDDEEFF_C00000000
    re.compile(r"&([0-9A-F]{12})$", re.I),                    # LE nodes: BTHLE\Dev_aabbccddeeff\7&1f669731&0&aabbccddeeff
)


def address_from_instance_id(instance_id: str) -> int | None:
    """The 48-bit Bluetooth address inside a PnP instance id, or None."""
    for pat in _ADDR_PATTERNS:
        m = pat.search(instance_id or "")
        if m:
            return int(m.group(1), 16)
    return None


def clamp_percent(value) -> int | None:
    """0-100 as an int, or None for anything that is not a believable percent."""
    if isinstance(value, bool):
        return None
    try:
        v = int(round(float(value)))
    except (TypeError, ValueError):
        return None
    return v if 0 <= v <= 100 else None


def parse_rows(text: str) -> list[dict]:
    """The JSON PowerShell printed -> a list of row dicts ([] for empty or broken output). A single object also works."""
    text = (text or "").strip().lstrip("\ufeff")
    if not text:
        return []
    try:
        data = json.loads(text)
    except ValueError:
        return []
    if isinstance(data, dict):
        data = [data]
    return [r for r in data if isinstance(r, dict)] if isinstance(data, list) else []


def match_batteries(rows: list[dict], devices: dict[int, str]) -> dict[int, int | None]:
    """Give every connected device its level: by the address in the node's instance id, else by the exact device name."""
    by_addr: dict[int, int] = {}
    by_name: dict[str, int] = {}
    for r in rows:
        pct = clamp_percent(r.get("battery"))
        if pct is None:
            continue
        addr = address_from_instance_id(str(r.get("id") or ""))
        if addr is not None:
            by_addr.setdefault(addr, pct)
        name = str(r.get("name") or "").strip().casefold()
        if name:
            by_name.setdefault(name, pct)
    out: dict[int, int | None] = {}
    for addr, name in devices.items():
        out[addr] = by_addr.get(addr, by_name.get((name or "").strip().casefold()))
    return out


def read_rows(addresses: list[str]) -> list[dict]:
    """Run the PowerShell reader for these addresses (12 hex digits each). [] when there are none, it is not Windows, PowerShell fails or times out."""
    if os.name != "nt" or not addresses:
        return []
    try:
        res = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", _script(addresses)],
            capture_output=True, timeout=_TIMEOUT_S, creationflags=0x08000000,   # no console window
        )
        return parse_rows(res.stdout.decode("utf-8-sig", "replace"))
    except Exception:
        return []


NATIVE = True          # read the level in-process through cfgmgr32 (~3 ms, no PowerShell); False = always use the PowerShell reader


# ── the fast reader: the same PnP property, straight from cfgmgr32 (no process, ~3 ms for all Bluetooth nodes) ──────────────
_cm = None   # None = not loaded yet, False = not available


class _Guid(ctypes.Structure):
    _fields_ = [("Data1", ctypes.c_ulong), ("Data2", ctypes.c_ushort), ("Data3", ctypes.c_ushort), ("Data4", ctypes.c_ubyte * 8)]


class _PropKey(ctypes.Structure):
    _fields_ = [("fmtid", _Guid), ("pid", ctypes.c_ulong)]


def _prop_key(spec: str) -> "_PropKey":
    """'{GUID} 2' -> DEVPROPKEY."""
    guid, pid = spec.rsplit(" ", 1)
    return _PropKey(_Guid.from_buffer_copy(uuid.UUID(guid).bytes_le), int(pid))


def _cfgmgr():
    """cfgmgr32 with argtypes set, or None (not Windows / cannot load)."""
    global _cm
    if _cm is None:
        try:
            cm = ctypes.WinDLL("cfgmgr32")        # type: ignore[attr-defined]
            cm.CM_Get_Device_ID_List_SizeW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_ulong]
            cm.CM_Get_Device_ID_ListW.argtypes = [ctypes.c_wchar_p, ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong]
            cm.CM_Locate_DevNodeW.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_ulong]
            cm.CM_Get_DevNode_PropertyW.argtypes = [ctypes.c_ulong, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
                                                    ctypes.c_void_p, ctypes.c_ulong]
            _cm = cm
        except Exception:
            _cm = False
    return _cm or None


def _native_ready() -> bool:
    return bool(NATIVE) and os.name == "nt" and _cfgmgr() is not None


def _native_ids() -> list[str]:
    """Instance ids of all Bluetooth nodes (classic BTHENUM + low energy BTHLE)."""
    cm = _cfgmgr()
    ids: list[str] = []
    for enum in ("BTHENUM", "BTHLE"):
        n = ctypes.c_ulong(0)
        if cm.CM_Get_Device_ID_List_SizeW(ctypes.byref(n), enum, 1) != 0 or n.value <= 1:   # 1 = CM_GETIDLIST_FILTER_ENUMERATOR
            continue
        buf = ctypes.create_unicode_buffer(n.value)
        if cm.CM_Get_Device_ID_ListW(enum, buf, n.value, 1) != 0:
            continue
        ids += [s for s in buf[:n.value].split("\0") if s]
    return ids


def _native_level(instance_id: str) -> int | None:
    """The charge property of one node (BBE5 first, then the documented BBCC), 0-100 or None."""
    cm = _cfgmgr()
    inst = ctypes.c_ulong(0)
    if cm.CM_Locate_DevNodeW(ctypes.byref(inst), instance_id, 0) != 0:
        return None
    for spec in (PNP_KEY, PNP_KEY_GATT):
        key = _prop_key(spec)
        ptype = ctypes.c_ulong(0)
        size = ctypes.c_ulong(1)
        buf = (ctypes.c_ubyte * 1)()
        if cm.CM_Get_DevNode_PropertyW(inst.value, ctypes.byref(key), ctypes.byref(ptype), buf, ctypes.byref(size), 0) == 0:
            pct = clamp_percent(buf[0])
            if pct is not None:
                return pct
    return None


def _node_rank(instance_id: str) -> int:
    """Hands-Free nodes carry the headset's level, then LE nodes, then the rest."""
    low = instance_id.lower()
    return 0 if "{0000111e" in low or "{0000111f" in low else 1 if low.startswith("bthle") else 2


def read_batteries_native(devices: dict[int, str]) -> dict[int, int | None] | None:
    """{address: percent | None} read in-process (milliseconds), or None when this reader is not available here."""
    if not devices:
        return {}
    if not _native_ready():
        return None
    out: dict[int, int | None] = {a: None for a in devices}
    try:
        nodes = sorted(((_node_rank(i), i) for i in _native_ids()))
        for _rank, iid in nodes:
            addr = address_from_instance_id(iid)
            if addr in out and out[addr] is None:
                out[addr] = _native_level(iid)
    except Exception:
        return None
    return out


def read_batteries(devices: dict[int, str]) -> dict[int, int | None]:
    """{address: percent or None} for the given connected devices ({} when there are none).
    In-process reader first (3 ms); PowerShell only where that is not available."""
    if not devices:
        return {}
    got = read_batteries_native(devices)
    if got is not None:
        return got
    return match_batteries(read_rows([f"{a:012X}" for a in devices]), devices)


class BatteryBook:
    """The last known level of every connected device, and when to ask Windows again.
    update() is called on every status poll (2 s) and only really reads when it is due, so the poll stays cheap."""

    def __init__(self, reader: Callable[[dict[int, str]], dict[int, int | None]] = read_batteries,
                 clock: Callable[[], float] = time.monotonic,
                 refresh_s: float = REFRESH_S, quick_s: float = QUICK_S, quick_tries: int = QUICK_TRIES,
                 store: str | None = None):
        self._reader = reader
        self._clock = clock
        self._refresh_s = refresh_s
        self._quick_s = quick_s
        self._quick_tries = quick_tries
        self._store = store                    # json file with the last level of every device, so even the first connect after an engine restart shows a ring at once
        self.levels: dict[int, int | None] = {}
        self.remembered: dict[int, int] = self._load()   # the last real level of every device seen, kept after it disconnects (shown at once on the next connect)
        self._next = 0.0
        self._quick = 0

    def update(self, connected: dict[int, str]) -> bool:
        """Drop devices that left, read when a new device is there or the next look is due.
        True when the levels (or which devices are listed) changed."""
        before = dict(self.levels)
        for addr in [a for a in self.levels if a not in connected]:
            del self.levels[addr]
        if not connected:
            self._next, self._quick = 0.0, 0
            return before != self.levels
        now = self._clock()
        fresh = any(a not in self.levels for a in connected)
        if fresh:
            self._quick = 0
        if fresh or now >= self._next:
            got = self._reader(dict(connected))
            for addr in connected:
                new = got.get(addr)
                old = self.levels.get(addr)
                # a failed read (None) never wipes a level we already had; a device that reports 0..100 always wins
                self.levels[addr] = new if new is not None else old
                if self.levels[addr] is not None and self.remembered.get(addr) != int(self.levels[addr]):
                    self.remembered[addr] = int(self.levels[addr])
                    self._save()
            unknown = any(v is None for v in self.levels.values())
            if unknown and self._quick < self._quick_tries:
                self._quick += 1
                self._next = now + self._quick_s
            else:
                self._next = now + self._refresh_s
        return before != self.levels

    def _load(self) -> dict[int, int]:
        """The remembered levels from the store file ({} when there is none or it is broken)."""
        if not self._store:
            return {}
        try:
            with open(self._store, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            out: dict[int, int] = {}
            for key, val in (data or {}).items():
                try:
                    pct, addr = clamp_percent(val), int(str(key), 16)
                except ValueError:
                    continue                      # one bad entry never throws the others away
                if pct is not None:
                    out[addr] = pct
            return out
        except Exception:
            return {}

    def _save(self) -> None:
        if not self._store:
            return
        try:
            os.makedirs(os.path.dirname(self._store) or ".", exist_ok=True)
            tmp = self._store + ".tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump({f"{a:012X}": v for a, v in self.remembered.items()}, fh)
            os.replace(tmp, self._store)
        except Exception:
            pass

    def look_now(self) -> None:
        """Read again on the next update() whatever the schedule says. A headset reports its charge a few seconds AFTER it
        connected, so while a connect pop-up is waiting for it status_watch.py asks for a fresh read on every poll."""
        self._next = 0.0
        self._quick = 0

    def level(self, addr: int) -> int | None:
        return self.levels.get(addr)

    def last_known(self, addr: int) -> int | None:
        """The level this device had the last time it was read (also after it disconnected), or None if never read."""
        return self.remembered.get(addr)

    def devices(self, connected: dict[int, str]) -> list[dict]:
        """The list the island shows: [{"id": "AABBCCDDEEFF", "name": ..., "battery": 0-100 or None}], in connection order."""
        return [{"id": f"{a:012X}", "name": (connected[a] or "Bluetooth audio")[:40], "battery": self.levels.get(a)}
                for a in connected]


def default_store() -> str | None:
    """%APPDATA%\\Lyra\\bt_levels.json (None where there is no APPDATA)."""
    base = os.environ.get("APPDATA")
    return os.path.join(base, "Lyra", "bt_levels.json") if base else None
