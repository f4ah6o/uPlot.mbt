import { copyFileSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const core = resolve(process.env.MOON_HOME || join(homedir(), '.moon'), 'lib/core');
const files = [
  ['demo/index.html', 'index.html'],
  ['demo/demo.css', 'demo.css'],
  ['demo/app.js', 'app.js'],
  ['demo/responsive.html', 'responsive.html'],
  ['demo/renderer.js', 'renderer.js'],
  ['demo/renderer.d.ts', 'renderer.d.ts'],
  ['_build/js/release/build/bridge/bridge.js', 'assets/bridge.js'],
  ['_build/wasm-gc/release/build/bridge/bridge.wasm', 'assets/bridge.wasm'],
  ['vendor/cousine/Cousine-Regular.ttf', 'assets/Cousine-Regular.ttf'],
  ['vendor/cousine/OFL.txt', 'licenses/Cousine-OFL.txt'],
  [join(core, 'LICENSE'), 'licenses/MoonBit-LICENSE.txt'],
  [join(core, 'NOTICE'), 'licenses/MoonBit-NOTICE.txt'],
  ['scripts/browser-notices.txt', 'licenses/NOTICE.txt'],
];

mkdirSync('dist', { recursive: true });
const staging = mkdtempSync('dist/.browser-');
try {
  for (const [source, name] of files) {
    const destination = join(staging, name);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(source, destination);
  }
  rmSync('dist/browser', { recursive: true, force: true });
  renameSync(staging, 'dist/browser');
} finally {
  rmSync(staging, { recursive: true, force: true });
}
console.log('Built dist/browser');
