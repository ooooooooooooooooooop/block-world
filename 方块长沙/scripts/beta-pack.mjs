import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  cities: { type: 'string' }, out: { type: 'string' },
  'api-base-url': { type: 'string' }, 'official-city-wss': { type: 'string' },
} });
const cwd = fileURLToPath(new URL('../', import.meta.url));
for (const args of [
  ['scripts/check-building-assets.mjs'],
  ['scripts/build.mjs', '--target', 'public', ...process.argv.slice(2)],
  ['scripts/audit-static.mjs', values.out ?? 'dist', 'public'],
]) {
  try {
    execFileSync(process.execPath, args, { cwd, stdio: 'inherit' });
  } catch (error) {
    console.error(`[build:beta] Failed at ${args[0]} (${error.signal ?? error.status ?? error.code})`);
    process.exit(error.status ?? 1);
  }
}
