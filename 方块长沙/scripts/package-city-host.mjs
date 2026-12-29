import {copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, stat} from 'node:fs/promises';
import {basename, dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const city = 'cities/changsha/';
export async function hostFiles() {
  const manifest = JSON.parse(await readFile(resolve(root, city, 'manifest.json'), 'utf8'));
  const declarations = ['manifest.json', manifest.sources, manifest.licenses, manifest.overrides, manifest.world,
    ...(manifest.localAssets ?? []).map(asset => asset.path)].filter(Boolean);
  const files = new Set(['shared-assets/catalog.json', ...declarations.map(path => city + path)]);
  const entries = await readdir(resolve(root, 'server/city'), {withFileTypes:true});
  const modules = ['scripts/host-city-server.mjs', ...entries.filter(e => e.isFile() && e.name.endsWith('.mjs'))
    .map(e => 'server/city/' + e.name)];
  // Follow the static relative imports (including JSON imports) of the actual gateway and launcher.
  for (const name of modules) {
    if (files.has(name)) continue;
    files.add(name);
    if (!name.endsWith('.mjs')) continue;
    const source = await readFile(resolve(root, name), 'utf8');
    for (const match of source.matchAll(/\b(?:from\s*|import\s*)['"](\.[^'"]+)['"]/g)) {
      modules.push(relative(root, resolve(root, dirname(name), match[1])).replaceAll('\\','/'));
    }
  }
  for (const name of files) {
    if (!/^(scripts\/(?:host-city-server|lan-info|static-compression|lib\/city-host-runtime)\.mjs|server\/city\/[\w-]+\.mjs|src\/(?:core\/release-contract|[\w-]+)\.mjs|data\/street-life\.json|shared-assets\/catalog\.json|cities\/changsha\/[\w./-]+)$/.test(name) ||
        name.split('/').includes('..')) throw Error('开服包遇到未声明路径 ' + name);
    if (!(await stat(resolve(root, name))).isFile()) throw Error('缺少开服文件 ' + name);
  }
  return [...files].sort();
}

export async function packageCityHost(output) {
  const out = resolve(output);
  const files = await hostFiles();
  await mkdir(dirname(out), {recursive:true});
  const stage = await mkdtemp(join(dirname(out), '.' + basename(out) + '-'));
  try {
    for (const path of files) {
      await mkdir(dirname(resolve(stage, path)), {recursive:true});
      await copyFile(resolve(root, path), resolve(stage, path));
    }
    await rename(stage, out);
  } finally { await rm(stage, {recursive:true, force:true}); }
  return files.length;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const {values, positionals} = parseArgs({allowPositionals:true, options:{out:{type:'string'}}});
    const targets = values.out === undefined ? positionals : [...positionals, values.out];
    if (targets.length !== 1 || !targets[0]) throw Error('用法：node scripts/package-city-host.mjs --out 新目录');
    console.log('已打包 ' + await packageCityHost(targets[0]) + ' 个文件到 ' + resolve(targets[0]));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}

