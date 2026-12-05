import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const srcIco = path.join(root, 'build', 'app-icon.ico');
const dstIco = path.join(root, 'build', 'icon.ico');
const srcPng = path.join(root, 'public', 'icon.png');
const dstPng = path.join(root, 'build', 'icon.png');

if (fs.existsSync(srcIco)) {
  fs.copyFileSync(srcIco, dstIco);
}
if (fs.existsSync(srcPng)) {
  fs.copyFileSync(srcPng, dstPng);
}
console.log('[build:icon] Prepared official legadoC icons.');
