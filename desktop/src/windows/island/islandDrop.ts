/** IslandDrop — collaborator extracted from island.ts (Tidy 3, slice 4).
 *  Files dragged onto the island: the Clipboard tab that opens for an incoming file (and closes again after), the browser (HTML5) and the
 *  native Tauri drag events, "Mochi eats the file" (`swallow`) and saving dropped files to the Clipboard (`captureClipboardFiles`).
 *  The state fields (dragOpenedClipboard, htmlDragLive, htmlDragTimer, uploadTens, uploadDone) stay on the Island, other code reads them.
 *  Behaviour is unchanged. island.ts keeps the one-line wiring in `wireInput()` (`onDragDrop` / `wireHtmlFileDrag`). */
import type { Island } from "./island";
import { Bridge } from "../../shared/core/bridge";
import { State } from "../../shared/core/state";
import { Sound } from "../../shared/core/sound";
import { FileDropFx } from "../../shared/core/fileDropFx";
import { UploadSeq } from "../../shared/upload/sequence";
import { BACKEND_URL } from "../../shared/lyra/backend";

export class IslandDrop {
  constructor(private readonly i: Island) {}

  /** A file is being dragged over the island: closes the Clipboard tab again once the drag is over. */
  private closeDragOpenedClipboard(waits = 0) {
    const i = this.i;
    if (!i.dragOpenedClipboard || State.fileDragOver || i.htmlDragLive) return;
    if (FileDropFx.busy && waits < 24) {   // bounded (6 s): a stuck save must not pin the island open
      window.setTimeout(() => this.closeDragOpenedClipboard(waits + 1), 250);
      return;
    }
    i.dragOpenedClipboard = false;
    if (State.view === "clipboard") i.collapse("drag finished");
  }

  /** A file is approaching: open the Clipboard tab right away so it can be dropped there. Idempotent. */
  private openClipboardForFileDrag() {
    const i = this.i;
    if (State.paused) return;
    if (State.mode === "expanded" && State.view === "clipboard") return;
    if (i.dragOpenedClipboard) return;
    i.dragOpenedClipboard = State.mode !== "expanded";   // only close it again if the drag is what opened it
    i.fsm.forceHome("file drag");
    i.setView("clipboard");
  }

  /**
   * Browser drag events. On Windows the island window runs with Tauri's native file-drop hook off
   * (dragDropEnabled: false), so Explorer drags arrive as plain HTML5 events and onDragDrop() below
   * never fires. This is the same "open Clipboard for an incoming file" behaviour for that path;
   * the Clipboard tab's own listeners (views/clipboard.ts) then take the hover and the drop.
   */
  wireHtmlFileDrag() {
    const i = this.i;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
    const incoming = (e: DragEvent) => {
      if (!hasFiles(e) || State.paused) return;
      i.htmlDragLive = true;
      // dragleave is unreliable when the cursor leaves the window, so dragover keeps re-arming this.
      window.clearTimeout(i.htmlDragTimer);
      i.htmlDragTimer = window.setTimeout(() => {
        i.htmlDragLive = false;
        window.setTimeout(() => this.closeDragOpenedClipboard(), 350);
      }, 450);
      this.openClipboardForFileDrag();
    };
    window.addEventListener("dragenter", incoming);
    window.addEventListener("dragover", incoming);
    window.addEventListener("drop", (e) => {
      if (!hasFiles(e)) return;
      i.htmlDragLive = false;
      window.clearTimeout(i.htmlDragTimer);
      // Hold the tab open while Mochi eats the file and shows the result (closeDragOpenedClipboard waits for it).
      if (i.dragOpenedClipboard) window.setTimeout(() => this.closeDragOpenedClipboard(), 2200);
    });
  }

  onDragDrop(e: { type: string; paths?: string[] }) {
    const i = this.i;
    // Clipboard uses the same native Tauri drag/drop stream as the main Drop flow.
    // Keep it here so there is only one native listener and files reliably reach
    // the clipboard instead of being swallowed by the normal upload sequence.
    // A file approaching the island opens Clipboard right away: drop it to save it there.
    if (e.type === "enter" || e.type === "over") this.openClipboardForFileDrag();
    if (i.dragOpenedClipboard || (State.mode === "expanded" && State.view === "clipboard")) {
      if (State.paused) return;
      if (i.dragOpenedClipboard && (e.type === "leave" || e.type === "drop")) {
        const hold = e.type === "drop" ? 2200 : 350;
        window.setTimeout(() => this.closeDragOpenedClipboard(), hold);
      }
      if (e.type !== "over") void Bridge.log(`clipboard drag ${e.type} ${e.paths?.length ?? 0} file(s)`);
      switch (e.type) {
        case "enter":
        case "over":
          if (!State.fileDragOver) {
            State.fileDragOver = true;
            State.notify();
          }
          break;
        case "leave":
          if (State.fileDragOver) {
            State.fileDragOver = false;
            State.notify();
          }
          break;
        case "drop": {
          State.fileDragOver = false;
          const paths = Array.isArray(e.paths) ? e.paths.filter(Boolean) : [];
          if (paths.length) FileDropFx.start(paths.map((p) => ({ name: p.split(/[\\/]/).pop() || "file" })));   // Mochi eats first, then the hover is released
          State.notify();
          if (paths.length) void this.captureClipboardFiles(paths);
          else void Bridge.log("clipboard drop received with no file paths");
          break;
        }
      }
      return;
    }
    if (e.type !== "over") void Bridge.log(`drag ${e.type} ${e.paths?.length ?? 0} file(s)`);
    if (State.paused) return;
    switch (e.type) {
      case "enter":
      case "over": {
        if (State.fileDragOver) return;
        State.fileDragOver = true;
        // enterZone must run before the island expands, so the sequence is
        // already active by the time the view becomes `upload`.
        UploadSeq.enterZone(State.mouseInIsland.x, State.mouseInIsland.y);
        i.alert("upload");
        break;
      }
      case "leave": {
        if (!State.fileDragOver) return;
        State.fileDragOver = false;
        // The island deliberately stays open: the drag session is still alive.
        UploadSeq.exitZone();
        State.notify();
        break;
      }
      case "drop": {
        State.fileDragOver = false;
        const path = e.paths?.[0];
        if (!path) {
          i.setView(State.defaultView());
          return;
        }
        this.swallow(path);
        break;
      }
    }
  }

  /**
   * Mochi eats the file. Nothing here waits on the file system: the copy into
   * the inbox runs in the background and swaps the path in when it lands, so a
   * slow disk can never stall the animation — same as FileDropHandler on macOS.
   */
  private swallow(path: string) {
    const i = this.i;
    const name = path.split(/[\\/]/).pop() || "file";
    State.droppedFile = { name, path };
    State.promptContext = { kind: "file", name, path };
    State.chatHistory = [];
    void Bridge.chatReset();

    UploadSeq.performDrop(State.uploadDuration);
    i.uploadTens = 0;
    i.uploadDone = false;

    Sound.play("approve");

    State.uploadProgress = 0;
    i.setView("uploading");
    i.ensureRunning();

    void Bridge.ingestFile(path)
      .then((file) => {
        State.droppedFile = { name: file.name, path: file.path };
        State.promptContext = { kind: "file", name: file.name, path: file.path };
        State.notify();
      })
      .catch((err) => {
        UploadSeq.deactivate();
        State.noteMessage = String(err).replace(/^Error:\s*/, "");
        i.setView("note");
        Sound.play("error");
        window.setTimeout(() => i.setView(State.defaultView()), 2400);
      });
  }

  private async captureClipboardFiles(paths: string[]) {
    try {
      const r = await fetch(`${BACKEND_URL}/clipboard/capture-files`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths }),
      });
      const d = await r.json();
      void Bridge.log(`clipboard saved ${paths.length} file(s): ${d.ok ? "ok" : "failed"}`);
      FileDropFx.done(!!d.ok, d.ok ? undefined : "Couldn't save that");
      State.notify();
    } catch (err) {
      void Bridge.log(`clipboard file capture failed: ${String(err)}`);
      FileDropFx.done(false, "Lyra is unavailable");
    }
  }
}
