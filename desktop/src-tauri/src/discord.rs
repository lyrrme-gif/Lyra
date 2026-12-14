// Discord voice pill, part 2 (steps J3c + J4 + J6 on the Rust side): the SERVICE. It uses the pipe tools of discordrpc.rs to (1) log in to Discord's local pipe with OAuth, (2) watch the voice channel you are in (who is there, who speaks, who is muted), and (3) obey three commands from the island: mute, deafen, leave. It tells the page with one event, "discord-voice", that always carries the WHOLE picture, so the page never has to guess what changed.

// The pipe tools (frames, open, send, read, handshake).
use crate::discordrpc::{handshake, open_pipe, read_frame, send_frame, OP_CLOSE, OP_FRAME, OP_PING, OP_PONG};
// JSON: "json!" builds JSON text, "Value" is one piece of parsed JSON.
use serde_json::{json, Value};
// The pipe file and the Write trait (to write bytes into it).
use std::fs::File;
// Counters and flags that several threads can touch safely.
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
// A lock that lets only one thread at a time use the value inside.
use std::sync::Mutex;
// "AppHandle" points to the running app, "Emitter" lets us send events to the pages.
use tauri::{AppHandle, Emitter};

// The pipe we WRITE commands into (a copy of the pipe the service thread reads from). Empty while not connected.
static WRITER: Mutex<Option<File>> = Mutex::new(None);
// A running number we put into every command, so we can recognise Discord's answer to it.
static NONCE: AtomicU64 = AtomicU64::new(1);
// True while the service thread runs, so a second start does nothing.
static RUNNING: AtomicBool = AtomicBool::new(false);
// Your own voice switches as Discord last told us: (muted, deafened). The mute / deafen buttons flip these.
static MY_SETTINGS: Mutex<(bool, bool)> = Mutex::new((false, false));

// The permissions we ask for: "rpc" (talk to Discord), read voice info, change voice settings.
const SCOPES: [&str; 3] = ["rpc", "rpc.voice.read", "rpc.voice.write"];
// Where Discord sends the browser after Allow. We never open this address, we only need the same text in the app settings and in our token request.
const REDIRECT: &str = "http://localhost";

// ---- Pure helpers (no pipe, no network): these are what the tests check. ----

// Make text safe inside a web form body: letters, digits and - _ . ~ stay, everything else becomes %XX.
pub fn percent_encode(text: &str) -> String {
    // The finished text.
    let mut out = String::new();
    // Go through every byte of the text (UTF-8).
    for byte in text.bytes() {
        // Safe characters are copied as they are.
        if byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_' || byte == b'.' || byte == b'~' {
            out.push(byte as char);
        } else {
            // Anything else becomes a percent sign and two hex digits.
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    // Give it back.
    out
}

// The picture address of a user's avatar, or None when the user has no own picture (the page then shows the first letter).
pub fn avatar_url(user_id: &str, avatar: &str) -> Option<String> {
    // No avatar hash = no picture.
    if avatar.is_empty() {
        return None;
    }
    // Discord keeps avatars at this address; size=64 is small and sharp enough for the pill.
    Some(format!("https://cdn.discordapp.com/avatars/{}/{}.png?size=64", user_id, avatar))
}

// One person in the voice channel.
#[derive(Clone, Debug, PartialEq)]
pub struct Member {
    // Discord's number for the user.
    pub id: String,
    // The name to show (nickname in this server, else display name, else user name).
    pub name: String,
    // The picture address (when there is one).
    pub avatar: Option<String>,
    // True while the person is talking right now.
    pub speaking: bool,
    // True when the person is muted (by themselves or by a server admin) or deafened.
    pub muted: bool,
}

// Everything the pill needs to know.
#[derive(Default, Clone, Debug)]
pub struct Voice {
    // The channel's number; None when you are in no voice channel.
    pub channel_id: Option<String>,
    // The channel's name.
    pub channel_name: String,
    // The people in it, in the order they joined.
    pub members: Vec<Member>,
}

// Read one "voice state" piece of JSON (user + voice_state + nick) into a Member. Returns None when the piece has no user id.
pub fn member_from(value: &Value) -> Option<Member> {
    // The user part.
    let user = value.get("user")?;
    // The user's number (a text).
    let id = user.get("id")?.as_str()?.to_string();
    // The best name: nickname, else display name, else user name.
    let name = value.get("nick").and_then(Value::as_str).filter(|s| !s.is_empty())
        .or_else(|| user.get("global_name").and_then(Value::as_str).filter(|s| !s.is_empty()))
        .or_else(|| user.get("username").and_then(Value::as_str))
        .unwrap_or("?")
        .to_string();
    // The avatar hash (may be missing or null).
    let avatar = user.get("avatar").and_then(Value::as_str).and_then(|hash| avatar_url(&id, hash));
    // The voice switches of this person.
    let state = value.get("voice_state");
    // A small helper: read one true / false switch from the voice state.
    let flag = |key: &str| state.and_then(|s| s.get(key)).and_then(Value::as_bool).unwrap_or(false);
    // Muted if the person or the server muted or deafened them.
    let muted = flag("mute") || flag("self_mute") || flag("deaf") || flag("self_deaf");
    // Build the member (nobody is speaking when we first see them).
    Some(Member { id, name, avatar, speaking: false, muted })
}

impl Voice {
    // Replace everything with the answer of GET_SELECTED_VOICE_CHANNEL (null = in no channel).
    pub fn set_channel(&mut self, data: &Value) {
        // Null or not an object: not in a channel.
        if !data.is_object() {
            *self = Voice::default();
            return;
        }
        // The channel number and name.
        self.channel_id = data.get("id").and_then(Value::as_str).map(str::to_string);
        self.channel_name = data.get("name").and_then(Value::as_str).unwrap_or("").to_string();
        // The people: every entry of "voice_states" that we can read.
        self.members = data.get("voice_states").and_then(Value::as_array)
            .map(|list| list.iter().filter_map(member_from).collect())
            .unwrap_or_default();
    }

    // Someone joined or changed (VOICE_STATE_CREATE / UPDATE): replace their entry (keeping "speaking") or add them at the end.
    pub fn upsert(&mut self, data: &Value) {
        // Read the person; unreadable data is ignored.
        let Some(mut fresh) = member_from(data) else { return };
        // Already in the list?
        if let Some(old) = self.members.iter_mut().find(|m| m.id == fresh.id) {
            // Keep the "speaking" light as it was.
            fresh.speaking = old.speaking;
            // Replace.
            *old = fresh;
        } else {
            // A new person at the end.
            self.members.push(fresh);
        }
    }

    // Someone left (VOICE_STATE_DELETE).
    pub fn remove(&mut self, data: &Value) {
        // Their number.
        if let Some(id) = data.get("user").and_then(|u| u.get("id")).and_then(Value::as_str) {
            // Keep everyone else.
            self.members.retain(|m| m.id != id);
        }
    }

    // Someone started or stopped talking (SPEAKING_START / STOP).
    pub fn set_speaking(&mut self, data: &Value, on: bool) {
        // Their number.
        if let Some(id) = data.get("user_id").and_then(Value::as_str) {
            // Switch the light of that person (when they are in the list).
            if let Some(member) = self.members.iter_mut().find(|m| m.id == id) {
                member.speaking = on;
            }
        }
    }

    // The message for the page: the whole picture as JSON.
    pub fn to_json(&self, my_mute: bool, my_deaf: bool) -> Value {
        // One small object per person.
        let members: Vec<Value> = self.members.iter()
            .map(|m| json!({ "id": m.id, "name": m.name, "avatar": m.avatar, "speaking": m.speaking, "muted": m.muted }))
            .collect();
        // The whole message. "connected" tells the page that the service talks to Discord at all.
        json!({ "connected": true, "inChannel": self.channel_id.is_some(), "channel": self.channel_name, "members": members, "mute": my_mute, "deaf": my_deaf })
    }
}

// ---- Talking to Discord. ----

// Send one command into the pipe; "evt" is only used by SUBSCRIBE / UNSUBSCRIBE. Returns the nonce we used.
fn send_cmd(cmd: &str, args: Value, evt: Option<&str>) -> Result<u64, String> {
    // A fresh number for this command.
    let nonce = NONCE.fetch_add(1, Ordering::SeqCst);
    // The command as JSON text.
    let mut message = json!({ "cmd": cmd, "args": args, "nonce": nonce.to_string() });
    // Add the event name when there is one.
    if let Some(evt) = evt {
        message["evt"] = json!(evt);
    }
    // Take the writing end of the pipe (only one thread at a time).
    let mut guard = WRITER.lock().map_err(|_| "lock broken".to_string())?;
    // No pipe = not connected.
    let pipe = guard.as_mut().ok_or("not connected to Discord")?;
    // Send it as a normal frame.
    send_frame(pipe, OP_FRAME, &message.to_string()).map_err(|e| e.to_string())?;
    // Report the nonce.
    Ok(nonce)
}

// Read frames until the answer to command "nonce" arrives (answering Discord's pings meanwhile). Other frames are dropped. Returns the whole answer JSON.
fn await_answer(pipe: &mut File, pending: &mut Vec<u8>, nonce: u64) -> Result<Value, String> {
    // Keep reading.
    loop {
        // The next frame.
        let (op, text) = read_frame(pipe, pending)?;
        // Discord asks "alive?": answer with the same text.
        if op == OP_PING {
            send_raw_pong(&text)?;
            continue;
        }
        // Discord hangs up.
        if op == OP_CLOSE {
            return Err(format!("Discord closed: {}", text));
        }
        // Read the text as JSON (unreadable frames are skipped).
        let Ok(value) = serde_json::from_str::<Value>(&text) else { continue };
        // Is this the answer to our command?
        if value.get("nonce").and_then(Value::as_str) == Some(&nonce.to_string()) {
            // Discord reports a failure as evt "ERROR" with a message.
            if value.get("evt").and_then(Value::as_str) == Some("ERROR") {
                return Err(value["data"]["message"].as_str().unwrap_or("Discord error").to_string());
            }
            return Ok(value);
        }
    }
}

// Answer a ping through the shared writer.
fn send_raw_pong(text: &str) -> Result<(), String> {
    // Take the writing end.
    let mut guard = WRITER.lock().map_err(|_| "lock broken".to_string())?;
    // Send the PONG when connected.
    if let Some(pipe) = guard.as_mut() {
        send_frame(pipe, OP_PONG, text).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// Where we keep the login token between runs: %APPDATA%\Islet\discord_token.json.
fn token_path() -> Option<std::path::PathBuf> {
    // The user's AppData folder.
    let base = Some(std::ffi::OsString::from("D:\\Projects\\Lyra\\data"))?;
    // Our own folder inside it.
    let dir = std::path::PathBuf::from(base).join("LyraIsland");
    // Make sure it exists.
    std::fs::create_dir_all(&dir).ok()?;
    // The file.
    Some(dir.join("discord_token.json"))
}

// Ask Discord's web address for a token. "body" is the form text. We use PowerShell (it is on every Windows PC, no extra library). The body travels in an environment variable, never on the command line, so the secret is not visible in the process list.
fn token_request(body: &str) -> Result<Value, String> {
    // Needed to hide the PowerShell window.
    use std::os::windows::process::CommandExt;
    // The PowerShell command: post the form, print the answer as JSON.
    let script = "$ErrorActionPreference='Stop'; try { $r = Invoke-RestMethod -Method Post -Uri 'https://discord.com/api/oauth2/token' -ContentType 'application/x-www-form-urlencoded' -Body $env:LN_BODY; $r | ConvertTo-Json -Compress } catch { Write-Error $_.ErrorDetails.Message; exit 1 }";
    // Run it without a console window (0x08000000).
    let output = std::process::Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-Command", script])
        .env("LN_BODY", body)
        .creation_flags(0x0800_0000)
        .output()
        .map_err(|e| e.to_string())?;
    // A failed request: report what PowerShell said (it never contains the secret).
    if !output.status.success() {
        return Err(format!("token request failed: {}", String::from_utf8_lossy(&output.stderr).trim()));
    }
    // Read the answer.
    serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())
}

// Turn the token answer into the pair we keep, and save it.
fn save_token(answer: &Value) -> Result<String, String> {
    // The two values we need.
    let access = answer.get("access_token").and_then(Value::as_str).ok_or("no access_token in answer")?;
    // The refresh token lets us get a new access token later without asking you to click Allow again.
    let refresh = answer.get("refresh_token").and_then(Value::as_str).unwrap_or("");
    // Write them to the token file (when we can).
    if let Some(path) = token_path() {
        let _ = std::fs::write(path, json!({ "access_token": access, "refresh_token": refresh }).to_string());
    }
    // Hand the access token back.
    Ok(access.to_string())
}

// Log in: try the saved token, then a refresh, then the full Allow click. After this the pipe is allowed to ask for voice information.
fn log_in(pipe: &mut File, pending: &mut Vec<u8>, client_id: &str, secret: &str) -> Result<(), String> {
    // The saved tokens (if any).
    let saved: Option<Value> = token_path().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str(&t).ok());
    // Step 1: the saved access token.
    if let Some(access) = saved.as_ref().and_then(|s| s.get("access_token")).and_then(Value::as_str) {
        // Try it.
        let nonce = send_cmd("AUTHENTICATE", json!({ "access_token": access }), None)?;
        // Worked: done.
        if await_answer(pipe, pending, nonce).is_ok() {
            return Ok(());
        }
    }
    // Step 2: the refresh token gives a new access token.
    if let Some(refresh) = saved.as_ref().and_then(|s| s.get("refresh_token")).and_then(Value::as_str).filter(|r| !r.is_empty()) {
        // The form body.
        let body = format!("grant_type=refresh_token&refresh_token={}&client_id={}&client_secret={}", percent_encode(refresh), percent_encode(client_id), percent_encode(secret));
        // Ask; on success save and authenticate with the new token.
        if let Ok(answer) = token_request(&body) {
            if let Ok(access) = save_token(&answer) {
                let nonce = send_cmd("AUTHENTICATE", json!({ "access_token": access }), None)?;
                if await_answer(pipe, pending, nonce).is_ok() {
                    return Ok(());
                }
            }
        }
    }
    // Step 3: ask Discord to show the Allow window. This waits until you click (can take a while).
    let nonce = send_cmd("AUTHORIZE", json!({ "client_id": client_id, "scopes": SCOPES }), None)?;
    // Discord answers with a one-time code.
    let answer = await_answer(pipe, pending, nonce)?;
    // The code.
    let code = answer["data"]["code"].as_str().ok_or("no code from Discord (Allow was not clicked?)")?;
    // Swap the code for a token.
    let body = format!("grant_type=authorization_code&code={}&client_id={}&client_secret={}&redirect_uri={}", percent_encode(code), percent_encode(client_id), percent_encode(secret), percent_encode(REDIRECT));
    // Ask Discord's web address.
    let token = token_request(&body)?;
    // Save it for next time.
    let access = save_token(&token)?;
    // Log in with it.
    let nonce = send_cmd("AUTHENTICATE", json!({ "access_token": access }), None)?;
    // Wait for the answer.
    await_answer(pipe, pending, nonce).map(|_| ())
}

// Tell the page how things are now.
fn publish(app: &AppHandle, voice: &Voice) {
    // Read your own switches.
    let (mute, deaf) = *MY_SETTINGS.lock().unwrap_or_else(|e| e.into_inner());
    // Send the whole picture.
    let _ = app.emit("discord-voice", voice.to_json(mute, deaf));
}

// Tell the page we have no connection (so it hides the pill).
fn publish_offline(app: &AppHandle, reason: &str) {
    // A short message with the reason (shown in the page's console).
    let _ = app.emit("discord-voice", json!({ "connected": false, "inChannel": false, "reason": reason }));
}

// The events we ask for once for the whole connection.
const GLOBAL_EVENTS: [&str; 2] = ["VOICE_CHANNEL_SELECT", "VOICE_SETTINGS_UPDATE"];
// The events we ask for again for each voice channel we are in.
const CHANNEL_EVENTS: [&str; 5] = ["VOICE_STATE_CREATE", "VOICE_STATE_UPDATE", "VOICE_STATE_DELETE", "SPEAKING_START", "SPEAKING_STOP"];

// Ask for the current channel and (un)subscribe to its events. "old" is the channel we were subscribed to before.
fn follow_channel(old: &Option<String>, voice: &mut Voice) -> Result<(), String> {
    // Leave the old channel's events.
    if let Some(old_id) = old {
        for evt in CHANNEL_EVENTS {
            let _ = send_cmd("UNSUBSCRIBE", json!({ "channel_id": old_id }), Some(evt));
        }
    }
    // Ask which channel we are in now (the answer arrives as a normal frame handled by the main loop).
    send_cmd("GET_SELECTED_VOICE_CHANNEL", json!({}), None)?;
    // Forget the old picture until the answer comes.
    *voice = Voice::default();
    Ok(())
}

// One whole connection: connect, log in, subscribe, then handle frames until the pipe breaks. Returns the reason it ended.
fn session(app: &AppHandle, client_id: &str, secret: &str) -> String {
    // Open the pipe (Discord must be running).
    let Some(mut pipe) = open_pipe() else { return "Discord is not running".to_string() };
    // A copy of the pipe for writing from other threads.
    match pipe.try_clone() {
        Ok(copy) => *WRITER.lock().unwrap_or_else(|e| e.into_inner()) = Some(copy),
        Err(e) => return e.to_string(),
    }
    // Bytes read but not used yet.
    let mut pending: Vec<u8> = Vec::new();
    // The hello. A bad id or a refusal ends the session here.
    if let Err(e) = handshake(&mut pipe, &mut pending, client_id) {
        return e;
    }
    // Log in (may wait for the Allow click).
    if let Err(e) = log_in(&mut pipe, &mut pending, client_id, secret) {
        return e;
    }
    // Subscribe to the events that exist for the whole connection.
    for evt in GLOBAL_EVENTS {
        let nonce = match send_cmd("SUBSCRIBE", json!({}), Some(evt)) { Ok(n) => n, Err(e) => return e };
        if let Err(e) = await_answer(&mut pipe, &mut pending, nonce) { return e; }
    }
    // Ask for your current mute / deafen switches and the current channel.
    let _ = send_cmd("GET_VOICE_SETTINGS", json!({}), None);
    // The picture we keep up to date.
    let mut voice = Voice::default();
    // The channel whose events we follow now.
    let mut followed: Option<String> = None;
    // Ask for the current channel.
    if let Err(e) = follow_channel(&followed, &mut voice) { return e; }
    // Show "connected, no channel" right away.
    publish(app, &voice);
    // The main loop: handle every frame Discord sends.
    loop {
        // The next frame (waits).
        let (op, text) = match read_frame(&mut pipe, &mut pending) { Ok(frame) => frame, Err(e) => return e };
        // Ping: answer it.
        if op == OP_PING { let _ = send_raw_pong(&text); continue; }
        // Hang up.
        if op == OP_CLOSE { return format!("Discord closed: {}", text); }
        // Read the JSON (skip junk).
        let Ok(value) = serde_json::from_str::<Value>(&text) else { continue };
        // Which kind of message is it: an event name or the answer to a command.
        let evt = value.get("evt").and_then(Value::as_str).unwrap_or("");
        let cmd = value.get("cmd").and_then(Value::as_str).unwrap_or("");
        // The payload.
        let data = &value["data"];
        // Did the picture change (so we must tell the page)?
        let mut changed = true;
        match (evt, cmd) {
            // You joined, switched or left a channel: look it up again.
            ("VOICE_CHANNEL_SELECT", _) => {
                // Leave the old events and ask for the new channel.
                if let Err(e) = follow_channel(&followed, &mut voice) { return e; }
                // We will follow the new one when its answer comes.
                followed = None;
            }
            // The answer about the channel: take the whole picture and follow its events.
            (_, "GET_SELECTED_VOICE_CHANNEL") => {
                // Fill the picture.
                voice.set_channel(data);
                // Follow the events of this channel (when we are in one).
                if let Some(id) = voice.channel_id.clone() {
                    for evt in CHANNEL_EVENTS {
                        let _ = send_cmd("SUBSCRIBE", json!({ "channel_id": id }), Some(evt));
                    }
                    followed = Some(id);
                }
            }
            // Someone joined or changed.
            ("VOICE_STATE_CREATE", _) | ("VOICE_STATE_UPDATE", _) => voice.upsert(data),
            // Someone left.
            ("VOICE_STATE_DELETE", _) => voice.remove(data),
            // Someone talks / stopped talking.
            ("SPEAKING_START", _) => voice.set_speaking(data, true),
            ("SPEAKING_STOP", _) => voice.set_speaking(data, false),
            // Your own mute / deafen changed (event) or was just read (answer).
            ("VOICE_SETTINGS_UPDATE", _) | (_, "GET_VOICE_SETTINGS") | (_, "SET_VOICE_SETTINGS") => {
                // Remember the two switches.
                let mute = data.get("mute").and_then(Value::as_bool).unwrap_or(false);
                let deaf = data.get("deaf").and_then(Value::as_bool).unwrap_or(false);
                *MY_SETTINGS.lock().unwrap_or_else(|e| e.into_inner()) = (mute, deaf);
            }
            // Anything else (answers to subscribes, ...) changes nothing.
            _ => changed = false,
        }
        // Tell the page when something changed.
        if changed { publish(app, &voice); }
    }
}

// The commands the island's buttons send. "mute" and "deafen" flip the switch, "leave" leaves the voice channel.
#[tauri::command(async)]
pub fn discord_command(action: String) -> Result<(), String> {
    // Your current switches.
    let (mute, deaf) = *MY_SETTINGS.lock().unwrap_or_else(|e| e.into_inner());
    // Which command to send.
    match action.as_str() {
        // Flip the microphone.
        "mute" => send_cmd("SET_VOICE_SETTINGS", json!({ "mute": !mute }), None).map(|_| ()),
        // Flip the headphones.
        "deafen" => send_cmd("SET_VOICE_SETTINGS", json!({ "deaf": !deaf }), None).map(|_| ()),
        // Leave the channel (no channel = null).
        "leave" => send_cmd("SELECT_VOICE_CHANNEL", json!({ "channel_id": null, "force": true }), None).map(|_| ()),
        // Anything else is a mistake in our own code.
        _ => Err("unknown Discord command".to_string()),
    }
}

// Start the service. The page calls this with the two texts from Settings > Discord. Does nothing when the id is not digits or the service already runs (a changed id needs an app restart, said in the settings help).
#[tauri::command]
pub fn discord_start(app: AppHandle, client_id: String, client_secret: String) {
    // No usable id or secret yet: stay off.
    if !crate::discordrpc::valid_client_id(&client_id) || client_secret.is_empty() {
        return;
    }
    // Only one service thread; swap() sets the flag and tells us what it was before.
    if RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    // The service runs on its own thread so it never blocks the island.
    std::thread::spawn(move || loop {
        // One whole connection; it returns the reason it ended.
        let reason = session(&app, &client_id, &client_secret);
        // The pipe is dead now: forget the writer and tell the page.
        *WRITER.lock().unwrap_or_else(|e| e.into_inner()) = None;
        publish_offline(&app, &reason);
        // Wait 10 seconds, then try again (Discord may have been closed or started later).
        std::thread::sleep(std::time::Duration::from_secs(10));
    });
}

// The tests: "cargo test discord::" in src-tauri.
#[cfg(test)]
mod tests {
    use super::*;

    // Special characters are encoded, safe ones stay.
    #[test]
    fn encodes_text() {
        assert_eq!(percent_encode("a-b_c.d~E9"), "a-b_c.d~E9");
        assert_eq!(percent_encode("a b&c=d/é"), "a%20b%26c%3Dd%2F%C3%A9");
    }

    // The avatar address, and no address without a hash.
    #[test]
    fn avatar_addresses() {
        assert_eq!(avatar_url("1", "abc"), Some("https://cdn.discordapp.com/avatars/1/abc.png?size=64".to_string()));
        assert_eq!(avatar_url("1", ""), None);
    }

    // A channel answer with two people, a nickname winning over the user name, and muted read from either switch.
    #[test]
    fn reads_a_channel() {
        let data = json!({ "id": "9", "name": "General", "voice_states": [
            { "nick": "Neo", "user": { "id": "1", "username": "thomas", "avatar": "aa" }, "voice_state": { "self_mute": true } },
            { "user": { "id": "2", "username": "trinity", "global_name": "Trin", "avatar": null }, "voice_state": {} }
        ]});
        let mut voice = Voice::default();
        voice.set_channel(&data);
        assert_eq!(voice.channel_id.as_deref(), Some("9"));
        assert_eq!(voice.members.len(), 2);
        assert_eq!(voice.members[0].name, "Neo");
        assert!(voice.members[0].muted);
        assert_eq!(voice.members[1].name, "Trin");
        assert_eq!(voice.members[1].avatar, None);
        assert!(!voice.members[1].muted);
    }

    // Join, speak, update (keeps speaking), leave, and "null" meaning no channel.
    #[test]
    fn follows_events() {
        let mut voice = Voice::default();
        voice.set_channel(&json!({ "id": "9", "name": "G", "voice_states": [] }));
        voice.upsert(&json!({ "user": { "id": "1", "username": "a" }, "voice_state": {} }));
        voice.set_speaking(&json!({ "user_id": "1" }), true);
        assert!(voice.members[0].speaking);
        voice.upsert(&json!({ "user": { "id": "1", "username": "a" }, "voice_state": { "mute": true } }));
        assert!(voice.members[0].speaking && voice.members[0].muted);
        voice.remove(&json!({ "user": { "id": "1" } }));
        assert!(voice.members.is_empty());
        voice.set_channel(&Value::Null);
        assert!(voice.channel_id.is_none());
    }

    // The message for the page has the fields the page reads.
    #[test]
    fn page_message() {
        let mut voice = Voice::default();
        voice.set_channel(&json!({ "id": "9", "name": "G", "voice_states": [ { "user": { "id": "1", "username": "a" }, "voice_state": {} } ] }));
        let message = voice.to_json(true, false);
        assert_eq!(message["inChannel"], true);
        assert_eq!(message["mute"], true);
        assert_eq!(message["members"][0]["name"], "a");
    }
}
