import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function run(cmd, args, opts = {}) {
  return spawn(cmd, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    ...opts,
  });
}

// Build electron once
const buildProc = run('node', ['scripts/build-electron.mjs']);
buildProc.on('exit', (code) => {
  if (code !== 0) process.exit(code ?? 1);
  const vite = run('npx', ['vite']);
  setTimeout(() => {
    const electron = run('npx', ['electron', '.'], {
      env: { ...process.env, VITE_DEV_SERVER_URL: 'http://localhost:5178' },
    });
    electron.on('exit', () => {
      vite.kill();
      process.exit(0);
    });
  }, 1800);
});
