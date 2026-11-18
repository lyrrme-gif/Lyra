"""Lyra - GET /yt/embed: the tiny local page that hosts YouTube's OFFICIAL embedded player for the island's Watch view.

Why a page of our own instead of putting the YouTube iframe straight into the island:
  The island is served from tauri.localhost (tauri://localhost on other systems). YouTube's embedded player wants the
  embedding page to send a normal http(s) Referer; from an app origin it can answer "error 153 / video player
  configuration error" and refuse to play. This page is served over plain http from the engine (127.0.0.1:8765), so
  the player is embedded by a page with a real origin and referrer, and it is told so (`origin`, `widget_referrer`,
  a strict-origin-when-cross-origin referrer policy). The island frames THIS page and talks to it with postMessage.

What it is NOT: it does not download or extract any stream, scrape anything, block ads or hide YouTube's branding. It
only loads YouTube's own IFrame Player API (https://www.youtube.com/iframe_api) and drives that player with the API's
documented calls (play, pause, seek, volume). The video, its ads and its logo are all YouTube's own.

Security: only Lyra's own windows may frame this page (Content-Security-Policy: frame-ancestors) and the page only
accepts messages from the origin that framed it (checked against the same list as the bridge's guarded routes).

Messages (all objects carry lyraYT: 1)
  island -> page   {cmd: "play" | "pause" | "stop"} {cmd: "seek", t} {cmd: "vol", v: 0-100} {cmd: "mute", on} {cmd: "load", id, t}
  page -> island   {type: "ready"}
                   {type: "state", state, t, d, l, vol, muted}   state: unstarted | ended | playing | paused | buffering | cued
                   {type: "error", code}                         YouTube's error number (101/150 = embedding disabled,
                                                                 153 = player configuration, 100 = not found), or the
                                                                 words "offline" / "timeout"
                   {type: "key", key}                            Space / Escape / arrows pressed while this page had focus
"""
from __future__ import annotations

import json
from urllib.parse import parse_qs, urlparse

PATH = "/yt/embed"
ALT_PATH = "/yt/alternatives"

# Same list the bridge uses for its guarded routes (engine/bridge/ui_bridge.py). Used only if that module cannot be read.
_FALLBACK_ORIGINS = (
    "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost",
    "http://localhost:1420", "http://127.0.0.1:1420",
)


def own_origins() -> list[str]:
    try:
        from engine.bridge.ui_bridge import _OWN_ORIGINS
        return sorted(_OWN_ORIGINS)
    except Exception:
        return list(_FALLBACK_ORIGINS)


_PAGE = r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Lyra player</title>
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#p{position:absolute;inset:0;width:100%;height:100%}iframe{border:0}</style>
</head><body><div id="p"></div>
<script>
(function () {
  "use strict";
  var ALLOWED = /*ALLOWED*/[];
  var ID = /^[A-Za-z0-9_-]{11}$/;
  var q = new URLSearchParams(location.search);
  var parentOrigin = q.get("parent") || "";
  if (ALLOWED.indexOf(parentOrigin) < 0) parentOrigin = "";
  var wantId = q.get("v") || "";
  var wantT = Math.max(0, parseInt(q.get("t") || "0", 10) || 0);
  var player = null, ready = false, tick = 0, apiTimer = 0, lastState = "", ccHandled = false;
  var NAMES = { "-1": "unstarted", "0": "ended", "1": "playing", "2": "paused", "3": "buffering", "5": "cued" };

  function post(m) {
    if (!parentOrigin || window.parent === window) return;
    m.lyraYT = 1;
    window.parent.postMessage(m, parentOrigin);
  }
  function snap(force) {
    if (!player || !ready) return;
    var st = NAMES[String(player.getPlayerState())] || "unstarted";
    var m = {
      type: "state", state: st,
      t: +player.getCurrentTime() || 0, d: +player.getDuration() || 0, l: +player.getVideoLoadedFraction() || 0,
      vol: +player.getVolume() || 0, muted: !!player.isMuted()
    };
    if (force || st !== lastState || st === "playing" || st === "buffering") post(m);
    lastState = st;
  }
  // Subtitles start OFF. YouTube may switch them on by itself (auto-captions, the account's setting); they are unloaded while
  // the video is starting. Once it has played, the viewer's own CC button is left alone.
  function captionsOff() {
    try { player.unloadModule("captions"); } catch (e) {}
    try { player.unloadModule("cc"); } catch (e) {}
  }
  function create() {
    window.clearTimeout(apiTimer);
    if (!ID.test(wantId)) { post({ type: "error", code: 2 }); return; }
    player = new YT.Player("p", {
      host: "https://www.youtube-nocookie.com",
      width: "100%", height: "100%", videoId: wantId,
      playerVars: {
        autoplay: 1, controls: 1, disablekb: 1, fs: 0, cc_load_policy: 0, rel: 0, playsinline: 1, enablejsapi: 1,
        start: wantT, origin: location.origin, widget_referrer: location.href
      },
      events: {
        onReady: function () { ready = true; captionsOff(); post({ type: "ready" }); snap(true); tick = window.setInterval(function () { snap(false); }, 250); },
        onStateChange: function (e) {
          if (!ccHandled && e && e.data === 1) { ccHandled = true; captionsOff(); }
          snap(true);
        },
        onApiChange: function () { if (!ccHandled) captionsOff(); },
        onError: function (e) { post({ type: "error", code: e && e.data }); }
      }
    });
  }
  function loadApi() {
    if (navigator.onLine === false) { post({ type: "error", code: "offline" }); return; }
    var s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = function () { post({ type: "error", code: navigator.onLine === false ? "offline" : "timeout" }); };
    window.onYouTubeIframeAPIReady = create;
    document.head.appendChild(s);
    // The API script can load and still never reach YouTube (captive portal, firewall): do not leave a blank player.
    apiTimer = window.setTimeout(function () { if (!ready) post({ type: "error", code: navigator.onLine === false ? "offline" : "timeout" }); }, 15000);
  }

  window.addEventListener("message", function (e) {
    if (!parentOrigin || e.source !== window.parent || e.origin !== parentOrigin) return;
    var m = e.data;
    if (!m || m.lyraYT !== 1 || typeof m.cmd !== "string" || !player || !ready) return;
    switch (m.cmd) {
      case "play": player.playVideo(); break;
      case "pause": player.pauseVideo(); break;
      case "stop": player.stopVideo(); break;
      case "seek": player.seekTo(Math.max(0, +m.t || 0), true); snap(true); break;
      case "vol": player.setVolume(Math.max(0, Math.min(100, +m.v || 0))); if ((+m.v || 0) > 0 && player.isMuted()) player.unMute(); snap(true); break;
      case "mute": if (m.on) player.mute(); else player.unMute(); snap(true); break;
      case "load": if (ID.test(String(m.id || ""))) { player.loadVideoById({ videoId: m.id, startSeconds: Math.max(0, +m.t || 0) }); } break;
    }
  });
  // Keys pressed while this page (not the island) has the focus are handed back to the island.
  document.addEventListener("keydown", function (e) {
    if (e.key === " " || e.key === "Escape" || e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); post({ type: "key", key: e.key }); }
  });
  window.addEventListener("offline", function () { post({ type: "error", code: "offline" }); });
  loadApi();
})();
</script></body></html>
"""


def page_html() -> str:
    return _PAGE.replace("/*ALLOWED*/[]", json.dumps(own_origins()))


def _send_page(handler) -> None:
    body = page_html().encode("utf-8")
    handler.send_response(200)
    handler.send_header("Content-Type", "text/html; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
    handler.send_header("X-Content-Type-Options", "nosniff")
    # Only Lyra's own windows may frame this page.
    handler.send_header("Content-Security-Policy", "frame-ancestors " + " ".join(own_origins()))
    handler.end_headers()
    try:
        handler.wfile.write(body)
    except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
        pass


def _send_alternatives(handler) -> None:
    """GET /yt/alternatives?v=<blocked id>&tried=<id,id>: the other results last shown on the island whose video can be
    embedded, in the order they were shown. The Watch view takes the first one when a video is blocked. {"items": [...]}"""
    origin = handler.headers.get("Origin")
    if origin and origin not in own_origins():                  # only Lyra's own windows may ask
        handler._json(403, {"items": []})
        return
    qs = parse_qs(urlparse(handler.path).query)
    skip = {v for part in qs.get("v", []) + qs.get("tried", []) for v in part.split(",") if v}
    items: list[dict] = []
    try:
        from engine.features.watch import yt_embed, yt_island
        rows = [r for r in yt_island.last_rows() if yt_island.youtube_id(str(r.get("url") or "")) not in skip]
        verdict = yt_embed.check_many([yt_island.youtube_id(str(r.get("url") or "")) for r in rows])
        for r in rows:
            vid = yt_island.youtube_id(str(r.get("url") or ""))
            if verdict.get(vid) is False:
                continue
            items.append({"id": vid, "title": str(r.get("title") or ""), "channel": str(r.get("channel") or ""),
                          "thumbnail": str(r.get("thumbnail") or ""),
                          "duration": str((r.get("metadata") or {}).get("duration") or "")})
    except Exception:
        items = []
    handler._json(200, {"items": items})


def register(handler_cls) -> None:
    """Wrap handler_cls.do_GET so GET /yt/embed and GET /yt/alternatives are answered here (idempotent)."""
    if getattr(handler_cls, "_yt_registered", False):
        return
    orig_get = handler_cls.do_GET

    def do_GET(self):
        path = urlparse(self.path).path
        if path == PATH:
            _send_page(self)
            return
        if path == ALT_PATH:
            _send_alternatives(self)
            return
        return orig_get(self)

    handler_cls.do_GET = do_GET
    handler_cls._yt_registered = True
