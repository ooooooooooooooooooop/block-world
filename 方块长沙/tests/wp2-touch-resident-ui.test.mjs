import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const styles = readFileSync(resolve(__dirname, '../styles.css'), 'utf8');

test('touch #phone-toggle selector matches body[data-touch] and separates from #touch-actions', () => {
  assert.doesNotMatch(
    styles,
    /\[data-touch\]\s+body\[data-play-mode="explore"\]\[data-panel=""\]:not\(\.photo-mode\)\s+#phone-toggle/,
    'broken descendant selector [data-touch] body[...] #phone-toggle must not exist',
  );
  assert.match(
    styles,
    /body\[data-play-mode="explore"\]\[data-panel=""\]:not\(\.photo-mode\)\s+#phone-toggle\s*\{[^}]*bottom:\s*max\(28px,\s*calc\(env\(safe-area-inset-bottom\)\s*\+\s*20px\)\)/,
    'desktop #phone-toggle must keep bottom clearance above attribution bar',
  );
  assert.match(
    styles,
    /body\[data-touch\]\[data-play-mode="explore"\]\[data-panel=""\]:not\(\.photo-mode\)\s+#phone-toggle\s*\{[^}]*bottom:\s*max\(12px,\s*env\(safe-area-inset-bottom\)\)/,
    'touch #phone-toggle must match body[data-touch] and sit in the safe bottom edge',
  );
  assert.match(
    styles,
    /\[data-touch\]\s+#touch-actions\s*\{[^}]*bottom:\s*calc\(max\(12px,\s*env\(safe-area-inset-bottom\)\)\s*\+\s*76px\)/,
    'touch #touch-actions must sit clearly above #phone-toggle with zero overlap',
  );
});

test('citizen card #character-resident-place and #character-spawn-preset have proper spacing', () => {
  assert.match(
    styles,
    /#character-resident-place\s*\{[^}]*display:\s*inline-flex;[^}]*align-items:\s*center;[^}]*gap:\s*8px;/,
    'citizen card starting location label and select must have explicit flex gap',
  );
  assert.match(
    styles,
    /#character-spawn-preset\s*\{[^}]*padding:\s*4px 8px;[^}]*border:\s*1px solid #738e895e;/,
    'citizen card starting location select must have comfortable padding and styled border',
  );
});
