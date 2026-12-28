import { build } from 'esbuild';

// External Node cannot load modules inside the desktop ASAR.
await build({
  entryPoints: ['node_modules/helios-piharness/dist/sidecar.js'],
  outfile: 'dist/pi/sidecar.mjs',
  platform: 'node',
  target: 'node24',
  format: 'esm',
  bundle: true,
  banner: { js: "import { createRequire as nodeRequire } from 'node:module'; const require = nodeRequire(import.meta.url);" },
  external: ['@huggingface/transformers'],
});
