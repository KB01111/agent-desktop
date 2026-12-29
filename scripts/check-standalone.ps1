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
function Find-LauncherWindow {
  $match = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$proc.Id)
  for ($i=0; $i -lt 80; $i++) {
    Start-Sleep -Milliseconds 150
    $window = $desktop.FindFirst([Windows.Automation.TreeScope]::Children,$match)
    if ($window -and $window.Current.Name -eq 'Quick Question') {return $window}
    if ($proc.HasExited) {throw 'Standalone launcher exited'}
  }
  throw 'Standalone launcher did not appear'
}
function Select-LauncherMode([string]$Mode) {
  $match = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$proc.Id)
  Invoke-LauncherButton (Get-LauncherControl Mode)
  $option = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,($Mode + ' ' + [char]0xb7 + ' API key'))
  $item = $null
  foreach ($popup in $desktop.FindAll([Windows.Automation.TreeScope]::Children,$match)) {
    $item = $popup.FindFirst([Windows.Automation.TreeScope]::Descendants,$option)
    if ($item) {break}
  }
  if (!$item) {throw 'No API key menu entry'}
  Invoke-LauncherButton $item
}
try {
  $proc = [Diagnostics.Process]::Start($info)
  $desktop = [Windows.Automation.AutomationElement]::RootElement
  $window = Find-LauncherWindow
  (Get-LauncherControl Question).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('Keep this draft')
  Invoke-LauncherButton (Get-LauncherControl Minimize)
  $second = [Diagnostics.Process]::Start($info)
  if (!$second.WaitForExit(5000)) { $second.Kill(); throw 'Duplicate standalone instance' }
  $window = Find-LauncherWindow
  if ((Get-LauncherControl Question).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -ne 'Keep this draft') {throw 'Reopening lost the draft'}
  Select-LauncherMode 'Quick Question'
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

  # A disposable host expires each request while its native dialog is open.
  # No user input should be necessary to restore the composer.
  $copy = Join-Path $root 'QuickQuestion.exe'
  Copy-Item -LiteralPath $info.FileName -Destination $copy
  $info.FileName = $copy
  @'
const fs = require('node:fs');
const send = data => console.log(JSON.stringify(data));
require('node:readline').createInterface({input: process.stdin}).on('line', line => {
  const r = JSON.parse(line);
  if (r.approval) fs.writeFileSync('late-decision', 'unexpected decision');
  if (!r.text) return;
  const kind = r.text === 'exit' ? 'confirm' : r.text;
  send({id:r.id, approval:r.id, kind, message:'Synthetic test. Do not approve.'});
  const timer = setInterval(() => {
    if (!fs.existsSync(r.text + '.expire')) return;
    clearInterval(timer);
    if (r.text === 'exit') process.exit(0);
    send({id:r.id, error:'Expired ' + r.text});
  }, 50);
  timer.unref();
});
send({show:true});
'@ | Set-Content -LiteralPath (Join-Path $root 'standalone.cjs') -Encoding ASCII
  $proc = [Diagnostics.Process]::Start($info)
  $window = Find-LauncherWindow
  Select-LauncherMode 'Pi agent'
  Add-Type 'using System; using System.Runtime.InteropServices; public class PromptOwner { [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr hwnd); }'
  $owner = [IntPtr]$window.Current.NativeWindowHandle
  foreach ($kind in 'confirm','folder','exit') {
    (Get-LauncherControl Question).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($kind)
    Invoke-LauncherButton (Get-LauncherControl Send)
    for ($i=0; $i -lt 40 -and [PromptOwner]::IsWindowEnabled($owner); $i++) {Start-Sleep -Milliseconds 100}
    if ([PromptOwner]::IsWindowEnabled($owner)) {throw "Missing $kind dialog"}
    New-Item -ItemType File -Path (Join-Path $root "$kind.expire") | Out-Null
    if ($kind -eq 'exit') {
      $match = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$proc.Id)
      $message = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'Quick Question stopped. Check Node.js 24 and the companion files.')
      for ($i=0; $i -lt 40 -and !$alert; $i++) {
        Start-Sleep -Milliseconds 100
        foreach ($popup in $desktop.FindAll([Windows.Automation.TreeScope]::Children,$match)) {
          $label = $popup.FindFirst([Windows.Automation.TreeScope]::Descendants,$message)
          if ($label) {$alert = [Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($label); break}
        }
      }
      if (!$alert) {throw 'Approval blocked host exit'}
      if ($alert.Current.ProcessId -ne $proc.Id -or $alert.Current.ClassName -ne '#32770') {throw 'Expected test host alert'}
      $alert.GetCurrentPattern([Windows.Automation.WindowPattern]::Pattern).Close()
      break
    }
    for ($i=0; $i -lt 40 -and ![PromptOwner]::IsWindowEnabled($owner); $i++) {Start-Sleep -Milliseconds 100}
    if (![PromptOwner]::IsWindowEnabled($owner)) {throw "Expired $kind dialog still blocking the launcher"}
    if ((Get-LauncherControl Notice).Current.Name -ne "Expired $kind") {throw 'Missing timeout response'}
    if (Test-Path -LiteralPath (Join-Path $root 'late-decision')) {throw 'Stale approval sent'}
  }
  if (!$proc.WaitForExit(6000)) {throw 'Approval fixture did not close'}
  Write-Output 'Expired confirmations, folder requests and host exit released the launcher.'
} finally {
  $server.Stop()
  if ($client) {$client.Dispose()}
  if ($proc -and !$proc.HasExited) {$proc.Kill(); $proc.WaitForExit(); Start-Sleep -Milliseconds 300}
  $expected = [IO.Path]::GetFullPath($root)
  if ((Resolve-Path -LiteralPath $root).Path -eq $expected -and
      [IO.Path]::GetDirectoryName($expected) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and
      [IO.Path]::GetFileName($expected) -match '^[0-9a-f-]{36}$') {
    Remove-Item -LiteralPath $expected -Recurse -Force
  }
}
