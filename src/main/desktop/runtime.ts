import { createRequire } from 'node:module';
import path from 'node:path';
export const runtime = createRequire(
  path.join(typeof __dirname === 'string' ? __dirname : process.cwd(), 'package.json'),
);
