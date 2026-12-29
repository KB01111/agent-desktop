param([switch]$LiveGemini,[switch]$Packaged,[string]$Standalone,[switch]$Keyboard)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class QuickPanel {
  delegate bool Visit(IntPtr hwnd, IntPtr param);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit callback, IntPtr param);
  [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr hwnd, out int pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder name, int len);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd,int message,IntPtr w,IntPtr l);
  public static IntPtr Find(int process) {
    IntPtr result = IntPtr.Zero;
    EnumWindows((hwnd, param) => {
      int pid;
      GetWindowThreadProcessId(hwnd, out pid);
      if (pid != process) return true;
      var name = new StringBuilder(128);
      GetWindowText(hwnd, name, 128);
      if (name.ToString() != "Quick Question") return true;
      result = hwnd;
      return false;
    }, IntPtr.Zero);
    return result;
  }
}
'@
function Get-PanelControl([string]$Id) {
  $match = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,$Id)
  $control = $window.FindFirst([Windows.Automation.TreeScope]::Descendants,$match)
  if (!$control) {throw "Missing control $Id"}
  return $control
}
function Switch-Panel([bool]$Visible) {
  # Exercise the native hotkey handler without typing into other applications.
  if (![QuickPanel]::PostMessage($handle,0x312,[IntPtr]1,[IntPtr]0)) {throw 'Could not toggle companion'}
  for ($i=0; $i -lt 50; $i++) {
    Start-Sleep -Milliseconds 100
    if ([QuickPanel]::IsWindowVisible($handle) -eq $Visible) {return}
  }
  throw "Expected visible=$Visible"
}
function Focus-Desktop {
  $null = [QuickPanel]::SetForegroundWindow($app.MainWindowHandle)
  Start-Sleep -Milliseconds 400
  if ([QuickPanel]::GetForegroundWindow() -ne $app.MainWindowHandle) {throw 'Could not activate desktop'}
}
function Toggle-Pin {
  (Get-PanelControl Pin).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  Start-Sleep -Milliseconds 200
}
function Send-PanelKeys([IntPtr]$Target,[string]$Keys) {
  if ([QuickPanel]::GetForegroundWindow() -ne $Target) {throw "Focus changed before keyboard test $Keys"}
  [Windows.Forms.SendKeys]::SendWait($Keys)
  Start-Sleep -Milliseconds 400
}
function Send-LiveQuestion([string]$Question,[string]$Expected) {
  $box.SetValue($Question)
  (Get-PanelControl Send).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  for ($n=0; $n -lt 320; $n++) {
    Start-Sleep -Milliseconds 500
    if (!$box.Current.Value) {
      if ((Get-PanelControl Answers).Current.Name.Trim() -ne $Expected) {throw 'Unexpected Gemini answer'}
      return
    }
    if ($n -gt 3 -and !$box.Current.IsReadOnly) {throw (Get-PanelControl Notice).Current.Name}
  }
  throw 'No Gemini reply'
}
function Test-LiveConversation {
  Send-LiveQuestion 'What is 23 plus 14? Respond only with the number.' '37'
  Send-LiveQuestion 'Add 5 to your previous answer. Respond only with the number.' '42'
  Write-Output 'Live Gemini question and follow-up passed.'
}
if (Get-Process lynxtron,QuickQuestion,'Agent Desktop' -ErrorAction SilentlyContinue) {throw 'Close existing test instances before this check'}
if ($Standalone) {
  $child = [Diagnostics.Process]::Start((Resolve-Path -LiteralPath $Standalone).Path)
  try {
    for ($i=0; $i -lt 100; $i++) {
      Start-Sleep -Milliseconds 150
      if ($child.HasExited) {throw 'Standalone exited during startup'}
      $handle = [QuickPanel]::Find($child.Id)
      if ([QuickPanel]::IsWindowVisible($handle)) {break}
    }
    if (![QuickPanel]::IsWindowVisible($handle)) {throw 'Standalone did not open'}
    Start-Sleep -Milliseconds 400
    $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
    $box = (Get-PanelControl Question).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
    if ($LiveGemini) {Test-LiveConversation}
    (Get-PanelControl Dismiss).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    if (!$child.WaitForExit(6000)) {throw 'Standalone did not exit'}
    Write-Output 'Standalone startup and shutdown passed.'
  } finally {
    if (!$child.HasExited) { $child.Kill(); $child.WaitForExit() }
  }
  return
}
$root = if ($Packaged) { 'dist/win-unpacked' } else { 'dist' }
$panelPath = (Resolve-Path "$root/companion/QuickQuestion.exe").Path
if ($Packaged) {
  $app = [Diagnostics.Process]::Start((Resolve-Path "$root/Agent Desktop.exe").Path)
} else {
  $exe = (Resolve-Path 'node_modules/@lynx-js/lynxtron/dist/devtool/lynxtron.exe').Path
  $app = [Diagnostics.Process]::Start($exe,'dist/desktop')
}
try {
  for ($i=0; $i -lt 100; $i++) {
    Start-Sleep -Milliseconds 200
    if ($app.HasExited) {throw 'Desktop exited during startup'}
    $app.Refresh()
    $child = Get-Process QuickQuestion -ErrorAction SilentlyContinue |
      Where-Object { $_.Path -eq $panelPath } | Select-Object -First 1
    if ($child -and $app.MainWindowHandle -ne [IntPtr]::Zero) {
      $handle = [QuickPanel]::Find($child.Id)
      if ($handle -ne [IntPtr]::Zero) {break}
    }
  }
  if (!$handle -or $handle -eq [IntPtr]::Zero) {throw 'No companion owned by this build'}
  Focus-Desktop
  Switch-Panel $true
  Start-Sleep -Milliseconds 450
  $window = [Windows.Automation.AutomationElement]::FromHandle($handle)
  $box = (Get-PanelControl Question).GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern)
  $shortcut = (Get-PanelControl Shortcut).Current.Name
  if (!(Get-PanelControl Question).Current.HasKeyboardFocus) {throw 'Composer did not get focus'}
  $box.SetValue('Unsaved draft')
  Switch-Panel $false
  if ([QuickPanel]::GetForegroundWindow() -ne $app.MainWindowHandle) {throw 'Previous app did not regain focus'}
  Switch-Panel $true
  Toggle-Pin
  Focus-Desktop
  if (![QuickPanel]::IsWindowVisible($handle)) {throw 'Pinned companion disappeared'}
  Switch-Panel $true
  Toggle-Pin
  Focus-Desktop
  if ([QuickPanel]::IsWindowVisible($handle)) {throw 'Idle companion did not hide'}
  if ($Keyboard) {
    Add-Type -AssemblyName System.Windows.Forms
    $keys = switch ($shortcut) {
      'Alt + Space' { '% ' }
      'Ctrl + Alt + Space' { '^% ' }
      default {throw 'Both global shortcuts busy'}
    }
    Send-PanelKeys $app.MainWindowHandle $keys
    if (!(Get-PanelControl Question).Current.HasKeyboardFocus) {throw 'Shortcut did not focus the question'}
    Send-PanelKeys $handle '^k'
    if ((Get-PanelControl Question).Current.Name -ne 'Find apps and files') {throw 'Ctrl+K did not open local search'}
    Send-PanelKeys $handle '{ESC}'
    if ($box.Current.Value -ne 'Unsaved draft') {throw 'Escape did not restore the chat draft'}
    Send-PanelKeys $handle '{ESC}'
    if ([QuickPanel]::IsWindowVisible($handle)) {throw 'Escape did not hide the panel'}
    Send-PanelKeys $app.MainWindowHandle $keys
    Write-Output "Keyboard shortcut verified: $shortcut, Ctrl+K and Escape."
  } else { Switch-Panel $true }
  if ($box.Current.Value -ne 'Unsaved draft') {throw 'Draft did not survive hiding'}
  Write-Output 'Desktop focus, pinning, auto-hide, reopening and draft retention passed.'
  if ($LiveGemini) {Test-LiveConversation}
  Switch-Panel $false
  if (!$app.CloseMainWindow() -or !$app.WaitForExit(10000)) {throw 'Desktop did not close'}
  if (!$child.WaitForExit(5000)) {throw 'Companion outlived desktop'}
  Write-Output 'Desktop shutdown stopped its companion.'
} finally {
  if (!$app.HasExited) { $app.Kill(); $app.WaitForExit() }
}
