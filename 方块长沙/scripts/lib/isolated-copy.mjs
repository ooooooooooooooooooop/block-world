import { constants } from 'node:fs';
import { copyFile, cp, mkdir, readdir, stat, unlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

async function runPool(items, concurrency, fn) {
  let next = 0;
  const limit = Math.max(1, Math.min(concurrency, items.length));
  async function worker() {
    while (next < items.length) {
      const index = next++;
      await fn(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
}

/**
 * Copies a single file into a brand-new independent file entity (never a hard link).
 * Automatically creates parent directories for `dest`.
 *
 * @param {string} src
 * @param {string} dest
 */
export async function copyFileIsolated(src, dest, { freshDest = false } = {}) {
  const absSrc = resolve(src);
  const absDest = resolve(dest);
  if (absSrc === absDest) {
    throw new Error(`Refusing isolated copy onto the same path: ${absSrc}`);
  }
  if (!freshDest) {
    await mkdir(dirname(absDest), { recursive: true });
    // Remove any pre-existing target entry so a stale hard link at `dest` can never be overwritten in-place.
    try {
      await unlink(absDest);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  await copyFile(absSrc, absDest, constants.COPYFILE_FICLONE);
}

/**
 * Recursively copies a directory tree using independent file copies (zero hard links).
 *
 * @param {string} srcDir
 * @param {string} destDir
 * @param {{ filter?: ((srcPath: string, relPath: string) => boolean) | null, concurrency?: number, freshDest?: boolean }} [options]
 */
export async function copyDirIsolated(srcDir, destDir, { filter = null, concurrency = 32, freshDest = false } = {}) {
  const absSrcDir = resolve(srcDir);
  const absDestDir = resolve(destDir);
  const dirs = [''];
  const fileTasks = [];

  for (let i = 0; i < dirs.length; i++) {
    const relDir = dirs[i];
    const absDir = relDir ? resolve(absSrcDir, relDir) : absSrcDir;
    const entries = await readdir(absDir, { withFileTypes: true });
    for (const entry of entries) {
      const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
      const srcPath = resolve(absSrcDir, relPath);
      if (filter && !filter(srcPath, relPath)) continue;
      if (entry.isDirectory()) {
        dirs.push(relPath);
      } else if (entry.isFile()) {
        fileTasks.push({ srcPath, destPath: resolve(absDestDir, relPath), regular: true });
      } else {
        fileTasks.push({ srcPath, destPath: resolve(absDestDir, relPath), regular: false });
      }
    }
  }

  await runPool(dirs, concurrency, (relDir) =>
    mkdir(relDir ? resolve(absDestDir, relDir) : absDestDir, { recursive: true }),
  );
  await runPool(fileTasks, concurrency, ({ srcPath, destPath, regular }) =>
    regular ? copyFileIsolated(srcPath, destPath, { freshDest }) : cp(srcPath, destPath),
  );
}

/**
 * Verifies via `stat` (`dev` + `ino`, bigint-safe for 64-bit NTFS file IDs) that two paths
 * do not share the same underlying file entity.
 *
 * @param {string} pathA
 * @param {string} pathB
 * @returns {Promise<boolean>}
 */
export async function areFilesIsolated(pathA, pathB) {
  const absA = resolve(pathA);
  const absB = resolve(pathB);
  if (absA === absB) return false;

  const [statA, statB] = await Promise.all([
    stat(absA, { bigint: true }),
    stat(absB, { bigint: true }),
  ]);
  if (!statA.isFile() || !statB.isFile()) return false;

  if (statA.dev !== statB.dev) return true;
  if (statA.ino !== 0n && statB.ino !== 0n) {
    return statA.ino !== statB.ino;
  }
  return true;
}
