import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b0f1a"/>
      <stop offset="100%" stop-color="#171f36"/>
    </linearGradient>
    <linearGradient id="shield" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#6366f1"/>
      <stop offset="100%" stop-color="#22d3ee"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <rect x="18" y="18" width="476" height="476" rx="96" fill="none" stroke="url(#shield)" stroke-width="6" stroke-opacity="0.45"/>
  <path d="M256 88 L392 146 V260 C392 346 332 414 256 440 C180 414 120 346 120 260 V146 Z" fill="url(#shield)" fill-opacity="0.18" stroke="url(#shield)" stroke-width="18" stroke-linejoin="round"/>
  <polygon points="256,160 326,202 326,282 256,324 186,282 186,202" fill="none" stroke="#e0f2fe" stroke-width="16" stroke-linejoin="round"/>
  <circle cx="256" cy="242" r="28" fill="#22d3ee"/>
</svg>`;

const outDir = path.resolve(process.cwd(), 'build-resources');
await fs.mkdir(outDir, { recursive: true });
await sharp(Buffer.from(svg)).png().toFile(path.join(outDir, 'icon.png'));
console.log('[make-app-icon] Created build-resources/icon.png');
