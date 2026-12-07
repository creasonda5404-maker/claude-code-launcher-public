# One-shot updater for another PC: fixes a stray empty System32\npm.cmd, pulls this repo,
# runs install.ps1, updates the ClaudeChat app and installs its packages (fonts etc).
# Run:  powershell -NoProfile -ExecutionPolicy Bypass -File update.ps1
$ErrorActionPreference = 'Continue'

# 1) stray empty npm.cmd in System32 hides the real npm
$s = 'C:\Windows\System32\npm.cmd'
if ((Test-Path $s) -and (Get-Item $s).Length -eq 0) {
  Write-Host 'Removing the broken empty npm.cmd (admin prompt)...'
  $cmd = '$f=''C:\Windows\System32\npm.cmd''; if((Get-Item $f).Length -eq 0){ takeown /f $f | Out-Null; icacls $f /grant Administrators:F | Out-Null; Remove-Item $f -Force }'
  Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile', '-Command', $cmd
}

# 2) get the latest launcher repo (git uses the GitHub CLI login)
gh auth setup-git 2>$null | Out-Null
$r = Join-Path $env:USERPROFILE 'src\claude-code-launcher'
if (Test-Path (Join-Path $r '.git')) {
  # local edits (often just line endings) would block the pull: set them aside safely, then update
  if (git -C $r status --porcelain) { git -C $r stash push -q -m "auto-stash by update.ps1 $(Get-Date -Format s)" }
  git -C $r pull -q
}
else { New-Item -ItemType Directory -Force (Split-Path $r) | Out-Null; gh repo clone creasonda5404-maker/claude-code-launcher-public $r -- -q }
if (-not (Test-Path (Join-Path $r 'install.ps1'))) { Write-Host 'Could not download the repo (is gh logged in? run: gh auth login)' -F Red; exit 1 }

# 2b) ClaudeHand (visible "Claude" cursor for computer use) -> %USERPROFILE%\.claude\tools\ClaudeHand
$ch = Join-Path $env:USERPROFILE '.claude\tools\ClaudeHand'; New-Item -ItemType Directory -Force $ch | Out-Null
Copy-Item (Join-Path $r 'tools\ClaudeHand\*') $ch -Force
$gm = Join-Path $env:USERPROFILE '.claude\CLAUDE.md'
if (-not (Test-Path $gm) -or ((Get-Content $gm -Raw) -notmatch 'ClaudeHand')) {
  Add-Content $gm -Encoding UTF8 -Value "`n## Computer use on this PC (when screen control is really needed)`nUse %USERPROFILE%\.claude\tools\ClaudeHand\ClaudeHand.exe (never raw SetCursorPos/mouse_event scripts): it shows an orange 'Claude' ghost cursor and doesn't hijack the owner's mouse. Commands: click X Y [right|double] [-real], point X Y, type X Y 'text', scroll X Y DELTA, keys '{ENTER}', shot OUT.png [X Y W H]. Default clicks are posted to the window; add -real only when an app ignores them (waits for the owner to pause, clicks in ~40 ms, restores their pointer)."
}

# 3) launcher + rules
powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $r 'install.ps1')

# 4) app files + packages
$c = Join-Path $env:USERPROFILE 'ClaudeChat'
New-Item -ItemType Directory -Force $c | Out-Null
Get-ChildItem (Join-Path $r 'app') | Where-Object Name -ne 'node_modules' | ForEach-Object { Copy-Item $_.FullName $c -Recurse -Force }
$nd = Split-Path (Get-Command node -EA 0).Source
if (-not $nd) { Write-Host 'Node.js is missing: winget install OpenJS.NodeJS.LTS' -F Red; exit 1 }
Push-Location $c
node (Join-Path $nd 'node_modules\npm\bin\npm-cli.js') install --silent
if (-not (Test-Path 'node_modules\electron\dist\electron.exe')) { node node_modules\electron\install.js }
Pop-Location
# 5) live voice typing (mic button): Python speech engine - faster-whisper + mic access (GPU libs if NVIDIA)
$py = (Get-Command python -EA 0).Source
if ($py -and $py -notmatch 'WindowsApps') {
  & $py -m pip install --user --quiet faster-whisper sounddevice numpy 2>$null | Out-Null
  if (Get-Command nvidia-smi -EA 0) { & $py -m pip install --user --quiet nvidia-cublas-cu12 'nvidia-cudnn-cu12>=9,<10' 2>$null | Out-Null }
} else { Write-Host 'Voice typing needs Python 3: winget install Python.Python.3.13' -F Yellow }
if (Test-Path (Join-Path $c 'node_modules\@fontsource-variable\ibm-plex-sans')) { Write-Host 'ALL UPDATED - reopen Claude Code' -F Green }
else { Write-Host 'FONTS MISSING - paste this output to Claude' -F Yellow }
