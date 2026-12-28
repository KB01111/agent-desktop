import { createRequire } from 'node:module';
import path from 'node:path';
const here = typeof __dirname === 'string' ? __dirname : process.cwd();
// Packaged JS lives in resources/app.asar. Native modules must load outside it.
export const runtime = createRequire(path.join(
  path.basename(here) === 'app.asar' ? path.join(path.dirname(process.execPath), 'runtime') : here,
  'package.json',
));
