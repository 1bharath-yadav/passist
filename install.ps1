$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$ConfigDir = Join-Path $env:USERPROFILE '.config\qwaudio'
$StateDir = Join-Path $env:LOCALAPPDATA 'Passist'
$TaskName = 'Passist Realtime Gateway'

$Node = Get-Command node -ErrorAction SilentlyContinue
if (-not $Node) { throw 'Node.js >= 22.22.2 is required. Install Node.js, then rerun install.ps1.' }
$NodeVersion = (& $Node.Source -p "process.versions.node").Trim()
if ([version]($NodeVersion.Split('-')[0]) -lt [version]'22.22.2') { throw "Node.js >= 22.22.2 is required (found $NodeVersion)." }

New-Item -ItemType Directory -Force -Path $ConfigDir, $StateDir | Out-Null

Push-Location $Root
try {
  git submodule update --init
  if ($LASTEXITCODE -ne 0) { throw 'git submodule update failed' }
  npm run setup --silent
  if ($LASTEXITCODE -ne 0) { throw 'npm setup failed' }
}
finally { Pop-Location }

$Npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$Action = New-ScheduledTaskAction -Execute $Npm -Argument 'start --silent' -WorkingDirectory $Root
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$Settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Days 0) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Description 'Passist realtime assistant gateway' -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

for ($i = 0; $i -lt 30; $i++) {
  try {
    $Health = Invoke-RestMethod -Uri 'http://127.0.0.1:3101/api/health' -TimeoutSec 2
    if ($Health.ok -eq $true -and $Health.status -eq 'ready') {
      Write-Host "Passist gateway is ready on 127.0.0.1:3101."
      exit 0
    }
  } catch { }
  Start-Sleep -Milliseconds 500
}
throw 'Passist gateway did not become healthy within 15 seconds.'
