// Uploads models/*.glb to the public Supabase Storage bucket "models" (path models/<name>.glb) with long cache headers.
// Needs the service_role key ONLY in your terminal — never put it in the website:
//   PowerShell:  $env:SUPABASE_SERVICE_ROLE_KEY="..."; npm run models:upload
//   bash:        SUPABASE_SERVICE_ROLE_KEY=... npm run models:upload
// Afterwards, bump MODELS_VERSION in js/config.js so browsers stop using their cached copies.
import { createClient } from '@supabase/supabase-js';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { SUPABASE_URL } = await import(pathToFileURL(path.join(root, 'js/config.js')).href);
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!key) { console.error('Set SUPABASE_SERVICE_ROLE_KEY in this terminal first (see the top of this file).'); process.exit(1); }

const supabase = createClient(SUPABASE_URL, key, { auth: { persistSession: false } });
const files = (await readdir(path.join(root, 'models'))).filter((f) => f.endsWith('.glb'));
for (const f of files) {
  const body = await readFile(path.join(root, 'models', f));
  const { error } = await supabase.storage.from('models').upload(`models/${f}`, body, {
    contentType: 'model/gltf-binary', cacheControl: '31536000', upsert: true,
  });
  console.log(error ? `✗ ${f}: ${error.message}` : `✓ ${f}`);
}
