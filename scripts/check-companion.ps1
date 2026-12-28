param([string]$Exe = 'dist\companion\QuickQuestion.exe', [string]$Screenshot)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$root = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString())
[IO.Directory]::CreateDirectory($root) | Out-Null
$info = New-Object Diagnostics.ProcessStartInfo
$info.FileName = (Resolve-Path -LiteralPath $Exe).Path
$info.Arguments = '"' + $root + '"'
$info.UseShellExecute = $false
$info.RedirectStandardInput = $true
$info.RedirectStandardOutput = $true
$info.StandardOutputEncoding = New-Object Text.UTF8Encoding($false)
$proc = [Diagnostics.Process]::Start($info)
function Find-Control([string]$Name) {
  $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,$Name)
  $control = $window.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
  if (!$control) {throw "Missing $Name"}
  return $control
}
function Invoke-Control([string]$Name) {
  (Find-Control $Name).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  Start-Sleep -Milliseconds 180
}
function Read-Request {
  $read = $proc.StandardOutput.ReadLineAsync()
  if (!$read.Wait(4000)) {throw 'No request received'}
  return ($read.Result | ConvertFrom-Json)
}
try {
  $proc.StandardInput.WriteLine('{"show":true}')
  $match = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$proc.Id)
  for ($i=0; $i -lt 50; $i++) {
    Start-Sleep -Milliseconds 120
    $window = [Windows.Automation.AutomationElement]::RootElement.FindFirst([Windows.Automation.TreeScope]::Children,$match)
    if ($window -and $window.Current.Name -eq 'Quick Question') {break}
  }
  Write-Output (Find-Control Shortcut).Current.Name
  Add-Type 'using System; using System.Runtime.InteropServices; public class CompanionKeys { [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd,int message,IntPtr w,IntPtr l); }'
  $handle = [IntPtr]$window.Current.NativeWindowHandle
  $null = [CompanionKeys]::PostMessage($handle,0x312,[IntPtr]1,[IntPtr]0)
  Start-Sleep -Milliseconds 250
  $null = [CompanionKeys]::PostMessage($handle,0x312,[IntPtr]1,[IntPtr]0)
  Start-Sleep -Milliseconds 350
  if ($Screenshot) {
    Add-Type -AssemblyName System.Drawing
    Add-Type 'using System; using System.Runtime.InteropServices; public class WindowCapture { [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd,IntPtr target,uint flags); }'
    $rect = $window.Current.BoundingRectangle
    $bmp = [Drawing.Bitmap]::new([int]$rect.Width,[int]$rect.Height)
    $graphics = [Drawing.Graphics]::FromImage($bmp)
    $dc = $graphics.GetHdc()
    try { [WindowCapture]::PrintWindow([IntPtr]$window.Current.NativeWindowHandle,$dc,2) | Out-Null }
    finally { $graphics.ReleaseHdc($dc) }
    $bmp.Save($Screenshot,[Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose()
    $bmp.Dispose()
  }
  $inputBox = (Find-Control Question).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $inputBox.SetValue('Hello ' + [char]0x00e5)
  Invoke-Control Send
  $message = Read-Request
  if ($message.mode -ne 'Gemini' -or $message.image -or $message.profile -or $message.text -ne ('Hello ' + [char]0x00e5)) {throw 'Unexpected request'}
  $proc.StandardInput.WriteLine((@{id=$message.id;text='Native test response'}|ConvertTo-Json -Compress))
  Start-Sleep -Milliseconds 300
  if ($inputBox.Current.Value -or (Find-Control Answers).Current.IsOffscreen) {throw 'Answer did not render'}
  Invoke-Control Configure
  if ((Find-Control Secret).Current.IsPassword -ne $true) {throw 'Expected masked key'}
  (Find-Control Model).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('fixture-model')
  (Find-Control Secret).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('fixture-secret')
  Invoke-Control Save
  if ((Read-Request).mode -ne 'Reset') {throw 'Provider change did not reset the conversation'}
  $saved = Join-Path $root 'quick-provider.bin'
  if ([Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($saved)).Contains('fixture-secret')) {throw 'Unencrypted key'}
  $inputBox.SetValue('Test the selected model')
  Invoke-Control Send
  $request = Read-Request
  if ($request.mode -ne 'Pi' -or $request.profile.key -ne 'fixture-secret' -or $request.profile.model -ne 'fixture-model') {throw 'Wrong provider'}
  Invoke-Control Send
  if ((Read-Request).mode -ne 'Cancel') {throw 'Expected cancellation'}
  Invoke-Control Configure
  Invoke-Control Forget
  if ((Read-Request).mode -ne 'Reset' -or (Test-Path -LiteralPath $saved)) {throw 'Provider was not removed'}
  Invoke-Control Dismiss
  if ((Read-Request).mode -ne 'Reset') {throw 'Session was not cleared'}
  Write-Output 'Companion UI, IPC, answer, settings and dismissal passed.'
} finally {
  $proc.StandardInput.Close()
  if (!$proc.WaitForExit(3000)) {$proc.Kill()}
  $profile = Join-Path $root 'quick-provider.bin'
  if (Test-Path -LiteralPath $profile) {Remove-Item -LiteralPath $profile}
  [IO.Directory]::Delete($root)
}
