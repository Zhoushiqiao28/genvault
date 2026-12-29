import path from 'node:path';
import sharp from 'sharp';

const root = process.cwd();
const iconPath = path.join(root, 'build-resources', 'icon.png');
const screenEnPath = path.join(root, 'web', 'public', 'assets', 'screen_4_compare_diff_en.png');
const screenJaPath = path.join(root, 'web', 'public', 'assets', 'screen_4_compare_diff_ja.png');
const outOgPath = path.join(root, 'web', 'public', 'assets', 'og-card.png');
const outXHeaderPath = path.join(root, 'build-resources', 'x_header_1500x500.png');

// 1. OGP Social Card (1200x630)
const W = 1200;
const H = 630;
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

  <rect x="56" y="56" width="268" height="32" rx="16" fill="#10b981" fill-opacity="0.14" stroke="#10b981" stroke-opacity="0.4"/>
  <circle cx="76" cy="72" r="5" fill="#10b981"/>
  <text x="92" y="77" fill="#a7f3d0" font-family="Segoe UI, sans-serif" font-size="13" font-weight="700" letter-spacing="0.8">100% LOCAL · ZERO UPLOADS</text>

  <text x="148" y="168" fill="#ffffff" font-family="Segoe UI, sans-serif" font-size="56" font-weight="800" letter-spacing="-1.2">Izopix</text>
  <text x="56" y="236" fill="#f1f5f9" font-family="Segoe UI, sans-serif" font-size="27" font-weight="700">Local AI Asset Vault &amp;</text>
  <text x="56" y="272" fill="#34d399" font-family="Segoe UI, sans-serif" font-size="27" font-weight="700">Lossless Privacy Sanitizer</text>

  <text x="56" y="330" fill="#94a3b8" font-family="Segoe UI, sans-serif" font-size="17">ComfyUI · Stable Diffusion · FLUX · NovelAI</text>
  <text x="56" y="358" fill="#94a3b8" font-family="Segoe UI, sans-serif" font-size="17">Stealth PNG · EXIF GPS · Wan2.1 MP4</text>

  <rect x="56" y="410" width="424" height="1" fill="#ffffff" fill-opacity="0.1"/>
  <text x="56" y="452" fill="#e2e8f0" font-family="Segoe UI, sans-serif" font-size="16" font-weight="600">✓  Browser Checker — 10-File ZIP Batch Free</text>
  <text x="56" y="486" fill="#e2e8f0" font-family="Segoe UI, sans-serif" font-size="16" font-weight="600">✓  Desktop Vault — Unlimited Library Free</text>
  <text x="56" y="520" fill="#e2e8f0" font-family="Segoe UI, sans-serif" font-size="16" font-weight="600">✓  A/B Sync-Zoom &amp; ComfyUI Node Diff</text>

  <text x="56" y="582" fill="#64748b" font-family="Consolas, monospace" font-size="15">izopix.itatail.com</text>

  <rect x="504" y="88" width="656" height="456" rx="18" fill="#090c12" stroke="#ffffff" stroke-opacity="0.14" stroke-width="2"/>
  <circle cx="530" cy="110" r="5" fill="#475569"/>
  <circle cx="548" cy="110" r="5" fill="#475569"/>
  <circle cx="566" cy="110" r="5" fill="#475569"/>
  <text x="592" y="115" fill="#64748b" font-family="Consolas, monospace" font-size="12">Izopix Desktop · A/B Node Diff &amp; Privacy Audit</text>
</svg>`;

const icon72 = await sharp(iconPath).resize(72, 72).png().toBuffer();

async function makeRoundedShot(srcPath, shotW, shotH) {
  const shotMask = Buffer.from(
    `<svg width="${shotW}" height="${shotH}"><rect width="${shotW}" height="${shotH}" rx="10" fill="#fff"/></svg>`,
  );
  const shotRaw = await sharp(srcPath)
    .resize(shotW, shotH, { fit: 'cover', position: 'center' })
    .ensureAlpha()
    .png()
    .toBuffer();
  return sharp(shotRaw)
    .composite([{ input: shotMask, blend: 'dest-in' }])
    .png()
    .toBuffer();
}

const ogShot = await makeRoundedShot(screenEnPath, 636, 396);
await sharp(Buffer.from(bgSvg))
  .composite([
    { input: icon72, left: 56, top: 114 },
    { input: ogShot, left: 514, top: 134 },
  ])
  .png({ compressionLevel: 9 })
  .toFile(outOgPath);

// 2. X Header Banner (1500x500 — keeps bottom-left avatar overlap zone clean)
const XW = 1500;
const XH = 500;
const headerSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${XW}" height="${XH}" viewBox="0 0 ${XW} ${XH}">
  <defs>
    <linearGradient id="hBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0a0d13"/>
      <stop offset="100%" stop-color="#131926"/>
    </linearGradient>
    <pattern id="hGrid" width="44" height="44" patternUnits="userSpaceOnUse">
      <path d="M 44 0 L 0 0 0 44" fill="none" stroke="#ffffff" stroke-opacity="0.032" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="${XW}" height="${XH}" fill="url(#hBg)"/>
  <rect width="${XW}" height="${XH}" fill="url(#hGrid)"/>

  <rect x="290" y="96" width="262" height="32" rx="16" fill="#10b981" fill-opacity="0.14" stroke="#10b981" stroke-opacity="0.4"/>
  <circle cx="310" cy="112" r="5" fill="#10b981"/>
  <text x="326" y="117" fill="#a7f3d0" font-family="Segoe UI, sans-serif" font-size="13" font-weight="700" letter-spacing="0.8">100% LOCAL · ZERO UPLOADS</text>

  <text x="290" y="206" fill="#ffffff" font-family="Segoe UI, sans-serif" font-size="66" font-weight="800" letter-spacing="-1.4">Izopix</text>
  <text x="290" y="256" fill="#e2e8f0" font-family="Segoe UI, sans-serif" font-size="24" font-weight="700">Local AI Asset Vault &amp; Lossless Privacy Sanitizer</text>
  <text x="290" y="296" fill="#94a3b8" font-family="Segoe UI, sans-serif" font-size="17">ComfyUI · Stable Diffusion · FLUX · NovelAI Stealth PNG · Wan2.1</text>

  <rect x="290" y="330" width="480" height="1" fill="#ffffff" fill-opacity="0.1"/>
  <text x="290" y="368" fill="#34d399" font-family="Consolas, monospace" font-size="18" font-weight="700">izopix.itatail.com</text>
  <text x="518" y="368" fill="#64748b" font-family="Segoe UI, sans-serif" font-size="15">· Free Browser Checker &amp; Desktop App</text>

  <rect x="850" y="42" width="596" height="416" rx="16" fill="#090c12" stroke="#ffffff" stroke-opacity="0.15" stroke-width="2"/>
  <circle cx="874" cy="63" r="4.5" fill="#475569"/>
  <circle cx="890" cy="63" r="4.5" fill="#475569"/>
  <circle cx="906" cy="63" r="4.5" fill="#475569"/>
  <text x="930" y="68" fill="#64748b" font-family="Consolas, monospace" font-size="11">Izopix Desktop v1.5 · A/B Node Diff</text>
</svg>`;

const xShot = await makeRoundedShot(screenJaPath, 576, 358);
await sharp(Buffer.from(headerSvg))
  .composite([{ input: xShot, left: 860, top: 86 }])
  .png({ compressionLevel: 9 })
  .toFile(outXHeaderPath);

console.log('[make-og-card] Generated Izopix 1200x630 OGP card & 1500x500 X header');
