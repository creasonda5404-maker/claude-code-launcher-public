param([Parameter(Mandatory=$true)][string]$Question)
$png = Join-Path $env:TEMP ('see-' + [guid]::NewGuid().ToString('N').Substring(0,8) + '.png')
& "$PSScriptRoot\ClaudeHand.exe" shot $png | Out-Null
Add-Type -AssemblyName System.Drawing
$img = [Drawing.Image]::FromFile($png); $w = [Math]::Min(1920, $img.Width); $h = [int]($img.Height * $w / $img.Width)
$bmp = New-Object Drawing.Bitmap $w, $h; $g = [Drawing.Graphics]::FromImage($bmp); $g.DrawImage($img, 0, 0, $w, $h); $img.Dispose()
$ms = New-Object IO.MemoryStream; $bmp.Save($ms, [Drawing.Imaging.ImageFormat]::Png); $b64 = [Convert]::ToBase64String($ms.ToArray()); $bmp.Dispose(); Remove-Item $png -EA 0
$body = @{ model = 'huihui_ai/qwen3-vl-abliterated:8b-instruct'; prompt = "Look at this Windows screenshot ($w x $h pixels). $Question"; images = @($b64); stream = $false; options = @{ num_predict = 300; temperature = 0.2; repeat_penalty = 1.15 } } | ConvertTo-Json -Compress
try { $r = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:11434/api/generate' -ContentType 'application/json' -Body $body -TimeoutSec 240; Write-Output $r.response }
catch { Write-Output "see failed: $($_.Exception.Message)" }
