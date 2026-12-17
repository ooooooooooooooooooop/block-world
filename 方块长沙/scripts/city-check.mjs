import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createCityContext, encodeCityAssetContent, loadCityPack, validateCityId } from '../src/city-context.mjs';

const cities = fileURLToPath(new URL('../cities/', import.meta.url));
const catalogUrl = new URL('../shared-assets/catalog.json', import.meta.url);

function sharedHashes(catalog) {
  const hashes = new Map();
  const licenses = new Set(catalog.licenses.filter(license => license.scope && license.notice).map(license => license.id));
  for (const asset of catalog.assets) {
    const bytes = encodeCityAssetContent(asset.content);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (sha256 !== asset.sha256 || bytes.length !== asset.bytes) {
      throw new Error('Shared asset content does not match sha256/bytes: ' + asset.id);
    }
    if (!licenses.has(asset.license)) throw new Error('Unknown shared asset license: ' + asset.id);
    if (hashes.has(sha256)) throw new Error('Duplicate shared content: ' + asset.id + ' and ' + hashes.get(sha256));
    hashes.set(sha256, asset.id);
  }
  return hashes;
}

async function checkFiles(root, hashes, declared, prefix = '') {
  const entries = await readdir(join(root, prefix), { withFileTypes: true });
  for (const entry of entries) {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) {
      await checkFiles(root, hashes, declared, relative + '/');
      continue;
    }
    if (!entry.isFile()) throw new Error('City pack must not contain links or special files: ' + relative);
    const digest = createHash('sha256');
    for await (const chunk of createReadStream(join(root, relative))) digest.update(chunk);
    let sharedId = hashes.get(digest.digest('hex'));
    if (!sharedId && relative.endsWith('.json')) {
      try {
        const content = JSON.parse(await readFile(join(root, relative), 'utf8'));
        sharedId = hashes.get(createHash('sha256').update(encodeCityAssetContent(content)).digest('hex'));
      } catch (error) {
        throw new Error('Invalid city JSON ' + relative + ': ' + error.message, { cause: error });
      }
    }
    if (sharedId) throw new Error('City file duplicates shared asset ' + sharedId + ': ' + relative);
    if (!declared.has(relative)) throw new Error('Undeclared city file: ' + relative);
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    all: { type: 'boolean' }, id: { type: 'string' }, out: { type: 'string' },
  } });
  if (values.all && values.id !== undefined) throw new Error('Choose --all or --id');
  const root = resolve(values.out ?? cities);
  const catalog = JSON.parse(await readFile(catalogUrl, 'utf8'));
  const hashes = sharedHashes(catalog);
  const names = values.id === undefined
    ? (await readdir(root, { withFileTypes: true })).filter(entry => entry.isDirectory() || entry.isSymbolicLink())
      .map(entry => entry.name).sort()
    : [validateCityId(values.id)];
  if (!names.length) throw new Error('No city packs found: ' + root);
  const loaded = [];
  for (const name of names) {
    const directory = join(root, name);
    const pack = await loadCityPack(directory);
    loaded.push({ name, directory, pack });
  }
  const ids = new Set();
  for (const { name, pack } of loaded) {
    if (name === '_template') {
      if (!pack.cityManifest.demo || pack.cityManifest.id !== 'demo') {
        throw new Error('_template must declare the synthetic demo');
      }
      continue;
    }
    const { id } = pack.cityManifest;
    if (ids.has(id)) throw new Error('Duplicate city ID: ' + id);
    ids.add(id);
  }
  for (const { name, directory, pack } of loaded) {
    try {
      if (name !== '_template' && name !== pack.cityManifest.id) throw new Error('City directory and manifest ID differ');
      const { sources, licenses, overrides, world, localAssets = [] } = pack.cityManifest;
      const declared = new Set(['README.md', 'manifest.json', sources, licenses, overrides, world,
        ...localAssets.map(asset => asset.path)]);
      await checkFiles(directory, hashes, declared);
      const context = createCityContext({ ...pack, sharedCatalog: catalog });
      console.log(name + ': OK packHash=' + context.packHash + ' networkHash=' + context.networkHash);
    } catch (error) {
      throw new Error(name + ': ' + error.message, { cause: error });
    }
  }
  console.log('Checked ' + loaded.length + ' city pack(s).');
}

main().catch(error => {
  console.error('city:check: ' + error.message);
  process.exitCode = 1;
});
