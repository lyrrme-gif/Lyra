// GAME SCAN: find the games installed on this PC, so game mode knows which programs are games.
// It only READS what the game stores already wrote on the disk. Nothing is started, changed or sent anywhere.
// Where it looks:
//   Steam            every library folder (libraryfolders.vdf) and its appmanifest_*.acf files
//   Epic Games       C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests\*.item
//   GOG Galaxy       registry HKLM\SOFTWARE\WOW6432Node\GOG.com\Games
//   Ubisoft Connect  registry HKLM\SOFTWARE\WOW6432Node\Ubisoft\Launcher\Installs
//   Riot / Xbox / EA / "Games" folders on every drive: each sub-folder is treated as one game folder
// For each game folder we pick the program that really runs: Unreal games use "<Name>-Win64-Shipping.exe",
// every other game the BIGGEST .exe that is not an installer, crash reporter, launcher helper and so on.
// Same sources and rules as Lyra's engine\features\games\game_scan.py, written new in Rust.
// Full-screen programs are NEVER counted as games (user's decision): only what this scan finds (or the user adds).

// Path = a file or folder location, PathBuf = one we own and can keep.
use std::path::{Path, PathBuf};

// Parts of a program file name (lower case) that mean "this is NOT the game itself".
const JUNK: &[&str] = &[
    // Uninstallers and installers.
    "unins", "uninstall", "setup", "install", "prereq",
    // Extra runtimes the games ship with (Visual C++, DirectX, .NET).
    "redist", "vcredist", "vc_redist", "dxsetup", "dotnet", "directx",
    // Programs that only run when a game crashes.
    "crashhandler", "crashreport", "crashpad", "crashsender", "unitycrash",
    // Small helpers next to the game: web views, updaters, launchers.
    "cefprocess", "helper", "updater", "launcher",
    // Anti-cheat programs (they run next to the game, they are not the game).
    "easyanticheat", "battleye", "beclient",
    // Benchmark tools, touch-up tools and overlay injectors some games ship.
    "benchmark", "touchup", "overlay",
];

// Steam "apps" that are tools, not games (lower case parts of their name).
const SKIP_APPS: &[&str] = &["steamworks common redistributables", "steam linux runtime", "proton", "wallpaper engine", "steamvr"];

// How many folder levels below a game folder we look for its program.
const MAX_DEPTH: usize = 3;

// At most this many files and folders are looked at per game folder, so a huge folder never makes the scan slow.
const MAX_ENTRIES: usize = 3000;

// One game found by the scan. "Serialize" lets us send it to the page as JSON: {"name": ..., "exe": ..., "source": ...}.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct Game {
    // The name to show (from the store, for example "Counter-Strike 2").
    pub name: String,
    // The game's main program file name in lower case (for example "cs2.exe"), shown in the settings list.
    pub exe: String,
    // EVERY program of this game that game mode should react to (the main one first). Some games ship two big programs
    // (Need for Speed Unbound: the game and a slightly bigger "Trial"), and we cannot know which one the user starts.
    pub exes: Vec<String>,
    // Which store found it ("Steam", "Epic", "GOG", "Ubisoft", "Riot", "Xbox", "EA", "Games folder").
    pub source: String,
}

// Every candidate program inside a folder, as (size in bytes, lower-case file name), looking up to MAX_DEPTH levels down.
fn candidate_exes(folder: &Path) -> Vec<(u64, String)> {
    // The programs we found so far.
    let mut found = Vec::new();
    // How many files and folders we looked at (to stop at MAX_ENTRIES).
    let mut seen = 0;
    // The folders still to look into, each with how deep it is (0 = the game folder itself).
    let mut stack = vec![(folder.to_path_buf(), 0usize)];
    // Take one folder at a time until none are left.
    while let Some((dir, depth)) = stack.pop() {
        // List the folder. If it cannot be read (no permission, gone), skip it.
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        // Look at every file or folder inside it. Broken entries are skipped by "flatten".
        for entry in entries.flatten() {
            // Count it.
            seen += 1;
            // Too many: stop and keep what we have.
            if seen > MAX_ENTRIES {
                return found;
            }
            // What kind of entry it is (folder, file, shortcut). Skip it if Windows cannot tell us.
            let Ok(kind) = entry.file_type() else { continue };
            // A folder: look into it later, but only if it is not too deep.
            if kind.is_dir() {
                // Not deeper than MAX_DEPTH levels.
                if depth < MAX_DEPTH {
                    // Remember it, one level deeper.
                    stack.push((entry.path(), depth + 1));
                }
                // Nothing more to do with a folder now.
                continue;
            }
            // The file name in lower case (so "Game.EXE" and "game.exe" are the same).
            let name = entry.file_name().to_string_lossy().to_lowercase();
            // Only programs (.exe) count, and none whose name contains a JUNK word.
            if name.ends_with(".exe") && !JUNK.iter().any(|junk| name.contains(junk)) {
                // Its size in bytes (0 if Windows cannot tell us).
                let size = entry.metadata().map(|meta| meta.len()).unwrap_or(0);
                // Keep it.
                found.push((size, name));
            }
        }
    }
    // All candidates found.
    found
}

// The game's programs in this folder (lower-case file names, main one first), or an empty list when there is none.
pub fn best_exes(folder: &Path) -> Vec<String> {
    // Every candidate program in the folder.
    let mut exes = candidate_exes(folder);
    // An Unreal game: the program that really runs ends with "-shipping.exe". If there are several, take the biggest.
    let shipping = exes.iter().filter(|(_, name)| name.ends_with("-shipping.exe")).max();
    // Found one: that is the game, and nothing else.
    if let Some((_, name)) = shipping {
        return vec![name.clone()];
    }
    // Biggest first (the real game is almost always the biggest .exe).
    exes.sort_by(|a, b| b.cmp(a));
    // The size of the biggest one (0 when there are none).
    let biggest = exes.first().map(|(size, _)| *size).unwrap_or(0);
    // Keep every program at least half as big as the biggest: those are game programs, small helpers fall away.
    exes.into_iter().filter(|(size, _)| *size * 2 >= biggest).map(|(_, name)| name).collect()
}

// Turn a list of programs into a Game (None when the list is empty). The first program is the main one.
fn game(name: String, exes: Vec<String>, source: &str) -> Option<Game> {
    // No program = no game.
    let exe = exes.first()?.clone();
    // Build it.
    Some(Game { name, exe, exes, source: source.into() })
}

// All quoted words of a Steam text file, in order. Steam's files look like:  "name"  "Counter-Strike 2"
// Splitting the text at every quote mark puts the quoted words at the odd positions (1, 3, 5 ...).
fn quoted(text: &str) -> Vec<String> {
    // Split at the quote marks, keep every second piece (the ones that were inside quotes).
    text.split('"').skip(1).step_by(2).map(|word| word.to_string()).collect()
}

// The value written right after the word `key` in a Steam text file ("name" -> "Counter-Strike 2"), or "" if missing.
fn steam_value(text: &str, key: &str) -> String {
    // All quoted words in order.
    let words = quoted(text);
    // Find the key (upper or lower case does not matter); the value is the very next word.
    words.iter().position(|word| word.eq_ignore_ascii_case(key)).and_then(|at| words.get(at + 1)).cloned().unwrap_or_default()
}

// Every Steam library: <steam>\steamapps plus each extra library listed in libraryfolders.vdf (games on other drives).
pub fn steam_libraries(steam_dir: &Path) -> Vec<PathBuf> {
    // The main library is always inside the Steam folder.
    let mut libs = vec![steam_dir.join("steamapps")];
    // Read the list of extra libraries (if the file exists).
    if let Ok(text) = std::fs::read_to_string(steam_dir.join("steamapps").join("libraryfolders.vdf")) {
        // All quoted words in order.
        let words = quoted(&text);
        // Every "path" word is followed by a library folder.
        for pair in words.windows(2) {
            // pair[0] is the word, pair[1] the word after it.
            if pair[0].eq_ignore_ascii_case("path") {
                // Steam writes "\\" for one backslash: turn it back into one, then add "steamapps".
                libs.push(PathBuf::from(pair[1].replace("\\\\", "\\")).join("steamapps"));
            }
        }
    }
    // The final list without doubles and without folders that do not exist.
    let mut out: Vec<PathBuf> = Vec::new();
    // Look at each library once.
    for lib in libs {
        // Keep it only if it is new and really there.
        if !out.contains(&lib) && lib.is_dir() {
            out.push(lib);
        }
    }
    // The libraries.
    out
}

// The games of every Steam library.
pub fn scan_steam(steam_dir: &Path) -> Vec<Game> {
    // The games found.
    let mut games = Vec::new();
    // Each library folder.
    for lib in steam_libraries(steam_dir) {
        // List the library. Skip it if it cannot be read.
        let Ok(entries) = std::fs::read_dir(&lib) else { continue };
        // Each file inside it.
        for entry in entries.flatten() {
            // The file name.
            let file = entry.file_name().to_string_lossy().to_lowercase();
            // Only the app files ("appmanifest_730.acf"); each one describes one installed app.
            if !(file.starts_with("appmanifest_") && file.ends_with(".acf")) {
                continue;
            }
            // Read it. Skip it if it cannot be read.
            let Ok(text) = std::fs::read_to_string(entry.path()) else { continue };
            // The app's name and the folder (inside steamapps\common) it is installed in.
            let (name, folder) = (steam_value(&text, "name"), steam_value(&text, "installdir"));
            // Skip apps without a name or folder, and Steam's own tools (SKIP_APPS).
            if name.is_empty() || folder.is_empty() || SKIP_APPS.iter().any(|skip| name.to_lowercase().contains(skip)) {
                continue;
            }
            // Find the game's programs in its folder; keep the game if there is one.
            games.extend(game(name, best_exes(&lib.join("common").join(&folder)), "Steam"));
        }
    }
    // The Steam games.
    games
}

// The games installed by the Epic Games launcher (one small JSON file per game in its Manifests folder).
pub fn scan_epic(manifest_dir: &Path) -> Vec<Game> {
    // The games found.
    let mut games = Vec::new();
    // List the Manifests folder. No folder = no Epic games.
    let Ok(entries) = std::fs::read_dir(manifest_dir) else { return games };
    // Each file inside it.
    for entry in entries.flatten() {
        // Only the ".item" files describe games.
        if !entry.file_name().to_string_lossy().to_lowercase().ends_with(".item") {
            continue;
        }
        // Read the file and understand it as JSON. Skip it if either fails.
        let Ok(text) = std::fs::read_to_string(entry.path()) else { continue };
        let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else { continue };
        // The game's folder and its display name ("" when missing).
        let folder = json["InstallLocation"].as_str().unwrap_or_default();
        let name = json["DisplayName"].as_str().unwrap_or_default();
        // Skip it without a name or without a folder that exists.
        if name.is_empty() || folder.is_empty() || !Path::new(folder).is_dir() {
            continue;
        }
        // Find the game's programs in its folder; keep the game if there is one.
        games.extend(game(name.to_string(), best_exes(Path::new(folder)), "Epic"));
    }
    // The Epic games.
    games
}

// Every sub-folder of each root is one game folder (C:\Games\X, C:\XboxGames\X, C:\Riot Games\X ...).
pub fn scan_folders(roots: &[PathBuf], source: &str) -> Vec<Game> {
    // The games found.
    let mut games = Vec::new();
    // Each root folder.
    for root in roots {
        // List it. Skip it if it does not exist.
        let Ok(entries) = std::fs::read_dir(root) else { continue };
        // Each entry inside it.
        for entry in entries.flatten() {
            // Only folders are games.
            if !entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
                continue;
            }
            // Find the programs in that folder; the folder's name is the game's name.
            games.extend(game(entry.file_name().to_string_lossy().to_string(), best_exes(&entry.path()), source));
        }
    }
    // The games found in these folders.
    games
}

// GOG Galaxy and Ubisoft Connect write their games' folders into the registry.
fn scan_registry() -> Vec<Game> {
    // RegKey = one registry key; HKEY_LOCAL_MACHINE = the part shared by every user of the PC.
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    // The games found.
    let mut games = Vec::new();
    // The top of the machine-wide registry.
    let machine = RegKey::predef(HKEY_LOCAL_MACHINE);
    // GOG: one sub-key per game, with the values gameName, path and exe.
    if let Ok(gog) = machine.open_subkey(r"SOFTWARE\WOW6432Node\GOG.com\Games") {
        // Each game's sub-key (broken ones skipped).
        for sub in gog.enum_keys().flatten() {
            // Open it. Skip it if it cannot be opened.
            let Ok(key) = gog.open_subkey(&sub) else { continue };
            // The game's folder ("" when missing).
            let folder: String = key.get_value("path").unwrap_or_default();
            // Skip games whose folder is gone.
            if folder.is_empty() || !Path::new(&folder).is_dir() {
                continue;
            }
            // GOG often names the program itself: take only its file name, in lower case.
            let named: String = key.get_value("exe").unwrap_or_default();
            let named = Path::new(&named).file_name().map(|file| file.to_string_lossy().to_lowercase()).unwrap_or_default();
            // Use GOG's program if it is a real game program, otherwise look for the best ones in the folder.
            let exes = if named.ends_with(".exe") && !JUNK.iter().any(|junk| named.contains(junk)) { vec![named] } else { best_exes(Path::new(&folder)) };
            // The game's name: GOG's own, or the folder's name.
            let name: String = key.get_value("gameName").unwrap_or_else(|_| Path::new(&folder).file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default());
            // Keep the game if a program was found.
            games.extend(game(name, exes, "GOG"));
        }
    }
    // Ubisoft: one sub-key per game, with the value InstallDir.
    if let Ok(ubi) = machine.open_subkey(r"SOFTWARE\WOW6432Node\Ubisoft\Launcher\Installs") {
        // Each game's sub-key.
        for sub in ubi.enum_keys().flatten() {
            // Open it and read its folder; skip it if either fails.
            let Ok(key) = ubi.open_subkey(&sub) else { continue };
            let Ok(folder) = key.get_value::<String, _>("InstallDir") else { continue };
            // The folder as a path (Ubisoft writes forward slashes; Windows accepts both).
            let folder = PathBuf::from(folder);
            // The folder's last part is the game's name, or "Ubisoft game" when there is none.
            let name = folder.components().filter(|part| !part.as_os_str().is_empty()).last().map(|part| part.as_os_str().to_string_lossy().to_string()).unwrap_or_else(|| "Ubisoft game".into());
            // Find the programs; keep the game if there is one.
            games.extend(game(name, best_exes(&folder), "Ubisoft"));
        }
    }
    // The registry games.
    games
}

// Where Steam is installed: the registry first (HKCU\Software\Valve\Steam SteamPath), then the usual folders.
fn steam_dir() -> Option<PathBuf> {
    // RegKey = one registry key; HKEY_CURRENT_USER = this user's part.
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    // Steam writes its own folder here when it is installed.
    if let Ok(key) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam") {
        // The folder (Steam writes forward slashes; Windows accepts both).
        if let Ok(path) = key.get_value::<String, _>("SteamPath") {
            // Use it if it really exists.
            let path = PathBuf::from(path);
            if path.is_dir() {
                return Some(path);
            }
        }
    }
    // Not in the registry: try the two usual install folders.
    [r"C:\Program Files (x86)\Steam", r"C:\Program Files\Steam"].iter().map(PathBuf::from).find(|path| path.is_dir())
}

// One entry per program (the first store that found it wins), sorted by game name.
pub fn dedupe(games: Vec<Game>) -> Vec<Game> {
    // The programs we already kept.
    let mut seen = std::collections::HashSet::new();
    // Keep only games whose program is new ("insert" answers false when it was already there).
    let mut out: Vec<Game> = games.into_iter().filter(|game| seen.insert(game.exe.clone())).collect();
    // Sort by name (upper / lower case ignored), then by program.
    out.sort_by(|a, b| (a.name.to_lowercase(), &a.exe).cmp(&(b.name.to_lowercase(), &b.exe)));
    // The clean list.
    out
}

// Scan the whole PC: every store and every drive's game folders. Takes a few seconds at most.
pub fn scan() -> Vec<Game> {
    // All games found, doubles included (removed at the end).
    let mut games = Vec::new();
    // Steam, if it is installed.
    if let Some(steam) = steam_dir() {
        games.extend(scan_steam(&steam));
    }
    // Epic: its Manifests folder inside ProgramData (C:\ProgramData unless Windows says otherwise).
    let program_data = std::env::var("ProgramData").unwrap_or_else(|_| r"C:\ProgramData".into());
    games.extend(scan_epic(&Path::new(&program_data).join(r"Epic\EpicGamesLauncher\Data\Manifests")));
    // GOG and Ubisoft from the registry.
    games.extend(scan_registry());
    // The drives C: to L: that exist.
    for letter in 'C'..='L' {
        // The drive's top folder, for example "D:\".
        let drive = PathBuf::from(format!("{letter}:\\"));
        // Skip drive letters that are not there.
        if !drive.is_dir() {
            continue;
        }
        // Riot games (Valorant, League of Legends).
        games.extend(scan_folders(&[drive.join("Riot Games")], "Riot"));
        // Games from the Xbox app.
        games.extend(scan_folders(&[drive.join("XboxGames")], "Xbox"));
        // EA app and old Origin games.
        games.extend(scan_folders(&[drive.join(r"Program Files\EA Games"), drive.join(r"Program Files (x86)\Origin Games")], "EA"));
        // A plain "Games" folder many people make themselves.
        games.extend(scan_folders(&[drive.join("Games")], "Games folder"));
    }
    // Without doubles, sorted by name.
    dedupe(games)
}

// The command the settings page calls ("Scan for games" button, and once by itself on the first start).
// "async" makes Tauri run it on a worker thread, so the windows never freeze while the disk is read.
#[tauri::command]
pub async fn scan_games() -> Vec<Game> {
    // Scan and hand the list to the page.
    scan()
}

// Tests: they build a pretend game library in a temporary folder, so they never depend on what is installed.
#[cfg(test)]
mod tests {
    // Everything from the file above.
    use super::*;

    // A fresh empty folder for one test (its own name, so tests never share files).
    fn temp(name: &str) -> PathBuf {
        // Inside Windows' temp folder.
        let dir = std::env::temp_dir().join(format!("islet-gamescan-{name}"));
        // Remove what an earlier run left, then create it again.
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        // The folder.
        dir
    }

    // Write a file of `size` bytes (folders created as needed).
    fn file(path: &Path, size: usize) {
        // Make the folders above it.
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        // Fill it with zeros.
        std::fs::write(path, vec![0u8; size]).unwrap();
    }

    // The biggest program wins, and junk programs are never picked even when bigger.
    #[test]
    fn picks_biggest_real_exe() {
        let dir = temp("biggest");
        file(&dir.join("Game.exe"), 500);
        file(&dir.join("bin").join("tool.exe"), 100);
        file(&dir.join("UnityCrashHandler64.exe"), 900);
        file(&dir.join("unins000.exe"), 900);
        assert_eq!(best_exes(&dir), vec!["game.exe".to_string()]);
    }

    // Two big programs (like Need for Speed Unbound and its Trial): both are kept, biggest first; the small one is not.
    #[test]
    fn keeps_every_big_exe() {
        let dir = temp("twobig");
        file(&dir.join("NeedForSpeedUnbound.exe"), 460);
        file(&dir.join("NeedForSpeedUnboundTrial.exe"), 520);
        file(&dir.join("__overlay").join("overlayinjector.exe"), 900);
        file(&dir.join("small.exe"), 100);
        assert_eq!(best_exes(&dir), vec!["needforspeedunboundtrial.exe".to_string(), "needforspeedunbound.exe".to_string()]);
    }

    // An Unreal game: the -Shipping.exe deep inside wins over a bigger exe at the top.
    #[test]
    fn unreal_shipping_wins() {
        let dir = temp("unreal");
        file(&dir.join("MyGame.exe"), 900);
        file(&dir.join("MyGame").join("Binaries").join("Win64").join("MyGame-Win64-Shipping.exe"), 100);
        assert_eq!(best_exes(&dir), vec!["mygame-win64-shipping.exe".to_string()]);
    }

    // A pretend Steam folder with one game, one Steam tool, and an extra library on "another drive".
    #[test]
    fn steam_library_and_manifests() {
        let steam = temp("steam");
        let extra = temp("steam-extra");
        // libraryfolders.vdf lists the extra library, written with doubled backslashes like Steam does.
        let vdf = format!("\"libraryfolders\"\n{{\n\t\"1\"\n\t{{\n\t\t\"path\"\t\t\"{}\"\n\t}}\n}}", extra.display().to_string().replace('\\', "\\\\"));
        file(&steam.join("steamapps").join("libraryfolders.vdf"), 0);
        std::fs::write(steam.join("steamapps").join("libraryfolders.vdf"), vdf).unwrap();
        // A game in the main library.
        std::fs::write(steam.join("steamapps").join("appmanifest_730.acf"), "\"AppState\"\n{\n\t\"name\"\t\t\"Counter-Strike 2\"\n\t\"installdir\"\t\t\"CS2\"\n}").unwrap();
        file(&steam.join("steamapps").join("common").join("CS2").join("game").join("bin").join("cs2.exe"), 300);
        // A Steam tool in the main library: must be skipped.
        std::fs::write(steam.join("steamapps").join("appmanifest_228980.acf"), "\"AppState\"\n{\n\t\"name\"\t\t\"Steamworks Common Redistributables\"\n\t\"installdir\"\t\t\"Redist\"\n}").unwrap();
        file(&steam.join("steamapps").join("common").join("Redist").join("thing.exe"), 300);
        // A game in the extra library.
        file(&extra.join("steamapps").join("appmanifest_1.acf"), 0);
        std::fs::write(extra.join("steamapps").join("appmanifest_1.acf"), "\"AppState\"\n{\n\t\"name\"\t\t\"Hollow Knight\"\n\t\"installdir\"\t\t\"Hollow Knight\"\n}").unwrap();
        file(&extra.join("steamapps").join("common").join("Hollow Knight").join("hollow_knight.exe"), 300);
        // Both libraries are found, and the two games (not the tool) come out.
        assert_eq!(steam_libraries(&steam).len(), 2);
        let games = dedupe(scan_steam(&steam));
        let names: Vec<_> = games.iter().map(|g| (g.name.as_str(), g.exe.as_str())).collect();
        assert_eq!(names, vec![("Counter-Strike 2", "cs2.exe"), ("Hollow Knight", "hollow_knight.exe")]);
    }

    // An Epic manifest pointing at a real folder is found; one pointing at a missing folder is skipped.
    #[test]
    fn epic_manifests() {
        let manifests = temp("epic");
        let game_dir = temp("epic-game");
        file(&game_dir.join("FortniteGame").join("Binaries").join("Win64").join("FortniteClient-Win64-Shipping.exe"), 200);
        let good = serde_json::json!({ "DisplayName": "Fortnite", "InstallLocation": game_dir.display().to_string() });
        let bad = serde_json::json!({ "DisplayName": "Gone", "InstallLocation": "Z:\\nope" });
        std::fs::write(manifests.join("a.item"), good.to_string()).unwrap();
        std::fs::write(manifests.join("b.item"), bad.to_string()).unwrap();
        assert_eq!(scan_epic(&manifests), vec![Game { name: "Fortnite".into(), exe: "fortniteclient-win64-shipping.exe".into(), exes: vec!["fortniteclient-win64-shipping.exe".into()], source: "Epic".into() }]);
    }

    // Plain game folders: each sub-folder with a program is one game; doubles (same exe) keep the first.
    #[test]
    fn folders_and_dedupe() {
        let root = temp("folders");
        file(&root.join("VALORANT").join("live").join("VALORANT.exe"), 100);
        file(&root.join("Empty").join("readme.txt"), 10);
        let mut games = scan_folders(&[root.clone()], "Riot");
        games.push(Game { name: "Valorant again".into(), exe: "valorant.exe".into(), exes: vec!["valorant.exe".into()], source: "Games folder".into() });
        assert_eq!(dedupe(games), vec![Game { name: "VALORANT".into(), exe: "valorant.exe".into(), exes: vec!["valorant.exe".into()], source: "Riot".into() }]);
    }

    // Not a real test: scans THIS PC and prints what it finds. Skipped normally; run it by hand with
    // cargo test real_scan -- --ignored --nocapture
    #[test]
    #[ignore]
    fn real_scan() {
        // Time the scan, so we see it stays quick.
        let started = std::time::Instant::now();
        // Scan the real PC.
        let games = scan();
        // Print each game on its own line: source, name, program.
        for game in &games {
            println!("{:<13} {:<40} {}", game.source, game.name, game.exes.join(" | "));
        }
        // Print how many and how long it took.
        println!("{} games in {:?}", games.len(), started.elapsed());
    }
}
