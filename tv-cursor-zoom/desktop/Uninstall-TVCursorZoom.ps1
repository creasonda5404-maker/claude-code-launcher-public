# Removes TV Cursor Zoom for the TradingView Desktop app and puts the normal TradingView shortcut back.
# Does NOT close TradingView and does NOT touch TradingView itself or your broker connections.
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$desk = [Environment]::GetFolderPath('Desktop'); $menu = [Environment]::GetFolderPath('Programs')

# 1) stop the injector (only our own process, found by its pid file)
$pidFile = Join-Path $dir 'injector.pid'
if (Test-Path $pidFile) { $p = [int](Get-Content $pidFile -Raw); $proc = Get-Process -Id $p -ErrorAction SilentlyContinue; if ($proc -and $proc.Name -eq 'node') { Stop-Process -Id $p -Force } }

# 2) remove our shortcuts and Startup entry
Remove-Item "$menu\TradingView (Cursor Zoom).lnk", "$desk\TradingView (Cursor Zoom).lnk", "$([Environment]::GetFolderPath('Startup'))\TV Cursor Zoom.lnk" -ErrorAction SilentlyContinue

# 3) put the original desktop TradingView shortcut back
$backup = Join-Path $dir 'backup\TradingView.lnk'
if (Test-Path $backup) { Copy-Item $backup "$desk\TradingView.lnk" -Force }

Add-Type -AssemblyName PresentationFramework
[System.Windows.MessageBox]::Show("TV Cursor Zoom is removed from the TradingView app.`n`nIf TradingView is open now, cursor zoom stays active until you close it. Next time, open TradingView normally.`n`nThe folder $dir can be deleted.", 'TV Cursor Zoom') | Out-Null
