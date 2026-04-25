$ErrorActionPreference = "Continue"

$workspace = Split-Path -Parent $MyInvocation.MyCommand.Path
$cloudflared = Join-Path $workspace "cloudflared.exe"
$log = Join-Path $workspace "cloudflare-tunnel.log"

Set-Location $workspace

"Starting Cloudflare tunnel for http://127.0.0.1:3000 at $(Get-Date -Format o)" | Set-Content -Path $log

& $cloudflared tunnel --url http://127.0.0.1:3000 --no-autoupdate *>> $log
