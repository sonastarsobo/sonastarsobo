// Bundles the two libraries the site uses into js/vendor/, so pages load no code from other websites.
// Run after changing a version in package.json:  npm install && npm run vendor
import { build } from 'esbuild';
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'js/vendor');
await mkdir(out, { recursive: true });

const entries = {
  'three.js': `export * from 'three';
export { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
export { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
export { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';`,
  'supabase.js': `export { createClient } from '@supabase/supabase-js';`,
};

for (const [file, contents] of Object.entries(entries)) {
  await build({
    stdin: { contents, resolveDir: root, loader: 'js' },
    bundle: true, format: 'esm', minify: true, target: 'es2020', platform: 'browser',
    legalComments: 'eof', outfile: path.join(out, file), logLevel: 'warning',
  });
}

// Nunito font (SIL Open Font License), self-hosted so no visitor data goes to Google
await mkdir(path.join(root, 'assets/fonts'), { recursive: true });
for (const subset of ['latin', 'latin-ext']) {
  await copyFile(path.join(root, `node_modules/@fontsource-variable/nunito/files/nunito-${subset}-wght-normal.woff2`),
    path.join(root, `assets/fonts/nunito-${subset}-wght.woff2`));
}

const pkg = JSON.parse(await (await import('node:fs/promises')).readFile(path.join(root, 'package.json'), 'utf8'));
await writeFile(path.join(out, 'VERSIONS.md'), `# Vendored libraries (built by \`npm run vendor\`, do not edit)\n
- three ${pkg.dependencies.three} (MIT) — three.js + OrbitControls, GLTFLoader, MeshoptDecoder
- @supabase/supabase-js ${pkg.dependencies['@supabase/supabase-js']} (MIT)
- Nunito font via @fontsource-variable/nunito ${pkg.devDependencies['@fontsource-variable/nunito']} (SIL OFL 1.1) → assets/fonts/
`);
console.log('vendor files written to js/vendor and assets/fonts');
