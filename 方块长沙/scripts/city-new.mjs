import { copyFile, mkdir, open, readFile, readdir, rmdir, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { validateCityId } from '../src/city-context.mjs';

const cities = fileURLToPath(new URL('../cities/', import.meta.url));
const template = join(cities, '_template');

async function main() {
  const { values } = parseArgs({ options: {
    id: { type: 'string' }, name: { type: 'string' }, out: { type: 'string' },
  } });
  const id = validateCityId(values.id);
  if (!values.name?.trim()) throw new Error('--name must be a non-empty name');
  const root = resolve(values.out ?? cities);
  const destination = join(root, id);
  const manifest = JSON.parse(await readFile(join(template, 'manifest.json'), 'utf8'));
  const files = await readdir(template, { withFileTypes: true });
  if (files.some(file => !file.isFile())) throw new Error('The city template must contain only regular files');

  await mkdir(root, { recursive: true });
  try {
    await mkdir(destination);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error('City directory already exists: ' + destination);
    throw error;
  }

  const created = [];
  try {
    for (const file of files) {
      const target = join(destination, file.name);
      if (file.name === 'manifest.json') {
        const handle = await open(target, 'wx');
        created.push(target);
        try {
          await handle.writeFile(JSON.stringify({ ...manifest, id, name: values.name.trim() }, null, 2) + '\n');
        } finally {
          await handle.close();
        }
      } else {
        await copyFile(join(template, file.name), target, constants.COPYFILE_EXCL);
        created.push(target);
      }
    }
  } catch (error) {
    const cleanup = await Promise.allSettled(created.map(file => unlink(file)));
    if (cleanup.every(result => result.status === 'fulfilled')) await rmdir(destination);
    throw error;
  }
  console.log('Created ' + id + ' (synthetic demo): ' + destination);
}

main().catch(error => {
  console.error('city:new: ' + error.message);
  process.exitCode = 1;
});
