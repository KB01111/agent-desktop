param([string]$Exe = 'dist\companion\QuickQuestion.exe')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Security
$root = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString())
$profileDir = Join-Path $root 'AgentDesktop\QuickQuestion'
[IO.Directory]::CreateDirectory($profileDir) | Out-Null
$info = New-Object Diagnostics.ProcessStartInfo
$info.FileName = (Resolve-Path -LiteralPath $Exe).Path
$info.UseShellExecute = $false
$info.EnvironmentVariables['LOCALAPPDATA'] = $root
$server = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
$server.Start()
$port = $server.LocalEndpoint.Port
$profile = @{vendor='openai-compatible'; model='fixture'; url="http://127.0.0.1:$port/v1"; key='test-only-key'} | ConvertTo-Json -Compress
$bytes = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($profile), $null, 'CurrentUser')
[IO.File]::WriteAllBytes((Join-Path $profileDir 'quick-provider.bin'),$bytes)
function Get-LauncherControl([string]$Id) {
  $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,$Id)
  for ($i=0; $i -lt 30; $i++) {
    $control = $window.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
    if ($control) {break}
    Start-Sleep -Milliseconds 100
  }
  if (!$control) {
    $ids = $window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) |
      ForEach-Object { $_.Current.AutomationId }
    throw "Missing $Id, found $ids"
  }
  return $control
}
function Invoke-LauncherButton($Control) {
  $Control.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  Start-Sleep -Milliseconds 250
}
try {
  $proc = [Diagnostics.Process]::Start($info)
  $desktop = [Windows.Automation.AutomationElement]::RootElement
  $match = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$proc.Id)
  for ($i=0; $i -lt 80; $i++) {
    Start-Sleep -Milliseconds 150
    $window = $desktop.FindFirst([Windows.Automation.TreeScope]::Children,$match)
    if ($window -and $window.Current.Name -eq 'Quick Question') {break}
    if ($proc.HasExited) {throw 'Standalone launcher exited'}
  }
  Invoke-LauncherButton (Get-LauncherControl Mode)
  $option = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,('Quick Question ' + [char]0xb7 + ' API key'))
  $item = $null
  foreach ($popup in $desktop.FindAll([Windows.Automation.TreeScope]::Children,$match)) {
    $item = $popup.FindFirst([Windows.Automation.TreeScope]::Descendants,$option)
    if ($item) {break}
  }
  if (!$item) {throw 'No API key menu entry'}
  Invoke-LauncherButton $item
  $box = (Get-LauncherControl Question).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $box.SetValue('Standalone fixture')
  $accept = $server.AcceptTcpClientAsync()
  Invoke-LauncherButton (Get-LauncherControl Send)
  if (!$accept.Wait(8000)) {throw 'Provider did not receive the question'}
  $client = $accept.Result
  $client.ReceiveTimeout = 4000
  $stream = $client.GetStream()
  $reader = [IO.StreamReader]::new($stream)
  $headers = @()
  while ($line = $reader.ReadLine()) {$headers += $line}
  if ($headers[0] -ne 'POST /v1/chat/completions HTTP/1.1' -or
      $headers -notcontains 'Authorization: Bearer test-only-key') {throw 'Unexpected endpoint or missing credential'}
  $length = [int](($headers -match '^content-length:')[0].Split(':')[1])
  $buffer = New-Object char[] $length
  if ($reader.ReadBlock($buffer,0,$length) -ne $length) {throw 'Truncated request'}
  $body = (-join $buffer) | ConvertFrom-Json
  if ($body.messages[0].content -ne 'Standalone fixture' -or $body.model -ne 'fixture' -or $body.tools) {throw 'Unexpected request'}
  $response = '{"choices":[{"message":{"content":"Standalone answer verified"}}]}'
  $writer = [IO.StreamWriter]::new($stream,[Text.Encoding]::ASCII)
  $writer.WriteLine('HTTP/1.1 200 OK')
  $writer.WriteLine('Content-Type: application/json')
  $writer.WriteLine('Content-Length: ' + $response.Length)
  $writer.WriteLine('Connection: close')
  $writer.WriteLine()
  $writer.Write($response)
  $writer.Flush()
  $client.Dispose()
  Start-Sleep -Milliseconds 700
  if ((Get-LauncherControl Answers).Current.Name -ne 'Standalone answer verified') {throw 'Reply not displayed'}
  Invoke-LauncherButton (Get-LauncherControl Dismiss)
  if (!$proc.WaitForExit(6000)) {throw 'Standalone launcher did not close'}
  Write-Output 'Standalone launcher, encrypted provider, API key question, answer and exit passed.'
} finally {
  $server.Stop()
  if ($client) {$client.Dispose()}
  if ($proc -and !$proc.HasExited) {$proc.Kill(); $proc.WaitForExit()}
  $expected = [IO.Path]::GetFullPath($root)
  if ((Resolve-Path -LiteralPath $root).Path -eq $expected -and
      [IO.Path]::GetDirectoryName($expected) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and
      [IO.Path]::GetFileName($expected) -match '^[0-9a-f-]{36}$') {
    Remove-Item -LiteralPath $expected -Recurse -Force
  }
}
