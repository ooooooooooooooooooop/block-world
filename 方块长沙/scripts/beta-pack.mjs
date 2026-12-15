import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
for (const args of [
  ['scripts/check-building-assets.mjs'],
  ['scripts/build.mjs', '--beta-static'],
  ['scripts/audit-static.mjs'],
]) {
  try {
    execFileSync(process.execPath, args, { cwd, stdio: 'inherit' });
  } catch (error) {
    console.error(`[build:beta] Failed at ${args[0]} (${error.signal ?? error.status ?? error.code})`);
    process.exit(error.status ?? 1);
  }
}
