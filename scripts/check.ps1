# Lyra one-command check: TypeScript (tsc) + every engine test file, one pytest process per file.
#
# Run from anywhere:   powershell -ExecutionPolicy Bypass -File scripts\check.ps1
#
#   -Fast            only `npx tsc --noEmit` (about a minute), no Python tests
#   -SkipTsc         only the engine tests
#   -Only <text>     only test files whose path contains <text>   (e.g. -Only lyrics)
#
# Output: a summary at the end and the full log in check_results.txt (ignored by git).
# Exit code: 0 = everything passed, 1 = something failed.
#
# Why one process per test file: several tests use sockets / threads / fake bridges and
# interfere with each other when they share a process (see HANDOFF.md, Rules).
# Known old results: test_wgc_recorder skips 7 tests when ffmpeg is not installed (that is fine).

param(
    [switch]$Fast,
    [switch]$SkipTsc,
    [string]$Only = ""
)

$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$log = Join-Path $root "check_results.txt"
"Lyra check  $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')" | Out-File $log -Encoding utf8

function Say($text) {
    Write-Host $text
    $text | Out-File $log -Append -Encoding utf8
}

$failed = @()
$passed = 0

# ---- 1. TypeScript ----------------------------------------------------------
if (-not $SkipTsc) {
    Say "== tsc (desktop) =="
    Push-Location (Join-Path $root "desktop")
    $tscOut = & npx tsc --noEmit 2>&1
    $tscCode = $LASTEXITCODE
    Pop-Location
    $tscOut | Out-File $log -Append -Encoding utf8
    if ($tscCode -eq 0) {
        Say "tsc: OK (0 errors)"
        $passed++
    } else {
        Say "tsc: FAILED"
        $tscOut | Select-Object -First 25 | ForEach-Object { Write-Host "  $_" }
        $failed += "tsc"
    }
}

# ---- 2. Engine tests, one process per file -----------------------------------
if (-not $Fast) {
    # Prefer the project's own virtual environment when it exists.
    $py = Join-Path $root "engine\venv\Scripts\python.exe"
    if (-not (Test-Path $py)) { $py = "python" }
    Say ""
    Say "== engine tests (python: $py) =="

    $files = Get-ChildItem -Path (Join-Path $root "engine\tests") -Recurse -Filter "test_*.py" |
        Sort-Object FullName
    if ($Only -ne "") { $files = $files | Where-Object { $_.FullName -like "*$Only*" } }

    foreach ($f in $files) {
        $rel = $f.FullName.Substring($root.Length + 1)
        $out = & $py -m pytest -q --no-header --tb=short -p no:cacheprovider $rel 2>&1
        $code = $LASTEXITCODE
        $last = ($out | Where-Object { $_ -match "passed|failed|error|skipped|no tests" } | Select-Object -Last 1)
        if ($code -eq 0) {
            $passed++
            Say ("  ok    {0}   {1}" -f $rel, $last)
        } else {
            $failed += $rel
            Say ("  FAIL  {0}   {1}" -f $rel, $last)
            "----- full output: $rel -----" | Out-File $log -Append -Encoding utf8
            $out | Out-File $log -Append -Encoding utf8
        }
    }
}

# ---- 3. Summary --------------------------------------------------------------
Say ""
Say "== summary =="
Say "passed: $passed"
if ($failed.Count -eq 0) {
    Say "failed: 0   ALL GOOD"
    exit 0
} else {
    Say "failed: $($failed.Count)"
    $failed | ForEach-Object { Say "  - $_" }
    Say "Full output of the failures: check_results.txt"
    exit 1
}
