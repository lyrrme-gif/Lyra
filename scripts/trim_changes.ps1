# Tidy 6: move old entries of docs\CHANGES.md into docs\archive\CHANGES_old.md.
# Entries start with a line "# ..." (outside code fences). The newest -Keep entries stay in CHANGES.md.
# Dry run by default: powershell -ExecutionPolicy Bypass -File scripts\trim_changes.ps1
# Do it:              powershell -ExecutionPolicy Bypass -File scripts\trim_changes.ps1 -Apply
# Undo before commit: git restore docs\CHANGES.md ; then delete docs\archive\CHANGES_old.md
param([int]$Keep = 30, [switch]$Apply)

$root = Split-Path -Parent $PSScriptRoot
$src  = Join-Path $root 'docs\CHANGES.md'
$dir  = Join-Path $root 'docs\archive'
$dst  = Join-Path $dir 'CHANGES_old.md'
$utf8 = New-Object System.Text.UTF8Encoding($false)

$text  = [IO.File]::ReadAllText($src, $utf8)
$eol   = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
$lines = $text -split "\r?\n"

$starts = @()
$fence  = $false
for ($i = 0; $i -lt $lines.Count; $i++) {
    $l = $lines[$i]
    if ($l -match '^\s*```') { $fence = -not $fence; continue }
    if (-not $fence -and $l -match '^# ') { $starts += $i }
}

Write-Host ("CHANGES.md: {0} entries, {1} KB" -f $starts.Count, [math]::Round($text.Length / 1KB))
if ($starts.Count -le $Keep) { Write-Host "Nothing to move (keep = $Keep)."; return }

$cut      = $starts[$Keep]
$newPart  = $lines[0..($cut - 1)]
$oldPart  = $lines[$cut..($lines.Count - 1)]
$newText  = ($newPart -join $eol).TrimEnd() + $eol + $eol + "Older entries: docs/archive/CHANGES_old.md" + $eol
$oldText  = ($oldPart -join $eol).TrimEnd() + $eol

Write-Host ("Keep {0} entries ({1} KB) in CHANGES.md, move {2} entries ({3} KB) to the archive." -f `
    $Keep, [math]::Round($newText.Length / 1KB), ($starts.Count - $Keep), [math]::Round($oldText.Length / 1KB))
Write-Host ("First entry that moves: " + $lines[$cut])

if (-not $Apply) { Write-Host "Dry run only. Add -Apply to do it."; return }

if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
if (Test-Path $dst) {
    # a second run: the entries moving now are NEWER than the ones already archived, so they go first
    $oldText = $oldText.TrimEnd() + $eol + $eol + [IO.File]::ReadAllText($dst, $utf8)
}
[IO.File]::WriteAllText($dst, $oldText, $utf8)
[IO.File]::WriteAllText($src, $newText, $utf8)
Write-Host "Done. Check: git diff --stat ; then git add -A ; git commit"
