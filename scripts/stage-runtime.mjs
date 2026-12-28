import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// Lynxtron 0.0.32 only copies direct dependencies. Preserve npm's nested resolution
// for the mail stack and LanceDB, including its platform-specific native addon.
const root = path.resolve('dist/runtime');
fs.rmSync(root, { recursive: true, force: true });
const copied = new Set();
function stage(name, parent = '.', optional = false) {
  const lookup = createRequire(path.resolve(parent, 'package.json')).resolve.paths(name);
  const local = lookup?.map(dir => path.join(dir,name)).find(dir =>
    dir.startsWith(path.resolve('node_modules') + path.sep) && fs.existsSync(path.join(dir,'package.json')));
  if (!local) {
    if (optional) return;
    throw Error('Missing runtime package ' + name);
  }
  if (copied.has(local)) return;
  copied.add(local);
  const manifest = JSON.parse(fs.readFileSync(path.join(local, 'package.json'), 'utf8'));
  fs.cpSync(local, path.join(root, path.relative('.', local)), {
    recursive: true, filter: file => path.basename(file) !== 'node_modules',
  });
  for (const dep of Object.keys({...manifest.dependencies, ...manifest.peerDependencies})) {
    if (dep.startsWith('@types/') || manifest.peerDependenciesMeta?.[dep]?.optional) continue;
    stage(dep,local);
  }
  for (const dep of Object.keys(manifest.optionalDependencies ?? {})) {
    // RAG uses local HTTP embeddings, never LanceDB's optional cloud or ONNX clients.
    if (name === '@lancedb/lancedb' && !dep.startsWith('@lancedb/')) continue;
    stage(dep,local,true);
  }
}

for (const name of ['imapflow','mailparser','nodemailer','@lancedb/lancedb']) stage(name);
console.log('Staged',copied.size,'runtime packages.');
