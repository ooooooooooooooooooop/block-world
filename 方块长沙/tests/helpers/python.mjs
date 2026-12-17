import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function resolvePython(t) {
  const local = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
  const candidates = [
    process.env.BLOCK_CHANGSHA_PYTHON,
    fileURLToPath(new URL('../../.python-deps/' + local, import.meta.url)),
    'python',
  ].filter(Boolean);
  for (const command of candidates) {
    const probe = spawnSync(command, ['-c', 'import sys; sys.exit(sys.version_info.major != 3)'], { timeout: 5000 });
    if (probe.status === 0) return command;
  }
  t.diagnostic('No runnable Python 3 found via BLOCK_CHANGSHA_PYTHON, .python-deps or PATH');
  t.skip('python unavailable');
}
