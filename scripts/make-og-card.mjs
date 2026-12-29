import path from 'node:path';
import sharp from 'sharp';

const root = process.cwd();
const iconPath = path.join(root, 'build-resources', 'icon.png');
const screenPath = path.join(root, 'web', 'public', 'assets', 'screen_4_compare_diff_en.png');
const outPath = path.join(root, 'web', 'public', 'assets', 'og-card.png');

const W = 1200;
const H = 630;

// Clean, Linear-style Swiss OGP social card (1200x630, zero AI neon slop)
const bgSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <linearGradient id="ogBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0b0e14"/>
      <stop offset="100%" stop-color="#121722"/>
    </linearGradient>
    <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#ffffff" stroke-opacity="0.03" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#ogBg)"/>
  <rect width="${W}" height="${H}" fill="url(#grid)"/>

  <!-- Left Editorial Brand Column -->
  <rect x="56" y="56" width="268" height="32" rx="16" fill="#10b981" fill-opacity="0.14" stroke="#10b981" stroke-opacity="0.4"/>
  <circle cx="76" cy="72" r="5" fill="#10b981"/>
  <text x="92" y="77" fill="#a7f3d0" font-family="Segoe UI, sans-serif" font-size="13" font-weight="700" letter-spacing="0.8">100% LOCAL · ZERO UPLOADS</text>

  <!-- Brand title aligned beside 72x72 Slate Vault "G" icon -->
  <text x="148" y="168" fill="#ffffff" font-family="Segoe UI, sans-serif" font-size="54" font-weight="800" letter-spacing="-1.2">GenVault</text>
  <text x="56" y="236" fill="#f1f5f9" font-family="Segoe UI, sans-serif" font-size="27" font-weight="700">Local AI Asset Vault &amp;</text>
  <text x="56" y="272" fill="#34d399" font-family="Segoe UI, sans-serif" font-size="27" font-weight="700">Lossless Privacy Sanitizer</text>

  <text x="56" y="330" fill="#94a3b8" font-family="Segoe UI, sans-serif" font-size="17">ComfyUI · Stable Diffusion · FLUX · NovelAI</text>
  <text x="56" y="358" fill="#94a3b8" font-family="Segoe UI, sans-serif" font-size="17">Stealth PNG · EXIF GPS · Wan2.1 MP4</text>

  <!-- Clean Spec Pills -->
  <rect x="56" y="410" width="424" height="1" fill="#ffffff" fill-opacity="0.1"/>
  <text x="56" y="452" fill="#e2e8f0" font-family="Segoe UI, sans-serif" font-size="16" font-weight="600">✓  Browser Checker — Up to 10 files free</text>
  <text x="56" y="486" fill="#e2e8f0" font-family="Segoe UI, sans-serif" font-size="16" font-weight="600">✓  Desktop Vault — Unlimited library free</text>
  <text x="56" y="520" fill="#e2e8f0" font-family="Segoe UI, sans-serif" font-size="16" font-weight="600">✓  A/B Sync-Zoom &amp; ComfyUI Node Diff</text>

  <text x="56" y="582" fill="#64748b" font-family="Consolas, monospace" font-size="15">genvault.itatail.com</text>

  <!-- Right Framed Window Backdrop (1.58 aspect ratio fits full A/B compare cleanly) -->
  <rect x="504" y="88" width="656" height="456" rx="18" fill="#090c12" stroke="#ffffff" stroke-opacity="0.14" stroke-width="2"/>
  <circle cx="530" cy="110" r="5" fill="#475569"/>
  <circle cx="548" cy="110" r="5" fill="#475569"/>
  <circle cx="566" cy="110" r="5" fill="#475569"/>
  <text x="592" y="115" fill="#64748b" font-family="Consolas, monospace" font-size="12">GenVault Desktop · A/B Node Diff &amp; Privacy Audit</text>
</svg>`;

const icon72 = await sharp(iconPath).resize(72, 72).png().toBuffer();

// Fit complete 1480x920 Desktop UI neatly inside the right window frame (no clipping of Image B)
const shotW = 636;
const shotH = 396;
const shotMask = Buffer.from(
  `<svg width="${shotW}" height="${shotH}"><rect width="${shotW}" height="${shotH}" rx="10" fill="#fff"/></svg>`,
);
const shotRaw = await sharp(screenPath)
  .resize(shotW, shotH, { fit: 'cover', position: 'center' })
  .ensureAlpha()
  .png()
  .toBuffer();
const shotRounded = await sharp(shotRaw)
  .composite([{ input: shotMask, blend: 'dest-in' }])
  .png()
  .toBuffer();

await sharp(Buffer.from(bgSvg))
  .composite([
    { input: icon72, left: 56, top: 114 },
    { input: shotRounded, left: 514, top: 134 },
  ])
  .png({ compressionLevel: 9 })
  .toFile(outPath);

console.log('[make-og-card] Generated clean 1200x630 OGP card at web/public/assets/og-card.png');
