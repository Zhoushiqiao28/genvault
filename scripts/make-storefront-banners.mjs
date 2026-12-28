import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const heroSrc =
  process.env.HERO_BANNER_PATH || path.resolve(process.cwd(), 'build-resources/hero-banner.jpg');
const outDir = path.resolve(process.cwd(), 'release-kit');
await fs.mkdir(outDir, { recursive: true });

// Copy raw hero visual
await sharp(heroSrc).png().toFile(path.join(outDir, 'genvault_hero_raw.png'));

// 1. Gumroad / Microsoft Store 1280x720 Cover (EN)
const coverOverlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="fadeTop" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#070a12" stop-opacity="0.92"/>
      <stop offset="35%" stop-color="#070a12" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#070a12" stop-opacity="0.88"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#818cf8"/>
      <stop offset="100%" stop-color="#22d3ee"/>
    </linearGradient>
  </defs>
  <rect width="1280" height="720" fill="url(#fadeTop)"/>
  <rect x="48" y="38" width="286" height="34" rx="17" fill="#6366f1" fill-opacity="0.28" stroke="#818cf8" stroke-opacity="0.65"/>
  <text x="191" y="60" text-anchor="middle" fill="#e0e7ff" font-family="Segoe UI, sans-serif" font-size="14" font-weight="700" letter-spacing="1.2">WINDOWS NATIVE · 100% LOCAL</text>
  <text x="48" y="138" fill="#ffffff" font-family="Segoe UI, sans-serif" font-size="64" font-weight="800" letter-spacing="-1">GenVault</text>
  <text x="352" y="134" fill="url(#accent)" font-family="Segoe UI, sans-serif" font-size="26" font-weight="700">v1.0</text>
  <text x="48" y="628" fill="#f8fafc" font-family="Segoe UI, sans-serif" font-size="26" font-weight="700">In-Place AI Asset Vault · A/B Node Diff · Lossless Privacy Sanitizer</text>
  <text x="48" y="668" fill="#94a3b8" font-family="Consolas, monospace" font-size="18">ComfyUI · Stable Diffusion · FLUX · NovelAI Stealth PNG · Wan2.1 MP4 · Zero Duplication</text>
</svg>`;

await sharp(heroSrc)
  .resize(1280, 720, { fit: 'cover' })
  .composite([{ input: Buffer.from(coverOverlaySvg), top: 0, left: 0 }])
  .png({ compressionLevel: 8 })
  .toFile(path.join(outDir, 'Gumroad_cover_1280x720.png'));

// 2. BOOTH Square Thumbnail 1000x1000 (JP)
const boothOverlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000">
  <defs>
    <linearGradient id="bFade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#070a12" stop-opacity="0.94"/>
      <stop offset="32%" stop-color="#070a12" stop-opacity="0.25"/>
      <stop offset="68%" stop-color="#070a12" stop-opacity="0.32"/>
      <stop offset="100%" stop-color="#070a12" stop-opacity="0.96"/>
    </linearGradient>
    <linearGradient id="pill" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#4f46e5"/>
      <stop offset="100%" stop-color="#06b6d4"/>
    </linearGradient>
  </defs>
  <rect width="1000" height="1000" fill="url(#bFade)"/>
  <rect x="48" y="46" width="330" height="44" rx="22" fill="url(#pill)"/>
  <text x="213" y="75" text-anchor="middle" fill="#ffffff" font-family="Yu Gothic UI, Meiryo, sans-serif" font-size="20" font-weight="800">複製ゼロ・完全ローカル動作</text>
  <text x="48" y="176" fill="#ffffff" font-family="Segoe UI, sans-serif" font-size="82" font-weight="900" letter-spacing="-1.5">GenVault</text>
  <text x="48" y="226" fill="#38bdf8" font-family="Yu Gothic UI, Meiryo, sans-serif" font-size="28" font-weight="700">ComfyUI / SD / FLUX / NovelAI 爆速管理＆無劣化洗浄</text>

  <rect x="48" y="728" width="904" height="224" rx="22" fill="#0d1322" fill-opacity="0.9" stroke="#6366f1" stroke-opacity="0.45" stroke-width="2"/>
  <text x="84" y="782" fill="#34d399" font-family="Yu Gothic UI, Meiryo, sans-serif" font-size="28" font-weight="800">✓ A/B同期ズーム ＋ プロンプト＆ノード差分自動ハイライト</text>
  <text x="84" y="832" fill="#38bdf8" font-family="Yu Gothic UI, Meiryo, sans-serif" font-size="28" font-weight="800">✓ ステルスPNG・C:\\Usersパス・APIキーを一括無劣化消去</text>
  <text x="84" y="882" fill="#fbbf24" font-family="Yu Gothic UI, Meiryo, sans-serif" font-size="28" font-weight="800">✓ 連番バースト自動統合 ＋ 1打鍵でゴミ掃除（PNG/WebP/MP4）</text>
  <text x="84" y="926" fill="#94a3b8" font-family="Segoe UI, Yu Gothic UI, sans-serif" font-size="20" font-weight="600">Windows 10/11 対応 · 無料体験版あり（2,000枚まで期限なし） · 買い切りPro版</text>
</svg>`;

await sharp(heroSrc)
  .resize(1000, 1000, { fit: 'cover', position: 'center' })
  .composite([{ input: Buffer.from(boothOverlaySvg), top: 0, left: 0 }])
  .png({ compressionLevel: 8 })
  .toFile(path.join(outDir, 'BOOTH_thumbnail_1000x1000.png'));

console.log('[make-storefront-banners] Generated BOOTH_thumbnail_1000x1000.png & Gumroad_cover_1280x720.png');
