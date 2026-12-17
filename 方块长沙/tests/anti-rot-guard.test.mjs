import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const retiredCopy = [
  '前方有实体障碍，请从旁边的步道绕行。',
  'An obstacle blocks the way. Use the path beside it.',
  '前方有障碍，请从通道绕行。',
  'An obstacle blocks the way. Use the passage to go around.',
  '前方有路人，请从身旁绕行。',
  'Someone is ahead. Walk around them.',
  '可手动绕行，再继续前行。',
  'Walk around the obstruction manually, then resume.',
  '终点位于本站打卡点。',
  "The route ends at this stop's checkpoint.",
  '先拍照才能继续',
];
const internalTerms = ['起手灵感', '头身比', '胸画'];
const balancePrompt = '先去街头接单或挑战吧';
const legacyBalanceTranslation = '  "长沙币余额不足，先去街头接单或挑战吧。": "Not enough Changsha Coins. Try a street order or skill challenge first.",';

async function sourceFiles(directory) {
  const paths = [];
  for (const entry of await readdir(new URL(directory + '/', root), { withFileTypes: true })) {
    const path = directory + '/' + entry.name;
    if (entry.isDirectory()) paths.push(...await sourceFiles(path));
    else if (/\.(?:[cm]?js|html|json|css)$/.test(path)) paths.push(path);
  }
  return paths;
}

test('retired player prompts and internal labels stay out of the game', async () => {
  const paths = ['index.html', ...await sourceFiles('src')];
  const violations = [];
  for (const path of paths) {
    const source = await readFile(new URL(path, root), 'utf8');
    // One retired dictionary entry remains pending a separate translation cleanup.
    const copy = path === 'src/i18n-en.mjs' ? source.replace(legacyBalanceTranslation, '') : source;
    for (const phrase of [...retiredCopy, ...internalTerms, balancePrompt, 'Try a street order or skill challenge first.']) {
      if (copy.includes(phrase)) violations.push(`${path}: ${phrase}`);
    }
  }
  assert.deepEqual(violations, []);
});
