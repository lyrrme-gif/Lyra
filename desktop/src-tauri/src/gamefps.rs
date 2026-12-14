// GAME FPS: counts how many pictures the game shows per second ("frames per second"), without starting any other program.
// How: Windows can tell us about graphics events through "ETW" (Event Tracing for Windows). We open a small live session, ask
// for the "a picture was just presented" events of the two graphics systems games use (DXGI = Direct3D 10/11/12, D3D9 = Direct3D 9),
// and count the ones that come from the game's own program number. We only LISTEN: nothing is injected into the game.
// The session exists only while a game is running AND in front (gamestats.rs starts and stops it with the stats thread).
// Needs the right to read ETW: administrator or the Windows group "Performance Log Users" (this PC: the user is in that group).
// If Windows refuses, there is simply no FPS number (the pill shows a dash), everything else keeps working.
// Limit: games that draw only with OpenGL or Vulkan do not send these two events, so they show no FPS.

// AtomicU32 = a whole number several threads can read and write safely. Ordering = how strictly they must agree.
use std::sync::atomic::{AtomicU32, Ordering};
// Mutex = a lock (only one thread at a time may touch what is inside).
use std::sync::Mutex;
// GUID = the long unique number that names a graphics event source ("provider").
use windows::core::{GUID, PCWSTR, PWSTR};
// CloseTrace, ControlTraceW, EnableTraceEx2, OpenTraceW, ProcessTrace, StartTraceW = the ETW functions; the rest are the boxes and words they use.
use windows::Win32::System::Diagnostics::Etw::{
    CloseTrace, ControlTraceW, EnableTraceEx2, OpenTraceW, ProcessTrace, StartTraceW, CONTROLTRACE_HANDLE, EVENT_CONTROL_CODE_ENABLE_PROVIDER, EVENT_RECORD, EVENT_TRACE_CONTROL_STOP,
    EVENT_TRACE_LOGFILEW, EVENT_TRACE_PROPERTIES, EVENT_TRACE_REAL_TIME_MODE, PROCESSTRACE_HANDLE, PROCESS_TRACE_MODE_EVENT_RECORD, PROCESS_TRACE_MODE_REAL_TIME, TRACE_LEVEL_VERBOSE, WNODE_FLAG_TRACED_GUID,
};

// The name of our session. Windows keeps sessions by name, so this must be unique to us.
const SESSION_NAME: &str = "IsletFps";

// The graphics event source of Direct3D 10/11/12 (DXGI). Its event number 42 = "Present started" = one picture handed to the screen.
const DXGI: GUID = GUID::from_u128(0xCA11C036_0102_4A2D_A6AD_F03CFED5D3C9);
// The graphics event source of Direct3D 9. Its event number 1 = "Present started".
const D3D9: GUID = GUID::from_u128(0x783ACA0A_790E_4D7F_8451_AA850511C6B9);

// Special target for the test: count every program (instead of one).
const ANY: u32 = u32::MAX;

// The program number we count pictures for (0 = nobody).
static TARGET: AtomicU32 = AtomicU32::new(0);
// How many pictures that program showed since the last take().
static COUNT: AtomicU32 = AtomicU32::new(0);
// Which start we are on. Every start() / stop() adds one, so an old session thread can see it was replaced and leave.
static GENERATION: AtomicU32 = AtomicU32::new(0);
// Only for the test: pictures per program when TARGET is ANY.
static PER_PROGRAM: Mutex<Option<std::collections::HashMap<u32, u32>>> = Mutex::new(None);

// Windows calls this for EVERY event of our session, on the thread that waits in ProcessTrace. Keep it tiny and fast.
unsafe extern "system" fn on_event(record: *mut EVENT_RECORD) {
    // Look at the event's header (who sent it, what it is).
    let header = unsafe { &(*record).EventHeader };
    // Is it a "picture presented" event of DXGI or D3D9?
    let is_present = (header.ProviderId == DXGI && header.EventDescriptor.Id == 42) || (header.ProviderId == D3D9 && header.EventDescriptor.Id == 1);
    // Something else: ignore it.
    if !is_present {
        return;
    }
    // The program that showed the picture.
    let from = header.ProcessId;
    // Which program do we count for?
    let target = TARGET.load(Ordering::Relaxed);
    // Test mode: count per program.
    if target == ANY {
        if let Ok(mut table) = PER_PROGRAM.lock() {
            *table.get_or_insert_with(Default::default).entry(from).or_insert(0) += 1;
        }
    // Normal mode: count only the game's own pictures.
    } else if from == target {
        COUNT.fetch_add(1, Ordering::Relaxed);
    }
}

// The session's settings box: Windows wants the box followed by room for the session's name, all in one piece of memory.
fn properties() -> Vec<u64> {
    // Size of the box + room for the name (64 bytes = 32 letters of 2 bytes).
    let total = std::mem::size_of::<EVENT_TRACE_PROPERTIES>() + 64;
    // The memory, all zero. It is made of u64 numbers so it starts at a position the box may need (8 bytes aligned).
    let mut memory = vec![0u64; total.div_ceil(8)];
    // The same memory seen as the settings box.
    let box_ = memory.as_mut_ptr() as *mut EVENT_TRACE_PROPERTIES;
    // Filling it in is talking to Windows' memory layout: "unsafe".
    unsafe {
        // How big the whole thing is.
        (*box_).Wnode.BufferSize = (memory.len() * 8) as u32;
        // "This describes a trace session".
        (*box_).Wnode.Flags = WNODE_FLAG_TRACED_GUID;
        // Time stamps in the fast "performance counter" clock.
        (*box_).Wnode.ClientContext = 1;
        // A live session: events go straight to a program (us) and are never written to a file.
        (*box_).LogFileMode = EVENT_TRACE_REAL_TIME_MODE;
        // Each memory buffer is 64 KB; Windows uses a few of them.
        (*box_).BufferSize = 64;
        // The session's name goes right after the box.
        (*box_).LoggerNameOffset = std::mem::size_of::<EVENT_TRACE_PROPERTIES>() as u32;
    }
    // Hand the memory back.
    memory
}

// Our session's name as the wide text Windows wants (ends with a zero).
fn session_name() -> Vec<u16> {
    // Letters, then the closing zero.
    SESSION_NAME.encode_utf16().chain(std::iter::once(0)).collect()
}

// Stop our session if it exists (nothing happens if it does not). Used on stop and to clean up one left behind by a crash.
fn stop_session() {
    // The name and a fresh settings box.
    let name = session_name();
    let mut memory = properties();
    // Talking to Windows: "unsafe". Handle 0 + the name = "the session with this name". We ignore the answer: "not found" is fine.
    unsafe {
        let _ = ControlTraceW(CONTROLTRACE_HANDLE { Value: 0 }, PCWSTR(name.as_ptr()), memory.as_mut_ptr() as *mut EVENT_TRACE_PROPERTIES, EVENT_TRACE_CONTROL_STOP);
    }
}

// The body of the session thread: start the session, listen until it is stopped, clean up.
fn run(generation: u32) {
    // The name and the settings box.
    let name = session_name();
    let mut memory = properties();
    // The box for the session's handle.
    let mut session = CONTROLTRACE_HANDLE::default();
    // Talking to Windows: "unsafe".
    unsafe {
        // Start the session.
        let mut result = StartTraceW(&mut session, PCWSTR(name.as_ptr()), memory.as_mut_ptr() as *mut EVENT_TRACE_PROPERTIES);
        // "Already exists" (183) = an old session of ours survived a crash: stop it and try once more.
        if result.0 == 183 {
            stop_session();
            memory = properties();
            result = StartTraceW(&mut session, PCWSTR(name.as_ptr()), memory.as_mut_ptr() as *mut EVENT_TRACE_PROPERTIES);
        }
        // Still no (for example no right to listen): give up quietly, there will be no FPS.
        if result.0 != 0 {
            eprintln!("fps: Windows refused the ETW session (code {})", result.0);
            return;
        }
        // Ask for the "picture presented" events: DXGI first, then D3D9. Keyword 0 = every kind of event of that source (we filter by number ourselves).
        let _ = EnableTraceEx2(session, &DXGI, EVENT_CONTROL_CODE_ENABLE_PROVIDER.0, TRACE_LEVEL_VERBOSE as u8, 0, 0, 0, None);
        let _ = EnableTraceEx2(session, &D3D9, EVENT_CONTROL_CODE_ENABLE_PROVIDER.0, TRACE_LEVEL_VERBOSE as u8, 0, 0, 0, None);
        // The "listen to this session" request: live, event by event, to our function on_event.
        let mut log: EVENT_TRACE_LOGFILEW = std::mem::zeroed();
        // Which session to listen to (by name; Windows wants a changeable pointer here).
        log.LoggerName = PWSTR(name.as_ptr() as *mut u16);
        // Live mode + "give me each event as a record".
        log.Anonymous1.ProcessTraceMode = PROCESS_TRACE_MODE_REAL_TIME | PROCESS_TRACE_MODE_EVENT_RECORD;
        // Our function for every event.
        log.Anonymous2.EventRecordCallback = Some(on_event);
        // Open the listening end.
        let trace: PROCESSTRACE_HANDLE = OpenTraceW(&mut log);
        // "Invalid" is the biggest possible number: then listening is not possible.
        if trace.Value == u64::MAX {
            eprintln!("fps: could not open the ETW session for listening");
            stop_session();
            return;
        }
        // If a newer start() or a stop() happened while we were setting up, we are not wanted any more.
        if GENERATION.load(Ordering::SeqCst) != generation {
            let _ = CloseTrace(trace);
            stop_session();
            return;
        }
        // Listen. This line only returns when the session is stopped (by stop() or stop_session()).
        let _ = ProcessTrace(&[trace], None, None);
        // Close the listening end and make sure the session is gone.
        let _ = CloseTrace(trace);
    }
    // The session must never be left running when nobody listens.
    stop_session();
}

// Start counting pictures for the program with this number. Starts a thread and returns at once.
pub fn start(pid: u32) {
    // A new generation: any older session thread knows it is outdated.
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    // Count from zero for this program.
    COUNT.store(0, Ordering::SeqCst);
    TARGET.store(pid, Ordering::SeqCst);
    // Make sure an older session is gone before ours starts.
    stop_session();
    // The listening thread.
    std::thread::spawn(move || run(generation));
}

// Stop counting and close the session.
pub fn stop() {
    // Outdate any running or starting session thread.
    GENERATION.fetch_add(1, Ordering::SeqCst);
    // Nobody to count for.
    TARGET.store(0, Ordering::SeqCst);
    // Stopping the session makes the listening thread's ProcessTrace return, and that thread ends.
    stop_session();
}

// How many pictures were shown since the last call (and start again from zero).
pub fn take() -> u32 {
    COUNT.swap(0, Ordering::SeqCst)
}

// Tests.
#[cfg(test)]
mod tests {
    // Everything above.
    use super::*;

    // On this PC only (run it by hand): count pictures of EVERY program for 4 seconds and print the busiest ones.
    // Windows itself (dwm.exe) and the browser show pictures all the time, so numbers must appear if the session works.
    #[test]
    #[ignore]
    fn real_fps_all_programs() {
        // Count for every program.
        start(ANY);
        // Listen for 4 seconds.
        std::thread::sleep(std::time::Duration::from_secs(4));
        // Take the table and stop.
        let table = PER_PROGRAM.lock().unwrap().take().unwrap_or_default();
        stop();
        // Sort by count, biggest first.
        let mut rows: Vec<(u32, u32)> = table.into_iter().collect();
        rows.sort_by(|a, b| b.1.cmp(&a.1));
        // Print the top five as "program number: pictures per second".
        for (pid, count) in rows.iter().take(5) {
            println!("pid {pid}: {:.1} fps", *count as f64 / 4.0);
        }
        // Something must have been counted.
        assert!(!rows.is_empty(), "no present events seen: the session or the providers do not work");
    }
}
