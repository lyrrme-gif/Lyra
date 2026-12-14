// obsClient.ts: a small client for OBS Studio's WebSocket server (protocol version 5, built into OBS 28 and newer). The Record tab uses it to start, stop and pause recordings. It lives in the page because a browser can talk WebSocket by itself, so Rust is not needed for this part.
// Idea from Lyra's obs_control.py (the same hello / password / request steps), made better: OBS tells us by itself when a recording starts or stops (events), so the tab is always right even when you press record inside OBS.

// How the link to OBS is doing, in one word.
//  "connecting" = trying now, "ready" = connected, "offline" = OBS is not running (or its server is off), "password" = OBS wants a password and ours is missing or wrong.
export type ObsLink = "connecting" | "ready" | "offline" | "password";

// What the owner of the client wants to hear.
export type ObsHandlers = {
  // The link changed (the second value is a short sentence for people, empty when ready).
  onLink: (link: ObsLink, message: string) => void;
  // OBS sent an event (for example "RecordStateChanged") with its data.
  onEvent: (type: string, data: Record<string, unknown>) => void;
};

// Where to connect.
export type ObsConfig = { host: string; port: number; password: string };

// The events we ask for: only the "Outputs" group (recording started, stopped, paused). Each group is one bit of a number; Outputs is bit 6, so 1 shifted left 6 times = 64.
const EVENTS_OUTPUTS = 1 << 6;
// How long to wait before trying again when OBS is not there (milliseconds).
const RETRY_MS = 3000;
// How long one request may take before we give up on it.
const REQUEST_MS = 6000;

// Turn bytes into base64 text (OBS wants its password check in base64).
function toBase64(bytes: ArrayBuffer): string {
  // Build a string with one character per byte, then let the browser encode it.
  let text = "";
  for (const byte of new Uint8Array(bytes)) text += String.fromCharCode(byte);
  return btoa(text);
}

// SHA-256 of a text, as bytes.
async function sha256(text: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
}

// OBS' password check: base64(sha256( base64(sha256(password + salt)) + challenge )).
async function authString(password: string, salt: string, challenge: string): Promise<string> {
  // First round: password and salt.
  const secret = toBase64(await sha256(password + salt));
  // Second round: that result and OBS' challenge.
  return toBase64(await sha256(secret + challenge));
}

// One connection to OBS. Make it, call open(), and it keeps itself connected (it tries again every few seconds) until close() is called.
export class ObsClient {
  // Where to connect and with which password.
  private cfg: ObsConfig;
  // Who to tell.
  private handlers: ObsHandlers;
  // The live socket, or null.
  private socket: WebSocket | null = null;
  // The timer that waits before the next try (0 = none).
  private retryTimer = 0;
  // Did the owner ask us to stop? Then no more tries.
  private stopped = true;
  // Is the hello / login finished?
  private identified = false;
  // True while the tries after a lost link run quietly: with OBS not running, every try would otherwise report "connecting" and the screen would flip between "connecting" and "offline" every few seconds. Cleared when the owner opens / closes us and when the link is ready.
  private quietRetry = false;
  // Requests sent and waiting for their answer, by request id.
  private pending = new Map<string, { resolve: (data: Record<string, unknown>) => void; reject: (reason: Error) => void; timer: number }>();
  // A counter that makes every request id different.
  private counter = 0;

  // Remember the settings and the listeners. Nothing connects yet.
  constructor(cfg: ObsConfig, handlers: ObsHandlers) {
    this.cfg = cfg;
    this.handlers = handlers;
  }

  // Start (or restart) connecting.
  open(): void {
    // Wanted again: allow tries.
    this.stopped = false;
    // A fresh start from the owner: "connecting" is shown again.
    this.quietRetry = false;
    // Already connecting or connected: nothing to do.
    if (this.socket) return;
    this.connect();
  }

  // Use new settings (host, port, password) and reconnect.
  reconfigure(cfg: ObsConfig): void {
    this.cfg = cfg;
    // Drop the current connection; open() makes a new one with the new settings.
    const wasOn = !this.stopped;
    this.close();
    if (wasOn) this.open();
  }

  // Stop for good: no more tries, the socket is closed.
  close(): void {
    this.stopped = true;
    window.clearTimeout(this.retryTimer);
    this.retryTimer = 0;
    const socket = this.socket;
    this.socket = null;
    this.identified = false;
    // Detach our listeners first, so closing does not look like a lost connection.
    if (socket) {
      socket.onclose = null;
      socket.onerror = null;
      socket.onmessage = null;
      try {
        socket.close();
      } catch {
        // Already closed: fine.
      }
    }
    this.failPending("Closed.");
  }

  // Is the login finished, so requests can be sent?
  get ready(): boolean {
    return this.identified;
  }

  // Ask OBS something and wait for its answer ("StartRecord", "GetRecordStatus" ...). The promise fails with a sentence people can read.
  request(type: string, data: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const socket = this.socket;
    if (!socket || !this.identified) return Promise.reject(new Error("OBS is not connected."));
    // A new id for this request.
    const id = `r${++this.counter}`;
    return new Promise((resolve, reject) => {
      // Give up after a while, so the tab never waits for ever.
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("OBS did not answer."));
      }, REQUEST_MS);
      this.pending.set(id, { resolve, reject, timer });
      // op 6 = "request".
      socket.send(JSON.stringify({ op: 6, d: { requestType: type, requestId: id, requestData: data } }));
    });
  }

  // Fail every waiting request (the link broke or we closed).
  private failPending(message: string): void {
    for (const entry of this.pending.values()) {
      window.clearTimeout(entry.timer);
      entry.reject(new Error(message));
    }
    this.pending.clear();
  }

  // Open the socket and wire up its messages.
  private connect(): void {
    // A quiet retry (the link was lost a moment ago) does not say "connecting" again: the screen keeps showing "offline" until OBS really answers.
    if (!this.quietRetry) this.handlers.onLink("connecting", "");
    this.identified = false;
    let socket: WebSocket;
    try {
      // "obswebsocket.json" is the protocol name OBS expects.
      socket = new WebSocket(`ws://${this.cfg.host}:${this.cfg.port}`, "obswebsocket.json");
    } catch {
      // A broken host text: treat it as "not there".
      this.lost("offline", "The OBS address in Settings is not valid.");
      return;
    }
    this.socket = socket;
    // A message from OBS.
    socket.onmessage = (event) => {
      // Only text messages (JSON) are used.
      if (typeof event.data !== "string") return;
      let message: { op: number; d: Record<string, unknown> };
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      void this.handle(socket, message);
    };
    // The connection ended: refused (OBS not running), dropped, or closed by OBS (code 4009 = wrong password).
    socket.onclose = (event) => {
      // Not our socket any more (a newer one replaced it): ignore.
      if (this.socket !== socket) return;
      this.socket = null;
      this.identified = false;
      this.failPending("Lost the connection to OBS.");
      if (event.code === 4009) {
        // Wrong password: trying again would not help until the setting changes.
        this.handlers.onLink("password", "OBS wants a password. Type it in Settings > Tabs > OBS password.");
        return;
      }
      this.lost("offline", "OBS is not running, or its WebSocket server is off (OBS: Tools > WebSocket Server Settings > Enable).");
    };
    // An error is always followed by "close", which does the work.
    socket.onerror = () => {};
  }

  // The link is gone: tell the owner and try again in a moment (unless stopped).
  private lost(link: ObsLink, message: string): void {
    this.socket = null;
    this.identified = false;
    this.handlers.onLink(link, message);
    if (this.stopped) return;
    window.clearTimeout(this.retryTimer);
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = 0;
      // The next try is quiet (see quietRetry).
      this.quietRetry = true;
      if (!this.stopped && !this.socket) this.connect();
    }, RETRY_MS);
  }

  // One message from OBS, by its "op" number.
  private async handle(socket: WebSocket, message: { op: number; d: Record<string, unknown> }): Promise<void> {
    if (message.op === 0) {
      // Hello: answer with "identify" (op 1), with the password check when OBS asks for one.
      const identify: Record<string, unknown> = { rpcVersion: 1, eventSubscriptions: EVENTS_OUTPUTS };
      const auth = message.d.authentication as { challenge: string; salt: string } | undefined;
      if (auth) {
        // OBS wants a password but we have none: say so now (OBS would close the door a moment later).
        if (!this.cfg.password) {
          this.stopped = true;
          this.handlers.onLink("password", "OBS wants a password. Type it in Settings > Tabs > OBS password.");
          // Let go of the socket without its "close" listener, or that listener would replace this message with "offline".
          socket.onclose = null;
          this.socket = null;
          socket.close();
          return;
        }
        identify.authentication = await authString(this.cfg.password, auth.salt, auth.challenge);
      }
      socket.send(JSON.stringify({ op: 1, d: identify }));
    } else if (message.op === 2) {
      // Identified: from now on requests work.
      this.identified = true;
      // Connected: if the link is lost again later, the owner is told from the start (connecting, then offline).
      this.quietRetry = false;
      this.handlers.onLink("ready", "");
    } else if (message.op === 5) {
      // An event.
      this.handlers.onEvent(String(message.d.eventType), (message.d.eventData as Record<string, unknown>) ?? {});
    } else if (message.op === 7) {
      // The answer to one of our requests.
      const id = String(message.d.requestId);
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      window.clearTimeout(entry.timer);
      const status = message.d.requestStatus as { result: boolean; comment?: string };
      if (status.result) entry.resolve((message.d.responseData as Record<string, unknown>) ?? {});
      else entry.reject(new Error(status.comment || "OBS refused that."));
    }
  }
}
