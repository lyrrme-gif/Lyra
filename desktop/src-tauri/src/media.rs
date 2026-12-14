// media.rs: tells the page what music (or video) the apps on this PC are playing. Windows keeps one "media session" for every app that plays something (Spotify, a browser tab, a video player...). It is EVENT DRIVEN: Windows tells us the moment a title, the play / pause state or the position changes, we never check in a loop. We send the whole list of sessions to the page, which decides what to show (music only, which apps). Windows only.

// "HashMap" is a list of "name -> value" pairs, "Arc" lets several places share one box, "Mutex" is a lock so only one place touches the box at a time, "OnceLock" is a box that is filled once and then read by everyone.
use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex, OnceLock};
// "Duration" is a length of time (we use it to wait a moment so a burst of news becomes one update).
use std::time::Duration;
// "AppHandle" is a pointer to the running app, "Emitter" lets us send a message (an "event") to the pages.
use tauri::{AppHandle, Emitter};
// "Ref" is a borrowed object an event handler receives, "Result" is Windows' result type.
use windows::core::{Ref, Result};
// The event handler type of the Windows Runtime: a small function Windows calls when something happens.
use windows::Foundation::TypedEventHandler;
// The media sessions: the manager (the list of all sessions), one session, the play state names, and the three kinds of "something changed" news.
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession as Session, GlobalSystemMediaTransportControlsSessionManager as Manager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus as PlayStatus, MediaPropertiesChangedEventArgs, PlaybackInfoChangedEventArgs,
    SessionsChangedEventArgs, TimelinePropertiesChangedEventArgs,
};
// The kind of media an app says it plays: music, video or a picture. "MediaPlaybackAutoRepeatMode" is the repeat setting of a player (none, one song, whole list).
use windows::Media::{MediaPlaybackAutoRepeatMode, MediaPlaybackType};
// Reading the album picture: a "DataReader" pulls bytes out of the picture's stream.
use windows::Storage::Streams::DataReader;
// COM start-up (needed once on every thread that talks to Windows).
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
// Base64 turns the picture bytes into text, so the page can show the picture straight from the message.
use base64::engine::general_purpose::STANDARD;
use base64::Engine;

// Windows counts time in 100-nanosecond steps since the year 1601. The page counts milliseconds since 1970. This is the gap between the two, in milliseconds.
const WINDOWS_TO_UNIX_MS: i64 = 11_644_473_600_000;

// How many times we look for the picture of one song before we give up (a song that really has no picture must not keep us busy forever).
const MAX_ART_TRIES: u32 = 25;
// How long we wait between two looks for a missing picture, in milliseconds.
const ART_RETRY_MS: u64 = 700;

// One media session, as the page sees it. "Serialize" lets Tauri turn it into JSON, "Clone" and "PartialEq" let us copy it and compare two of them.
#[derive(Clone, PartialEq, serde::Serialize)]
struct MediaSession {
    // The id of the app that plays (for example "Spotify.exe" or "Brave.Browser"). The page uses it for the per-app on / off list.
    app: String,
    // The song (or video) title.
    title: String,
    // The artist (for a video: usually the channel name).
    artist: String,
    // The album name (often empty, and often empty for videos: a hint for "music or video").
    album: String,
    // "playing", "paused" or "stopped".
    status: String,
    // What the app says it plays: "music", "video", "image" or "unknown". Some apps do not say.
    kind: String,
    // Where the song is, in milliseconds, at the moment "updated_at".
    position_ms: i64,
    // How long the song is, in milliseconds (0 when unknown, for example a live stream).
    duration_ms: i64,
    // When "position_ms" was measured, in milliseconds since 1970. The page adds the time since then while the song plays.
    updated_at: i64,
    // How fast it plays (1.0 = normal).
    rate: f64,
    // A short text that changes when the song changes. The page uses it to know when to ask for a new album picture.
    art_key: String,
    // true = this is the session Windows itself shows in the volume pop-up (the "current" one).
    current: bool,
    // The repeat mode of the player: "off", "all" (repeat the list), "one" (repeat this song), or "none" when the player does not offer repeat at all (then the button is dimmed).
    repeat: String,
}

// What the page can ask for at any time: everything we know right now (for a page that started after the first news).
#[derive(Clone, serde::Serialize)]
pub struct MediaSnapshot {
    // All sessions.
    sessions: Vec<MediaSession>,
    // The album pictures we have: app id -> (art key, picture as a data URL).
    arts: HashMap<String, (String, String)>,
}

// What we send when a new album picture is ready.
#[derive(Clone, serde::Serialize)]
struct MediaArt {
    // The app the picture belongs to.
    app: String,
    // The art key of the song it belongs to (so a late picture of an old song is ignored).
    key: String,
    // The picture as a data URL ("data:image/jpeg;base64,..."), or an empty text when the song has no picture.
    data: String,
}

// Everything the event handlers and the worker share.
struct Shared {
    // The app pointer, to send messages to the page.
    handle: AppHandle,
    // The sessions we already listen to, by app id. We must keep them alive, or Windows stops sending their events.
    hooked: Mutex<HashMap<String, Session>>,
    // The last list we sent, to skip an update that changes nothing.
    last: Mutex<Vec<MediaSession>>,
    // The album pictures we found: app id -> (art key, data URL).
    arts: Mutex<HashMap<String, (String, String)>>,
    // How often we already tried to load the picture of the current song, per app: app id -> (art key, tries). A picture that is missing (the player sends the title first and the picture a moment later) is tried again a few times.
    art_tries: Mutex<HashMap<String, (String, u32)>>,
    // true = a picture is still missing or not sure, so the worker must look again soon (even without news from Windows).
    art_retry: Mutex<bool>,
    // The picture of the song BEFORE the current one, per app: app id -> picture. A player often sends the new title while it still hands out the old cover; knowing the old cover lets us see that the picture has not really changed yet.
    art_old: Mutex<HashMap<String, String>>,
}

// The one shared box, so the command below (called by the page) can reach it.
static SHARED: OnceLock<Arc<Shared>> = OnceLock::new();

// The page calls this once at start to get the picture of "right now".
#[tauri::command]
pub fn media_snapshot() -> MediaSnapshot {
    // If the watcher is running, give its numbers. If not (no media service on this PC), give an empty picture.
    match SHARED.get() {
        Some(shared) => MediaSnapshot { sessions: shared.last.lock().unwrap().clone(), arts: shared.arts.lock().unwrap().clone() },
        None => MediaSnapshot { sessions: Vec::new(), arts: HashMap::new() },
    }
}

// The song that plays right now according to Windows' media sessions: (title, artist, album). None = no app reports a playing song (so the caller must listen to the sound instead). Videos do not count: a video's "title" is not a song.
pub fn playing_track() -> Option<(String, String, String)> {
    // No watcher running = no news from Windows.
    let shared = SHARED.get()?;
    // Our copy of all sessions.
    let sessions = shared.last.lock().unwrap();
    // Only sessions that really play, are not a video, and know both title and artist.
    let all: Vec<&MediaSession> = sessions.iter().filter(|s| s.status == "playing" && s.kind != "video" && !s.title.trim().is_empty() && !s.artist.trim().is_empty()).collect();
    // Prefer the one Windows itself calls "current"; else the first that qualifies.
    let best = all.iter().find(|s| s.current).or_else(|| all.first())?;
    // Hand out plain copies of the three texts.
    Some((best.title.trim().to_string(), best.artist.trim().to_string(), best.album.trim().to_string()))
}

// Turn Windows' play state into a short word for the page.
fn status_word(status: PlayStatus) -> &'static str {
    // "Playing" and "Paused" are the two that matter, everything else (closed, stopped, opened, changing) is "stopped".
    if status == PlayStatus::Playing {
        "playing"
    } else if status == PlayStatus::Paused {
        "paused"
    } else {
        "stopped"
    }
}

// Turn the media kind into a short word for the page.
fn kind_word(kind: MediaPlaybackType) -> &'static str {
    if kind == MediaPlaybackType::Music {
        "music"
    } else if kind == MediaPlaybackType::Video {
        "video"
    } else if kind == MediaPlaybackType::Image {
        "image"
    } else {
        "unknown"
    }
}

// Turn the repeat setting of a player into a short word for the page: "none" = the player has no repeat, "off", "all" (whole list) or "one" (this song).
fn repeat_word(info: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackInfo) -> &'static str {
    // Does the player offer repeat at all? (A browser tab often does not.) No answer counts as "no".
    let offered = info.Controls().and_then(|controls| controls.IsRepeatEnabled()).unwrap_or(false);
    if !offered {
        return "none";
    }
    // The current mode is an optional value: no answer counts as "off".
    match info.AutoRepeatMode().ok().and_then(|value| value.Value().ok()) {
        Some(mode) if mode == MediaPlaybackAutoRepeatMode::Track => "one",
        Some(mode) if mode == MediaPlaybackAutoRepeatMode::List => "all",
        _ => "off",
    }
}

// Read the album picture of one session and turn it into a data URL. Returns an empty text when there is no picture.
fn read_art(thumbnail: Option<windows::Storage::Streams::IRandomAccessStreamReference>) -> String {
    // No picture offered: nothing to do.
    let Some(thumbnail) = thumbnail else { return String::new() };
    // Open the picture's stream and wait for it (we are on the worker thread, waiting is fine).
    let Ok(stream) = thumbnail.OpenReadAsync().and_then(|operation| operation.get()) else { return String::new() };
    // How many bytes the picture has, and what kind it is (for example "image/jpeg").
    let size = stream.Size().unwrap_or(0) as u32;
    let content_type = stream.ContentType().map(|text| text.to_string()).unwrap_or_default();
    // An empty picture counts as no picture.
    if size == 0 {
        return String::new();
    }
    // A reader that pulls bytes out of the stream.
    let Ok(reader) = DataReader::CreateDataReader(&stream) else { return String::new() };
    // Load all the bytes into the reader's memory (and wait for it).
    if reader.LoadAsync(size).and_then(|operation| operation.get()).is_err() {
        return String::new();
    }
    // Copy the bytes into our own list.
    let mut bytes = vec![0u8; size as usize];
    if reader.ReadBytes(&mut bytes).is_err() {
        return String::new();
    }
    // If Windows did not name the picture type, say it is a jpeg (the most common one).
    let mime = if content_type.is_empty() { "image/jpeg".to_string() } else { content_type };
    // The data URL the page can put straight into an <img>.
    format!("data:{};base64,{}", mime, STANDARD.encode(bytes))
}

// Read everything we need about one session. Returns the session facts and the album picture (empty when the song is the same as before and the picture is already known).
fn read_session(shared: &Shared, session: &Session, current_id: &str) -> Option<MediaSession> {
    // The app id. Without it we cannot tell sessions apart, so skip the session.
    let app = session.SourceAppUserModelId().ok()?.to_string();
    // The song facts (title, artist, album, picture). ".get()" waits for the answer.
    let props = session.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
    // The three texts.
    let title = props.Title().map(|text| text.to_string()).unwrap_or_default();
    let artist = props.Artist().map(|text| text.to_string()).unwrap_or_default();
    let album = props.AlbumTitle().map(|text| text.to_string()).unwrap_or_default();
    // The play state, the kind and the speed.
    let info = session.GetPlaybackInfo().ok()?;
    let status = info.PlaybackStatus().map(status_word).unwrap_or("stopped");
    // "PlaybackType" is an optional value: an app that does not say gives an error here, which we turn into "unknown".
    let kind = info.PlaybackType().ok().and_then(|value| value.Value().ok()).map(kind_word).unwrap_or("unknown");
    let rate = info.PlaybackRate().ok().and_then(|value| value.Value().ok()).unwrap_or(1.0);
    // The repeat mode ("none" when the player has no repeat). Windows sends "playback info changed" when it changes, so the page hears about it by itself.
    let repeat = repeat_word(&info);
    // The position and the length, in milliseconds (Windows counts them in 100-nanosecond steps).
    let (position_ms, duration_ms, updated_at) = match session.GetTimelineProperties() {
        Ok(timeline) => {
            // Where the song is now, minus where it starts (some apps start at a number other than 0).
            let start = timeline.StartTime().map(|time| time.Duration).unwrap_or(0);
            let position = timeline.Position().map(|time| time.Duration).unwrap_or(0) - start;
            let end = timeline.EndTime().map(|time| time.Duration).unwrap_or(0) - start;
            // When the position was measured: Windows time -> milliseconds since 1970.
            let updated = timeline.LastUpdatedTime().map(|time| time.UniversalTime / 10_000 - WINDOWS_TO_UNIX_MS).unwrap_or(0);
            (position / 10_000, end / 10_000, updated)
        }
        // No timeline: unknown position.
        Err(_) => (0, 0, 0),
    };
    // A short text that changes with the song. The picture is "done" only when we really HAVE one for this song: players often send the title first and the picture a moment later, so an empty answer must be tried again (it used to be stored as final, which is why the picture was sometimes missing until the app restarted).
    let art_key = format!("{}|{}|{}", title, artist, album);
    // The picture we stored for this app: (song key, picture).
    let stored = shared.arts.lock().unwrap().get(&app).cloned();
    // The song changed since we stored the picture: remember the picture of the song before (a player may still hand out that old cover for a moment).
    if let Some((old_key, old_data)) = stored.as_ref() {
        if old_key != &art_key {
            shared.art_old.lock().unwrap().insert(app.clone(), old_data.clone());
        }
    }
    // The picture of the song before this one (empty when there was none).
    let old_data = shared.art_old.lock().unwrap().get(&app).cloned().unwrap_or_default();
    // Do we already have a real picture for THIS song? A picture that is exactly the old song's picture does NOT count yet (that was the bug: the old cover was kept for the new song forever); it counts again when the looks run out (the same album really has the same cover).
    let have = stored.as_ref().map(|(key, data)| key == &art_key && !data.is_empty() && data != &old_data).unwrap_or(false);
    // Is there anything to look at? A session with no title yet has no song, so no picture either.
    if !have && !title.is_empty() {
        // How many times did we already look for this song's picture? (A new song starts again at 0.)
        let tries = {
            let mut all = shared.art_tries.lock().unwrap();
            let entry = all.entry(app.clone()).or_insert((art_key.clone(), 0));
            if entry.0 != art_key {
                *entry = (art_key.clone(), 0);
            }
            entry.1
        };
        // Give up after MAX_ART_TRIES looks (a song that really has no picture must not keep us busy forever).
        if tries < MAX_ART_TRIES {
            // Count this look.
            shared.art_tries.lock().unwrap().insert(app.clone(), (art_key.clone(), tries + 1));
            // Load the picture (this can take a moment, which is fine on the worker thread).
            let data = read_art(props.Thumbnail().ok());
            // (old_data, the picture of the song before, was worked out above and stays the same while this song plays.)
            // Not sure yet: no picture at all, or exactly the old song's picture (maybe the same album, maybe a late update). Look again soon; the tries cap stops it.
            if data.is_empty() || (!old_data.is_empty() && data == old_data) {
                *shared.art_retry.lock().unwrap() = true;
            }
            // Tell the page only when something is new for this song (a different song, or a different picture than we told before).
            let changed = stored.as_ref().map(|(key, old)| key != &art_key || old != &data).unwrap_or(true);
            // Remember it.
            shared.arts.lock().unwrap().insert(app.clone(), (art_key.clone(), data.clone()));
            // Tell the page.
            if changed {
                let _ = shared.handle.emit("media-art", MediaArt { app: app.clone(), key: art_key.clone(), data });
            }
        }
    }
    // Put it all in one box.
    Some(MediaSession { current: app == current_id, app, title, artist, album, status: status.to_string(), kind: kind.to_string(), position_ms, duration_ms, updated_at, rate, art_key, repeat: repeat.to_string() })
}

// Ask Windows to nudge the worker whenever this session changes (song, play / pause, position).
fn hook_session(session: &Session, nudge: &Sender<()>) -> Result<()> {
    // One copy of the "nudge" sender for each of the three handlers (each handler owns its copy).
    let for_properties = nudge.clone();
    // The song (title, artist, picture) changed.
    session.MediaPropertiesChanged(&TypedEventHandler::new(move |_: Ref<Session>, _: Ref<MediaPropertiesChangedEventArgs>| {
        // Wake the worker. The result is ignored: if the worker is gone, nobody cares.
        let _ = for_properties.send(());
        Ok(())
    }))?;
    let for_playback = nudge.clone();
    // Play / pause / speed changed.
    session.PlaybackInfoChanged(&TypedEventHandler::new(move |_: Ref<Session>, _: Ref<PlaybackInfoChangedEventArgs>| {
        let _ = for_playback.send(());
        Ok(())
    }))?;
    let for_timeline = nudge.clone();
    // The position changed (a jump, or the app reporting its place).
    session.TimelinePropertiesChanged(&TypedEventHandler::new(move |_: Ref<Session>, _: Ref<TimelinePropertiesChangedEventArgs>| {
        let _ = for_timeline.send(());
        Ok(())
    }))?;
    Ok(())
}

// Build the list of all sessions now, start listening to new ones, send the list to the page if it changed.
fn refresh(shared: &Shared, manager: &Manager, nudge: &Sender<()>) {
    // Start with "no picture is missing"; read_session sets it to true again if one still is.
    *shared.art_retry.lock().unwrap() = false;
    // All sessions Windows knows about right now.
    let Ok(sessions) = manager.GetSessions() else { return };
    // The id of the "current" session (the one Windows shows in its volume pop-up).
    let current_id = manager.GetCurrentSession().and_then(|session| session.SourceAppUserModelId()).map(|text| text.to_string()).unwrap_or_default();
    // The list we will send, and the ids we saw now.
    let mut list: Vec<MediaSession> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    // Go through the sessions one by one.
    for session in sessions {
        // The id of this session (skip it if Windows does not give one).
        let Ok(id) = session.SourceAppUserModelId().map(|text| text.to_string()) else { continue };
        // Start listening to it, unless we already do.
        {
            let mut hooked = shared.hooked.lock().unwrap();
            if !hooked.contains_key(&id) {
                // If listening fails, write the reason in the console and carry on.
                if let Err(error) = hook_session(&session, nudge) {
                    eprintln!("media: could not listen to {id}: {error}");
                }
                // Keep the session alive so Windows keeps sending its events.
                hooked.insert(id.clone(), session.clone());
            }
        }
        // Remember we saw this id now.
        seen.insert(id);
        // Read its facts and add them to the list.
        if let Some(entry) = read_session(shared, &session, &current_id) {
            list.push(entry);
        }
    }
    // Forget the apps that are gone (their pictures too), so a restarted app gets listened to again.
    shared.hooked.lock().unwrap().retain(|id, _| seen.contains(id));
    shared.arts.lock().unwrap().retain(|id, _| seen.contains(id));
    // Compare with the last list. If nothing changed, say nothing.
    let mut last = shared.last.lock().unwrap();
    if *last == list {
        return;
    }
    // Remember the new list and send it to the page.
    *last = list.clone();
    drop(last);
    let _ = shared.handle.emit("media-state", list);
}

// Set everything up, then work forever: wait for a nudge, refresh, repeat.
fn run(handle: AppHandle) -> Result<()> {
    // The channel the handlers use to wake the worker: "nudge" sends, "wake" receives.
    let (nudge, wake): (Sender<()>, Receiver<()>) = channel();
    // The shared box.
    let shared = Arc::new(Shared { handle, hooked: Mutex::new(HashMap::new()), last: Mutex::new(Vec::new()), arts: Mutex::new(HashMap::new()), art_tries: Mutex::new(HashMap::new()), art_retry: Mutex::new(false), art_old: Mutex::new(HashMap::new()) });
    // Let the command reach it.
    let _ = SHARED.set(shared.clone());
    // Ask Windows for the manager of all media sessions and wait for it.
    let manager = Manager::RequestAsync()?.get()?;
    // News: a session appeared or disappeared.
    let for_sessions = nudge.clone();
    manager.SessionsChanged(&TypedEventHandler::new(move |_: Ref<Manager>, _: Ref<SessionsChangedEventArgs>| {
        let _ = for_sessions.send(());
        Ok(())
    }))?;
    // News: the "current" session changed (Windows picked another one as the main one).
    let for_current = nudge.clone();
    manager.CurrentSessionChanged(&TypedEventHandler::new(move |_: Ref<Manager>, _: Ref<windows::Media::Control::CurrentSessionChangedEventArgs>| {
        let _ = for_current.send(());
        Ok(())
    }))?;
    // The first picture of the world.
    refresh(&shared, &manager, &nudge);
    // Work forever.
    loop {
        // Sleep until something happens. While a picture is missing, also wake up by ourselves after a short time to look again. If every sender is gone, stop.
        let missing = *shared.art_retry.lock().unwrap();
        if missing {
            // A timeout is fine (it means "look again"); only a closed channel stops us.
            if let Err(std::sync::mpsc::RecvTimeoutError::Disconnected) = wake.recv_timeout(Duration::from_millis(ART_RETRY_MS)) {
                return Ok(());
            }
        } else if wake.recv().is_err() {
            return Ok(());
        }
        // Wait a moment, so a burst of news (song change = title + picture + position) becomes ONE update.
        std::thread::sleep(Duration::from_millis(60));
        // Throw away the extra nudges that came in during that moment.
        while wake.try_recv().is_ok() {}
        // Look at the world again.
        refresh(&shared, &manager, &nudge);
    }
}

// Start watching the media sessions. main.rs calls this once at start. It runs on its own thread, so the island never waits for it.
pub fn start(handle: AppHandle) {
    // A background thread: a second worker that runs next to the window.
    std::thread::spawn(move || {
        // Windows' COM system must be switched on once for every thread that uses it. The result is ignored on purpose: "already on" also counts as an error but is fine.
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        // Watch. If the media service is missing on this PC, write the reason in the console and give up: the island just never shows music.
        if let Err(error) = run(handle) {
            // The message appears in the console while developing.
            eprintln!("media watch stopped: {error}");
        }
    });
}

// The Music tab's buttons: tell the app that is playing to pause, skip or jump. "async" keeps it off the window's own thread.
#[tauri::command]
pub async fn media_control(app: String, action: String, position_ms: f64) {
    // Do the work and ignore a failure (the player may have just closed).
    let _ = control(&app, &action, position_ms);
}

// Find the session of that app and send it the order.
fn control(app: &str, action: &str, position_ms: f64) -> Result<()> {
    // Windows' list of everything that plays.
    let manager = windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager::RequestAsync()?.get()?;
    // Look through the sessions.
    for session in manager.GetSessions()? {
        // Skip every other app.
        if session.SourceAppUserModelId()?.to_string() != app {
            continue;
        }
        // Send the order. A position is counted in steps of 100 nanoseconds (10000 per millisecond).
        match action {
            "toggle" => session.TryTogglePlayPauseAsync()?.get()?,
            "next" => session.TrySkipNextAsync()?.get()?,
            "previous" => session.TrySkipPreviousAsync()?.get()?,
            "seek" => session.TryChangePlaybackPositionAsync((position_ms * 10000.0) as i64)?.get()?,
            // Repeat goes round: off -> whole list -> this song -> off. First read where it is now, then ask the player for the next mode.
            "repeat" => {
                let now = session.GetPlaybackInfo()?.AutoRepeatMode().ok().and_then(|value| value.Value().ok());
                let next = match now {
                    Some(mode) if mode == MediaPlaybackAutoRepeatMode::List => MediaPlaybackAutoRepeatMode::Track,
                    Some(mode) if mode == MediaPlaybackAutoRepeatMode::Track => MediaPlaybackAutoRepeatMode::None,
                    _ => MediaPlaybackAutoRepeatMode::List,
                };
                session.TryChangeAutoRepeatModeAsync(next)?.get()?
            }
            _ => false,
        };
        // Done.
        break;
    }
    Ok(())
}
