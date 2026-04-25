$ErrorActionPreference = "Continue"

$workspace = Split-Path -Parent $MyInvocation.MyCommand.Path
$ssh = Join-Path $env:WINDIR "System32\OpenSSH\ssh.exe"
$knownHosts = Join-Path $workspace "serveo_known_hosts"
$log = Join-Path $workspace "serveo-tunnel.log"

Set-Location $workspace

"Starting Serveo tunnel for http://127.0.0.1:3000 at $(Get-Date -Format o)" | Set-Content -Path $log

& $ssh `
  -T `
  -o ServerAliveInterval=30 `
  -o ExitOnForwardFailure=yes `
  -o StrictHostKeyChecking=accept-new `
  -o UserKnownHostsFile="$knownHosts" `
  -R foodlens-health-rating:80:127.0.0.1:3000 `
  serveo.net *>> $log
