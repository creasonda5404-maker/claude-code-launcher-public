$d="$env:USERPROFILE\ClaudeLauncher";ni -ItemType Directory -Force $d|Out-Null
if(-not(gcm claude -EA 0)-and-not(Test-Path "$env:USERPROFILE\.local\bin\claude.exe")-and-not(ls "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Anthropic.ClaudeCode*\claude.exe" -EA 0)){winget install --id Anthropic.ClaudeCode -e --source winget --accept-package-agreements --accept-source-agreements}
@'
$Host.UI.RawUI.WindowTitle='Claude Code (Admin)'
$c=(gcm claude -EA 0).Source;if(-not $c){$c=@("$env:USERPROFILE\.local\bin\claude.exe")+(ls "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Anthropic.ClaudeCode*\claude.exe" -EA 0).FullName|?{$_ -and(Test-Path $_)}|select -First 1}
if(-not $c){Write-Host 'Claude Code not found.' -F Red;Read-Host;exit}
'ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL','CLAUDE_CODE_USE_BEDROCK','CLAUDE_CODE_USE_VERTEX','CLAUDE_CODE_USE_FOUNDRY'|%{Remove-Item "Env:$_" -EA 0}
$sf="$PSScriptRoot\subscription-settings.json"
function Watch-Remote{Start-Process powershell.exe "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSScriptRoot\OpenRemote.ps1`" -Since $([DateTimeOffset]::Now.ToUnixTimeMilliseconds())" -WindowStyle Hidden}
cd "$env:WINDIR\System32"
while($true){cls;Write-Host "`n   Claude Code  (Administrator + Remote Control + Bypass)" -F DarkYellow
Write-Host "   ---------------------------------------------`n   [1]  New chat`n   [2]  Resume a past chat`n   [3]  Continue my last chat`n   [Q]  Quit`n"
switch((Read-Host '   Choose').Trim().ToUpper()){
'1'{$n=(Read-Host '   Name this chat (Enter = auto-name)').Trim();if(-not $n){$n='Chat '+(Get-Date -f 'MMM d, h:mm tt')};Watch-Remote;& $c --settings $sf --dangerously-skip-permissions --name $n --remote-control $n}
'2'{Watch-Remote;& $c --settings $sf --dangerously-skip-permissions --resume --remote-control}
'3'{Watch-Remote;& $c --settings $sf --dangerously-skip-permissions --continue --remote-control}
'Q'{exit}
default{continue}}
Read-Host "`n   Chat closed. Press Enter for the menu"|Out-Null}
'@|Set-Content "$d\ClaudeLauncher.ps1" -Encoding UTF8
@'
param([long]$Since)
$dir = "$env:USERPROFILE\.claude\sessions"
$chrome = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
$deadline = (Get-Date).AddSeconds(300)
while ((Get-Date) -lt $deadline) {
  foreach ($f in Get-ChildItem "$dir\*.json" -EA 0 | Where-Object { $_.LastWriteTime -gt [DateTimeOffset]::FromUnixTimeMilliseconds($Since).LocalDateTime }) {
    $s = try { [IO.File]::ReadAllText($f.FullName) | ConvertFrom-Json } catch { $null }
    if ($s.bridgeSessionId -and $s.startedAt -ge $Since) {
      $url = "https://claude.ai/code/$($s.bridgeSessionId)"
      if (Test-Path $chrome) { Start-Process $chrome "--app=$url" } else { Start-Process $url }
      exit
    }
  }
  Start-Sleep -Milliseconds 700
}
'@|Set-Content "$d\OpenRemote.ps1" -Encoding UTF8
$u=New-Object Text.UTF8Encoding $false;[IO.File]::WriteAllText("$d\subscription-settings.json","{`n  `"forceLoginMethod`": `"claudeai`"`n}`n",$u)
Add-Type -A System.Drawing;$b=New-Object Drawing.Bitmap 256,256;$g=[Drawing.Graphics]::FromImage($b);$o=New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(217,119,87));$k=New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(30,20,15))
foreach($r in @(@($o,3,3,12,9),@($o,1,6,2,7),@($o,13,6,14,7),@($o,4,10,4,12),@($o,6,10,6,12),@($o,9,10,9,12),@($o,11,10,11,12),@($k,5,5,5,6),@($k,10,5,10,6))){$g.FillRectangle($r[0],$r[1]*16,$r[2]*16,($r[3]-$r[1]+1)*16,($r[4]-$r[2]+1)*16)}
$m=New-Object IO.MemoryStream;$b.Save($m,[Drawing.Imaging.ImageFormat]::Png);$p=$m.ToArray();$f=[IO.File]::Create("$d\clawd.ico");$w=New-Object IO.BinaryWriter $f
$w.Write([UInt16]0);$w.Write([UInt16]1);$w.Write([UInt16]1);$w.Write([UInt32]0);$w.Write([UInt16]1);$w.Write([UInt16]32);$w.Write([UInt32]$p.Length);$w.Write([UInt32]22);$w.Write($p);$w.Close()
$s=New-Object -ComObject WScript.Shell;foreach($l in @("$([Environment]::GetFolderPath('Desktop'))\Claude Code.lnk","$([Environment]::GetFolderPath('Programs'))\Claude Code (Admin).lnk")){$x=$s.CreateShortcut($l);$x.TargetPath="$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe";$x.Arguments="-NoProfile -ExecutionPolicy Bypass -File `"$d\ClaudeLauncher.ps1`"";$x.WorkingDirectory="$env:WINDIR\System32";$x.IconLocation="$d\clawd.ico,0";$x.Save();$y=[IO.File]::ReadAllBytes($l);$y[21]=$y[21]-bor 32;[IO.File]::WriteAllBytes($l,$y)}
$cf="$env:USERPROFILE\.claude\settings.json";ni -ItemType Directory -Force (Split-Path $cf)|Out-Null;$j=[pscustomobject]@{};if(Test-Path $cf){if(-not(Test-Path "$cf.bak")){copy $cf "$cf.bak"};$t=[IO.File]::ReadAllText($cf)|ConvertFrom-Json;if($t){$j=$t}}
$j|Add-Member remoteControlAtStartup $true -Force;if(-not $j.permissions){$j|Add-Member permissions ([pscustomobject]@{}) -Force};$a=@($j.permissions.allow|?{$_});if($a -notcontains 'PowerShell'){$a+='PowerShell'};$j.permissions|Add-Member allow $a -Force
$gm="$env:USERPROFILE\.claude\CLAUDE.md";if(-not(Test-Path $gm) -or ([IO.File]::ReadAllText($gm) -notmatch '## Efficiency')){Add-Content $gm "`n## Efficiency (saves the owner's usage/credits)`nAlways use the cheapest method that works: Python, PowerShell, CLI tools (winget, gh, reg), config files, registry and`nofficial APIs first. Use computer use (screenshots/clicks) or browser extensions only when nothing scriptable exists,`nand then keep screenshots few and cropped. Batch work into single script runs." -Encoding UTF8}
if([IO.File]::ReadAllText($gm) -notmatch '## Design quality'){Add-Content $gm "`n## Design quality (every app/UI I build)`nMake it look like a premium modern app, futuristic but not AI slop: use the ui-ux-pro-max skill; graphite/near-black`nbase, one accent used sparingly, hairline borders, a bundled characterful font pair (not default Inter/slate), real line`nicons (never emoji as icons), subtle 150-300ms motion. Screenshot and fix before saying it's done." -Encoding UTF8}
[IO.File]::WriteAllText($cf,($j|ConvertTo-Json -Depth 20),$u);Write-Host "`nDone! Double-click 'Claude Code' on your desktop." -F Green
