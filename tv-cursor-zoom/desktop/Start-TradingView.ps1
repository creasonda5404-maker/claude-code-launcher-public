# Starts TradingView Desktop (Microsoft Store app) with a local-only debug port,
# then starts the TV Cursor Zoom injector in the background. Runs as your normal user.
param([int]$Port = 9339, [switch]$NoInjector)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $here 'log.txt'
function Log($m) { "[{0}] launcher: {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m | Out-File $log -Append -Encoding utf8 }

Add-Type -AssemblyName PresentationFramework
$pkg = Get-AppxPackage TradingView.Desktop
if (-not $pkg) { [System.Windows.MessageBox]::Show('TradingView Desktop is not installed.', 'TV Cursor Zoom') | Out-Null; exit 1 }
$aumid = "$($pkg.PackageFamilyName)!TradingView.Desktop"

# Already open? Check whether it was started with our debug port.
$running = Get-Process TradingView -ErrorAction SilentlyContinue
$portOpen = $false
try { $null = Invoke-RestMethod "http://127.0.0.1:$Port/json/version" -TimeoutSec 2; $portOpen = $true } catch {}
if ($running -and -not $portOpen) {
  Log 'TradingView already open without the debug port - asking the user'
  $ans = [System.Windows.MessageBox]::Show("TradingView is already open, but it was not started with cursor zoom.`n`nRestart TradingView now with cursor zoom?`n`nOnly click Yes if you are NOT in a trade. TradingView will close normally (like clicking its X) and open again.", 'TV Cursor Zoom', 'YesNo', 'Question')
  if ($ans -ne 'Yes') { Log 'user chose not to restart'; exit 0 }
  # polite close only (same as clicking X) - never force-kill
  foreach ($p in Get-Process TradingView -ErrorAction SilentlyContinue) { if ($p.MainWindowHandle -ne 0) { [void]$p.CloseMainWindow() } }
  $t = 0; while ((Get-Process TradingView -ErrorAction SilentlyContinue) -and $t -lt 25) { Start-Sleep 1; $t++ }
  if (Get-Process TradingView -ErrorAction SilentlyContinue) {
    Log 'TradingView did not close by itself - asked the user to quit it'
    [System.Windows.MessageBox]::Show("TradingView is still running in the background.`n`nRight-click the TradingView icon near the clock and choose Quit (or Exit), then open TradingView again with this shortcut.", 'TV Cursor Zoom') | Out-Null
    exit 0
  }
  Log "TradingView closed normally after ${t}s - restarting with cursor zoom"
  $running = $null
}

if (-not $running) {
  if (-not ('TVZ.Activator' -as [type])) {
    Add-Type @'
using System; using System.Runtime.InteropServices;
namespace TVZ {
  [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IApplicationActivationManager {
    int ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string appUserModelId, [MarshalAs(UnmanagedType.LPWStr)] string arguments, int options, out uint processId);
    int ActivateForFile(IntPtr a, IntPtr b, [MarshalAs(UnmanagedType.LPWStr)] string c, out uint d);
    int ActivateForProtocol(IntPtr a, IntPtr b, out uint c);
  }
  [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")] class ApplicationActivationManager { }
  public static class Activator {
    public static uint Start(string aumid, string args) {
      var m = (IApplicationActivationManager)new ApplicationActivationManager();
      uint pid; int hr = m.ActivateApplication(aumid, args, 0, out pid);
      if (hr != 0) Marshal.ThrowExceptionForHR(hr);
      return pid;
    }
  }
}
'@
  }
  # Chromium binds the debug port to 127.0.0.1 (this PC only) by default; the address flag makes that explicit.
  $pid2 = [TVZ.Activator]::Start($aumid, "--remote-debugging-port=$Port --remote-debugging-address=127.0.0.1")
  Log "started TradingView (pid $pid2) with local debug port $Port"
}

if (-not $NoInjector) {
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node) { Log 'Node.js not found - injector not started'; exit 1 }
  Start-Process $node -ArgumentList "`"$here\injector.js`" $Port" -WindowStyle Hidden
  Log 'injector started'
}
