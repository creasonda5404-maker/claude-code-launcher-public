# One Claude Code chat per tab. Used by the Claude Terminal profiles.
#   -Mode new       a fresh chat          (the + button)
#   -Mode resume    pick a past chat      (Claude's own /resume list)
#   -Mode continue  your most recent chat
# Preset: your Claude subscription (no API key) and bypass permissions. Remote Control is off until you type /remote-control.
param([ValidateSet('new', 'resume', 'continue')][string]$Mode = 'new')

$c = (Get-Command claude -ErrorAction SilentlyContinue).Source
if (-not $c) {
  $c = @("$env:USERPROFILE\.local\bin\claude.exe") +
       (Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Anthropic.ClaudeCode*\claude.exe" -ErrorAction SilentlyContinue).FullName |
       Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
}
if (-not $c) { Write-Host '  Claude Code was not found.' -ForegroundColor Red; Read-Host '  Press Enter to close'; exit 1 }

# subscription login only: drop any API-key / cloud-provider variables
'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY' |
  ForEach-Object { Remove-Item "Env:$_" -ErrorAction SilentlyContinue }

$settings = "$env:USERPROFILE\ClaudeLauncher\subscription-settings.json"
$argv = @('--dangerously-skip-permissions')   # Remote Control off by default; type /remote-control in a chat to turn it on
if (Test-Path $settings) { $argv = @('--settings', $settings) + $argv }
switch ($Mode) { 'resume' { $argv += '--resume' } 'continue' { $argv += '--continue' } }

& $c @argv
