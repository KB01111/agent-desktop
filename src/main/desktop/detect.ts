import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

export type Presence = 'running' | 'installed' | 'missing' | 'unknown';
export type Detection = Record<'dot' | 'muse', Presence>;

// Read only Windows package and process metadata for this user. The main ChatGPT
// app and Classic have different package names. Neither CLI identifies a user here.
const inspect = String.raw`
$ErrorActionPreference='Stop'
$session=(Get-Process -Id $PID).SessionId
function Get-DesktopPresence($families,$processes) {
  $installed=$false
  foreach ($family in $families) {
    $package=Get-AppxPackage -Name ($family.Split('_')[0]) | Where-Object PackageFamilyName -EQ $family | Select-Object -First 1
    if (!$package) {continue}
    $installed=$true
    foreach ($proc in (Get-Process -Name $processes -ErrorAction SilentlyContinue)) {
      if ($proc.SessionId -eq $session -and $proc.Path -and $proc.Path.StartsWith(($package.InstallLocation+'\'),[StringComparison]::OrdinalIgnoreCase)) {return 'running'}
    }
  }
  if ($installed) {return 'installed'}
  return 'missing'
}
$result=@{
  dot=Get-DesktopPresence @('OpenAI.Codex_2p2nqsd0c76g0','OpenAI.ChatGPT-Desktop_2p2nqsd0c76g0') @('ChatGPT','ChatGPT Classic')
  muse=Get-DesktopPresence @('Facebook.Muse_8xx8rvfyw5nnt') @('Muse.Root')
}
$result | ConvertTo-Json -Compress
`;
export async function detect(): Promise<Detection> {
  if (process.platform === 'win32')
    try {
      const exe = join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      );
      const { stdout } = await promisify(execFile)(
        exe,
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', inspect],
        { windowsHide: true, timeout: 9500, maxBuffer: 16384 },
      );
      const result = JSON.parse(stdout.trim());
      if (['dot', 'muse'].every((id) => ['running', 'installed', 'missing'].includes(result[id])))
        return { dot: result.dot, muse: result.muse };
    } catch {}
  return { dot: 'unknown', muse: 'unknown' };
}
