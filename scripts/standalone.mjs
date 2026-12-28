import { join } from 'node:path';
import { connectPanel } from '../src/main/desktop/companion.ts';

if (process.platform !== 'win32' || Number(process.versions.node.split('.')[0]) < 24)
  throw Error('Quick Question requires Node.js 24 on Windows.');
connectPanel(
  process.stdin,
  process.stdout,
  join(process.env.LOCALAPPDATA, 'AgentDesktop', 'QuickQuestion'),
);
process.stdout.write('{"show":true}\n');
