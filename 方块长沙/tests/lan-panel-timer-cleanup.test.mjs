import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));

test('lan-panel unrefs background timers and exposes dispose() cleanup', () => {
  const src = readFileSync(resolve(projectRoot, 'src/lan-panel.mjs'), 'utf8');
  assert.match(src, /cooldownTimer\?\.unref\?\.\(\)/);
  assert.match(src, /syncTimer\?\.unref\?\.\(\)/);
  assert.match(src, /function dispose\(\)/);
  assert.match(src, /removeEventListener\?\.\('visibilitychange',\s*renderCooldown\)/);
  assert.match(src, /return \{[^}]*\bdispose\b[^}]*\}/);
});
