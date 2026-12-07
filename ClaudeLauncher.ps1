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
