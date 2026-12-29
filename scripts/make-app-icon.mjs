import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

/**
 * Izopix Official Brand Icon — Slate Vault "iz"
 * Clean handcrafted geometric vector (Linear / 1Password aesthetic, zero AI glow):
 *  - Matte dark obsidian tile with recessed precision chamber
 *  - Lowercase "i" with signature emerald pixel dot (#10b981) — itatail + verified clean pixel
 *  - Bold geometric "z" — Zhoushiqiao + zero leaks / zero uploads
 */
export const IZOPIX_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="izBg" x1="0" y1="0" x2="0" y2="512" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1c2230"/>
      <stop offset="100%" stop-color="#0e1118"/>
    </linearGradient>
    <linearGradient id="izSteel" x1="0" y1="160" x2="0" y2="380" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#d8e0ec"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="114" fill="url(#izBg)"/>
  <rect x="4" y="4" width="504" height="504" rx="110" fill="none" stroke="#ffffff" stroke-opacity="0.11" stroke-width="8"/>
  <!-- Recessed vault chamber -->
  <rect x="74" y="74" width="364" height="364" rx="88" fill="#090c12" stroke="#334155" stroke-opacity="0.72" stroke-width="8"/>
  <!-- Emerald precision pixel core = dot of "i" -->
  <circle cx="154" cy="166" r="25" fill="#10b981"/>
  <!-- Crisp geometric "i" stem (solid rounded rect so SVG objectBoundingBox never collapses) -->
  <rect x="132" y="218" width="44" height="152" rx="22" fill="url(#izSteel)"/>
  <!-- Bold geometric "z" (aligned cleanly to same baseline y=348..370) -->
  <path d="M 232 204 L 364 204 L 232 348 L 364 348" fill="none" stroke="url(#izSteel)" stroke-width="44" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

/**
 * Circular X (Twitter) / Polar Organization Avatar (1024x1024, full-bleed dark slate, zero transparent corners)
 */
export const IZOPIX_X_AVATAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <radialGradient id="izXBg" cx="50%" cy="38%" r="68%">
      <stop offset="0%" stop-color="#1e2536"/>
      <stop offset="100%" stop-color="#0b0e14"/>
    </radialGradient>
    <linearGradient id="izXSteel" x1="0" y1="320" x2="0" y2="740" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#d8e0ec"/>
    </linearGradient>
  </defs>
  <rect width="1024" height="1024" fill="url(#izXBg)"/>
  <circle cx="512" cy="512" r="380" fill="#090c12" stroke="#334155" stroke-opacity="0.72" stroke-width="14"/>
  <circle cx="322" cy="348" r="46" fill="#10b981"/>
  <rect x="282" y="446" width="80" height="274" rx="40" fill="url(#izXSteel)"/>
  <path d="M 464 416 L 704 416 L 464 680 L 704 680" fill="none" stroke="url(#izXSteel)" stroke-width="80" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

const root = process.cwd();
const png512 = await sharp(Buffer.from(IZOPIX_ICON_SVG))
  .resize(512, 512)
  .png({ compressionLevel: 9 })
  .toBuffer();

const png1024 = await sharp(Buffer.from(IZOPIX_ICON_SVG))
  .resize(1024, 1024)
  .png({ compressionLevel: 9 })
  .toBuffer();

const xAvatar1024 = await sharp(Buffer.from(IZOPIX_X_AVATAR_SVG))
  .resize(1024, 1024)
  .png({ compressionLevel: 9 })
  .toBuffer();

for (const outPath of [
  path.join(root, 'build-resources', 'icon.png'),
  path.join(root, 'public', 'icon.png'),
  path.join(root, 'web', 'public', 'assets', 'icon.png'),
]) {
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, png512);
}

for (const svgPath of [
  path.join(root, 'public', 'favicon.svg'),
  path.join(root, 'web', 'public', 'favicon.svg'),
  path.join(root, 'build-resources', 'icon.svg'),
]) {
  await fs.mkdir(path.dirname(svgPath), { recursive: true });
  await fs.writeFile(svgPath, IZOPIX_ICON_SVG, 'utf8');
}

await fs.writeFile(path.join(root, 'build-resources', 'icon_1024.png'), png1024);
await fs.writeFile(path.join(root, 'build-resources', 'x_avatar_1024.png'), xAvatar1024);

console.log('[make-app-icon] Generated Izopix Slate "iz" icons cleanly');
