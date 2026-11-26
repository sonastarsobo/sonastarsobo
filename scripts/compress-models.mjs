// Compresses the 3D models with Meshopt (usually 4–5× smaller) and checks that nothing moved.
//   models/originals/*.glb  (your untouched files)  →  models/*.glb  (what the site loads)
// The first run copies models/*.glb into models/originals/ if that folder is empty.
// After running, upload models/*.glb to the Supabase "models" bucket (npm run models:upload or the dashboard).
// Run:  npm run models
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, copyFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const modelsDir = path.join(root, 'models');
const originals = path.join(modelsDir, 'originals');
await mkdir(originals, { recursive: true });

let files = (await readdir(originals)).filter((f) => f.endsWith('.glb'));
if (!files.length) {
  for (const f of (await readdir(modelsDir)).filter((f) => f.endsWith('.glb'))) await copyFile(path.join(modelsDir, f), path.join(originals, f));
  files = (await readdir(originals)).filter((f) => f.endsWith('.glb'));
}
if (!files.length) { console.error('No .glb files in models/ or models/originals/'); process.exit(1); }

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
async function meshNodes(file) {
  const doc = await io.read(file);
  const out = new Map();
  for (const n of doc.getRoot().listNodes()) if (n.getMesh()) out.set(n.getName(), getBounds(n));
  return out;
}

const cli = path.join(root, 'node_modules/@gltf-transform/cli/bin/cli.js');
let before = 0, after = 0, bad = 0;
for (const f of files.sort()) {
  const src = path.join(originals, f), dst = path.join(modelsDir, f);
  execFileSync(process.execPath, [cli, 'meshopt', src, dst], { stdio: 'pipe' });
  const [a, b] = [await meshNodes(src), await meshNodes(dst)];
  let err = 0;
  const missing = [...a.keys()].filter((k) => !b.has(k));
  for (const [k, box] of a) {
    const o = b.get(k); if (!o) continue;
    for (const m of ['min', 'max']) for (let i = 0; i < 3; i++) err = Math.max(err, Math.abs(box[m][i] - o[m][i]));
  }
  const size = (await stat(src)).size, small = (await stat(dst)).size;
  before += size; after += small;
  const ok = !missing.length && err < 1e-3;
  if (!ok) { bad++; await copyFile(src, dst); }
  console.log(`${ok ? '✓' : '✗ kept original:'} ${f.padEnd(26)} ${(size / 1e6).toFixed(2)} MB → ${((ok ? small : size) / 1e6).toFixed(2)} MB`
    + (ok ? '' : `  (missing ${missing.length} organs, max shift ${err.toFixed(4)})`));
}
console.log(`\nTotal ${(before / 1e6).toFixed(1)} MB → ${(after / 1e6).toFixed(1)} MB${bad ? ` · ${bad} kept uncompressed` : ''}`);
console.log(existsSync(path.join(root, 'js/config.js')) ? 'Next: upload models/*.glb to the Supabase "models" bucket (see README).' : '');
