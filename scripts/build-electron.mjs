import esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'dist-electron');
fs.mkdirSync(outDir, { recursive: true });

const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: false,
  external: ['electron', 'electron-updater', 'ws', 'bufferutil', 'utf-8-validate'],
  logLevel: 'info',
};

await Promise.all([
  esbuild.build({
    ...common,
    entryPoints: [path.join(root, 'electron/main.ts')],
    outfile: path.join(outDir, 'main.cjs'),
  }),
  esbuild.build({
    ...common,
    entryPoints: [path.join(root, 'electron/preload.ts')],
    outfile: path.join(outDir, 'preload.cjs'),
  }),
]);

// Copy built-in V2 TTS script assets into dist-electron/tts/
const ttsAssetsSrc = path.join(root, 'electron/assets/tts');
const ttsAssetsDst = path.join(outDir, 'tts');
if (fs.existsSync(ttsAssetsSrc)) {
  fs.mkdirSync(ttsAssetsDst, { recursive: true });
  for (const file of fs.readdirSync(ttsAssetsSrc)) {
    if (file.endsWith('.js')) {
      fs.copyFileSync(path.join(ttsAssetsSrc, file), path.join(ttsAssetsDst, file));
    }
  }
}
