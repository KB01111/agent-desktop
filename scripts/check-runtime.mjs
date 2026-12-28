import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

// Keep the checkout's node_modules out of the lookup path. A missing transitive
// runtime package must fail here, before a user installs the app elsewhere.
if (process.argv[2] === '--probe') {
  const load = createRequire(path.resolve('package.json'));
  assert.equal(typeof load('imapflow').ImapFlow, 'function');
  assert.equal(typeof load('nodemailer').createTransport, 'function');
  assert.equal(typeof load('mailparser').simpleParser, 'function');
  const db = await load('@lancedb/lancedb').connect(path.resolve('notes'));
  assert.deepEqual(await db.tableNames(), []);
  db.close();
  console.log('Isolated mail modules and LanceDB passed.');
} else {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-staged-'));
  try {
    fs.cpSync(path.resolve(process.argv[2], 'runtime'), dir, { recursive: true });
    execFileSync(process.execPath, [import.meta.filename, '--probe'], { cwd: dir, stdio: 'inherit' });
  } finally {
    fs.rmSync(dir, { force: true, recursive: true, maxRetries: 3 });
  }
}
