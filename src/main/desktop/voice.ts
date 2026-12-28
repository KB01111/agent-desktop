import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

let active: ChildProcess | undefined;
export function stopVoice() {
  active?.kill();
  active = undefined;
}

const script = String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$inputData=[Console]::ReadLine() | ConvertFrom-Json
if ($inputData.mode -eq 'speak') {
  $speaker=New-Object System.Speech.Synthesis.SpeechSynthesizer
  if ($inputData.wave) { $speaker.SetOutputToWaveFile($inputData.wave) }
  try { $speaker.Speak($inputData.text) } finally { $speaker.Dispose() }
} else {
  $installed=[System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
  $engine=[System.Speech.Recognition.SpeechRecognitionEngine]::new($installed[0])
  try {
    $engine.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
    if ($inputData.wave) { $engine.SetInputToWaveFile($inputData.wave) } else { $engine.SetInputToDefaultAudioDevice() }
    $result=$engine.Recognize([TimeSpan]::FromSeconds(10))
    if ($result) { [Console]::WriteLine([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($result.Text))) }
  } finally { $engine.Dispose() }
}
`;

export async function voice(
  mode: 'speak' | 'listen',
  text = '',
  wave?: string,
): Promise<{ text: string } | { error: string }> {
  if (process.platform !== 'win32') return { error: 'Windows speech is required.' };
  if (active) return { error: 'Stop the current voice session first.' };
  if (mode === 'speak' && (typeof text !== 'string' || !text.trim() || text.length > 12000))
    return { error: 'Choose a reply under 12,000 characters.' };
  const command = path.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const child = spawn(
    command,
    [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64'),
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
  );
  active = child;
  return new Promise((resolve) => {
    let result = '';
    const timeout = setTimeout(() => child.kill(), mode === 'listen' ? 30000 : 900000);
    child.stdout.on('data', (chunk) => {
      result += chunk;
    });
    child.stdin.on('error', () => child.kill());
    child.once('error', () => finish(1));
    child.once('close', finish);
    function finish(code: number | null) {
      clearTimeout(timeout);
      if (active !== child) return resolve({ text: '' });
      active = undefined;
      if (code !== 0)
        return resolve({
          error:
            mode === 'listen'
              ? 'Check your microphone and installed Windows speech language.'
              : 'Windows could not read this reply aloud.',
        });
      if (mode === 'listen' && !result.trim())
        return resolve({ error: 'No speech recognized. Try again.' });
      resolve({ text: Buffer.from(result.trim(), 'base64').toString('utf8') });
    }
    child.stdin.end(
      JSON.stringify({ mode, text, wave }).replace(
        /[^\x00-\x7f]/g,
        (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
      ) + '\n',
    );
  });
}
