// GAME STATS: the numbers on the game pill: CPU %, RAM %, GPU %, GPU temperature (and FPS, added in step I5).
// It works ONLY while a game is running AND in front (gamemode.rs tells us with set_active). Then, once a second, we read the
// numbers straight from Windows (no program is started, nothing is spawned) and send the page the message "game-stats".
// When the game goes behind or closes, the thread goes back to sleep and everything it opened is closed again.
//   * CPU:  GetSystemTimes (how long the processors were idle / busy since the last look).
//   * RAM:  GlobalMemoryStatusEx (how full the memory is, in percent).
//   * GPU %: a Windows "performance counter" (PDH) called GPU Engine, 3D part: the same numbers Task Manager shows.
//   * GPU temperature: NVML, a small library (nvml.dll) that comes with the NVIDIA driver. No NVIDIA card = no temperature.

// AtomicU32 = a whole number several threads can read and write safely. Ordering = how strictly they must agree (SeqCst = strictest).
use std::sync::atomic::{AtomicU32, Ordering};
// Mutex = a lock; Condvar = "wake me up when something changes"; OnceLock = a box filled once, readable anywhere.
use std::sync::{Condvar, Mutex, OnceLock};
// Duration = a length of time (the pause between two looks).
use std::time::Duration;
// AppHandle = a pointer to the running app; Emitter lets us send a message (an "event") to the pages.
use tauri::{AppHandle, Emitter};
// FILETIME = Windows' time-spent number (used by GetSystemTimes).
use windows::Win32::Foundation::FILETIME;
// LoadLibraryW = open a library (nvml.dll); GetProcAddress = find one function inside it.
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
// The performance counter (PDH) pieces: open a query, add a counter, collect numbers, read a list of numbers, close.
use windows::Win32::System::Performance::{PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData, PdhGetFormattedCounterArrayW, PdhOpenQueryW, PDH_FMT_COUNTERVALUE_ITEM_W, PDH_FMT_DOUBLE, PDH_HCOUNTER, PDH_HQUERY};
// GlobalMemoryStatusEx + MEMORYSTATUSEX: how full the memory is.
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
// GetSystemTimes: how long the processors were idle / busy.
use windows::Win32::System::Threading::GetSystemTimes;
// s! and w! make the text Windows functions want (w! = wide text, s! = plain text); PCWSTR = a pointer to wide text.
use windows::core::{s, w, PCWSTR};

// PDH answers this when the number list did not fit in the buffer we gave ("more data"): then we ask again with a bigger one.
const PDH_MORE_DATA: u32 = 0x800007D2;

// The program number of the running game (gamefps.rs counts that program's pictures). Set by set_active.
static PID: AtomicU32 = AtomicU32::new(0);

// The app pointer, filled once in start(). The thread uses it to send messages.
static APP: OnceLock<AppHandle> = OnceLock::new();

// "Should we be measuring now?" (true while a game is running and in front) + the bell that wakes the thread when it changes.
static WANT: (Mutex<bool>, Condvar) = (Mutex::new(false), Condvar::new());

// What we send to the page. "Serialize" turns it into JSON; camelCase makes "gpu_temp" arrive as "gpuTemp".
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameStats {
    // Processor use in percent (0 to 100).
    pub cpu: u32,
    // Memory use in percent (0 to 100).
    pub ram: u32,
    // Graphics card use in percent (None = Windows could not tell us).
    pub gpu: Option<u32>,
    // Graphics card temperature in degrees Celsius (None = no NVIDIA card / driver library).
    pub gpu_temp: Option<u32>,
    // Frames per second of the game (None = not known).
    pub fps: Option<u32>,
    // When it was measured, in milliseconds since 1970.
    pub at: u64,
}

// The current time in milliseconds since 1970 (0 if the clock is somehow before 1970).
fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|time| time.as_millis() as u64).unwrap_or(0)
}

// Turn Windows' two-part time number into one big number.
fn whole(time: FILETIME) -> u64 {
    // The high half moves 32 places to the left, the low half goes next to it.
    ((time.dwHighDateTime as u64) << 32) | time.dwLowDateTime as u64
}

// CPU percent between two looks. Each look is (idle, kernel, user) time; "kernel" already contains the idle time.
fn cpu_percent(before: (u64, u64, u64), after: (u64, u64, u64)) -> u32 {
    // How much of each kind of time passed between the two looks (saturating_sub = never below zero).
    let idle = after.0.saturating_sub(before.0);
    let kernel = after.1.saturating_sub(before.1);
    let user = after.2.saturating_sub(before.2);
    // All the time that passed on all processors.
    let total = kernel + user;
    // Nothing passed (two looks at the same moment): say 0.
    if total == 0 {
        return 0;
    }
    // The busy part = all time minus the idle time, as a percent of all time.
    (total.saturating_sub(idle) * 100 / total).min(100) as u32
}

// Read the processor times from Windows now: (idle, kernel, user).
fn read_times() -> Option<(u64, u64, u64)> {
    // Three empty boxes for Windows to fill.
    let (mut idle, mut kernel, mut user) = (FILETIME::default(), FILETIME::default(), FILETIME::default());
    // Talking to Windows, which Rust cannot check: "unsafe". If it fails we have no numbers.
    unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)).ok()? };
    // Join each pair of halves into one number.
    Some((whole(idle), whole(kernel), whole(user)))
}

// Memory use in percent, from Windows now.
fn read_ram() -> u32 {
    // The box Windows fills; it must say how big it is first.
    let mut status = MEMORYSTATUSEX { dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    // Ask Windows; "dwMemoryLoad" is the percent of memory in use. If it fails, say 0.
    if unsafe { GlobalMemoryStatusEx(&mut status) }.is_ok() { status.dwMemoryLoad } else { 0 }
}

// The part of a GPU counter name that says WHICH engine it is, without the program number.
// A name looks like "pid_1234_luid_0x00000000_0x0000F1A2_phys_0_eng_0_engtype_3D": the same engine appears once per program using it.
fn engine_key(name: &str) -> &str {
    // Everything from "_luid_" on identifies the card + engine. If the name has no such part, use the whole name.
    match name.find("_luid_") {
        Some(at) => &name[at..],
        None => name,
    }
}

// GPU percent from a list of (counter name, value): add up the programs per engine, take the busiest engine (like Task Manager).
fn busiest_engine(items: &[(String, f64)]) -> u32 {
    // A table: engine -> total use of all programs on it.
    let mut per_engine: std::collections::HashMap<&str, f64> = std::collections::HashMap::new();
    // Add every program's number to its engine.
    for (name, value) in items {
        *per_engine.entry(engine_key(name)).or_insert(0.0) += value;
    }
    // The biggest total, kept between 0 and 100, rounded to a whole number.
    per_engine.values().cloned().fold(0.0, f64::max).clamp(0.0, 100.0).round() as u32
}

// The GPU-use counter, open for the time the game is in front.
struct GpuCounter {
    // The PDH query (a "basket" of counters); numbers are 0 until it has been collected twice.
    query: PDH_HQUERY,
    // Our one counter inside it: GPU Engine, 3D part, utilization percentage, for every program ("*").
    counter: PDH_HCOUNTER,
}

impl GpuCounter {
    // Open the query and add the counter. None if Windows has no such counter (very old Windows or a broken counter set).
    fn open() -> Option<GpuCounter> {
        // Talking to Windows: "unsafe".
        unsafe {
            // A box for the query's number.
            let mut query = PDH_HQUERY::default();
            // Open a query on this PC (null = the live counters). 0 means "success" for every PDH function.
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut query) != 0 {
                return None;
            }
            // A box for the counter's number.
            let mut counter = PDH_HCOUNTER::default();
            // Add the counter: "*engtype_3D" = every 3D engine of every program. The "English" version always understands this path, whatever the Windows language.
            if PdhAddEnglishCounterW(query, w!("\\GPU Engine(*engtype_3D)\\Utilization Percentage"), 0, &mut counter) != 0 {
                // It does not exist: close the query again and give up.
                PdhCloseQuery(query);
                return None;
            }
            // Take a first reading now: the real numbers need two readings to compare.
            PdhCollectQueryData(query);
            // Done: keep both numbers.
            Some(GpuCounter { query, counter })
        }
    }

    // Take a new reading and return the GPU percent (None = no valid number).
    fn read(&self) -> Option<u32> {
        // Talking to Windows: "unsafe".
        unsafe {
            // Collect new numbers for the whole query. If that fails, we have nothing.
            if PdhCollectQueryData(self.query) != 0 {
                return None;
            }
            // How many bytes (size) and how many numbers (count) the answer needs; first we only ask.
            let (mut size, mut count) = (0u32, 0u32);
            // Ask with no buffer: Windows answers "more data" and tells us the size.
            if PdhGetFormattedCounterArrayW(self.counter, PDH_FMT_DOUBLE, &mut size, &mut count, None) != PDH_MORE_DATA {
                return None;
            }
            // A buffer of that size. It is made of u64 numbers so it starts at a position the data may need (8 bytes aligned).
            let mut buffer = vec![0u64; (size as usize).div_ceil(8)];
            // The same buffer seen as a list of counter values.
            let items = buffer.as_mut_ptr() as *mut PDH_FMT_COUNTERVALUE_ITEM_W;
            // Ask again, now with room for the answer. Anything but success = no numbers.
            if PdhGetFormattedCounterArrayW(self.counter, PDH_FMT_DOUBLE, &mut size, &mut count, Some(items)) != 0 {
                return None;
            }
            // Collect (counter name, value) of every valid entry.
            let mut list: Vec<(String, f64)> = Vec::new();
            // Look at each entry. "read_unaligned" copies it out safely whatever its position is.
            for index in 0..count as usize {
                let item = std::ptr::read_unaligned(items.add(index));
                // Status 0 (valid) or 1 (new data) means the number can be trusted.
                if item.FmtValue.CStatus > 1 {
                    continue;
                }
                // The instance name (which program / engine), as text.
                let name = item.szName.to_string().unwrap_or_default();
                // The number itself (we asked for decimals).
                list.push((name, item.FmtValue.Anonymous.doubleValue));
            }
            // No entry at all = no 3D engine exists yet; show 0 instead of "unknown".
            Some(busiest_engine(&list))
        }
    }
}

impl Drop for GpuCounter {
    // When the counter goes out of use (the game went behind): close the query, so nothing stays open.
    fn drop(&mut self) {
        // Talking to Windows: "unsafe".
        unsafe { PdhCloseQuery(self.query) };
    }
}

// The NVIDIA library: its temperature function and the first graphics card.
struct Nvml {
    // The function "nvmlDeviceGetTemperature(card, sensor, &mut degrees)": 0 = success.
    get_temperature: unsafe extern "system" fn(*mut std::ffi::c_void, u32, *mut u32) -> i32,
    // The first graphics card, as the library gave it to us (a pointer it owns; we only hand it back).
    device: *mut std::ffi::c_void,
}

impl Nvml {
    // Load nvml.dll and find the first card. None if there is no NVIDIA driver / card.
    fn open() -> Option<Nvml> {
        // Talking to Windows: "unsafe".
        unsafe {
            // The library normally sits in Windows' system folder; older drivers put it next to the NVIDIA tools.
            let module = LoadLibraryW(w!("nvml.dll")).or_else(|_| LoadLibraryW(w!("C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvml.dll"))).ok()?;
            // The three functions we need, found by name. If one is missing, give up.
            let init = GetProcAddress(module, s!("nvmlInit_v2"))?;
            let by_index = GetProcAddress(module, s!("nvmlDeviceGetHandleByIndex_v2"))?;
            let temperature = GetProcAddress(module, s!("nvmlDeviceGetTemperature"))?;
            // Tell Windows what each function looks like (what goes in, what comes out) so we may call it.
            let init: unsafe extern "system" fn() -> i32 = std::mem::transmute(init);
            let by_index: unsafe extern "system" fn(u32, *mut *mut std::ffi::c_void) -> i32 = std::mem::transmute(by_index);
            let get_temperature: unsafe extern "system" fn(*mut std::ffi::c_void, u32, *mut u32) -> i32 = std::mem::transmute(temperature);
            // Start the library (0 = success).
            if init() != 0 {
                return None;
            }
            // An empty box for the card.
            let mut device = std::ptr::null_mut();
            // Get card number 0 (the first one).
            if by_index(0, &mut device) != 0 {
                return None;
            }
            // Done.
            Some(Nvml { get_temperature, device })
        }
    }

    // The card's temperature in degrees, or None if the library refuses.
    fn temperature(&self) -> Option<u32> {
        // A box for the answer.
        let mut degrees = 0u32;
        // Sensor 0 = the graphics chip itself. 0 = success.
        if unsafe { (self.get_temperature)(self.device, 0, &mut degrees) } == 0 { Some(degrees) } else { None }
    }
}

// Everything one measuring session holds (created when the game comes to the front, dropped when it goes behind).
struct Sampler {
    // The processor times at the last look (to compare with the next one).
    last_times: Option<(u64, u64, u64)>,
    // The GPU counter (None if Windows has none).
    gpu: Option<GpuCounter>,
    // The NVIDIA library (None if there is no NVIDIA card).
    nvml: Option<Nvml>,
    // When we last counted pictures (to turn "pictures since then" into pictures per second).
    last_fps_at: std::time::Instant,
}

impl Sampler {
    // Open everything and take the first look (the numbers need a second look to mean something).
    fn new() -> Sampler {
        Sampler { last_times: read_times(), gpu: GpuCounter::open(), nvml: Nvml::open(), last_fps_at: std::time::Instant::now() }
    }

    // Take one look and make the message.
    fn sample(&mut self) -> GameStats {
        // The processor times now.
        let times = read_times();
        // CPU percent from the last look to now (0 if either look failed).
        let cpu = match (self.last_times, times) {
            (Some(before), Some(after)) => cpu_percent(before, after),
            _ => 0,
        };
        // This look becomes the "last look" for the next time.
        self.last_times = times;
        // Pictures the game showed since the last look, and how many seconds that was.
        let frames = crate::gamefps::take();
        let seconds = self.last_fps_at.elapsed().as_secs_f64();
        self.last_fps_at = std::time::Instant::now();
        // Pictures per second, rounded (0 pictures = we do not know: no FPS support for this game, or no right to listen).
        let fps = if frames == 0 || seconds <= 0.0 { 0 } else { (frames as f64 / seconds).round() as u32 };
        // Put all numbers together.
        GameStats {
            cpu,
            ram: read_ram(),
            gpu: self.gpu.as_ref().and_then(|counter| counter.read()),
            gpu_temp: self.nvml.as_ref().and_then(|nvml| nvml.temperature()),
            fps: if fps == 0 { None } else { Some(fps) },
            at: now(),
        }
    }
}

// gamemode.rs calls this whenever the game state changes: true = a game is running and in front (measure), false = stop.
pub fn set_active(on: bool, pid: u32) {
    // Remember which program the game is (used when a session starts).
    PID.store(pid, Ordering::SeqCst);
    // Change the flag under its lock.
    *WANT.0.lock().unwrap() = on;
    // Ring the bell: the thread wakes up and looks at the flag.
    WANT.1.notify_all();
}

// Start the measuring thread. main.rs calls this once. The thread sleeps until a game is in front.
pub fn start(handle: AppHandle) {
    // Store the app pointer for the thread (ignore a second call).
    let _ = APP.set(handle);
    // A background thread, so the island never waits for it.
    std::thread::spawn(|| loop {
        // Sleep here until measuring is wanted. "wait" gives the lock back while sleeping and takes it again when woken.
        {
            let mut wanted = WANT.0.lock().unwrap();
            while !*wanted {
                wanted = WANT.1.wait(wanted).unwrap();
            }
        }
        // Start counting the game's pictures (a live ETW session, see gamefps.rs).
        crate::gamefps::start(PID.load(Ordering::SeqCst));
        // A fresh session: opens the counters and takes the first look.
        let mut sampler = Sampler::new();
        // Measure once a second until measuring is no longer wanted.
        loop {
            // Wait one second, but wake at once if set_active rings the bell.
            let wanted = WANT.0.lock().unwrap();
            let (wanted, _) = WANT.1.wait_timeout(wanted, Duration::from_secs(1)).unwrap();
            // The game went behind or closed: stop measuring (the sampler is dropped below, which closes the counters).
            if !*wanted {
                break;
            }
            // Let go of the lock before the slower work.
            drop(wanted);
            // Take a look.
            let stats = sampler.sample();
            // In the console while developing: what we measured.
            if cfg!(debug_assertions) {
                eprintln!("game stats: {stats:?}");
            }
            // Send "game-stats" to the pages.
            if let Some(handle) = APP.get() {
                let _ = handle.emit("game-stats", stats);
            }
        }
        // Measuring ended (game behind or closed): close the picture-counting session too. The sampler closes its own counters when it goes out of use at the end of this round.
        crate::gamefps::stop();
    });
}

// Tests.
#[cfg(test)]
mod tests {
    // Everything above.
    use super::*;

    // CPU percent: half busy, fully idle, fully busy, nothing passed.
    #[test]
    fn cpu_math() {
        // Between the looks: 100 idle, 200 kernel (includes the 100 idle), 0 user: 100 of 200 busy = 50 %.
        assert_eq!(cpu_percent((0, 0, 0), (100, 200, 0)), 50);
        // All idle: 0 %.
        assert_eq!(cpu_percent((0, 0, 0), (100, 100, 0)), 0);
        // No idle at all: 100 %.
        assert_eq!(cpu_percent((0, 0, 0), (0, 50, 50)), 100);
        // Nothing passed: 0 %, no division by zero.
        assert_eq!(cpu_percent((5, 5, 5), (5, 5, 5)), 0);
    }

    // GPU engines: programs on the same engine add up, the busiest engine wins, more than 100 is cut to 100.
    #[test]
    fn gpu_math() {
        // Two programs on engine 0 (30 + 20 = 50), one program on engine 1 (40): the answer is 50.
        let list = vec![
            ("pid_10_luid_0x0_0xA_phys_0_eng_0_engtype_3D".to_string(), 30.0),
            ("pid_11_luid_0x0_0xA_phys_0_eng_0_engtype_3D".to_string(), 20.0),
            ("pid_10_luid_0x0_0xA_phys_0_eng_1_engtype_3D".to_string(), 40.0),
        ];
        assert_eq!(busiest_engine(&list), 50);
        // Nothing listed: 0.
        assert_eq!(busiest_engine(&[]), 0);
        // Over 100 is cut.
        assert_eq!(busiest_engine(&[("pid_1_luid_0x0_0xA_phys_0_eng_0_engtype_3D".to_string(), 140.0)]), 100);
    }

    // The engine key drops the program number.
    #[test]
    fn engine_key_drops_pid() {
        assert_eq!(engine_key("pid_123_luid_0x0_0xA_phys_0_eng_2_engtype_3D"), "_luid_0x0_0xA_phys_0_eng_2_engtype_3D");
    }

    // On this PC only (run it by hand): take real readings for three seconds and print them.
    #[test]
    #[ignore]
    fn real_stats() {
        // Open everything and look three times, one second apart.
        let mut sampler = Sampler::new();
        for _ in 0..3 {
            std::thread::sleep(Duration::from_secs(1));
            println!("{:?}", sampler.sample());
        }
    }
}
