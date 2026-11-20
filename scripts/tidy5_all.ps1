# Tidy 5, everything that is safe to automate, in ONE run (written by Chill, 2026-11-20; never run by Claude, no shell).
#
#   powershell -ExecutionPolicy Bypass -File scripts\tidy5_all.ps1
#
# Step A  checks (tsc + check.ps1) the hand edits that are still uncommitted (clipboard.css / tokens.css / style.css lyra-chat)
#         and COMMITS them if green.
# Step B  dead `.pill- .btn- .chip- .switch- .tab-` classes in style.css: dry run, then --apply (the script proves each name
#         is used by no .ts / .html / .js / .py / .rs file; it stops by itself if code builds such names dynamically),
#         then tsc + check.ps1, then COMMITS. If anything fails, step B is rolled back (git restore desktop/src).
# Nothing here can look at the screen: afterwards open Chat, Clipboard, Recognition, Apps, Music (floating + attached),
# Settings once. If something looks wrong:  git revert HEAD   (one commit per step).
# Log: tidy5_all_log.txt

$ErrorActionPreference = "Continue"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$log = Join-Path $root "tidy5_all_log.txt"
"Tidy 5 all-in-one  $(Get-Date)" | Out-File $log -Encoding utf8
function Say($t) { Write-Host $t; $t | Out-File $log -Append -Encoding utf8 }

function Gate($label) {
    Say ""
    Say "== ${label}: tsc =="
    Push-Location (Join-Path $root "desktop")
    $o = & npx tsc --noEmit 2>&1
    $c = $LASTEXITCODE
    Pop-Location
    $o | Out-File $log -Append -Encoding utf8
    if ($c -ne 0) { Say "tsc FAILED"; $o | Select-Object -First 15 | ForEach-Object { Write-Host $_ }; return $false }
    Say "tsc ok"
    Say "== ${label}: check.ps1 =="
    & powershell -ExecutionPolicy Bypass -File (Join-Path $root "scripts\check.ps1") -SkipTsc 2>&1 | Out-File $log -Append -Encoding utf8
    if ($LASTEXITCODE -ne 0) { Say "check.ps1 FAILED (see check_results.txt)"; return $false }
    Say "check.ps1 ok"
    return $true
}

function Commit($msg) {
    & git add -A
    & git diff --cached --quiet
    if ($LASTEXITCODE -eq 0) { Say "nothing to commit for: $msg"; return }
    & git commit -m $msg | Out-File $log -Append -Encoding utf8
    Say "COMMITTED: $msg"
}

# ---------- Step A ----------
& git diff --quiet HEAD
$pending = ($LASTEXITCODE -ne 0)
if ($pending) {
    Say "Step A: uncommitted changes found, checking them first."
    if (-not (Gate "A")) { Say "STOP at step A: fix or 'git restore desktop/src', nothing was committed."; exit 1 }
    Commit "Tidy 5: dead leftovers (clipboard, tokens, lyra chat css)"
} else {
    Say "Step A: nothing uncommitted, skipped."
}

# ---------- Step B ----------
Say ""
Say "Step B: dead pill- / btn- / chip- / switch- / tab- classes in style.css"
$py = Join-Path $root "engine\venv\Scripts\python.exe"
if (-not (Test-Path $py)) { $py = "python" }
$script = Join-Path $root "scripts\tidy5_remove_dead_music.py"
$pfx = "pill-,btn-,chip-,switch-,tab-"

$dry = & $py $script --prefix $pfx --names 2>&1
$dry | Out-File $log -Append -Encoding utf8
$dry | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0 -or ($dry -match "^STOP")) { Say "STOP at step B dry run (see above). Nothing changed."; exit 1 }

$ap = & $py $script --prefix $pfx --apply 2>&1
$ap | Out-File $log -Append -Encoding utf8
$ap | ForEach-Object { Write-Host $_ }
if ($LASTEXITCODE -ne 0 -or -not ($ap -match "VERIFY OK")) {
    Say "apply did not verify: rolling back"
    & git restore desktop/src
    exit 1
}

if (-not (Gate "B")) {
    Say "Step B failed the gate: rolling back (git restore desktop/src)."
    & git restore desktop/src
    exit 1
}
Commit "Tidy 5: remove dead pill/btn/chip/switch/tab css"

Say ""
Say "ALL DONE. Now look at: Chat, Clipboard, Recognition, Apps, Music (floating + attached), Settings. Problem -> git revert HEAD."
exit 0
