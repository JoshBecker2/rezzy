// Runs `node --test` on every *.test.mjs under tests/ (or tests/<subdir> if given).
// Finds the files itself and passes them explicitly, because the built-in
// `node --test "glob"` support only exists in Node 21+.
// The code itself needs Node 22+ (JSON import attributes: `import x from './x.json' with { type: 'json' }`),
// so check that first and fail with a readable message instead of "Unexpected token 'with'".
const major = Number(process.versions.node.split('.')[0]);
if (major < 22) {
  console.error(`Rezzy needs Node 22 or newer; this is Node ${process.versions.node}.`);
  console.error('Install Node 22+ (https://nodejs.org, or `nvm install 22` / `nvm use`), then run npm test again.');
  process.exit(1);
}

import { readdirSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sub = process.argv[2] ?? '';

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return e.name.endsWith('.test.mjs') ? [p] : [];
  });
}

const files = walk(join(root, 'tests', sub)).map((f) => relative(root, f)).sort();
if (!files.length) {
  console.error(`No *.test.mjs files found under tests/${sub}`);
  process.exit(1);
}

const r = spawnSync(process.execPath, ['--test', ...files], { cwd: root, stdio: 'inherit' });
process.exit(r.status ?? 1);
