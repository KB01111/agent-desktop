param(
  [string]$Python = "$env:LOCALAPPDATA\AgentDesktop\Freefall-0.3.1\Scripts\python.exe",
  [ValidateRange(1,65535)][int]$Port = 8766,
  [switch]$CheckOnly,
  [ValidatePattern('^[a-zA-Z0-9-]+:[a-zA-Z0-9][a-zA-Z0-9_./:-]{0,180}$')]
  [string]$Provider
)
$ErrorActionPreference = 'Stop'
if (!(Test-Path -LiteralPath $Python -PathType Leaf)) {
  throw 'Install Freefall first or pass -Python with its virtual environment interpreter.'
}
$old = @{}
foreach ($key in 'FREEFALL_MCP_TOKEN','FREEFALL_MCP_PORT','HELIOS_FREEFALL','FREEFALL_PROVIDER') {
  $old[$key] = [Environment]::GetEnvironmentVariable($key)
}
$server = $null
Push-Location (Join-Path $PSScriptRoot '..')
try {
  if (!$CheckOnly) {
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Agent Desktop build failed.' }
  }
  $env:FREEFALL_MCP_TOKEN = node -p "require('node:crypto').randomBytes(32).toString('hex')"
  if ($LASTEXITCODE -ne 0) { throw 'Node.js 24 is required.' }
  $env:FREEFALL_MCP_PORT = "$Port"
  $env:HELIOS_FREEFALL = '1'
  if ($Provider) {
    $env:FREEFALL_PROVIDER = $Provider
    & $Python -I -c 'import sys; from freefall.config import load_config; from freefall.providers import spec_problem; cfg = load_config(); sys.exit(spec_problem(cfg.provider) or int(cfg.provider != sys.argv[1]))' $Provider
    if ($LASTEXITCODE -ne 0) { throw 'Freefall could not select the requested vendor:model.' }
    Write-Host "Local Freefall MCP provider is $Provider. A connected Freefall app uses its own settings."
  }
  $server = Start-Process -FilePath $Python -ArgumentList '-I','-m','freefall','mcp','--http',"127.0.0.1:$Port" -WindowStyle Hidden -PassThru
  [Environment]::SetEnvironmentVariable('FREEFALL_PROVIDER', $old['FREEFALL_PROVIDER'])
  $deadline = (Get-Date).AddSeconds(45)
  do {
    Start-Sleep -Milliseconds 500
    if ($server.HasExited) { throw 'Freefall failed to start. Check the installation and local port.' }
    $listener = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if ($listener -and $listener.OwningProcess -ne $server.Id) {
      # Windows venv launchers can delegate to the base Python interpreter.
      $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
      if ($owner.ParentProcessId -ne $server.Id) { throw 'Freefall port already in use.' }
    }
    if ((Get-Date) -gt $deadline) { throw 'Freefall did not start in time.' }
  } until ($listener)
  if ($CheckOnly) {
    node --input-type=module -e "import { createFreefall } from 'helios-piharness/freefall'; const reply = await createFreefall(process.env.FREEFALL_MCP_TOKEN, Number(process.env.FREEFALL_MCP_PORT))('freefall_tasks', {}, async () => true, new AbortController().signal); if (reply.error) throw Error(reply.error); console.log('Freefall task list connection passed');"
    if ($LASTEXITCODE -ne 0) { throw 'Freefall MCP check failed.' }
    return
  }
  & '.\node_modules\.bin\lynxtron.cmd' dist/desktop
  if ($LASTEXITCODE -ne 0) { throw 'Agent Desktop failed to start.' }
} finally {
  if ($server -and !$server.HasExited) { Stop-Process -Id $server.Id }
  foreach ($key in $old.Keys) { [Environment]::SetEnvironmentVariable($key, $old[$key]) }
  Pop-Location
}
