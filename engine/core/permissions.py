"""Lyra — Permission system.

A safety boundary between command/tool execution and system resources.
Provides a confirmation layer for destructive operations so voice STT errors
cannot shut down the computer or delete files randomly. Every confirmation is an island approval card
(Mochi + Allow / Always allow / Deny): nothing is ever asked out loud.
"""

from enum import Enum
from engine.bridge import ui
import threading
import time
from engine.voice.mochi_sounds import WAITING_REPLY      # what a waiting action answers: a silent Mochi "question", never spoken

log = ui.log

_pending_text_confirmation: dict | None = None

# Island approval card (terminal questions): the pending item above also keeps `approval_id` + `command` + `key`, so the
# card's buttons (routes_voice.py: /approval/pending, /approval/answer) resolve the SAME item a typed "yes" / "no" does.
_approval_lock = threading.RLock()
_approval_seq = 0
_APPROVAL_TTL = 120                  # seconds, same as pending_text_confirmation()
_always_allowed: set[str] = set()    # "Always allow" on the card: exact commands (see approval_key), THIS run of Lyra only, never saved

# Always ask first, whatever the general policy below says: these run user-chosen scripts or change a git repo
# (actions/dev.py), or run a terminal command (actions/terminal.py). They are deliberately NOT in PermissionManager._rules.
_ALWAYS_CONFIRM = frozenset({"dev_run_script", "dev_git_commit", "dev_allow_folder", "run_terminal", "run_program"})

# A terminal step's question (agent._describe()): its card shows the exact command as code (kind "terminal"); every other
# question is kind "action" and shows its description as plain text. NOTHING is ever spoken or written to the chat.
_QUIET_PROMPTS = ("run this in the terminal",)


class PermissionLevel(Enum):
    SAFE = "safe"        # Executed automatically with no prompt
    CONFIRM = "confirm"  # Requires user confirmation via voice or text input
    BLOCKED = "blocked"  # Never allowed to execute automatically


class PermissionManager:
    """Manages rules for action categorization and handles user confirmation prompts."""

    def __init__(self):
        # Default security mapping for functions
        self._rules = {
            # --- System Safe Actions ---
            "volume_up": PermissionLevel.SAFE,
            "volume_down": PermissionLevel.SAFE,
            "mute": PermissionLevel.SAFE,
            "pause_play": PermissionLevel.SAFE,
            "next_track": PermissionLevel.SAFE,
            "prev_track": PermissionLevel.SAFE,
            "lock_screen": PermissionLevel.SAFE,
            "take_screenshot": PermissionLevel.SAFE,
            "system_status": PermissionLevel.SAFE,
            "current_window": PermissionLevel.SAFE,

            # --- App Safe Actions ---
            "open_spotify": PermissionLevel.SAFE,
            "open_site": PermissionLevel.SAFE,
            "open_local_app": PermissionLevel.SAFE,
            "open_url": PermissionLevel.SAFE,

            # --- File Safe Actions ---
            "create_folder": PermissionLevel.SAFE,
            "create_text_file": PermissionLevel.SAFE,
            "list_directory": PermissionLevel.SAFE,
            "open_explorer": PermissionLevel.SAFE,

            # --- System Destructive Actions (CONFIRM) ---
            "system_power_action": PermissionLevel.SAFE,  # Shutdown is promoted below
            "cancel_shutdown": PermissionLevel.SAFE,        # Free action

            # --- File Destructive Actions (CONFIRM) ---
            "delete_path": PermissionLevel.CONFIRM,
            "rename_path": PermissionLevel.CONFIRM,

            # --- Interactive Actions (CONFIRM from Phase 2) ---
            "click_on_screen": PermissionLevel.CONFIRM,
            "double_click_on_screen": PermissionLevel.CONFIRM,
            "right_click_on_screen": PermissionLevel.CONFIRM,     # Confirm-before-click + preview
            "self_code_write": PermissionLevel.CONFIRM,     # Lyra editing her own source

            # --- Shortcut action types (used by shortcuts/executor.py) ---
            # These are separate ids from the ones above because a shortcut's
            # JSON action "type" field doesn't always match an actions/*.py
            # function name 1:1 (e.g. "open_app" vs "open_local_app").
            "open_app": PermissionLevel.SAFE,
            "open_folder": PermissionLevel.SAFE,
            "set_volume": PermissionLevel.SAFE,
            "wait": PermissionLevel.SAFE,
            "start_timer": PermissionLevel.SAFE,
            "set_app_volume": PermissionLevel.SAFE,
            # --- Agent tool ids (agent.py checks these before every step) ---
            "run_shortcut": PermissionLevel.SAFE,   # the shortcut executor re-checks each of its own actions
            "minimize": PermissionLevel.SAFE,
            "maximize": PermissionLevel.SAFE,
            "switch_window": PermissionLevel.SAFE,
            "snap": PermissionLevel.SAFE,
            "media_play": PermissionLevel.SAFE,
            "media_pause": PermissionLevel.SAFE,
            "close_window": PermissionLevel.CONFIRM,  # closes whatever is focused
            "type_text": PermissionLevel.CONFIRM,     # types into whatever is focused
            # Any shortcut action type NOT listed here (e.g. if someone hand-
            # edits shortcuts.json to add "delete_path" or a future dangerous
            # type) now falls through to the CONFIRM default below instead of
            # silently executing — this only matters once executor.py is
            # actually asking permissions.py first, see the fix there.
        }

    def check_permission(self, action_id: str, action_description: str, engine_context=None) -> tuple[bool, str]:
        """Verify permission for an action/tool.

        Args:
            action_id: Identifier of the action (e.g., "system_power_action")
            action_description: Natural language description of what's about to happen
            engine_context: Dict or object containing current run dependencies (like the voice recognizer)

        Returns:
            (allowed: bool, prompt_msg: str)
            - True if authorized to proceed
            - False if cancelled or denied
        """
        # A confirmed text-chat retry carries this short-lived internal flag.
        # It is only created by PermissionManager.resolve_text_confirmation().
        if isinstance(engine_context, dict) and engine_context.get("confirmed"):
            return True, ""
        # Screen clicks are ordinary UI actions. Handle every click variant
        # before the generic permission table so legacy CONFIRM entries or a
        # stale per-click preference cannot queue a confirmation prompt.
        if action_id in {"click_on_screen", "double_click_on_screen", "right_click_on_screen"}:
            return True, ""
        level = self._rules.get(action_id)
        # Shutdown and the dev helper's ids (_ALWAYS_CONFIRM) ask for confirmation. Keep explicit
        # BLOCKED rules; all other actions run without a confirmation prompt.
        try:
            from engine.tools.registry import get_tool
            registered_tool = get_tool(action_id)
            if registered_tool is not None and str(getattr(registered_tool, "permission_level", "")).strip().upper() == "BLOCKED":
                level = PermissionLevel.BLOCKED
        except Exception:
            pass
        if level == PermissionLevel.BLOCKED:
            pass
        elif action_id in _ALWAYS_CONFIRM:
            level = PermissionLevel.CONFIRM
        elif action_id == "system_power_action" and "shut" in (action_description or "").lower():
            level = PermissionLevel.CONFIRM
        else:
            level = PermissionLevel.SAFE
        if level is None:
            # Not in the table above: trust the tool's own registry flag, so read-only tools
            # (get_notifications, media_next, ...) don't ask "Are you sure?". Unknown tools
            # and anything not marked SAFE still fall through to CONFIRM.
            try:
                from engine.tools.registry import get_tool
                t = get_tool(action_id)
                if t is not None and str(getattr(t, "permission_level", "")).strip().upper() == "SAFE":
                    level = PermissionLevel.SAFE
            except Exception:
                pass
            if level is None:
                level = PermissionLevel.CONFIRM

        if level == PermissionLevel.BLOCKED:
            log.warning(f"Blocked action execution request: {action_id}")
            return False, "This action has been blocked for system security, sir."

        if level == PermissionLevel.CONFIRM:
            # Every question is an island approval card. "Always allow" remembers this exact action for this run of Lyra.
            ctx = dict(engine_context) if isinstance(engine_context, dict) else {}
            info = ctx.get("approval")
            key = str(info.get("key") or "") if isinstance(info, dict) else ""
            if not key:
                key = approval_key(action_id, action_description)
                ctx["approval"] = {"command": action_description, "key": key}
            if always_allowed(key):
                log.info(f"Always allowed: '{action_id}' ({action_description})")
                return True, ""
            log.info(f"Confirming action: '{action_id}' ({action_description})")
            return self._prompt_user_confirmation(action_description, ctx)

        return True, ""

    @staticmethod
    def pending_text_confirmation() -> bool:
        return _pending_text_confirmation is not None and time.time() - _pending_text_confirmation.get("created",0) < 120

    @staticmethod
    def resolve_text_confirmation(answer: str):
        global _pending_text_confirmation
        with _approval_lock:
            item=_pending_text_confirmation
            _pending_text_confirmation=None
        if not item:
            return None
        if item.get("approval_id"):
            _approval_event("done", item)          # the island card goes away (yes / no typed, button, or a new question)
        a=(answer or '').strip().lower()
        yes = a == "yes"                 # only the card's buttons answer (answer_approval); typed / spoken text never does
        if not yes:
            deny = item.get("deny_callback")     # optional: lets a feature show the "no" (the island); display only
            if callable(deny):
                try:
                    deny()
                except Exception:
                    pass
            return "Okay, cancelled."
        try:
            result=item["callback"]()
            return getattr(result,"message",str(result))
        except Exception as e:
            return f"Confirmation action failed: {e}"

    def _prompt_user_confirmation(self, action_description: str, engine_context=None) -> tuple[bool, str]:
        """Ask the user to confirm a destructive or interactive action. ALWAYS the island approval card (Mochi + Allow /
        Always allow / Deny), in every input mode: nothing is spoken and nothing is written to the chat.

        With a `confirm_callback` in the context the action is queued and this returns (False, WAITING_REPLY) at once;
        the card's button (or a typed yes / no) runs the callback or cancels. Without one (a caller that has no way to
        re-run itself) this blocks on the card for up to _APPROVAL_TTL seconds and returns the decision."""
        global _pending_text_confirmation
        ctx = engine_context if isinstance(engine_context, dict) else {}
        callback = ctx.get("confirm_callback")
        deny = ctx.get("deny_callback")
        wait = None
        if not callable(callback):
            wait = {"ok": False, "event": threading.Event()}

            def callback():                      # "yes": release the blocked caller (it runs the action itself)
                wait["ok"] = True
                wait["event"].set()
                return ""

            def deny():                          # "no", or replaced by a newer question: release it with "not allowed"
                wait["event"].set()

        item = {"description": action_description, "callback": callback, "created": time.time(), "deny_callback": deny,
                "blocking": wait is not None}
        _attach_approval(item, ctx)
        with _approval_lock:
            old = _pending_text_confirmation
            _pending_text_confirmation = item
        if old:
            if old.get("approval_id"):
                _approval_event("done", old)               # a newer question replaces the old one: its card goes away
            if old.get("blocking") and callable(old.get("deny_callback")):
                try:
                    old["deny_callback"]()                 # the caller still waiting on the old card gets "not allowed"
                except Exception:
                    pass
        _approval_event("push", item)
        if wait is None:
            return False, WAITING_REPLY
        wait["event"].wait(_APPROVAL_TTL)
        if not wait["event"].is_set():
            with _approval_lock:
                if _pending_text_confirmation is item:
                    _pending_text_confirmation = None
            _approval_event("done", item)
            return False, "Confirmation timed out."
        return (True, "") if wait["ok"] else (False, "Cancelled by user.")



# -- island approval card ---------------------------------------------------------------------------------------------
# EVERY question (terminal command or any other confirmation) is shown as a card with Deny / Always allow / Allow. The card never decides anything itself: its buttons end up in answer_approval(), which resolves the same pending
# item a typed "yes" / "no" resolves. Everything here is display or bookkeeping: a problem never changes a decision.

def approval_key(tool: str, command: str) -> str:
    """What "Always allow" remembers: the tool plus the exact command (whitespace folded). Never a pattern."""
    return (tool or "").strip().lower() + "\n" + " ".join((command or "").split())


def _attach_approval(item: dict, engine_context) -> None:
    """Give a question its card data: an id, a kind ("terminal" = the exact command from context["approval"], shown as code;
    "action" = the description as plain text) and the "always allow" key."""
    global _approval_seq
    try:
        info = engine_context.get("approval") if isinstance(engine_context, dict) else None
        desc = str(item.get("description") or "")
        terminal = (isinstance(info, dict) and bool(str(info.get("command") or "").strip())
                    and desc.lower().startswith(_QUIET_PROMPTS))
        with _approval_lock:
            _approval_seq += 1
            item["approval_id"] = f"a{int(time.time() * 1000)}-{_approval_seq}"
        item["kind"] = "terminal" if terminal else "action"
        item["command"] = str(info["command"]) if terminal else desc
        item["key"] = str(info.get("key") or "") if isinstance(info, dict) else ""
    except Exception:
        item.pop("approval_id", None)


def _approval_event(kind: str, item: dict) -> None:
    """Tell the island: "push" = show the card, "done" = remove it. Display only: never raises."""
    try:
        from engine.bridge import ui_events
        if kind == "push":
            ui_events.push_approval(item["approval_id"], item.get("command", ""), item.get("kind", "terminal"))
        else:
            ui_events.push_approval_done(item["approval_id"])
    except Exception:
        pass


def pending_approval() -> dict | None:
    """The question that is waiting for the island card: {"id", "command", "kind", "ts"}, or None (none waiting / expired)."""
    global _pending_text_confirmation
    with _approval_lock:
        item = _pending_text_confirmation
        if not item or not item.get("approval_id"):
            return None
        if time.time() - item.get("created", 0) >= _APPROVAL_TTL:
            expired = True
            _pending_text_confirmation = None      # nothing can answer it any more (pending_text_confirmation() already says no)
        else:
            expired = False
            return {"id": item["approval_id"], "command": item.get("command", ""), "kind": item.get("kind", "terminal"),
                    "ts": item.get("created", 0)}
    if expired:
        _approval_event("done", item)          # the card goes away when the question has expired
    return None


def ask_card(description: str, on_yes, on_no=None, key: str = "") -> str:
    """Ask ANY question as an island approval card (kind "action", `description` as plain text). Never spoken, never a chat
    line. Allow / a typed yes runs on_yes(); Deny / a typed no runs on_no(). Returns at once with the card's approval id
    ("" if it could not be queued). `key` = what "Always allow" remembers (see approval_key; "" = nothing is remembered)."""
    def _yes():
        r = on_yes()
        return "" if r is None else r

    ctx = {"confirm_callback": _yes, "deny_callback": on_no, "approval": {"command": description, "key": key}}
    PermissionManager()._prompt_user_confirmation(description, ctx)
    with _approval_lock:
        item = _pending_text_confirmation
        return str(item.get("approval_id") or "") if item and item.get("description") == description else ""


def drop_approval(approval_id: str) -> None:
    """Remove the card of a question nobody can answer any more (timed out, answered another way). Does not run any callback."""
    global _pending_text_confirmation
    with _approval_lock:
        item = _pending_text_confirmation
        if not approval_id or not item or item.get("approval_id") != approval_id:
            return
        _pending_text_confirmation = None
    _approval_event("done", item)


def always_allowed(key: str) -> bool:
    """True when the user chose "Always allow" for exactly this command (approval_key) during this run of Lyra."""
    with _approval_lock:
        return bool(key) and key in _always_allowed


def forget_always_allowed() -> None:
    with _approval_lock:
        _always_allowed.clear()


def answer_approval(approval_id: str, choice: str) -> tuple[bool, str]:
    """A button of the island card: choice "allow" (= typed yes), "deny" (= typed no) or "always" (remember the exact
    command for this run, then yes). Returns (answered, reply). answered is False when that question is no longer
    waiting (stale id, already answered, expired, unknown choice): nothing runs. `reply` is what Lyra would say
    after a typed answer ("" when there is nothing to say). This runs the command on "allow" / "always", so the caller
    must not block its HTTP thread on it (routes_voice.py runs it in a thread)."""
    choice = (choice or "").strip().lower()
    if choice not in ("allow", "deny", "always"):
        return False, ""
    with _approval_lock:
        item = _pending_text_confirmation
        if (not item or not approval_id or item.get("approval_id") != approval_id
                or time.time() - item.get("created", 0) >= _APPROVAL_TTL):
            return False, ""
        if choice == "always" and item.get("key"):
            _always_allowed.add(item["key"])
    reply = PermissionManager.resolve_text_confirmation("no" if choice == "deny" else "yes")
    if reply is None:                  # a typed answer got there first
        return False, ""
    return True, str(reply or "")
