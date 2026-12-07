# Installs TV Cursor Zoom for the TradingView Desktop app (Microsoft Store / MSIX version) on this PC.
# - copies the launcher, injector and zoom.js to %LOCALAPPDATA%\TVCursorZoom
# - points the desktop "TradingView" shortcut (and a Start menu entry) at the launcher
# - copies the browser extension to %USERPROFILE%\BrowserExtensions\TV-Cursor-Zoom
# It does NOT start or close TradingView, and does not touch broker connections, orders or logins.
# Run as your normal user:  powershell -NoProfile -ExecutionPolicy Bypass -File install-desktop.ps1
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$dest = Join-Path $env:LOCALAPPDATA 'TVCursorZoom'
$ext = Join-Path $env:USERPROFILE 'BrowserExtensions\TV-Cursor-Zoom'

$pkg = Get-AppxPackage TradingView.Desktop
if (-not $pkg) { Write-Host 'TradingView Desktop (Microsoft Store / MSIX version) is not installed on this PC. Install it first, then run this again.' -ForegroundColor Yellow; exit 1 }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host 'Node.js is not installed (needed for the injector). Install it: winget install --id OpenJS.NodeJS.LTS -e' -ForegroundColor Yellow; exit 1 }

# 1) files
New-Item -ItemType Directory -Force $dest, (Join-Path $dest 'backup'), $ext | Out-Null
Copy-Item "$here\desktop\Start-TradingView.ps1", "$here\desktop\injector.js", "$here\desktop\Uninstall-TVCursorZoom.ps1" $dest -Force
Copy-Item "$here\extension\zoom.js" $dest -Force
Copy-Item "$here\extension\manifest.json", "$here\extension\zoom.js" $ext -Force

# 2) a TradingView icon that survives app updates (the app's own icon lives in a version-numbered folder)
$png = Get-ChildItem $pkg.InstallLocation -Recurse -Filter '*.png' -ErrorAction SilentlyContinue | Where-Object { $_.FullName -match '\\images\\|\\assets\\' } | Sort-Object Length -Descending | Select-Object -First 1
$ico = Join-Path $dest 'tradingview.ico'
if ($png) {
  Add-Type -AssemblyName System.Drawing
  $src = [Drawing.Image]::FromFile($png.FullName); $bmp = New-Object Drawing.Bitmap 256, 256; $g = [Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = 'HighQualityBicubic'; $g.Clear([Drawing.Color]::Transparent); $g.DrawImage($src, 0, 0, 256, 256); $g.Dispose(); $src.Dispose()
  $ms = New-Object IO.MemoryStream; $bmp.Save($ms, [Drawing.Imaging.ImageFormat]::Png); $b = $ms.ToArray()
  $f = [IO.File]::Create($ico); $w = New-Object IO.BinaryWriter $f
  $w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]1); $w.Write([UInt32]0); $w.Write([UInt16]1); $w.Write([UInt16]32); $w.Write([UInt32]$b.Length); $w.Write([UInt32]22); $w.Write($b); $w.Close()
}

# 3) shortcuts (the old desktop TradingView shortcut is backed up once, so the uninstaller can put it back)
$ws = New-Object -ComObject WScript.Shell
$desk = [Environment]::GetFolderPath('Desktop'); $menu = [Environment]::GetFolderPath('Programs')
$deskLnk = Join-Path $desk 'TradingView.lnk'
$backup = Join-Path $dest 'backup\TradingView.lnk'
if ((Test-Path $deskLnk) -and -not (Test-Path $backup) -and ($ws.CreateShortcut($deskLnk).Arguments -notmatch 'Start-TradingView\.ps1')) { Copy-Item $deskLnk $backup }
$ps = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
foreach ($l in @($deskLnk, (Join-Path $menu 'TradingView (Cursor Zoom).lnk'))) {
  $s = $ws.CreateShortcut($l); $s.TargetPath = $ps
  $s.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$dest\Start-TradingView.ps1`""
  $s.WorkingDirectory = $dest; $s.WindowStyle = 7; $s.Description = 'TradingView with TV Cursor Zoom'
  if (Test-Path $ico) { $s.IconLocation = "$ico,0" }
  $s.Save(); Write-Host "Shortcut: $l"
}
$u = $ws.CreateShortcut((Join-Path $dest 'Uninstall TV Cursor Zoom.lnk')); $u.TargetPath = $ps
$u.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$dest\Uninstall-TVCursorZoom.ps1`""; $u.Save()

Write-Host ''
Write-Host "Done. TradingView Desktop $($pkg.Version) found." -ForegroundColor Green
Write-Host 'Open TradingView with the TradingView icon on the desktop (or Start > TradingView (Cursor Zoom)).'
Write-Host 'If TradingView is already open, that icon offers to restart it with cursor zoom.'
Write-Host "Browser extension folder (for Load unpacked in Chrome/Edge/Brave/Opera): $ext"
