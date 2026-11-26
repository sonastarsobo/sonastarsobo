// Creates the one shared Supabase client for the whole site.
// The library is bundled locally (js/vendor, built by `npm run vendor`), so no code is loaded from a CDN.
import { createClient } from './vendor/supabase.js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const isConfigured = !SUPABASE_URL.includes('YOUR-PROJECT') && !SUPABASE_ANON_KEY.includes('YOUR-ANON');

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

/**
 * Site root URL (works when hosted in a sub-folder, e.g. GitHub Pages, and after the production build
 * moves scripts around). Every page links css/style.css, which always sits one folder below the root.
 */
function findRoot() {
  const css = document.querySelector('link[rel="stylesheet"][href$="css/style.css"]');
  return css ? new URL('../', css.href) : new URL('../', import.meta.url);
}
export const ROOT = findRoot();

/** Build an absolute URL for a page or asset path relative to the site root. */
export function rootUrl(path) {
  return new URL(path, ROOT).href;
}
