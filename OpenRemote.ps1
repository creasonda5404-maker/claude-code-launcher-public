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
