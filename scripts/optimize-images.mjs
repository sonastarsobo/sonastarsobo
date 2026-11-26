// Makes the small web images the site uses (WebP logos and hero picture, favicons, app icons, share image).
// Uses the full-size originals in assets/img/originals/ when they are on this computer, otherwise the web copies.
// Run:  npm run images
import sharp from 'sharp';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const img = (p) => path.join(root, 'assets/img', p);
const pick = (original, fallback) => (existsSync(img(`originals/${original}`)) ? img(`originals/${original}`) : img(fallback));

const BRAND = '#5b4bdb';
const soboLogo = pick('SOBO_logo.png', 'sobo-logo.webp');
const sonaLogo = pick('sona-star-logo.png', 'sona-star-logo.webp');   // transparent version
const hero = pick('Anatomy_Placeholder.jpg', 'anatomy-1400.webp');

// logos (shown at up to ~160px wide, 2× for sharp screens)
await sharp(soboLogo).resize({ width: 320, withoutEnlargement: true }).webp({ quality: 88, alphaQuality: 90 }).toFile(img('sobo-logo.webp'));
await sharp(sonaLogo).resize({ width: 320, withoutEnlargement: true }).webp({ quality: 88, alphaQuality: 90 }).toFile(img('sona-star-logo.webp'));

// hero picture: two sizes for srcset
for (const w of [800, 1400]) {
  await sharp(hero).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 78 }).toFile(img(`anatomy-${w}.webp`));
}

// icons: logo on a white rounded tile so it shows on dark and light tabs
async function icon(size, file, pad = 0.12, bg = '#ffffff') {
  const inner = Math.round(size * (1 - pad * 2));
  const logo = await sharp(soboLogo).resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: bg } })
    .composite([{ input: logo, gravity: 'center' }]).png({ compressionLevel: 9 }).toFile(img(file));
}
await icon(32, 'favicon-32.png', 0.04, { r: 0, g: 0, b: 0, alpha: 0 });
await icon(180, 'apple-touch-icon.png');
await icon(192, 'icon-192.png');
await icon(512, 'icon-512.png');
await icon(512, 'icon-maskable-512.png', 0.22);

// share image 1200×630: logo on the brand colour
const shareLogo = await sharp(soboLogo).resize(320, 320, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).toBuffer();
const title = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
  <rect width="1200" height="630" fill="${BRAND}"/>
  <rect x="80" y="125" width="380" height="380" rx="48" fill="#fff"/>
  <text x="540" y="290" font-family="Segoe UI, Arial, sans-serif" font-size="96" font-weight="900" fill="#fff">SOBO</text>
  <text x="540" y="370" font-family="Segoe UI, Arial, sans-serif" font-size="40" font-weight="700" fill="#ffd166">Explore the human body in 3D</text>
  <text x="540" y="430" font-family="Segoe UI, Arial, sans-serif" font-size="30" fill="#ebe8ff">Learn · play games · take tests</text>
</svg>`);
await sharp(title).composite([{ input: shareLogo, left: 110, top: 155 }]).png({ compressionLevel: 9 }).toFile(img('og-image.png'));

console.log('images written to assets/img');
