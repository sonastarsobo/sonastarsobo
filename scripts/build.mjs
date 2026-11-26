// Production build → dist/
//  * bundles + minifies each page's JavaScript (content-hashed file names, cached forever)
//  * adds <link rel="modulepreload"> for each page's shared chunks (no import waterfall)
//  * copies only what the site needs (no tests.html, no .vscode, no originals)
//  * writes security + caching headers: dist/_headers (Netlify, Cloudflare Pages) and vercel.json (Vercel),
//    plus a Content-Security-Policy <meta> tag for hosts that can't set headers (e.g. GitHub Pages)
// Run:  npm run build      Optional: SITE_URL=https://sobo.example.org npm run build (absolute share-image links)
import { build, transform } from 'esbuild';
import { readFile, writeFile, mkdir, rm, cp, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const rel = (p) => path.relative(root, p).split(path.sep).join('/');
const config = await import(pathToFileURL(path.join(root, 'js/config.js')).href);
const SITE_URL = (process.env.SITE_URL || '').replace(/\/$/, '');

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

// ------------------------------------------------------------------ pages to ship
const EXCLUDE_PAGES = new Set(['tests.html']);          // developer-only test runner
const htmlFiles = [];
for (const dir of ['', 'student', 'teacher']) {
  for (const f of await readdir(path.join(root, dir))) {
    if (f.endsWith('.html') && !EXCLUDE_PAGES.has(f)) htmlFiles.push(dir ? `${dir}/${f}` : f);
  }
}

// ------------------------------------------------------------------ JavaScript
const entryOf = new Map();   // "js/pages/learn.js" → html files using it
for (const h of htmlFiles) {
  const html = await readFile(path.join(root, h), 'utf8');
  for (const m of html.matchAll(/<script type="module" src="([^"]+)"><\/script>/g)) {
    const entry = rel(path.resolve(path.dirname(path.join(root, h)), m[1]));
    entryOf.set(entry, [...(entryOf.get(entry) || []), h]);
  }
}
const result = await build({
  entryPoints: [...entryOf.keys()].map((e) => path.join(root, e)),
  bundle: true, splitting: true, format: 'esm', minify: true, target: 'es2022', platform: 'browser',
  outdir: path.join(dist, 'js'), outbase: path.join(root, 'js'),
  entryNames: '[dir]/[name]-[hash]', chunkNames: 'chunks/[name]-[hash]',
  metafile: true, legalComments: 'linked', logLevel: 'warning', charset: 'utf8',
});
const outputs = result.metafile.outputs;
const builtFor = new Map();  // entry → { file, preload[] }
for (const [out, info] of Object.entries(outputs)) {
  if (!info.entryPoint) continue;
  const entry = rel(path.resolve(root, info.entryPoint));
  const preload = new Set();
  const walk = (o) => {
    for (const imp of outputs[o]?.imports || []) {
      if (imp.kind !== 'import-statement' || preload.has(imp.path)) continue;
      preload.add(imp.path); walk(imp.path);
    }
  };
  walk(out);
  builtFor.set(entry, { file: rel(path.resolve(root, out)).replace(/^dist\//, ''), preload: [...preload].map((p) => rel(path.resolve(root, p)).replace(/^dist\//, '')) });
}

// launch.html's classic script
const launch = await transform(await readFile(path.join(root, 'js/launch.js'), 'utf8'), { minify: true, target: 'es2020', format: 'iife' });
await mkdir(path.join(dist, 'js'), { recursive: true });
await writeFile(path.join(dist, 'js/launch.js'), launch.code);

// ------------------------------------------------------------------ Content-Security-Policy
const supa = new URL(config.SUPABASE_URL).origin;
const models = config.MODELS_BASE_URL ? new URL(config.MODELS_BASE_URL).origin : null;
const turnstile = config.TURNSTILE_SITE_KEY ? 'https://challenges.cloudflare.com' : null;
const list = (...xs) => [...new Set(xs.filter(Boolean))].join(' ');
const csp = [
  "default-src 'self'",
  `script-src ${list("'self'", "'wasm-unsafe-eval'", turnstile)}`,   // wasm: Meshopt model decoder
  "style-src 'self' 'unsafe-inline'",                                  // inline style attributes
  "img-src 'self' data: blob:",                                        // blob: textures inside 3D models
  "font-src 'self'",
  `connect-src ${list("'self'", supa, supa.replace(/^https:/, 'wss:'), models, turnstile)}`,
  "media-src 'self'",
  "worker-src 'self' blob:",
  `frame-src ${turnstile || "'none'"}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  'upgrade-insecure-requests',
].join('; ');
const cspMeta = csp.split('; ').filter((d) => !d.startsWith('frame-ancestors') && d !== 'upgrade-insecure-requests').join('; ');   // frame-ancestors isn't allowed in <meta>; upgrade only over real HTTPS

// ------------------------------------------------------------------ HTML
for (const h of htmlFiles) {
  let html = await readFile(path.join(root, h), 'utf8');
  const depth = h.split('/').length - 1;
  const up = '../'.repeat(depth);
  html = html.replace(/<script type="module" src="([^"]+)"><\/script>/g, (all, src) => {
    const entry = rel(path.resolve(path.dirname(path.join(root, h)), src));
    const b = builtFor.get(entry);
    if (!b) throw new Error(`No build output for ${entry}`);
    return `<script type="module" src="${up}${b.file}"></script>`;
  });
  const b = [...entryOf].find(([, pages]) => pages.includes(h));
  const preloads = b ? builtFor.get(b[0]).preload.map((p) => `  <link rel="modulepreload" href="${up}${p}">`).join('\n') : '';
  html = html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${cspMeta}">`);
  html = html.replace('</head>', `${preloads ? `${preloads}\n` : ''}  <meta name="referrer" content="strict-origin-when-cross-origin">\n</head>`);
  if (SITE_URL) html = html.replace(/(<meta property="og:image" content=")(?:\.\.\/)*([^"]+)"/, `$1${SITE_URL}/$2"`);
  await mkdir(path.dirname(path.join(dist, h)), { recursive: true });
  await writeFile(path.join(dist, h), html);
}

// ------------------------------------------------------------------ CSS + static files
const css = await transform(await readFile(path.join(root, 'css/style.css'), 'utf8'), { loader: 'css', minify: true });
await mkdir(path.join(dist, 'css'), { recursive: true });
await writeFile(path.join(dist, 'css/style.css'), css.code);
await cp(path.join(root, 'assets'), path.join(dist, 'assets'), { recursive: true, filter: (src) => !src.includes(`${path.sep}originals`) });
await cp(path.join(root, 'manifest.webmanifest'), path.join(dist, 'manifest.webmanifest'));
await writeFile(path.join(dist, 'robots.txt'), 'User-agent: *\nDisallow: /student/\nDisallow: /teacher/\nDisallow: /profile.html\n');
if (!config.MODELS_BASE_URL && existsSync(path.join(root, 'models'))) {
  await mkdir(path.join(dist, 'models'), { recursive: true });
  for (const f of (await readdir(path.join(root, 'models'))).filter((f) => f.endsWith('.glb'))) {
    await cp(path.join(root, 'models', f), path.join(dist, 'models', f));
  }
}

// ------------------------------------------------------------------ headers
const security = {
  'Content-Security-Policy': csp,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), fullscreen=(self)',
  'Strict-Transport-Security': 'max-age=31536000',
  'Cross-Origin-Opener-Policy': 'same-origin',
};
const caching = [
  ['/js/*', 'public, max-age=31536000, immutable'],          // file names contain a content hash
  ['/assets/fonts/*', 'public, max-age=31536000, immutable'],
  ['/assets/img/*', 'public, max-age=604800'],
  ['/models/*', 'public, max-age=604800'],
  ['/css/*', 'public, max-age=0, must-revalidate'],
  ['/*.html', 'public, max-age=0, must-revalidate'],
];
// launch.js is not hashed
const headersFile = [
  '/*', ...Object.entries(security).map(([k, v]) => `  ${k}: ${v}`), '',
  ...caching.flatMap(([p, v]) => [p, `  Cache-Control: ${v}`, '']),
  '/js/launch.js', '  Cache-Control: public, max-age=0, must-revalidate', '',
].join('\n');
await writeFile(path.join(dist, '_headers'), headersFile);

const vercel = {
  $schema: 'https://openapi.vercel.sh/vercel.json',
  buildCommand: 'npm run build',
  outputDirectory: 'dist',
  cleanUrls: false,
  headers: [
    { source: '/(.*)', headers: Object.entries(security).map(([key, value]) => ({ key, value })) },
    ...caching.map(([p, v]) => ({ source: p.replace('*', '(.*)'), headers: [{ key: 'Cache-Control', value: v }] })),
    { source: '/js/launch.js', headers: [{ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' }] },
  ],
};
const vercelJson = `${JSON.stringify(vercel, null, 2)}\n`;
const vercelPath = path.join(root, 'vercel.json');
if (!existsSync(vercelPath) || (await readFile(vercelPath, 'utf8')) !== vercelJson) await writeFile(vercelPath, vercelJson);

// ------------------------------------------------------------------ summary
let total = 0, count = 0;
async function size(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await size(p); else { total += (await stat(p)).size; count++; }
  }
}
await size(dist);
const jsKb = Object.entries(outputs).filter(([o]) => o.endsWith('.js')).reduce((n, [, i]) => n + i.bytes, 0) / 1024;
console.log(`dist/ ready: ${htmlFiles.length} pages, ${count} files, ${(total / 1e6).toFixed(1)} MB (JavaScript ${jsKb.toFixed(0)} KB before gzip)`);
