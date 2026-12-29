import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

// GenVault Official Brand Icon — Slate Vault "G" (Clean Geometric Vector, Zero AI Glow)
export const GENVAULT_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="dBg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1c2230"/>
      <stop offset="100%" stop-color="#0e1118"/>
    </linearGradient>
    <linearGradient id="dSteel" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#d8e0ec"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="114" fill="url(#dBg)"/>
  <rect x="4" y="4" width="504" height="504" rx="110" fill="none" stroke="#ffffff" stroke-opacity="0.11" stroke-width="8"/>
  <rect x="82" y="82" width="348" height="348" rx="88" fill="#090c12" stroke="#334155" stroke-opacity="0.7" stroke-width="8"/>
  <path d="M 358 192 A 120 120 0 1 0 376 256 L 314 256" fill="none" stroke="url(#dSteel)" stroke-width="46" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="256" cy="256" r="28" fill="#10b981"/>
</svg>`;

const root = process.cwd();
const targets = [
  path.join(root, 'build-resources', 'icon.png'),
  path.join(root, 'public', 'icon.png'),
  path.join(root, 'web', 'public', 'assets', 'icon.png'),
];
const svgTargets = [
  path.join(root, 'public', 'favicon.svg'),
  path.join(root, 'web', 'public', 'favicon.svg'),
];

const png512 = await sharp(Buffer.from(GENVAULT_ICON_SVG)).resize(512, 512).png({ compressionLevel: 9 }).toBuffer();

for (const outPath of targets) {
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, png512);
}

for (const svgPath of svgTargets) {
  await fs.mkdir(path.dirname(svgPath), { recursive: true });
  await fs.writeFile(svgPath, GENVAULT_ICON_SVG, 'utf8');
}

console.log('[make-app-icon] Generated GenVault Slate Vault "G" icon across build-resources, public, and web/public');
