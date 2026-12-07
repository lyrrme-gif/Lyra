// Browser tab: a real, native webview docked INSIDE the island window.
//
// The island window already holds one webview (the island UI). This adds a second, child webview on top of it that
// loads any http(s) site. Needs tauri's `unstable` feature (multi-webview). The island DOM cannot draw over it, so any
// chrome (URL field, back / forward / close) has to sit beside the page rect, like the buttons next to the Watch video.
//
// Spike goals (what this file exists to answer before any UI is built):
//   1. Does typing work in the page?  (WS_EX_NOACTIVATE is lifted while the browser is open, see platform::set_activating.)
//   2. Do scrolling and video work, and does element fullscreen fill the rect?   -> see FAKE_FULLSCREEN below
//   3. (answered: the page cannot reach Lyra's commands, IPC is blocked; the on-page IPC label that showed it is gone.)
//
// Phone mode: by default the page is loaded with a phone's user agent (MOBILE_UA), so sites send their mobile layout
// (a narrow, tall, scrolling page that fits the portrait card). The island can switch to "wide" (desktop user agent). The
// user agent is fixed when the webview is created, so the island closes the page and opens it again at the same address
// when the mode changes (see views/browser.ts).
//
// Run it without any UI:  set LYRA_BROWSER_SPIKE=https://www.youtube.com/watch?v=dQw4w9WgXcQ  and start Lyra.
// Five seconds after start the browser appears over the island (x 70, y 8, 580 x 240 logical px).

use std::sync::atomic::{AtomicUsize, Ordering};

use tauri::webview::{NewWindowFeatures, NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

use crate::island::{self, IslandRect};
use crate::log;

pub const LABEL: &str = "island-browser";

/// A phone: Android Chrome. Sites answer with their mobile layout, which is what a narrow portrait card needs.
const MOBILE_UA: &str = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) \
Chrome/140.0.0.0 Mobile Safari/537.36";

/// Host of the "signal" addresses the page uses to tell the island that it entered / left fullscreen. The page cannot
/// call Lyra's commands (IPC is blocked on purpose), so it opens `https://lyra-fs.invalid/enter` or `/exit` as a new
/// window instead; on_new_window below catches that request, turns it into the event "browser-fullscreen" and refuses the
/// window. `.invalid` never resolves, so nothing is ever sent over the network.
const FS_HOST: &str = "lyra-fs.invalid";
/// The same trick for the skin's own Close button, which is drawn inside the page (the page covers the whole card, so the island
/// cannot draw one): window.open("https://lyra-ui.invalid/close") becomes the event "browser-close" and is never navigated to.
const UI_HOST: &str = "lyra-ui.invalid";

/// Label prefix of the sign-in popup windows (see open_signin_popup).
const POPUP_PREFIX: &str = "island-signin-";
static POPUP_N: AtomicUsize = AtomicUsize::new(0);

/// Sign-in pages that a site opens with window.open(...) ("Continue with Google / Apple / Facebook").
/// These MUST stay real popups: the popup hands the result back to the page that opened it through window.opener
/// (postMessage), then closes itself. Loading such a page in the browser view instead (what every other new window does)
/// removes the opener, so Google's last step, accounts.google.com/gsi/transform, has nobody to answer and stays a blank
/// white page, and the site never gets the login.
fn is_signin_popup(u: &Url) -> bool {
    if !matches!(u.scheme(), "http" | "https") {
        return false;
    }
    let Some(host) = u.host_str() else { return false };
    let host = host.to_ascii_lowercase();
    host == "accounts.google.com"
        || host == "appleid.apple.com"
        || host == "facebook.com"
        || host.ends_with(".facebook.com")
}

/// A real top-level window for a sign-in popup, tied to the page that asked for it (`features` carries the opener, so
/// window.opener and postMessage work). It sits above the island (the island is always on top), gets no Lyra commands
/// (its label is in no capability and IPC is blocked for web pages) and is destroyed by the page's own window.close().
fn open_signin_popup(app: &AppHandle, features: NewWindowFeatures) -> Result<WebviewWindow, String> {
    // One sign-in at a time: a leftover popup would only be in the way.
    for (label, w) in app.webview_windows() {
        if label.starts_with(POPUP_PREFIX) {
            let _ = w.close();
        }
    }
    let label = format!("{POPUP_PREFIX}{}", POPUP_N.fetch_add(1, Ordering::SeqCst));
    let has_size = features.size().is_some();
    let blank = Url::parse("about:blank").map_err(|e| e.to_string())?;
    let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::External(blank))
        .window_features(features)
        .title("Sign in")
        .always_on_top(true)
        .on_navigation(|u| matches!(u.scheme(), "http" | "https" | "about" | "blob" | "data"));
    if !has_size {
        builder = builder.inner_size(480.0, 640.0).center();
    }
    builder.build().map_err(|e| e.to_string())
}

/// Tells the hit-test thread where the browser is, so the island window takes the mouse there instead of letting clicks
/// fall through to the desktop. A zero-size rect means "no browser".
fn publish_rect(app: &AppHandle, x: f64, y: f64, w: f64, h: f64) {
    if let Some(shared) = app.try_state::<crate::Shared>() {
        *shared.gate.browser.lock().unwrap() = IslandRect { x, y, w, h, r: 0.0 };
        if w > 0.0 {
            island::set_ignore_cursor(app, false);
            shared.gate.force_interactive();
        }
    }
}

// ════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// SKINS  -  one block per site. This is the place to tweak a skin's look.
//
// A skin is chosen by the island when the page is CREATED (the id travels with browser_open, see views/browser.ts); it
// does not depend on the address. The plain Browser has no skin (""), so tiktok.com opened from there looks normal.
// Each skin is a CSS string (SKIN_*_CSS) plus, when CSS alone cannot do it, a JS string (SKIN_*_JS). Both are injected by
// skin_script() at the start of every page of that webview. The card's shape and size live in views/browser.ts (SKINS).
//
// Prefer data-e2e attributes and tag names over class names: TikTok / Instagram class names are generated and change.
// ════════════════════════════════════════════════════════════════════════════════════════════════════════════════

/// TikTok. Goals: black (not grey) around the centred video, no "Open app" pill, no scrollbars.
const SKIN_TIKTOK_CSS: &str = r#"
html { scrollbar-width: none !important; }
::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }

/* Pages WITHOUT a video (login, sign-up, search, settings) are laid out for a wider screen than this card: shrink them a bit
   so nothing is cut off at the side. Tune the number (0.82 = 82 %). */
html:not(:has(video)) { zoom: 0.82; }

/* Black ONLY on pages that show a video (the feed, a video page). Every other page (login, sign-up, settings, search) keeps
   its own colours: forcing black there turned its dark text invisible. Nothing here may clip the page sideways either. */
html:has(video), html:has(video) body, html:has(video) #app,
[data-e2e="recommend-list-item-container"], [data-e2e="feed-video"], [data-e2e="browse-video"],
html:has(video) [id^="main-content"] { background-color: #000 !important; }

/* The picture fills the whole card (cover): no black bands above or below it. */
[data-e2e="feed-video"] video, [data-e2e="browse-video"] video {
  object-fit: cover !important;
  background: #000 !important;
}

/* The "Open app" pill / banner (the JS below also finds it by its link and its words). */
a[href*="tiktok.com/download"], a[href*="/download?"], a[href*="onelink.me"], a[href*="app.adjust"],
a[href*="apps.apple.com"], a[href*="play.google.com"], a[href^="snssdk"],
[data-e2e="open-app-button"], [data-e2e="open-in-app"], [data-e2e="nav-app-download"],
[data-lyra-hide] { display: none !important; }

/* CLEAN MODE (see the second script of SKIN_TIKTOK_JS). Hidden with visibility, not display, so the feed keeps its layout. */
[data-lyra-clean] { visibility: hidden !important; }
/* The bar that holds For You / Following is see-through, so the video shows behind it. */
[data-lyra-ovl] { background: transparent !important; background-image: none !important; box-shadow: none !important; border: 0 !important; }
[data-lyra-tab] { text-shadow: 0 1px 8px rgba(0, 0, 0, .7) !important; }
[data-lyra-act] { filter: drop-shadow(0 1px 5px rgba(0, 0, 0, .65)); }
/* The picture fills the whole card; a landscape clip is cropped at the sides, never letterboxed. The base stays black. */
html[data-lyra-on], html[data-lyra-on] body { background: #000 !important; }
html[data-lyra-on] video { object-fit: cover !important; background: #000 !important; }
/* Desktop site in a narrow card: nothing may be wider than the card, and each feed item is exactly one card tall and wide,
   so one scroll = one video like on the phone. If this misbehaves, delete these two lines (the rest works without them). */
html[data-lyra-on], html[data-lyra-on] body { min-width: 0 !important; overflow-x: hidden !important; }
html[data-lyra-on] [data-e2e="recommend-list-item-container"] { width: 100vw !important; height: 100vh !important; }
/* Desktop layout (see "DESKTOP LAYOUT" in the JS below): the left menu is hidden (the bottom bar replaces it) and the video column
   loses the space the menu used to take, so it sits in the middle of the card. */
[data-lyra-side] { display: none !important; }
[data-lyra-nol] { margin-left: 0 !important; padding-left: 0 !important; left: 0 !important; }
/* A toast / small box that TikTok pins to the bottom ("Added to Favourites", Manage ...) used to hide under the bottom bar: it now
   sits just above the bar, in front of everything (marked by lift() in the JS below). */
[data-lyra-toast] { position: fixed !important; top: auto !important; bottom: 54px !important; left: 50% !important; right: auto !important; transform: translateX(-50%) !important; width: auto !important; max-width: 92vw !important; z-index: 2147483647 !important; }
/* The "Add to collection" panel (opens when Save is pressed): a clear panel in the middle of the card, between the tabs and the toast. */
[data-lyra-sheet] { position: fixed !important; top: calc(50% - 20px) !important; bottom: auto !important; left: 50% !important; right: auto !important; transform: translate(-50%, -50%) !important; width: min(340px, calc(100vw - 32px)) !important; max-height: calc(100vh - 170px) !important; overflow-y: auto !important; z-index: 2147483645 !important; box-shadow: 0 10px 40px rgba(0, 0, 0, .6) !important; }
/* Pages that are not the feed (profile, messages ...): the menu is gone, nothing may be wider than the card, and the bottom bar gets room. */
html[data-lyra-menu] , html[data-lyra-menu] body { overflow-x: hidden !important; }
/* CLEAN SCROLLER: what the JS (trim) marks, plus the usual names of the things to remove (Comments, Share, Follow, author, caption,
   sound). The JS also finds them by label and place, because TikTok's names change. */
[data-lyra-gone],
[data-e2e*="video-desc" i], [data-e2e*="video-music" i], [data-e2e*="video-author" i], [data-e2e*="feed-follow" i], [data-e2e*="browse-follow" i],
[data-e2e*="comment-icon" i], [data-e2e*="share-icon" i] { display: none !important; }
/* The red progress line and the Like / Save buttons sit at the bottom of the card: moved down by --lyra-dy (set by trim in the JS). */
[data-lyra-down] { transform: translateY(var(--lyra-dy, 0px)) !important; }
"#;

/// TikTok: hides what CSS cannot name. The "Open app" pill has no stable attribute, so it is found by what it does (a link to the
/// app stores / the download page) or, failing that, by its words when it is a small bar fixed near the top or bottom.
const SKIN_TIKTOK_JS: &str = r#"
(function () {
  var WORDS = /^(open\s*(in\s*)?(the\s*)?(tiktok\s*)?app|use\s*(the\s*)?app|get\s*(the\s*)?app|ouvrir\s*(l['’]\s*)?(application|app)|utiliser\s*l['’]\s*application|abrir\s*(la\s*)?app|app\s*öffnen|فتح التطبيق|افتح التطبيق|استخدم التطبيق)$/i;
  var HREF = /(tiktok\.com\/download|\/download\?|onelink\.me|app\.adjust|apps\.apple\.com|play\.google\.com|^snssdk)/i;
  function sweep() {
    try {
      var nodes = document.querySelectorAll('a, button, [role="button"], div');
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (n.hasAttribute('data-lyra-hide')) continue;
        var href = n.tagName === 'A' ? (n.getAttribute('href') || '') : '';
        var hit = false;
        if (href && HREF.test(href)) hit = true;
        else if (n.childElementCount < 4) {          // cheap test first: the pill is a small element with few children
          var txt = (n.textContent || '').replace(/\s+/g, ' ').trim();
          if (txt.length > 0 && txt.length < 28 && WORDS.test(txt)) {
            var cs = getComputedStyle(n);
            var r = n.getBoundingClientRect();
            var pinned = cs.position === 'fixed' || cs.position === 'sticky' || cs.position === 'absolute';
            if (pinned || r.top < 120 || r.bottom > window.innerHeight - 120) hit = true;
          }
        }
        if (hit) n.setAttribute('data-lyra-hide', '');
      }
    } catch (e) {}
  }
  var pending = 0;
  function later() { if (pending) return; pending = setTimeout(function () { pending = 0; sweep(); }, 700); }
  // The phone version of the feed is made for swiping; a mouse wheel often does nothing there. When nothing under the pointer
  // can scroll by itself, a wheel turn becomes "next / previous video" (TikTok's own arrow buttons, else the arrow keys).
  var lastWheel = 0;
  function key(type, k, code) {
    try {
      var ev = new KeyboardEvent(type, { key: k, code: k, keyCode: code, which: code, bubbles: true, cancelable: true });
      (document.activeElement || document.body).dispatchEvent(ev);
    } catch (e) {}
  }
  window.addEventListener('wheel', function (e) {
    try {
      if (Math.abs(e.deltaY) < 8 || !document.querySelector('video')) return;
      for (var n = e.target; n && n !== document.documentElement; n = n.parentElement) {
        var s = getComputedStyle(n);
        if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 4) return;   // that one scrolls natively
      }
      var se = document.scrollingElement;
      if (se && se.scrollHeight > se.clientHeight + 4) return;
      e.preventDefault();
      var now = Date.now();
      if (now - lastWheel < 650) return;
      lastWheel = now;
      var down = e.deltaY > 0;
      var btn = document.querySelector('[data-e2e="' + (down ? 'arrow-right' : 'arrow-left') + '"]');
      if (btn) { btn.click(); return; }
      key('keydown', down ? 'ArrowDown' : 'ArrowUp', down ? 40 : 38);
      key('keyup', down ? 'ArrowDown' : 'ArrowUp', down ? 40 : 38);
    } catch (err) {}
  }, { passive: false, capture: true });
  document.addEventListener('DOMContentLoaded', function () {
    sweep();
    try { new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
  });
})();

// CLEAN MODE (the feed): the video fills the whole card and the only things left on it are the For You / Following tabs and
// the Like and Save buttons. Everything else (menu, search, avatar, comments, share, caption, sound, bottom bar) is hidden with
// visibility, not display, so the feed keeps its layout and swiping still works. Pages without a video (login, settings,
// search) and any dialog (login pop-ups) are left alone. TikTok's class names are generated, so what stays is found by its words
// and its aria-label / data-e2e, in the same spirit as the "Open app" sweep above.
(function () {
  var TABS = /^(for\s*you|following|pour\s*toi|abonnements?|para\s*ti|siguiendo|für\s*dich|folge\s*ich|لك|من أجلك|المتابعة|المتابَعون)$/i;
  var LIKE = /(^|[\s_-])(un)?like(d)?($|[\s_-])|j.aime|me gusta|gefällt|إعجاب/i;
  var SAVE = /favou?rite|bookmark|(^|[\s_-])save($|[\s_-])|collect|enregistr|favori|guardar|حفظ|المفضلة/i;
  var NOT = /comment|share|commentaire|compartir|partager/i;
  var timer = 0;

  function lab(n) { return ((n.getAttribute('aria-label') || '') + ' ' + (n.getAttribute('data-e2e') || '')).trim(); }

  function unclean() {
    var a = document.querySelectorAll('[data-lyra-clean]');
    for (var i = 0; i < a.length; i++) a[i].removeAttribute('data-lyra-clean');
  }

  // Hide every box that has nothing to keep inside it; walk down only through the boxes that do.
  function prune(node, keepSet, anc) {
    for (var c = node.firstElementChild; c; c = c.nextElementSibling) {
      var tag = c.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'NOSCRIPT' || tag === 'TEMPLATE' || tag === 'META') continue;
      if (keepSet.has(c)) { c.removeAttribute('data-lyra-clean'); continue; }
      if (anc.has(c)) { c.removeAttribute('data-lyra-clean'); prune(c, keepSet, anc); continue; }
      if (!c.hasAttribute('data-lyra-clean')) c.setAttribute('data-lyra-clean', '');
    }
  }

  // The skin's own Back and Close: the page covers the whole card, so the island cannot draw them. Always there (login pages too).
  function ensureUi() {
    var ui = document.getElementById('lyra-ui');
    if (ui && ui.isConnected) return ui;
    ui = document.createElement('div');
    ui.id = 'lyra-ui';
    ui.style.cssText = 'position:fixed;top:8px;left:8px;right:8px;display:flex;justify-content:space-between;z-index:2147483647;pointer-events:none;';
    function mk(label, glyph, fn) {
      var b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', label);
      b.textContent = glyph;
      b.style.cssText = 'pointer-events:auto;width:30px;height:30px;border-radius:15px;border:0;padding:0;background:rgba(0,0,0,.45);color:#fff;font:600 16px/30px system-ui,sans-serif;text-align:center;cursor:pointer;';
      b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); fn(); }, true);
      return b;
    }
    ui.appendChild(mk('Back', '‹', function () { history.back(); }));
    ui.appendChild(mk('Close', '✕', function () { try { window.open('https://lyra-ui.invalid/close'); } catch (e) {} }));
    (document.body || document.documentElement).appendChild(ui);
    return ui;
  }

  // A page that stays blank shows where it is (tap = reload), so a white screen can be explained instead of guessed at.
  var blankSince = 0;
  function blank(on) {
    var p = document.getElementById('lyra-dbg');
    if (!on) { blankSince = 0; if (p) p.remove(); return; }
    if (!blankSince) blankSince = Date.now();
    if (Date.now() - blankSince < 1500) return;
    if (!p) {
      p = document.createElement('div');
      p.id = 'lyra-dbg';
      p.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;padding:8px 10px;border-radius:10px;background:rgba(30,30,36,.92);color:#fff;font:12px/1.3 system-ui,sans-serif;z-index:2147483647;word-break:break-all;cursor:pointer;';
      p.addEventListener('click', function () { location.reload(); });
      (document.body || document.documentElement).appendChild(p);
    }
    p.textContent = 'Blank page · tap to reload · ' + location.href;
  }

  function pass() {
    timer = 0;
    try {
      var ui = ensureUi();
      var videos = document.querySelectorAll('video');
      var text = ((document.body && document.body.innerText) || '').replace(/\s+/g, '');
      blank(!videos.length && text.length < 6);
      layout();
      lift();
      trim();
      var root = document.documentElement;
      if (videos.length) root.setAttribute('data-lyra-on', '');
      else if (/login|signup|passport|setting|legal|privacy|terms/i.test(location.pathname)) root.removeAttribute('data-lyra-on');
      if (window.__lyraNoClean) return;
      if (!videos.length || document.querySelector('[role="dialog"], [aria-modal="true"]')) { unclean(); return; }
      var i, n, keep = [ui], tabs = [], acts = [];
      for (i = 0; i < videos.length; i++) keep.push(videos[i]);

      var all = document.querySelectorAll('div, span, a, button, h2, h3, p');
      for (i = 0; i < all.length; i++) {
        n = all[i];
        if (n.childElementCount > 1) continue;
        var t = (n.textContent || '').replace(/\s+/g, ' ').trim();
        if (t.length < 2 || t.length > 14 || !TABS.test(t)) continue;
        if (n.getBoundingClientRect().top > 170) continue;
        tabs.push(n);
      }

      var lbl = document.querySelectorAll('[aria-label], [data-e2e]');
      for (i = 0; i < lbl.length; i++) {
        n = lbl[i];
        var l = lab(n);
        if (!l || NOT.test(l) || !(LIKE.test(l) || SAVE.test(l))) continue;
        var r = n.getBoundingClientRect();
        if (r.width > 0 && r.left > window.innerWidth * 0.5) acts.push(n);   // the buttons sit in the right-hand column
      }

      var keepSet = new Set(keep.concat(tabs, acts)), anc = new Set();
      keepSet.forEach(function (k) { for (var p = k.parentElement; p && !anc.has(p); p = p.parentElement) anc.add(p); });
      prune(document.body, keepSet, anc);

      for (i = 0; i < tabs.length; i++) {
        tabs[i].setAttribute('data-lyra-tab', '');
        for (var p = tabs[i].parentElement; p && p !== document.body && !p.querySelector('video'); p = p.parentElement) p.setAttribute('data-lyra-ovl', '');
      }
      for (i = 0; i < acts.length; i++) acts[i].setAttribute('data-lyra-act', '');
      // Safety net: if hiding ever takes a visible video with it, give up cleaning on this page (no flicker loop).
      for (i = 0; i < videos.length; i++) {
        var vr = videos[i].getBoundingClientRect();
        if (vr.width > 50 && vr.height > 50 && getComputedStyle(videos[i]).visibility === 'hidden') { window.__lyraNoClean = true; unclean(); return; }
      }
    } catch (e) {}
  }

  // DESKTOP LAYOUT. The page is the desktop site in a narrow card: its left menu becomes a bottom bar with only Home, Messages and
  // Profile, and the video column is centred. The real menu is hidden (display:none) but its links stay in the page: the bar clicks
  // them, so TikTok's own router does the navigation. Found by href / data-e2e (class names are generated). What it finds is
  // sent to ui.log as "tiktok-skin: ..." (browser.rs, /log) so a wrong guess can be fixed from one line.
  var navSide = null, navHome = null, navChat = null, navMe = null, navFollow = null, navLast = '', lastScan = 0;
  var BAR = false;   // the bottom bar (Home, Messages, Profile). Off: the card is just the tabs and the video. Set true to bring it back.
  function dbg(s) {
    if (s === navLast) return;
    navLast = s;
    try { window.open('https://lyra-ui.invalid/log?' + encodeURIComponent(s)); } catch (e) {}
  }
  function inLeft(n) { var r = n.getBoundingClientRect(); return r.width > 0 && r.left < 140; }
  function lowest(list) {
    var best = null, bt = -1e9;
    for (var i = 0; i < list.length; i++) {
      var t = list[i].getBoundingClientRect().top;
      if (t > bt) { bt = t; best = list[i]; }
    }
    return best;
  }
  function scanNav() {
    var list = document.querySelectorAll('a[href], [data-e2e^="nav-"]');
    var homes = [], chats = [], mes = [], follows = [];
    for (var i = 0; i < list.length; i++) {
      var n = list[i];
      if (!inLeft(n)) continue;
      var path = n.tagName === 'A' ? n.pathname : '';
      var e2 = n.getAttribute('data-e2e') || '';
      if (/^nav-(foryou|home)$/.test(e2) || /^\/(foryou)?\/?$/.test(path)) homes.push(n);
      else if (e2 === 'nav-messages' || /^\/messages/.test(path)) chats.push(n);
      else if (e2 === 'nav-following' || /^\/following/.test(path)) follows.push(n);
      else if (e2 === 'nav-profile' || /^\/@[^\/]+\/?$/.test(path)) mes.push(n);
    }
    navHome = lowest(homes); navChat = lowest(chats); navMe = lowest(mes); navFollow = lowest(follows);
  }
  function findSide(n) {
    var best = null;
    for (var p = n; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      var r = p.getBoundingClientRect();
      if (r.left < 40 && r.width > 40 && r.width < 260 && r.height > 200) best = p;
    }
    if (!best && n.closest) best = n.closest('nav, aside, [role="navigation"]');
    return best;
  }
  function navIcon(d) {
    var ns = 'http://www.w3.org/2000/svg';
    var s = document.createElementNS(ns, 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', '24'); s.setAttribute('height', '24');
    var p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d); p.setAttribute('fill', 'currentColor');
    s.appendChild(p);
    return s;
  }
  function navBtn(kind, d, label) {
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.setAttribute('data-k', kind);
    b.style.cssText = 'flex:1;height:46px;border:0;background:transparent;color:#fff;display:grid;place-items:center;padding:0;cursor:pointer;';
    b.appendChild(navIcon(d));
    b.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      var el = kind === 'home' ? navHome : kind === 'chat' ? navChat : navMe;
      if (el && el.isConnected) el.click();
      else if (kind === 'home') location.href = '/';
      else if (kind === 'chat') location.href = '/messages';
    }, true);
    return b;
  }
  function ensureBar() {
    var bar = document.getElementById('lyra-nav');
    if (bar && bar.isConnected) return bar;
    bar = document.createElement('div');
    bar.id = 'lyra-nav';
    bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:46px;display:flex;align-items:center;background:#000;border-top:1px solid rgba(255,255,255,.12);z-index:2147483646;';
    bar.appendChild(navBtn('home', 'M12 3l9 8h-3v9h-5v-6h-2v6H6v-9H3z', 'Home'));
    bar.appendChild(navBtn('chat', 'M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4V6a2 2 0 0 1 2-2z', 'Messages'));
    bar.appendChild(navBtn('me', 'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0 2c-4.4 0-8 2.2-8 5v2h16v-2c0-2.8-3.6-5-8-5z', 'Profile'));
    (document.body || document.documentElement).appendChild(bar);
    return bar;
  }
  function layout() {
    var bar = document.getElementById('lyra-nav');
    var now = Date.now(), fresh = false;
    // A page change can bring a NEW menu (the profile and messages pages draw their own): menu links that are visible and sit outside
    // the hidden menu mean "scan again".
    if (navSide) {
      var vis = document.querySelectorAll('a[href="/"], a[href="/foryou"], a[href^="/messages"], [data-e2e="nav-foryou"], [data-e2e="nav-messages"], [data-e2e="nav-profile"]');
      for (var j = 0; j < vis.length; j++) { if (!vis[j].closest('[data-lyra-side]') && inLeft(vis[j])) { fresh = true; break; } }
    }
    if (!navHome || !navHome.isConnected || fresh || (!navSide && now - lastScan > 800)) {
      lastScan = now;
      var old = [navSide, navHome, navChat, navMe, navFollow];
      navSide = navHome = navChat = navMe = navFollow = null;
      scanNav();
      var any = navHome || navChat || navMe;
      if (any) { navSide = findSide(any); if (navSide) navSide.setAttribute('data-lyra-side', ''); }
      if (!navSide && old[0] && old[0].isConnected && old[1] && old[1].isConnected) { navSide = old[0]; navHome = old[1]; navChat = old[2]; navMe = old[3]; navFollow = old[4]; }   // a stray link (a logo in a header) is not a new menu
      dbg('menu side=' + !!navSide + ' home=' + !!navHome + ' chat=' + !!navChat + ' me=' + !!navMe + ' fresh=' + fresh + ' path=' + location.pathname);
    }
    document.documentElement.toggleAttribute('data-lyra-menu', !!navSide);
    document.documentElement.setAttribute('data-lyra-page', /^\/(foryou|following)?\/?$|\/video\//.test(location.pathname) ? 'feed' : 'other');
    if (!navSide) { if (bar) bar.remove(); return; }
    var path = location.pathname;
    if (!BAR) {
      if (bar) bar.remove();
    } else {
      bar = ensureBar();
      var btns = bar.children;
      for (var i = 0; i < btns.length; i++) {
        var k = btns[i].getAttribute('data-k');
        var on = k === 'home' ? /^\/(foryou)?\/?$/.test(path) : k === 'chat' ? /^\/messages/.test(path) : /^\/@[^\/]+\/?$/.test(path);
        btns[i].style.color = on ? '#fe2c55' : '#fff';
      }
    }
    paintTabs(path);
    // The space the menu used to take (a margin / padding on the video's parents) is removed, so the column is centred.
    var v = document.querySelector('video') || document.querySelector('[data-e2e="user-page"], [data-e2e="user-title"], [data-e2e="message-container"], main, h1, h2');
    if (v) {
      for (var p = v.parentElement; p && p !== document.documentElement; p = p.parentElement) {
        var cs = getComputedStyle(p);
        if (parseFloat(cs.marginLeft) >= 40 || parseFloat(cs.paddingLeft) >= 40) p.setAttribute('data-lyra-nol', '');
      }
      dbg('menu side=1 home=' + !!navHome + ' chat=' + !!navChat + ' me=' + !!navMe + ' centred=' + document.querySelectorAll('[data-lyra-nol]').length + ' path=' + location.pathname);
    }
  }

  // The For You / Following choice at the top, in the middle between Back and Close. Like the bottom bar it clicks the hidden menu's
  // own links (For You = the Home link).
  function tabBtn(kind, text) {
    var b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('data-k', kind);
    b.textContent = text;
    b.style.cssText = 'border:0;background:transparent;padding:6px 4px;margin:0 8px;font:700 15px/1 system-ui,sans-serif;color:#fff;cursor:pointer;white-space:nowrap;text-shadow:0 1px 8px rgba(0,0,0,.7);';
    b.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      var el = kind === 'follow' ? navFollow : navHome;
      if (el && el.isConnected) el.click();
      else location.href = kind === 'follow' ? '/following' : '/';
    }, true);
    return b;
  }
  function paintTabs(path) {
    var t = document.getElementById('lyra-tabs');
    if (!/^\/(foryou|following)?\/?$/.test(path)) { if (t) t.remove(); return; }
    if (!t || !t.isConnected) {
      t = document.createElement('div');
      t.id = 'lyra-tabs';
      t.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);display:flex;align-items:center;height:30px;z-index:2147483646;';
      t.appendChild(tabBtn('follow', 'Following'));
      t.appendChild(tabBtn('foryou', 'For You'));
      (document.body || document.documentElement).appendChild(t);
    }
    var onFollow = /^\/following/.test(path);
    for (var i = 0; i < t.children.length; i++) {
      var on = (t.children[i].getAttribute('data-k') === 'follow') === onFollow;
      t.children[i].style.opacity = on ? '1' : '.6';
      t.children[i].style.borderBottom = on ? '2px solid #fff' : '2px solid transparent';
    }
  }
  // The "Add to collection" panel that Save opens. Looked for only for a few seconds after a click on a Save / Favourite button
  // (the scan is not cheap), found by its "Create new collection" row, then moved to the middle of the card by the CSS.
  var sheetUntil = 0;
  document.addEventListener('click', function (e) {
    try {
      var t = e.target;
      if (t && t.closest && t.closest('[data-e2e*="favorite" i], [data-e2e*="collect" i], [data-e2e*="save" i], [aria-label*="avorite" i], [aria-label*="ookmark" i], [aria-label*="ollect" i]')) sheetUntil = Date.now() + 6000;
    } catch (err) {}
  }, true);
  var COLL = /^(create new collection|new collection|nouvelle collection|crear (una )?nueva colecci|neue sammlung|إنشاء مجموعة)/i;
  function sheet() {
    if (Date.now() > sheetUntil) return;
    var all = document.querySelectorAll('div, span, p, button');
    for (var i = 0; i < all.length; i++) {
      var n = all[i];
      if (n.childElementCount > 1) continue;
      var t = (n.textContent || '').replace(/\s+/g, ' ').trim();
      if (t.length < 4 || t.length > 40 || !COLL.test(t)) continue;
      for (var p = n, d = 0; p && p !== document.body && d < 16; p = p.parentElement, d++) {
        var pos = getComputedStyle(p).position;
        if (pos !== 'absolute' && pos !== 'fixed') continue;
        var r = p.getBoundingClientRect();
        if (r.height > 120 && r.width > 150) { p.setAttribute('data-lyra-sheet', ''); dbg('sheet lifted: ' + p.tagName + ' ' + String(p.className).slice(0, 60)); return; }
      }
    }
  }
  // A toast ("Added to Favourites") is pinned to the bottom of the page, under the bottom bar. Whatever fixed, short box sits at the
  // bottom centre (elementsFromPoint sees through the bar) is marked; the CSS puts it just above the bar.
  function lift() {
    sheet();
    if (!BAR) return;   // the toast only needed lifting because the bottom bar covered it
    try {
      var w = window.innerWidth, h = window.innerHeight;
      var st = document.elementsFromPoint(w / 2, h - 24);
      for (var i = 0; i < st.length; i++) {
        var n = st[i];
        if (n === document.body || n === document.documentElement) continue;
        if (n.closest && n.closest('[id^="lyra-"]')) continue;
        for (var p = n, d = 0; p && p !== document.body && d < 10; p = p.parentElement, d++) {
          if (getComputedStyle(p).position !== 'fixed') continue;
          var r = p.getBoundingClientRect();
          if (r.height > 0 && r.height < 170 && r.width < w * 1.02) { p.setAttribute('data-lyra-toast', ''); dbg('toast lifted: ' + p.tagName + ' ' + String(p.className).slice(0, 60)); return; }
          break;
        }
      }
    } catch (e) {}
  }

  // CLEAN SCROLLER. On each visible video only the picture, the Like and Save buttons (and the player's own bar) stay: the Comments and
  // Share buttons, the Follow button and the author / caption / sound rows are hidden (data-lyra-gone = display:none). They are found
  // by label and by place, not by class names (generated): the action column is at the right of the video, the text rows are in its
  // lower-left part, above the player's bar (located by its "Auto scroll" switch). Not done while the Save panel / toast is up.
  var GONE_LABEL = /^(comments?|share|commentaires?|partager|compartir|comentarios?|teilen|kommentare?|تعليقات|مشاركة)$/i;
  var FOLLOW_RE = /^(follow|following|suivre|abonn[ée]|seguir|siguiendo|folgen|متابعة)$/i;
  var AUTO_RE = /^auto[\s-]*scroll$/i;
  var lastTrim = 0, dbgLast = {}, memLine = 0, curDy = 0;   // memLine: where the line under the progress bar was last seen; curDy: how far the bottom items are moved down now
  function ownText(n) {   // the element's own words (not its children's): "Rey" is found even when it also holds an icon
    var s = '';
    for (var c = n.firstChild; c; c = c.nextSibling) { if (c.nodeType === 3) s += c.nodeValue; }
    return s.replace(/\s+/g, ' ').trim();
  }
  function dbgK(key, s) {
    if (dbgLast[key] === s) return;
    dbgLast[key] = s;
    try { window.open('https://lyra-ui.invalid/log?' + encodeURIComponent(s)); } catch (e) {}
  }
  function gone(n) { if (n && !n.hasAttribute('data-lyra-gone')) n.setAttribute('data-lyra-gone', ''); }
  function down(n) { if (n && !n.hasAttribute('data-lyra-down')) n.setAttribute('data-lyra-down', ''); }
  function shielded(n) { return !!(n.closest && n.closest('[data-lyra-sheet], [data-lyra-toast], [role="dialog"], [aria-modal="true"], [id^="lyra-"]')); }
  function trim() {
    var now = Date.now();
    if (now - lastTrim < 300 || now < sheetUntil + 2500) return;
    lastTrim = now;
    var W = window.innerWidth, H = window.innerHeight, i, j, q, n, r, vr = [];
    var vids = document.querySelectorAll('video');
    for (i = 0; i < vids.length; i++) {
      r = vids[i].getBoundingClientRect();
      if (r.width > 100 && r.height > 100 && r.bottom > 0 && r.top < H && r.right > 0 && r.left < W) vr.push(r);
    }
    if (!vr.length) return;
    // The Like and Save buttons: what stays. Nothing is cut around them.
    var cands = document.querySelectorAll('[aria-label], [data-e2e], button'), keeps = [];
    for (i = 0; i < cands.length; i++) {
      n = cands[i];
      var lb0 = lab(n);
      if (lb0 && !NOT.test(lb0) && (LIKE.test(lb0) || SAVE.test(lb0)) && n.getBoundingClientRect().width > 0) keeps.push(n);
    }
    function holdsKeep(el) { for (var q = 0; q < keeps.length; q++) { if (el.contains(keeps[q])) return true; } return false; }
    var all = document.querySelectorAll('div, span, p, a, button, label, section, input, progress, canvas, h1, h2, h3, strong, [aria-label], [data-e2e]');
    var auto = null;
    for (i = 0; i < all.length; i++) {
      n = all[i];
      if (AUTO_RE.test(ownText(n))) {
        r = n.getBoundingClientRect();
        if (r.width > 0) { auto = r; break; }
      }
    }
    // The line under the red progress bar: found as a thin, nearly video-wide strip under the picture (works in any language); the
    // "Auto scroll" switch is the fallback. Everything fully under the line (pause, time, Auto scroll, speed ...) is removed.
    var bar = 0, strips = [];
    for (i = 0; i < all.length; i++) {
      r = all[i].getBoundingClientRect();
      if (r.width <= 0 || r.height < 2 || r.height > 12) continue;
      for (j = 0; j < vr.length; j++) {
        if (r.width >= vr[j].width * 0.8 && r.top >= vr[j].bottom - 2 && r.top <= vr[j].bottom + 320) { if (r.bottom > bar) bar = r.bottom; strips.push(all[i]); break; }
      }
    }
    // The progress line and the Like / Save buttons go down to the bottom of the card (translateY by --lyra-dy). The distance is worked
    // out from where the line would be without the move (its bottom minus curDy), so it does not drift from pass to pass.
    if (bar) {
      curDy = Math.max(0, Math.min(220, Math.round(H - 18 - (bar - curDy))));
      document.documentElement.style.setProperty('--lyra-dy', curDy + 'px');
      for (i = 0; i < strips.length; i++) {
        var st = strips[i], nested = false;
        for (q = 0; q < strips.length; q++) { if (strips[q] !== st && strips[q].contains(st)) nested = true; }
        if (nested) continue;
        var top2 = st;
        for (var pz = st.parentElement; pz && pz !== document.body; pz = pz.parentElement) {
          if (pz.getBoundingClientRect().height > 32 || pz.querySelector('video') || holdsKeep(pz)) break;
          top2 = pz;
        }
        down(top2);
      }
      for (i = 0; i < keeps.length; i++) {
        var kk = keeps[i], inner = false;
        for (q = 0; q < keeps.length; q++) { if (keeps[q] !== kk && keeps[q].contains(kk)) inner = true; }
        if (inner) continue;
        var it = kk;
        for (var pk = kk.parentElement; pk && pk !== document.body; pk = pk.parentElement) {
          var other = false;
          for (q = 0; q < keeps.length; q++) { if (keeps[q] !== kk && !kk.contains(keeps[q]) && pk.contains(keeps[q])) other = true; }
          if (other || pk.querySelector('video') || pk.getBoundingClientRect().height > 140) break;
          it = pk;
        }
        down(it);
      }
    }
    var line = bar ? bar - curDy + 4 : (auto ? auto.top - 22 : memLine);
    if (bar || auto) memLine = line;
    for (i = 0; i < all.length; i++) {
      n = all[i];
      if (n.hasAttribute('data-lyra-gone') || shielded(n)) continue;
      r = n.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (line && r.top >= line && r.height <= 90 && r.bottom <= H + 40 && !n.querySelector('video') && !holdsKeep(n) && !n.closest('[data-lyra-down]')) { gone(n); continue; }
      var t = ownText(n);
      for (j = 0; j < vr.length; j++) {
        var v = vr[j], ctop = line || (v.bottom + 110);
        // 1. Comments and Share: in the action column, at the right of the video
        if (keeps.length && r.left > v.left + v.width * 0.6 && r.right < v.right + 80 && r.top > v.top && r.bottom < v.bottom + 140) {
          var lb = lab(n);
          if ((lb && NOT.test(lb) && !LIKE.test(lb) && !SAVE.test(lb)) || (t && GONE_LABEL.test(t))) {
            var item = n;
            for (var pe = n.parentElement; pe && pe !== document.body; pe = pe.parentElement) {
              if (pe.querySelector('video') || holdsKeep(pe) || pe.getBoundingClientRect().height > 140) break;
              item = pe;
            }
            gone(item);
            break;
          }
        }
        if (!t) continue;
        // 2. Follow
        if (FOLLOW_RE.test(t) && r.left >= v.left - 4 && r.right <= v.right + 80 && r.top >= v.top - 4 && r.bottom <= v.bottom + 140) {
          gone(n.closest('button, [role="button"]') || n);
          break;
        }
        // 3. Author, caption and sound: one line each, in the lower-left of the video, above the player's bar
        if (t.length < 400 && r.left >= v.left - 2 && r.right <= v.left + v.width * 0.82 && r.top >= v.top + v.height * 0.5 && r.bottom <= ctop - 4) {
          var row = n;
          for (var pa = n.parentElement; pa && pa !== document.body; pa = pa.parentElement) {
            var pr = pa.getBoundingClientRect();
            if (pr.height > 46 || pr.top < v.top + v.height * 0.5 - 4 || pr.bottom > ctop + 2 || pr.right > v.left + v.width * 0.9 || pa.querySelector('video') || holdsKeep(pa)) break;
            row = pa;
          }
          gone(row);
          break;
        }
      }
    }
    dbgK('clean', 'clean hid=' + document.querySelectorAll('[data-lyra-gone]').length + ' likeSave=' + keeps.length + ' bar=' + !!bar + ' auto=' + !!auto);
  }

  function later() { if (timer) return; timer = setTimeout(pass, 120); }
  window.addEventListener('resize', later);
  document.addEventListener('DOMContentLoaded', function () {
    pass();
    try { new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
    setInterval(pass, 2000);
  });
})();
"#;

/// Instagram (phone site). Goals: no scrollbars, no "Open app" / install nags. Nothing else is touched: Instagram's class names are
/// generated, so only links and words are used. Tune here if its mobile site changes.
const SKIN_INSTAGRAM_CSS: &str = r#"
html { scrollbar-width: none !important; }
::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
a[href*="ig.me/"], a[href*="onelink.me"], a[href*="app.adjust"], a[href*="apps.apple.com"], a[href*="itunes.apple.com"],
a[href*="play.google.com"], a[href*="instagram.com/download"], [data-lyra-hide] { display: none !important; }
"#;

/// Ad and tracker blocking (the built-in stand-in for uBlock Origin Lite + Privacy Badger): hides ad slots, skips / strips YouTube video ads
/// and blocks requests to known ad / tracker hosts. Used by the plain Browser and by every skin except TikTok (see open_with_skin).
const ADBLOCK_CSS: &str = r#"
ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer, ytd-display-ad-renderer, ytd-promoted-sparkles-web-renderer,
ytd-promoted-video-renderer, ytd-banner-promo-renderer, ytd-statement-banner-renderer, ytd-player-legacy-desktop-watch-ads-renderer,
ytd-companion-slot-renderer, ytd-action-companion-ad-renderer, #masthead-ad, #player-ads,
.ytp-ad-overlay-container, .ytp-ad-image-overlay, .ytp-ad-text-overlay,
ytm-promoted-sparkles-web-renderer, ytm-promoted-video-renderer, ytm-companion-ad-renderer, ytm-display-ad-renderer,
ytm-in-feed-ad-layout-renderer, ytm-ad-slot-renderer, ytm-upsell-dialog-renderer, ytm-app-promo-renderer,
ins.adsbygoogle, iframe[src*="doubleclick.net"], iframe[src*="googlesyndication.com"], iframe[src*="googleadservices.com"],
div[id^="google_ads_iframe"], div[id^="div-gpt-ad"] { display: none !important; }
"#;

const ADBLOCK_JS: &str = r#"
(function () {
  if (window.top !== window) return;
  var HOSTS = /(^|\.)(doubleclick\.net|googlesyndication\.com|googleadservices\.com|googletagservices\.com|google-analytics\.com|adservice\.google\.[a-z.]+|scorecardresearch\.com|outbrain\.com|taboola\.com|adnxs\.com|criteo\.(com|net)|amazon-adsystem\.com|moatads\.com|adsrvr\.org|rubiconproject\.com|pubmatic\.com|openx\.net|quantserve\.com|hotjar\.com)$/i;
  var YT = /(^|\.)youtube\.com$/i.test(location.hostname);
  var YT_PATH = /^\/(pagead\/|api\/stats\/ads|get_midroll_)/;
  function blocked(u) {
    try {
      var x = new URL(u, location.href);
      if (HOSTS.test(x.hostname)) return true;
      if (/(^|\.)youtube\.com$/i.test(x.hostname) && YT_PATH.test(x.pathname)) return true;
    } catch (e) {}
    return false;
  }
  var _fetch = window.fetch;
  if (_fetch) window.fetch = function (input) {
    try { var u = typeof input === 'string' ? input : (input && input.url); if (u && blocked(u)) return Promise.reject(new TypeError('blocked')); } catch (e) {}
    return _fetch.apply(this, arguments);
  };
  var _open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u) {
    try { if (u && blocked(String(u))) arguments[1] = 'data:,'; } catch (e) {}
    return _open.apply(this, arguments);
  };
  var _beacon = navigator.sendBeacon;
  if (_beacon) navigator.sendBeacon = function (u) {
    try { if (blocked(String(u))) return true; } catch (e) {}
    return _beacon.apply(this, arguments);
  };
  if (!YT) return;
  // YouTube: the player data loses its ad lists before the player reads it.
  function strip(o) {
    try {
      if (!o || typeof o !== 'object') return o;
      if (o.adPlacements) o.adPlacements = [];
      if (o.playerAds) o.playerAds = [];
      if (o.adSlots) o.adSlots = [];
      if (o.playerResponse) strip(o.playerResponse);
    } catch (e) {}
    return o;
  }
  var _parse = JSON.parse;
  JSON.parse = function () { return strip(_parse.apply(this, arguments)); };
  var _rjson = Response.prototype.json;
  Response.prototype.json = function () { return _rjson.apply(this, arguments).then(strip); };
  try {
    var _ipr;
    Object.defineProperty(window, 'ytInitialPlayerResponse', { configurable: true, get: function () { return _ipr; }, set: function (v) { _ipr = strip(v); } });
  } catch (e) {}
  // An ad that still gets through: press Skip, jump to its end, and give the sound back afterwards.
  var sped = false, prevMuted = false;
  setInterval(function () {
    try {
      var p = document.querySelector('.html5-video-player');
      var ad = !!(p && p.classList.contains('ad-showing'));
      var skip = document.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-container button');
      if (skip) skip.click();
      var cl = document.querySelector('.ytp-ad-overlay-close-button');
      if (cl) cl.click();
      var v = document.querySelector('video.html5-main-video') || document.querySelector('video');
      if (!v) return;
      if (ad) {
        if (!sped) { prevMuted = v.muted; sped = true; }
        v.muted = true;
        if (isFinite(v.duration) && v.duration > 0) v.currentTime = v.duration;
        v.playbackRate = 16;
      } else if (sped) {
        sped = false;
        v.muted = prevMuted;
        v.playbackRate = 1;
      }
    } catch (e) {}
  }, 250);
})();
"#;

/// ADBLOCK_CSS + ADBLOCK_JS as one script (same way skin_script puts a skin's CSS on the page).
fn adblock_script() -> Option<String> {
    let css_json = serde_json::to_string(ADBLOCK_CSS).ok()?;
    let js = ADBLOCK_JS;
    Some(format!(
        r#"
(function () {{
  if (window.top !== window) return;
  var CSS = {css_json};
  var sheet = null;
  function put() {{
    try {{
      if (!sheet) {{ sheet = new CSSStyleSheet(); sheet.replaceSync(CSS); }}
      if (document.adoptedStyleSheets.indexOf(sheet) < 0) {{
        document.adoptedStyleSheets = [].concat(Array.from(document.adoptedStyleSheets), [sheet]);
      }}
    }} catch (e) {{
      if (!document.getElementById('lyra-adblock-style')) {{
        var st = document.createElement('style');
        st.id = 'lyra-adblock-style';
        st.textContent = CSS;
        (document.head || document.documentElement).appendChild(st);
      }}
    }}
  }}
  put();
  document.addEventListener('DOMContentLoaded', put);
}})();
{js}
"#
    ))
}

/// Instagram and YouTube: hides the "Open app" pill / banner. It has no stable attribute, so it is found by what it does (a link to
/// an app store) or, failing that, by its words when it is a small element pinned near the top or bottom (same idea as TikTok's sweep).
const SKIN_APPNAG_JS: &str = r#"
(function () {
  if (window.top !== window) return;
  var WORDS = /^(open\s*(in\s*)?(the\s*)?(instagram\s*|youtube\s*)?app|open\s*(instagram|youtube)|use\s*(the\s*)?app|get\s*(the\s*)?app|install(\s*app)?|ouvrir\s*(l['’]\s*)?(application|app)|utiliser\s*l['’]\s*application|abrir\s*(la\s*)?app|app\s*öffnen|فتح التطبيق|افتح التطبيق|استخدم التطبيق)$/i;
  var HREF = /(onelink\.me|app\.adjust|apps\.apple\.com|itunes\.apple\.com|play\.google\.com\/store|instagram\.com\/download|ig\.me\/)/i;
  function sweep() {
    try {
      var nodes = document.querySelectorAll('a, button, [role="button"], div');
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i];
        if (n.hasAttribute('data-lyra-hide')) continue;
        var href = n.tagName === 'A' ? (n.getAttribute('href') || '') : '';
        var hit = false;
        if (href && HREF.test(href)) hit = true;
        else if (n.childElementCount < 4) {
          var txt = (n.textContent || '').replace(/\s+/g, ' ').trim();
          if (txt.length > 0 && txt.length < 28 && WORDS.test(txt)) {
            var cs = getComputedStyle(n);
            var r = n.getBoundingClientRect();
            var pinned = cs.position === 'fixed' || cs.position === 'sticky' || cs.position === 'absolute';
            if (pinned || r.top < 120 || r.bottom > window.innerHeight - 120) hit = true;
          }
        }
        if (hit) n.setAttribute('data-lyra-hide', '');
      }
    } catch (e) {}
  }
  var pending = 0;
  function later() { if (pending) return; pending = setTimeout(function () { pending = 0; sweep(); }, 700); }
  document.addEventListener('DOMContentLoaded', function () {
    sweep();
    try { new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
  });
})();
"#;

/// What a skin injects: (css, js). Unknown id or "" = the plain browser: nothing.
fn skin_parts(skin: &str) -> Option<(&'static str, &'static str)> {
    match skin {
        "tiktok" => Some((SKIN_TIKTOK_CSS, SKIN_TIKTOK_JS)),
        "instagram" => Some((SKIN_INSTAGRAM_CSS, SKIN_APPNAG_JS)),
        _ => None,
    }
}

/// The script that puts a skin's CSS on every page and runs its JS. The CSS goes in as an adopted stylesheet (it survives
/// the page replacing <head>) with a <style> element as fallback; it is added again on DOMContentLoaded.
fn skin_script(skin: &str) -> Option<String> {
    let (css, js) = skin_parts(skin)?;
    // The CSS travels as a JSON string so no quote or backslash in it can break the script.
    let css_json = serde_json::to_string(css).ok()?;
    Some(format!(
        r#"
(function () {{
  if (window.top !== window) return;
  var CSS = {css_json};
  var sheet = null;
  function put() {{
    try {{
      if (!sheet) {{ sheet = new CSSStyleSheet(); sheet.replaceSync(CSS); }}
      if (document.adoptedStyleSheets.indexOf(sheet) < 0) {{
        document.adoptedStyleSheets = [].concat(Array.from(document.adoptedStyleSheets), [sheet]);
      }}
    }} catch (e) {{
      if (!document.getElementById('lyra-skin-style')) {{
        var st = document.createElement('style');
        st.id = 'lyra-skin-style';
        st.textContent = CSS;
        (document.head || document.documentElement).appendChild(st);
      }}
    }}
  }}
  put();
  document.addEventListener('DOMContentLoaded', put);
}})();
{js}
"#
    ))
}

/// Fullscreen that fills the island's card instead of the screen.
///
/// Native element fullscreen is not usable here: in a child webview WebView2 does not fill the island card, it moves the
/// webview to the screen's top-left corner (seen in the spike). So the Fullscreen API is replaced by a stand-in:
///   - `requestFullscreen()` makes the element cover the whole page view (position: fixed, 100vw x 100vh), hides everything
///     else on the page, sets `document.fullscreenElement` and fires `fullscreenchange`, so players such as YouTube's
///     believe they are fullscreen and switch to their fullscreen look and buttons. Esc and `exitFullscreen()` undo it.
///   - The page view IS the island's card interior, so the island only has to reshape the card (16:9, no address bar) to
///     make the video fill it: it is told through FS_HOST (see above) and answers with views/browser.ts.
/// The element is styled through attributes + one stylesheet (not inline styles) so a player rewriting its own inline
/// width / height cannot undo it; every attribute is removed again on exit. Top frame only.
const FAKE_FULLSCREEN: &str = r#"
(function () {
  if (window.top !== window) return;
  var SIG = 'https://lyra-fs.invalid/';
  var fsEl = null, box = null, anc = [], sib = [], sheet = null;
  var CSS =
    '[data-lyra-fs]{position:fixed!important;top:0!important;left:0!important;right:0!important;bottom:0!important;' +
    'width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;margin:0!important;' +
    'transform:none!important;z-index:2147483000!important;background:#000!important;border-radius:0!important;}' +
    'video[data-lyra-fs]{object-fit:contain!important;}' +
    '[data-lyra-fs-anc]{transform:none!important;filter:none!important;perspective:none!important;contain:none!important;' +
    'will-change:auto!important;backdrop-filter:none!important;content-visibility:visible!important;}' +
    '[data-lyra-fs-hide],[data-lyra-fs-hide] *{visibility:hidden!important;}' +
    '[data-lyra-fs-gone],html[data-lyra-fs-on] tp-yt-app-drawer,html[data-lyra-fs-on] tp-yt-iron-overlay-backdrop,' +
    'html[data-lyra-fs-on] ytd-mini-guide-renderer{display:none!important;}' +
    'html[data-lyra-fs-on],html[data-lyra-fs-on] body{overflow:hidden!important;}' +
    // Nothing grey may show beside the video: black behind everything, no scrollbars, no YouTube glow canvas, and the
    // video element itself fills the whole page view (object-fit keeps the picture's shape) so there is no gutter at all.
    'html[data-lyra-fs-on],html[data-lyra-fs-on] body,[data-lyra-fs-anc]{background:#000!important;}' +
    'html[data-lyra-fs-on]{scrollbar-width:none!important;}' +
    'html[data-lyra-fs-on] ::-webkit-scrollbar{display:none!important;width:0!important;height:0!important;}' +
    'html[data-lyra-fs-on] #cinematics,html[data-lyra-fs-on] ytd-cinematic-container-renderer{display:none!important;}' +
    '[data-lyra-fs] .html5-video-player,[data-lyra-fs] .html5-video-container{width:100%!important;height:100%!important;left:0!important;top:0!important;}' +
    '[data-lyra-fs] video{width:100%!important;height:100%!important;left:0!important;top:0!important;object-fit:contain!important;}';

  function def(name, get) {
    try { Object.defineProperty(document, name, { get: get, configurable: true }); } catch (e) {}
  }
  function signal(on) {
    try { window.open(SIG + (on ? 'enter' : 'exit'), '_blank', 'noopener'); } catch (e) {}
  }
  function ensureSheet() {
    try {
      if (!sheet) { sheet = new CSSStyleSheet(); sheet.replaceSync(CSS); }
      if (document.adoptedStyleSheets.indexOf(sheet) < 0) {
        document.adoptedStyleSheets = [].concat(Array.from(document.adoptedStyleSheets), [sheet]);
      }
    } catch (e) {
      if (!document.getElementById('lyra-fs-style')) {
        var st = document.createElement('style');
        st.id = 'lyra-fs-style';
        st.textContent = CSS;
        (document.head || document.documentElement).appendChild(st);
      }
    }
  }
  function fire(el) {
    var t = el.isConnected ? el : document;
    ['fullscreenchange', 'webkitfullscreenchange'].forEach(function (n) {
      try { t.dispatchEvent(new Event(n, { bubbles: true })); } catch (e) {}
    });
    // Players size themselves from the page view: tell them it changed.
    setTimeout(function () { try { window.dispatchEvent(new Event('resize')); } catch (e) {} }, 60);
  }
  function up(n) { return n.parentElement || (n.getRootNode && n.getRootNode().host) || null; }

  function leave() {
    var el = fsEl;
    if (!el) return Promise.resolve();
    fsEl = null;
    if (box) { box.removeAttribute('data-lyra-fs'); box = null; }
    el.removeAttribute('data-lyra-fs');
    anc.forEach(function (a) { a.removeAttribute('data-lyra-fs-anc'); });
    sib.forEach(function (s) { s.removeAttribute('data-lyra-fs-hide'); s.removeAttribute('data-lyra-fs-gone'); });
    anc = []; sib = [];
    document.documentElement.removeAttribute('data-lyra-fs-on');
    fire(el);
    signal(false);
    return Promise.resolve();
  }

  function enter(el) {
    if (fsEl === el) return Promise.resolve();
    if (fsEl) leave();
    ensureSheet();
    fsEl = el;
    var root = document.documentElement;
    root.setAttribute('data-lyra-fs-on', '');
    // A site may ask for fullscreen on the whole page (<html> / <body>), e.g. YouTube: then the player is what has to fill
    // the view. Without this nothing was styled and the page stayed visible around a half-sized video.
    var target = el;
    if (el === root || el === document.body) {
      target = document.querySelector('#movie_player, .html5-video-player') || document.querySelector('video') || el;
    }
    box = target;
    if (target !== root && target !== document.body) {
      target.setAttribute('data-lyra-fs', '');
      // Everything above the element must not trap it (transform / filter / contain make "fixed" relative to them) and
      // nothing beside the path to it may paint over it (headers, side bars): hide those subtrees, not the path itself.
      var node = target;
      for (var p = up(target); p; p = up(p)) {
        anc.push(p);
        p.setAttribute('data-lyra-fs-anc', '');
        for (var c = p.firstElementChild; c; c = c.nextElementSibling) {
          if (c !== node) {
            sib.push(c);
            c.setAttribute('data-lyra-fs-hide', '');
            // A side drawer / panel is position:fixed, so removing it does not move the page (scroll position survives);
            // visibility:hidden alone does not stop a child that sets its own visibility, or its shadow tree, from painting.
            try { if (getComputedStyle(c).position === 'fixed') c.setAttribute('data-lyra-fs-gone', ''); } catch (e) {}
          }
        }
        node = p;
      }
    }
    fire(el);
    signal(true);
    return Promise.resolve();
  }

  var request = function () { return enter(this); };
  ['requestFullscreen', 'webkitRequestFullscreen', 'webkitRequestFullScreen', 'mozRequestFullScreen', 'msRequestFullscreen']
    .forEach(function (n) { try { Element.prototype[n] = request; } catch (e) {} });
  var exit = function () { return leave(); };
  ['exitFullscreen', 'webkitExitFullscreen', 'webkitCancelFullScreen', 'mozCancelFullScreen', 'msExitFullscreen']
    .forEach(function (n) { try { document[n] = exit; } catch (e) {} });

  def('fullscreenEnabled', function () { return true; });
  def('webkitFullscreenEnabled', function () { return true; });
  def('fullscreenElement', function () { return fsEl; });
  def('webkitFullscreenElement', function () { return fsEl; });
  def('webkitCurrentFullScreenElement', function () { return fsEl; });
  def('fullscreen', function () { return !!fsEl; });
  def('webkitIsFullScreen', function () { return !!fsEl; });

  // YouTube: a video that starts playing goes fullscreen by itself, once per video (the island's YouTube tab: a video should
  // fill the card, not sit in a cropped page). Esc leaves it and it stays out until another video is opened. Only the
  // /watch page of youtube.com. The player is put in the same stand-in fullscreen its own button would use, so the island
  // is told through FS_HOST like for any fullscreen and reshapes the card (views/browser.ts).
  var autoId = '';
  function watchId() {
    try {
      if (!/(^|\.)youtube\.com$/i.test(location.hostname) || location.pathname !== '/watch') return '';
      return new URLSearchParams(location.search).get('v') || '';
    } catch (e) { return ''; }
  }
  setInterval(function () {
    var id = watchId();
    if (!id) { autoId = ''; return; }          // not on a video: the next one may go fullscreen again
    if (id === autoId || fsEl) return;         // this video already did, or the page is fullscreen anyway
    var p = document.querySelector('#movie_player');
    var v = p && p.querySelector('video');
    if (!p || !v || v.paused || v.readyState < 2) return;   // wait until it really plays
    autoId = id;
    enter(p);
  }, 500);

  // Esc leaves fullscreen (a real fullscreen would eat the key too).
  window.addEventListener('keydown', function (e) {
    if (fsEl && (e.key === 'Escape' || e.key === 'Esc')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      leave();
    }
  }, true);

  // A plain <video controls> has its own fullscreen button that does not go through the API: take it away.
  document.addEventListener('DOMContentLoaded', function () {
    try {
      var st = document.createElement('style');
      st.textContent = 'video::-webkit-media-controls-fullscreen-button{display:none!important}' +
        // Slim dark scrollbars instead of the wide grey Windows ones (they ate 17 px of a narrow page on every side).
        'html ::-webkit-scrollbar{width:6px!important;height:6px!important;background:transparent!important}' +
        'html ::-webkit-scrollbar-thumb{background:rgba(255,255,255,.28)!important;border-radius:3px!important}' +
        'html ::-webkit-scrollbar-track,html ::-webkit-scrollbar-corner{background:transparent!important}' +
        'html ::-webkit-scrollbar-button{display:none!important}';
      (document.head || document.documentElement).appendChild(st);
    } catch (e) {}
  });
})();
"#;

/// What the URL field may hold: a full http(s) address, a bare domain ("example.com") or a search phrase.
fn resolve(input: &str) -> Result<Url, String> {
    let s = input.trim();
    if s.is_empty() {
        return Err("empty address".into());
    }
    let looks_like_host = !s.contains(char::is_whitespace) && s.contains('.');
    let url = if s.contains("://") {
        Url::parse(s).map_err(|e| e.to_string())?
    } else if looks_like_host {
        Url::parse(&format!("https://{s}")).map_err(|e| e.to_string())?
    } else {
        Url::parse_with_params("https://duckduckgo.com/", &[("q", s)]).map_err(|e| e.to_string())?
    };
    match url.scheme() {
        "http" | "https" => Ok(url),
        other => Err(format!("{other}: addresses are not allowed in the browser tab")),
    }
}

/// Tells the island which address the page is on. It changes without a page load on single-page sites (YouTube), so this
/// is a small poll, only while the browser exists. Event "browser-url" carries the address as a string.
fn watch_url(app: AppHandle) {
    static RUNNING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if RUNNING.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        let mut last = String::new();
        loop {
            std::thread::sleep(std::time::Duration::from_millis(500));
            let Some(wv) = app.get_webview(LABEL) else { break };
            if let Ok(u) = wv.url() {
                let s = u.to_string();
                if s != last {
                    last = s.clone();
                    let _ = app.emit_to(island::WINDOW_LABEL, "browser-url", s);
                }
            }
        }
        RUNNING.store(false, std::sync::atomic::Ordering::SeqCst);
    });
}

/// Opens the browser over the given rect (logical px, relative to the island window), or reuses it if it already exists.
/// `mobile` picks the phone user agent; it only counts when the page is created (an existing page keeps its own).
pub fn open(app: &AppHandle, input: &str, x: f64, y: f64, w: f64, h: f64, mobile: bool) -> Result<(), String> {
    open_with_skin(app, input, x, y, w, h, mobile, "")
}

/// Same as `open`, plus the skin id ("" = the plain browser, "tiktok" ...). Like the user agent, the skin only counts when the
/// page is created: the island closes the page and opens it again when the skin changes.
#[allow(clippy::too_many_arguments)]
pub fn open_with_skin(app: &AppHandle, input: &str, x: f64, y: f64, w: f64, h: f64, mobile: bool, skin: &str) -> Result<(), String> {
    let url = resolve(input)?;

    if let Some(wv) = app.get_webview(LABEL) {
        let _ = wv.set_position(LogicalPosition::new(x, y));
        let _ = wv.set_size(LogicalSize::new(w, h));
        let _ = wv.show();
        publish_rect(app, x, y, w, h);
        wv.navigate(url).map_err(|e| e.to_string())?;
        let _ = wv.set_focus();
        return Ok(());
    }

    let window = app
        .get_window(island::WINDOW_LABEL)
        .ok_or_else(|| "island window is missing".to_string())?;

    // The island never takes the keyboard (WS_EX_NOACTIVATE). A page needs it to type in forms, so lift that while open.
    #[cfg(windows)]
    if let Some(win) = island::window(app) {
        crate::platform::set_activating(&win, true);
    }

    let popup_app = app.clone();
    let mut builder = WebviewBuilder::new(LABEL, WebviewUrl::External(url))
        .initialization_script(FAKE_FULLSCREEN)
        // Only web pages. No tauri:, file:, ipc: or custom schemes (about:blank / blob: / data: are what pages use internally).
        .on_navigation(|u| matches!(u.scheme(), "http" | "https" | "about" | "blob" | "data"))
        // A new page load always starts outside fullscreen (the old document, and its fake fullscreen, is gone).
        .on_page_load(|wv, payload| {
            if matches!(payload.event(), PageLoadEvent::Started) {
                let _ = wv.app_handle().emit_to(island::WINDOW_LABEL, "browser-fullscreen", false);
            }
        })
        // target=_blank and window.open: open in the same browser view instead of a new window; anything that is not
        // http(s) is dropped. Done on a thread so the navigation never runs inside the callback that asked for it.
        // The one exception is the fullscreen signal (FS_HOST): it is turned into an event and never navigated to.
        .on_new_window(move |u, features| {
            if u.host_str() == Some(FS_HOST) {
                let _ = popup_app.emit_to(island::WINDOW_LABEL, "browser-fullscreen", u.path() == "/enter");
                return NewWindowResponse::Deny;
            }
            if u.host_str() == Some(UI_HOST) {
                if u.path() == "/close" {
                    let _ = popup_app.emit_to(island::WINDOW_LABEL, "browser-close", true);
                } else if u.path() == "/log" {
                    // The skin's own debug line (what it found on the page): one line in ui.log.
                    let q: String = u.query().unwrap_or("").chars().take(300).collect();
                    log::line(format!("tiktok-skin: {q}"));
                }
                return NewWindowResponse::Deny;
            }
            // Google / Apple / Facebook sign-in: a real popup that keeps its opener (see is_signin_popup).
            if is_signin_popup(&u) {
                match open_signin_popup(&popup_app, features) {
                    Ok(window) => return NewWindowResponse::Create { window },
                    Err(e) => log::line(format!("browser: sign-in popup failed ({e}), loading it in the page instead")),
                }
            }
            if matches!(u.scheme(), "http" | "https") {
                let app = popup_app.clone();
                let target = u.clone();
                std::thread::spawn(move || {
                    if let Some(wv) = app.get_webview(LABEL) {
                        let _ = wv.navigate(target);
                    }
                });
            }
            NewWindowResponse::Deny
        });
    if mobile {
        builder = builder.user_agent(MOBILE_UA);
    }
    // Ad / tracker blocking: the plain Browser and every skin EXCEPT TikTok (its skin stays exactly as it was).
    if skin != "tiktok" {
        if let Some(script) = adblock_script() {
            builder = builder.initialization_script(script);
        }
    }
    if let Some(script) = skin_script(skin) {
        builder = builder.initialization_script(script);
    }

    let wv = window
        .add_child(builder, LogicalPosition::new(x, y), LogicalSize::new(w, h))
        .map_err(|e| e.to_string())?;
    let _ = wv.set_focus();
    publish_rect(app, x, y, w, h);
    watch_url(app.clone());
    log::line(format!("browser: opened at ({x:.0},{y:.0}) {w:.0}x{h:.0} mobile={mobile} skin={}", if skin.is_empty() { "none" } else { skin }));
    Ok(())
}

/// Destroys the browser (stops any sound at once) and gives the island back its non-activating behaviour.
pub fn close(app: &AppHandle) {
    if let Some(wv) = app.get_webview(LABEL) {
        let _ = wv.close();
    }
    // A sign-in popup belongs to the page that was just closed: it has nobody to answer any more.
    for (label, w) in app.webview_windows() {
        if label.starts_with(POPUP_PREFIX) {
            let _ = w.close();
        }
    }
    #[cfg(windows)]
    if let Some(win) = island::window(app) {
        crate::platform::set_activating(&win, false);
    }
    publish_rect(app, 0.0, 0.0, 0.0, 0.0);
    log::line("browser: closed".to_string());
}

// async: building a webview from a sync command can deadlock on Windows (same reason as open_settings_window).
#[tauri::command]
pub async fn browser_open(
    app: AppHandle,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    mobile: bool,
    skin: Option<String>,
) -> Result<(), String> {
    open_with_skin(&app, &url, x, y, width, height, mobile, skin.as_deref().unwrap_or(""))
}

#[tauri::command]
pub async fn browser_set_bounds(app: AppHandle, x: f64, y: f64, width: f64, height: f64) {
    if let Some(wv) = app.get_webview(LABEL) {
        let _ = wv.set_position(LogicalPosition::new(x, y));
        let _ = wv.set_size(LogicalSize::new(width, height));
        let _ = wv.show();
        publish_rect(&app, x, y, width, height);
    }
}

/// Hides / shows the page without destroying it. The island hides it while its card is resizing, so the page never sits
/// over a moving shape. Hiding also takes the page's rect out of the click-through test.
#[tauri::command]
pub async fn browser_show(app: AppHandle, visible: bool) {
    if let Some(wv) = app.get_webview(LABEL) {
        if visible {
            let _ = wv.show();
        } else {
            let _ = wv.hide();
            publish_rect(&app, 0.0, 0.0, 0.0, 0.0);
        }
    }
}

/// "back" | "forward" | "reload" | "exitfs" (leave the fake fullscreen)
#[tauri::command]
pub async fn browser_nav(app: AppHandle, action: String) {
    let js = match action.as_str() {
        "back" => "history.back()",
        "forward" => "history.forward()",
        "reload" => "location.reload()",
        "exitfs" => "try{document.exitFullscreen()}catch(e){}",
        _ => return,
    };
    if let Some(wv) = app.get_webview(LABEL) {
        let _ = wv.eval(js);
    }
}

#[tauri::command]
pub async fn browser_close(app: AppHandle) {
    close(&app);
}
