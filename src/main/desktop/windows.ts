import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createInterface } from 'node:readline';

export type Profile = { vendor: string; model: string; url: string; key: string };
const endpoints = new Map([
  ['openai', 'https://api.openai.com/v1'],
  ['openrouter', 'https://openrouter.ai/api/v1'],
  ['anthropic', 'https://api.anthropic.com/v1'],
  ['gemini', 'https://generativelanguage.googleapis.com/v1beta'],
  ['openai-compatible', ''],
]);

export function profile(p: Profile): Profile {
  const fixed = endpoints.get(p.vendor);
  if (
    fixed === undefined ||
    typeof p.key !== 'string' ||
    typeof p.model !== 'string' ||
    !/^[a-z0-9][a-z0-9_.:/-]{0,180}$/i.test(p.model)
  )
    throw Error('Invalid provider');
  const url = new URL(fixed || p.url);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!/^[!-~]{1,4096}$/.test(p.key) && !(loopback && !fixed && p.key === ''))
    throw Error('Invalid provider');
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error('Invalid endpoint');
  return { vendor: p.vendor, model: p.model, url: url.href.replace(/\/+$/, ''), key: p.key };
}

// Keep credentials for unrelated services out of the tools' environments.
export function windowsEnv() {
  const env: NodeJS.ProcessEnv = {};
  for (const k of [
    'SystemRoot',
    'WINDIR',
    'PATH',
    'PATHEXT',
    'LOCALAPPDATA',
    'APPDATA',
    'TEMP',
    'TMP',
    'UV_CACHE_DIR',
    'USERPROFILE',
    'PROGRAMDATA',
    'ProgramFiles',
    'COMSPEC',
    'HOMEDRIVE',
    'HOMEPATH',
    'USERNAME',
  ])
    if (process.env[k]) env[k] = process.env[k];
  return env;
}

export function terminate(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform !== 'win32') return child.kill();
  // uvx and venv launchers can have a separate Python worker.
  const kill = spawn(
    path.join(process.env.SystemRoot!, 'System32/taskkill.exe'),
    ['/PID', String(child.pid), '/T', '/F'],
    { windowsHide: true, stdio: 'ignore' },
  );
  kill.once('error', () => child.kill());
  kill.once('exit', (code) => {
    if (code) child.kill();
  });
}

export async function windowsSnapshot(cancel: AbortSignal) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(60000)]);
  signal.throwIfAborted();
  const child = spawn('uvx.exe', ['windows-mcp==0.8.5', 'serve', '--tools', 'Snapshot'], {
    cwd: os.homedir(),
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
    env: {
      ...windowsEnv(),
      ANONYMIZED_TELEMETRY: 'false',
      WINDOWS_MCP_CONTROL: 'false',
      PYTHONUTF8: '1',
    },
  });
  const send = (method: string, params: object, id?: number) =>
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  const stop = () => {
    terminate(child);
  };
  signal.addEventListener('abort', stop, { once: true });
  child.stdin.on('error', () => {});
  try {
    return await new Promise<string>((resolve, reject) => {
      const fail = () =>
        reject(Error('Windows MCP unavailable. Install uv and check Windows MCP.'));
      child.once('error', fail);
      child.once('close', fail);
      send(
        'initialize',
        {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'Agent Desktop', version: '1' },
        },
        1,
      );
      createInterface({ input: child.stdout }).on('line', (line) => {
        try {
          const { id, result, error } = JSON.parse(line);
          if (error || result?.isError) return fail();
          if (id === 1) {
            send('notifications/initialized', {});
            send(
              'tools/call',
              {
                name: 'Snapshot',
                arguments: {
                  use_vision: false,
                  use_annotation: false,
                  use_dom: false,
                  use_ui_tree: true,
                },
              },
              2,
            );
          } else if (id === 2) {
            const text = result.content
              .map((x: { type: string; text: string }) => (x.type === 'text' ? x.text : ''))
              .join('\n')
              .trim();
            if (!text || /^error/i.test(text) || signal.aborted) return fail();
            resolve(text.slice(0, 12000));
          }
        } catch {
          fail();
        }
      });
    });
  } finally {
    signal.removeEventListener('abort', stop);
    child.stdin.end();
    if (!signal.aborted) stop();
  }
}

export function validTask(task: unknown): task is string {
  if (typeof task !== 'string' || !task.trim() || task.length > 1200) return false;
  return !/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(task);
}

export function freefallLaunch(p: Profile, task: string, live: boolean) {
  const { vendor, model, url, key } = profile(p);
  if (!validTask(task)) throw Error('Provide one short task.');
  const name = vendor.toUpperCase().replaceAll('-', '_');
  return {
    args: [
      '-I',
      '-m',
      'freefall',
      'run',
      '--config',
      'settings.toml',
      '--provider',
      vendor + ':' + model,
      '--decider',
      'local',
      '--max-turns',
      '8',
      ...(live ? ['--live', '--yes-live'] : ['--dry-run']),
      '--text=' + task,
    ],
    env: {
      ...windowsEnv(),
      ...(key ? { [name + '_API_KEY']: key } : {}),
      ['FREEFALL_' + name + '_BASE_URL']: url,
      // Resolve under the disposable working directory, never the shared
      // ~/.freefall task database or app notes from a different provider.
      FREEFALL_DATA_DIR: './data',
      FREEFALL_RUNS_DIR: './runs',
      FREEFALL_APP_NOTES: 'false',
      PYTHONUTF8: '1',
    },
  };
}

let controlling = false;
export async function runFreefall(p: Profile, task: string, live: boolean, signal: AbortSignal) {
  const python =
    process.env.AGENT_FREEFALL_PYTHON ||
    path.join(process.env.LOCALAPPDATA!, 'AgentDesktop/Freefall-0.3.1/Scripts/python.exe');
  if (!fs.existsSync(python))
    throw Error('Install Freefall first. See the Windows setup in README.');
  if (controlling) throw Error('Freefall is already running.');
  const { args, env } = freefallLaunch(p, task, live);
  signal.throwIfAborted();
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-freefall-'));
  controlling = true;
  try {
    fs.writeFileSync(path.join(cwd, 'settings.toml'), '');
    const child = spawn(python, args, {
      cwd,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const stop = () => {
      terminate(child);
    };
    signal.addEventListener('abort', stop, { once: true });
    try {
      return await new Promise<string>((resolve, reject) => {
        let log = '';
        child.stdout.setEncoding('utf8').on('data', (s) => {
          log = (log + s).slice(-6000);
        });
        child.on('error', () => reject(Error('Freefall failed to launch.')));
        child.on('close', (code) => {
          if (signal.aborted || code !== 0)
            return reject(
              Error('Freefall stopped or failed. Check the key, vision model and screen access.'),
            );
          const line = log.match(/result: .*/g)?.at(-1);
          const result = p.key ? line?.replaceAll(p.key, '[redacted]') : line;
          resolve(
            (live ? 'Live session ended. ' : 'Dry run only. No input sent. ') +
              (result || 'Check the screen to verify the result.'),
          );
        });
      });
    } finally {
      signal.removeEventListener('abort', stop);
    }
  } finally {
    controlling = false;
    fs.rm(cwd, { recursive: true, force: true, maxRetries: 3 }, () => {});
  }
}
