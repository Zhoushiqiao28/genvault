import esbuild from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'dist-electron');

// Clean stale .map sourcemaps so zero local developer paths ship inside the packaged .exe
await fs.rm(outDir, { recursive: true, force: true });
await fs.mkdir(outDir, { recursive: true });

await Promise.all([
  esbuild.build({
    entryPoints: [path.join(root, 'electron/main.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: path.join(outDir, 'main.cjs'),
    external: ['electron', 'sharp', 'chokidar'],
    sourcemap: false,
  }),
  esbuild.build({
    entryPoints: [path.join(root, 'electron/preload.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    outfile: path.join(outDir, 'preload.cjs'),
    external: ['electron'],
    sourcemap: false,
  }),
]);

console.log('[build-electron] Built dist-electron/main.cjs and preload.cjs (no sourcemaps)');
