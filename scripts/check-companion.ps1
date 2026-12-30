param([string]$Exe = 'dist\companion\QuickQuestion.exe', [string]$Screenshot, [switch]$LiveGemini, [switch]$Keyboard)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
$root = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString())
[IO.Directory]::CreateDirectory($root) | Out-Null
$info = New-Object Diagnostics.ProcessStartInfo
$info.FileName = (Resolve-Path -LiteralPath $Exe).Path
# Exercise the exact packaged capture and encoding code against a synthetic
# window. No desktop content or provider calls are needed for this check.
Add-Type -AssemblyName System.Drawing,System.Windows.Forms,PresentationCore
$fixture = [Windows.Forms.Form]::new()
$fixture.FormBorderStyle = 'None'
$fixture.Size = [Drawing.Size]::new(240,160)
$fixture.BackColor = [Drawing.Color]::Orange
$fixture.ShowInTaskbar = $false
$fixture.StartPosition = 'Manual'
$fixture.Location = [Drawing.Point]::new(0,0)
try {
  $fixture.Show()
  $fixture.Refresh()
  [Windows.Forms.Application]::DoEvents()
  Start-Sleep -Milliseconds 100
  $capture = [Reflection.Assembly]::LoadFile($info.FileName).GetType('Capture')
  $frame = $capture.GetMethod('Read').Invoke($null, @('Window', $fixture.Handle))
  $encoded = $capture.GetMethod('Encode').Invoke($null, @($frame))
  $stream = [IO.MemoryStream]::new([Convert]::FromBase64String($encoded))
  $bitmap = [Drawing.Bitmap]::new($stream)
  try {
    $pixel = $bitmap.GetPixel(120,80)
    if ($pixel.ToArgb() -ne $fixture.BackColor.ToArgb()) {throw "Window capture mismatch, received $pixel"}
  } finally { $bitmap.Dispose(); $stream.Dispose() }
  Write-Output 'Native window capture and PNG encoding passed.'
} finally { $fixture.Dispose() }
$info.Arguments = '"' + $root + '"'
$info.UseShellExecute = $false
$info.RedirectStandardInput = $true
$info.RedirectStandardOutput = $true
$info.StandardOutputEncoding = New-Object Text.UTF8Encoding($false)
$proc = [Diagnostics.Process]::Start($info)
function Find-Control([string]$Name, [switch]$Optional) {
  $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,$Name)
  $control = $window.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
  if (!$control -and !$Optional) {throw "Missing $Name"}
  return $control
}
function Invoke-Control([string]$Name) {
  (Find-Control $Name).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  Start-Sleep -Milliseconds 180
}
function Read-Request([int]$Timeout = 4000) {
  $read = $proc.StandardOutput.ReadLineAsync()
  if (!$read.Wait($Timeout)) {throw 'No request received'}
  return ($read.Result | ConvertFrom-Json)
}
try {
  $proc.StandardInput.WriteLine('{"show":true,"id":5}')
  $ack = Read-Request 20000
  if (!$ack.shown -or $ack.id -ne 5) {throw 'Panel did not confirm opening'}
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
  function Save-LauncherFrame([string]$Suffix) {
    if (!$Screenshot) {return}
    Add-Type -AssemblyName System.Drawing
    if (!('WindowCapture' -as [type])) {
      Add-Type 'using System; using System.Runtime.InteropServices; public class WindowCapture { [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd,IntPtr target,uint flags); }'
    }
    $rect = $window.Current.BoundingRectangle
    $bmp = [Drawing.Bitmap]::new([int]$rect.Width,[int]$rect.Height)
    $graphics = [Drawing.Graphics]::FromImage($bmp)
    $dc = $graphics.GetHdc()
    try { [WindowCapture]::PrintWindow([IntPtr]$window.Current.NativeWindowHandle,$dc,2) | Out-Null }
    finally { $graphics.ReleaseHdc($dc) }
    $bmp.Save([IO.Path]::ChangeExtension($Screenshot,$Suffix),[Drawing.Imaging.ImageFormat]::Png)
    $graphics.Dispose()
    $bmp.Dispose()
  }
  Save-LauncherFrame 'png'
  if ((Find-Control Send).Current.Name -ne 'Select an area') {throw 'Missing capture action'}
  if ((Find-Control Question).Current.Name -ne 'Ask anything') {throw 'Missing initial prompt label'}
  $inputBox = (Find-Control Question).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $inputBox.SetValue('Hello ' + [char]0x00e5)
  if ((Find-Control Send).Current.Name -ne 'Send') {throw 'Typing did not switch to Send'}
  Invoke-Control Mode
  $popupCondition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ClassNameProperty,'Popup')
  $popup = $window.FindFirst([Windows.Automation.TreeScope]::Descendants,$popupCondition)
  if (!$popup) {throw 'Missing mode menu'}
  $choices = $popup.FindAll([Windows.Automation.TreeScope]::Descendants,
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ClassNameProperty,'MenuItem'))
  if ($choices.Count -ne 6 -or $choices[0].Current.Name -ne (Find-Control Mode).Current.Name) {throw 'Wrong mode choices'}
  $menuHandle = [IntPtr]$popup.Current.NativeWindowHandle
  $null = [CompanionKeys]::PostMessage($menuHandle,0x100,[IntPtr]0x28,[IntPtr]0)
  Start-Sleep -Milliseconds 100
  $null = [CompanionKeys]::PostMessage($menuHandle,0x100,[IntPtr]0x1B,[IntPtr]0)
  Start-Sleep -Milliseconds 180
  if ($window.FindFirst([Windows.Automation.TreeScope]::Descendants,$popupCondition) -or $inputBox.Current.Value -ne ('Hello ' + [char]0x00e5)) {throw 'Escape did not dismiss the menu and preserve the draft'}
  Invoke-Control Local
  if ((Find-Control Question).Current.Name -ne 'Find apps and files' -or $inputBox.Current.Value) {throw 'Draft leaked into local search'}
  $inputBox.SetValue('DefinitelyMissing-' + [Guid]::NewGuid())
  for ($i=0; $i -lt 50 -and (Find-Control Notice).Current.Name -notlike 'No matching*'; $i++) {Start-Sleep -Milliseconds 100}
  if ((Find-Control Send).Current.IsEnabled -or (Find-Control Notice).Current.Name -notlike 'No matching*') {throw 'Local query can be submitted without results'}
  $inputBox.SetValue('PowerShell')
  Start-Sleep -Milliseconds 200
  if ((Find-Control Send).Current.IsEnabled) {Save-LauncherFrame 'local.png'}
  Invoke-Control Mode
  if ($inputBox.Current.Value -ne ('Hello ' + [char]0x00e5)) {throw 'Local search lost the draft'}
  Invoke-Control Pin
  if ((Find-Control Pin).Current.Name -ne 'Hide when switching apps') {throw 'Missing pin state'}
  Invoke-Control Pin
  $textPattern = (Find-Control Question).GetCurrentPattern([Windows.Automation.TextPattern]::Pattern)
  $textPattern.DocumentRange.Select()
  Start-Sleep -Milliseconds 150
  Save-LauncherFrame 'selection.png'
  Invoke-Control Send
  $message = Read-Request
  if ($message.mode -ne 'Gemini' -or $message.image -or $message.profile -or $message.text -ne ('Hello ' + [char]0x00e5)) {throw 'Unexpected request'}
  $proc.StandardInput.WriteLine((@{id=$message.id;delta='Partial answer'}|ConvertTo-Json -Compress))
  Start-Sleep -Milliseconds 250
  if ((Find-Control Answers).Current.IsOffscreen -or (Find-Control Send).Current.Name -ne 'Stop') {throw 'Streaming not visible or stoppable'}
  Invoke-Control Send
  if ((Read-Request).mode -ne 'Cancel') {throw 'Streaming was not cancelled'}
  $proc.StandardInput.WriteLine((@{id=$message.id;text='Late reply'}|ConvertTo-Json -Compress))
  Start-Sleep -Milliseconds 150
  if ($inputBox.Current.Value -ne $message.text -or (Find-Control Question).Current.Name -ne 'Ask anything') {throw 'Partial or stale answer survived cancellation'}
  Invoke-Control Send
  $message = Read-Request
  $proc.StandardInput.WriteLine((@{id=$message.id;delta='Native test'}|ConvertTo-Json -Compress))
  $proc.StandardInput.WriteLine((@{id=$message.id;text='Native test response'}|ConvertTo-Json -Compress))
  Start-Sleep -Milliseconds 300
  if ($inputBox.Current.Value -or (Find-Control Answers).Current.IsOffscreen) {throw 'Answer did not render'}
  if ((Find-Control Answers).Current.Name -ne 'Native test response') {throw 'Missing accessible answer'}
  Save-LauncherFrame 'answer.png'
  if ((Find-Control Send).Current.Name -ne 'Select an area' -or (Find-Control Question).Current.Name -ne 'Ask a follow-up') {throw 'Follow-up composer did not reset'}
  $inputBox.SetValue('Follow up')
  Invoke-Control Send
  $message = Read-Request
  $proc.StandardInput.WriteLine((@{id=$message.id;text=('A long answer. ' * 300)}|ConvertTo-Json -Compress))
  Start-Sleep -Milliseconds 350
  $scroll = (Find-Control Answers).GetCurrentPattern([Windows.Automation.ScrollPattern]::Pattern)
  if (!$scroll.Current.VerticallyScrollable -or $scroll.Current.VerticalScrollPercent -le 0 -or $scroll.Current.VerticalScrollPercent -ge 95) {throw 'Wrong long answer position'}
  if ((Find-Control Send).Current.IsOffscreen) {throw 'Composer clipped'}
  Save-LauncherFrame 'long.png'
  $inputBox.SetValue('Keep my reading position')
  Invoke-Control Send
  $message = Read-Request
  $streamText = 'A streaming answer with several lines. ' * 180
  $proc.StandardInput.WriteLine((@{id=$message.id;delta=$streamText}|ConvertTo-Json -Compress))
  Start-Sleep -Milliseconds 350
  $scroll.SetScrollPercent(-1,75)
  Start-Sleep -Milliseconds 200
  $proc.StandardInput.WriteLine((@{id=$message.id;text=$streamText}|ConvertTo-Json -Compress))
  Start-Sleep -Milliseconds 350
  if ([Math]::Abs($scroll.Current.VerticalScrollPercent - 75) -gt 4) {throw 'Final reply moved the reader away from the streamed passage'}
  Invoke-Control Configure
  Save-LauncherFrame 'settings.png'
  $vendor = Find-Control Vendor
  if ($vendor.Current.Name -ne 'Provider' -or $vendor.Current.LabeledBy.Current.Name -ne 'Provider') {throw 'Missing provider label'}
  $dropdown = $vendor.GetCurrentPattern([Windows.Automation.ExpandCollapsePattern]::Pattern)
  $dropdown.Expand()
  Start-Sleep -Milliseconds 250
  $provider = $vendor.FindFirst([Windows.Automation.TreeScope]::Descendants,
    [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'anthropic'))
  if (!$provider) {throw 'Missing provider choice'}
  $provider.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select()
  $dropdown.Collapse()
  if ((Find-Control Endpoint).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -ne 'https://api.anthropic.com/v1') {throw 'Wrong endpoint'}
  if ((Find-Control Secret).Current.IsPassword -ne $true) {throw 'Expected masked key'}
  Invoke-Control Save
  if ((Find-Control Notice).Current.Name -notlike 'Enter a valid model*') {throw 'Missing validation status'}
  (Find-Control Model).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('fixture-model')
  Invoke-Control Save
  if ((Find-Control Notice).Current.Name -notlike 'Enter the API key*') {throw 'Missing API key guidance'}
  Save-LauncherFrame 'validation.png'
  (Find-Control Secret).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue('fixture-secret')
  Invoke-Control Save
  if ((Read-Request).mode -ne 'Reset') {throw 'Provider change did not reset the conversation'}
  $saved = Join-Path $root 'quick-provider.bin'
  if ([Text.Encoding]::UTF8.GetString([IO.File]::ReadAllBytes($saved)).Contains('fixture-secret')) {throw 'Unencrypted key'}
  $inputBox.SetValue('Test the selected model')
  Invoke-Control Send
  $request = Read-Request
  if ($request.mode -ne 'Pi' -or $request.profile.key -ne 'fixture-secret' -or $request.profile.model -ne 'fixture-model' -or $request.profile.vendor -ne 'anthropic') {throw 'Wrong provider'}
  # This is a private pipe with the test as its only host. Verify that even
  # the embedded panel yields the desktop before acknowledging a tool.
  Add-Type @'
using System;
using System.Runtime.InteropServices;
public class TestApproval {
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint command);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hwnd, int id);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
}
'@
  $proc.StandardInput.WriteLine((@{id=$request.id; approval=32; kind='desktop'; message='Fixture only'} | ConvertTo-Json -Compress))
  for ($i=0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 100
    $prompt = [TestApproval]::GetWindow($handle,6)
    if ($prompt -ne $handle -and $prompt -ne [IntPtr]::Zero) {break}
  }
  if ([TestApproval]::GetWindow($prompt,4) -ne $handle) {throw 'Missing owned tool prompt'}
  $dialog = [Windows.Automation.AutomationElement]::FromHandle($prompt)
  if ($dialog.Current.ProcessId -ne $proc.Id -or $dialog.Current.Name -ne 'Allow once?') {throw 'Unexpected window'}
  $ok = [TestApproval]::GetDlgItem($prompt,1)
  if ($ok -eq [IntPtr]::Zero) {throw 'Missing confirmation button'}
  $null = [CompanionKeys]::PostMessage($ok,0xF5,[IntPtr]0,[IntPtr]0)
  $decision = Read-Request
  if ($decision.approval -ne 32 -or $decision.decision -ne 'allow' -or [TestApproval]::IsWindowVisible($handle)) {throw 'Launcher obstructs desktop tool'}
  $proc.StandardInput.WriteLine((@{id=$request.id; text='Desktop test complete'} | ConvertTo-Json -Compress))
  Start-Sleep -Milliseconds 350
  if (![TestApproval]::IsWindowVisible($handle) -or (Find-Control Answers).Current.Name -ne 'Desktop test complete') {throw 'Launcher did not return after desktop tool'}
  $inputBox.SetValue('Cancel this request')
  Invoke-Control Send
  if ((Read-Request).mode -ne 'Pi') {throw 'Expected Pi follow-up'}
  Invoke-Control Send
  if ((Read-Request).mode -ne 'Cancel') {throw 'Expected cancellation'}
  Invoke-Control Configure
  Invoke-Control Forget
  if ((Read-Request).mode -ne 'Reset' -or (Test-Path -LiteralPath $saved)) {throw 'Provider was not removed'}
  Invoke-Control Dismiss
  if ((Read-Request).mode -ne 'Reset') {throw 'Session was not cleared'}
  Write-Output 'Companion UI, IPC, answer, settings and dismissal passed.'
  $proc.StandardInput.Close()
  if (!$proc.WaitForExit(5000)) {throw 'Panel failed to exit'}
  $autoFile = Join-Path $root 'auto-window.enabled'
  if (!$Keyboard) { [IO.File]::WriteAllText($autoFile, '1') }
  $fixture = [Windows.Forms.Form]::new()
  $fixture.FormBorderStyle = 'None'
  $fixture.Size = [Drawing.Size]::new(240,160)
  $fixture.BackColor = [Drawing.Color]::Orange
  $fixture.Show()
  $proc = [Diagnostics.Process]::Start($info)
  function Open-WithFixture([switch]$Hotkey) {
    $fixture.Activate()
    $fixture.Refresh()
    [Windows.Forms.Application]::DoEvents()
    if ($capture.GetMethod('GetForegroundWindow').Invoke($null,@()) -ne $fixture.Handle) {throw 'Fixture not focused'}
    $timer = [Diagnostics.Stopwatch]::StartNew()
    if ($Hotkey) {
      [Windows.Forms.SendKeys]::SendWait($keys)
      while ($capture.GetMethod('GetForegroundWindow').Invoke($null,@()) -eq $fixture.Handle -and $timer.ElapsedMilliseconds -lt 4000) {
        [Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 10
      }
      Write-Output "Hotkey changed foreground in $($timer.ElapsedMilliseconds) ms"
    } else {
      $proc.StandardInput.WriteLine('{"show":true,"id":6}')
      $read = $proc.StandardOutput.ReadLineAsync()
      while (!$read.IsCompleted -and $timer.ElapsedMilliseconds -lt 20000) {
        [Windows.Forms.Application]::DoEvents()
        Start-Sleep -Milliseconds 10
      }
      if (!$read.IsCompleted -or !($read.Result | ConvertFrom-Json).shown) {throw 'No show acknowledgement'}
      Write-Output "Panel acknowledged in $($timer.ElapsedMilliseconds) ms"
    }
    $match = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$proc.Id)
    $script:window = [Windows.Automation.AutomationElement]::RootElement.FindFirst([Windows.Automation.TreeScope]::Children,$match)
    if ($Keyboard -and !$Hotkey) {
      Invoke-Control Share
      $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,'Auto-attach window on open')
      $option = $null
      foreach ($owned in [Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children,$match)) {
        $option = $owned.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
        if ($option) {break}
      }
      if (!$option -or $option.Current.ProcessId -ne $proc.Id) {throw 'Missing auto-attach option'}
      $option.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
      Start-Sleep -Milliseconds 150
      if (!(Test-Path -LiteralPath $autoFile)) {throw 'Auto-attach preference was not saved'}
    }
    for ($i=0; $i -lt 100; $i++) {
      [Windows.Forms.Application]::DoEvents()
      Start-Sleep -Milliseconds 25
      try { if ((Find-Control Attachment).Current.Name -eq 'Remove Previous window') {return} }
      catch { if ($_.Exception.Message -ne 'Missing Attachment') {throw} }
    }
    throw "Missing automatic preview: $((Find-Control Notice).Current.Name)"
  }
  Open-WithFixture
  Invoke-Control Attachment
  $preview = Find-Control Attachment -Optional
  if ($preview -and !$preview.Current.IsOffscreen) {throw 'Attachment preview remained after removal'}
  $box = (Find-Control Question).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $box.SetValue('Text only after removing the attachment')
  Invoke-Control Send
  $removed = Read-Request
  if ($removed.text -ne 'Text only after removing the attachment' -or $null -ne $removed.image -or $null -ne $removed.context) {
    throw 'Expected a text-only request after removing the attachment'
  }
  $proc.StandardInput.WriteLine((@{id=$removed.id;text='Text-only answer'} | ConvertTo-Json -Compress))
  for ($i=0; $i -lt 40 -and (Find-Control Send).Current.Name -eq 'Stop'; $i++) {Start-Sleep -Milliseconds 100}
  if ((Find-Control Answers).Current.Name -ne 'Text-only answer') {throw 'Text-only answer did not render'}
  if ($Keyboard) {
    $keys = switch ((Find-Control Shortcut).Current.Name) {
      'Alt + Space' { '% ' }
      'Ctrl + Alt + Space' { '^% ' }
      default {throw 'No available shortcut'}
    }
    if ($capture.GetMethod('GetForegroundWindow').Invoke($null,@()) -ne [IntPtr]$window.Current.NativeWindowHandle) {throw 'Panel lost focus'}
    [Windows.Forms.SendKeys]::SendWait('{ESC}')
    Start-Sleep -Milliseconds 300
    [Windows.Forms.Application]::DoEvents()
    if ($capture.GetMethod('GetForegroundWindow').Invoke($null,@()) -ne $fixture.Handle) {throw 'Escape did not restore focus'}
  } else { Invoke-Control Minimize }
  Open-WithFixture -Hotkey:$Keyboard
  if (!(Find-Control Question).Current.HasKeyboardFocus) {throw 'Composer did not get focus'}
  Save-LauncherFrame 'automatic.png'
  $box = (Find-Control Question).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $box.SetValue('What color is this?')
  Invoke-Control Send
  $sent = Read-Request
  if ($sent.context -ne 'Window' -or !$sent.image) {throw 'Missing automatic screenshot'}
  $stream = [IO.MemoryStream]::new([Convert]::FromBase64String($sent.image))
  $bitmap = [Drawing.Bitmap]::new($stream)
  try {
    if ($bitmap.Width -ne 240 -or $bitmap.Height -ne 160 -or $bitmap.GetPixel(120,80).ToArgb() -ne $fixture.BackColor.ToArgb()) {throw 'Wrong automatic screenshot'}
  } finally { $bitmap.Dispose(); $stream.Dispose() }
  if ($LiveGemini) {
    # Only forward the verified test window. Never send a desktop capture.
    $answer = $sent.image | node --input-type=module -e "
      import { quickQuestion } from './src/main/desktop/gemini.ts';
      import { readFileSync } from 'node:fs';
      const png = readFileSync(0,'utf8').trim();
      console.log(await quickQuestion('What color fills this image? Reply with one word.', png, AbortSignal.timeout(90000)));
    "
    if ($LASTEXITCODE -ne 0 -or $answer.Trim() -notmatch '^orange[.]?$') {throw 'Gemini did not recognize the fixture'}
    Write-Output 'Live Gemini recognized the captured test window.'
  }
  $proc.StandardInput.WriteLine((@{id=$sent.id;text='Orange'} | ConvertTo-Json -Compress))
  Start-Sleep -Milliseconds 350
  $box.SetValue('Follow up')
  Invoke-Control Send
  $next = Read-Request
  if ($next.image -or $next.context -or $next.text -ne 'Follow up') {throw 'Attachment leaked into follow-up'}
  Write-Output 'Automatic window preview, removal, reopen, PNG payload and one-shot follow-up passed.'
} finally {
  $proc.StandardInput.Close()
  if (!$proc.WaitForExit(3000)) {$proc.Kill()}
  if ($fixture) {$fixture.Dispose()}
  if ($autoFile -and (Test-Path -LiteralPath $autoFile)) {Remove-Item -LiteralPath $autoFile}
  $profile = Join-Path $root 'quick-provider.bin'
  if (Test-Path -LiteralPath $profile) {Remove-Item -LiteralPath $profile}
  [IO.Directory]::Delete($root)
}
