import { redactStringValue } from '@core/parsers/privacyScanner.js';
import type { ParsedMetadata } from '@core/types.js';

export type RecipePromptMode = 'show' | 'blur' | 'hide';

export interface RecipeCardOptions {
  imageUrl: string;
  fileName: string;
  metadata: ParsedMetadata;
  promptMode: RecipePromptMode;
  promptText: string;
  showModels: boolean;
  lang: 'ja' | 'en';
}

const CARD_W = 1200;
const CARD_H = 675;

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for recipe card'));
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/**
 * Character-aware line wrapping supporting Japanese (CJK), spaces, and long underscore-joined LoRA names.
 */
function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const cleaned = text.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  const lines: string[] = [];
  let current = '';

  const chars = Array.from(cleaned);
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const next = current + ch;
    if (ctx.measureText(next).width <= maxWidth) {
      current = next;
    } else {
      // Try breaking cleanly on last space or comma if ASCII word is mid-token
      const breakIdx = Math.max(current.lastIndexOf(' '), current.lastIndexOf(','), current.lastIndexOf('_'));
      if (breakIdx > current.length * 0.45 && ch !== ' ') {
        lines.push(current.slice(0, breakIdx + 1).trimEnd());
        current = current.slice(breakIdx + 1).trimStart() + ch;
      } else {
        lines.push(current.trimEnd());
        current = ch.trimStart();
      }
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current.trimEnd());
  }

  // Add ellipsis if truncated
  if (lines.length === maxLines) {
    const joinedLen = lines.join('').length;
    if (joinedLen < cleaned.replace(/\s+/g, '').length) {
      let last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(last + '…').width > maxWidth) {
        last = last.slice(0, -1);
      }
      lines[maxLines - 1] = `${last}…`;
    }
  }
  return lines;
}

function truncateSingleLine(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(s + '…').width > maxWidth) {
    s = s.slice(0, -1);
  }
  return `${s}…`;
}

function drawSlateVaultMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  const scale = size / 512;
  ctx.scale(scale, scale);

  // Outer slate tile
  const bg = ctx.createLinearGradient(0, 0, 0, 512);
  bg.addColorStop(0, '#1c2230');
  bg.addColorStop(1, '#0e1118');
  drawRoundedRect(ctx, 0, 0, 512, 512, 114);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 8;
  ctx.stroke();

  // Inner chamber
  drawRoundedRect(ctx, 74, 74, 364, 364, 88);
  ctx.fillStyle = '#090c12';
  ctx.fill();
  ctx.strokeStyle = 'rgba(51,65,85,0.8)';
  ctx.lineWidth = 8;
  ctx.stroke();

  // Emerald dot of "i"
  ctx.beginPath();
  ctx.arc(154, 166, 25, 0, Math.PI * 2);
  ctx.fillStyle = '#10b981';
  ctx.fill();

  // Crisp "i" stem
  drawRoundedRect(ctx, 132, 218, 44, 152, 22);
  ctx.fillStyle = '#f1f5f9';
  ctx.fill();

  // Bold geometric "z"
  ctx.beginPath();
  ctx.moveTo(232, 204);
  ctx.lineTo(364, 204);
  ctx.lineTo(232, 348);
  ctx.lineTo(364, 348);
  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 44;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();

  ctx.restore();
}

export function buildDefaultRedactedPrompt(rawPrompt: string, customKeywords: string[]): string {
  if (!rawPrompt) return '';
  return redactStringValue(rawPrompt, customKeywords).redacted;
}

/**
 * Renders a 1200x675 X-ready Safe Recipe Card PNG entirely in browser memory.
 * Uses `contain` scaling with blurred matte backdrop so 9:16 portraits never crop.
 */
export async function renderRecipeCardPng(opts: RecipeCardOptions): Promise<Blob> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const img = await loadImageElement(opts.imageUrl);
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  // 1. Matte obsidian backdrop + subtle architectural grid
  const bgGrad = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
  bgGrad.addColorStop(0, '#0a0d13');
  bgGrad.addColorStop(1, '#121824');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  ctx.strokeStyle = 'rgba(255,255,255,0.03)';
  ctx.lineWidth = 1;
  for (let gx = 40; gx < CARD_W; gx += 40) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, CARD_H);
    ctx.stroke();
  }
  for (let gy = 40; gy < CARD_H; gy += 40) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(CARD_W, gy);
    ctx.stroke();
  }

  // 2. Left Artwork Stage (strict `contain` inside 528x603 frame with subtle blurred ambient fill)
  const artX = 36;
  const artY = 36;
  const artW = 528;
  const artH = 603;

  ctx.save();
  drawRoundedRect(ctx, artX, artY, artW, artH, 18);
  ctx.clip();
  ctx.fillStyle = '#07090e';
  ctx.fillRect(artX, artY, artW, artH);

  // Blurred cover backdrop for non-matching aspect ratios (e.g. tall 9:16 or wide 16:9)
  const coverScale = Math.max(artW / img.naturalWidth, artH / img.naturalHeight);
  const cw = img.naturalWidth * coverScale;
  const ch = img.naturalHeight * coverScale;
  ctx.save();
  ctx.filter = 'blur(26px) brightness(0.38) saturate(1.1)';
  ctx.drawImage(img, artX + (artW - cw) / 2, artY + (artH - ch) / 2, cw, ch);
  ctx.restore();

  // Uncropped `contain` artwork centered cleanly inside stage with gentle inner padding
  const pad = 16;
  const innerW = artW - pad * 2;
  const innerH = artH - pad * 2;
  const containScale = Math.min(innerW / img.naturalWidth, innerH / img.naturalHeight);
  const dw = img.naturalWidth * containScale;
  const dh = img.naturalHeight * containScale;
  const dx = artX + (artW - dw) / 2;
  const dy = artY + (artH - dh) / 2;

  ctx.save();
  drawRoundedRect(ctx, dx, dy, dw, dh, 12);
  ctx.clip();
  ctx.drawImage(img, dx, dy, dw, dh);
  ctx.restore();

  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, dx, dy, dw, dh, 12);
  ctx.stroke();
  ctx.restore();

  // Outer stage frame border
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, artX, artY, artW, artH, 18);
  ctx.stroke();

  // 3. Right Recipe Information Panel
  const rx = 598;
  const rw = CARD_W - rx - 38;
  let ry = 42;

  // Top Header Badges: Generator + Honest `METADATA CLEAN` pill
  const genLabel = (opts.metadata.generator || 'AI').toUpperCase();
  ctx.font = '700 13px "Segoe UI", "Yu Gothic UI", sans-serif';
  const genPillW = ctx.measureText(genLabel).width + 26;
  drawRoundedRect(ctx, rx, ry, genPillW, 28, 8);
  ctx.fillStyle = 'rgba(99,102,241,0.22)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(129,140,248,0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#c7d2fe';
  ctx.fillText(genLabel, rx + 13, ry + 19);

  const cleanText = '✓ METADATA CLEAN';
  const cleanW = ctx.measureText(cleanText).width + 26;
  const cleanX = rx + genPillW + 10;
  drawRoundedRect(ctx, cleanX, ry, cleanW, 28, 8);
  ctx.fillStyle = 'rgba(16,185,129,0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(52,211,153,0.45)';
  ctx.stroke();
  ctx.fillStyle = '#6ee7b7';
  ctx.fillText(cleanText, cleanX + 13, ry + 19);

  if (opts.metadata.width > 0 && opts.metadata.height > 0) {
    const dimText = `${opts.metadata.width} × ${opts.metadata.height}`;
    ctx.font = '600 12px Consolas, monospace';
    ctx.fillStyle = '#94a3b8';
    const dimW = ctx.measureText(dimText).width;
    ctx.fillText(dimText, rx + rw - dimW, ry + 18);
  }

  ry += 44;

  // Model & LoRA section (optional)
  if (opts.showModels && (opts.metadata.models.length > 0 || opts.metadata.loras.length > 0)) {
    drawRoundedRect(ctx, rx, ry, rw, opts.metadata.loras.length > 0 ? 116 : 64, 12);
    ctx.fillStyle = '#0e131e';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.font = '700 11px "Segoe UI", sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.fillText('MODEL / CHECKPOINT', rx + 14, ry + 20);

    ctx.font = '600 15px Consolas, "Yu Gothic UI", monospace';
    ctx.fillStyle = '#f8fafc';
    const modelStr = opts.metadata.models[0] || '—';
    ctx.fillText(truncateSingleLine(ctx, modelStr, rw - 28), rx + 14, ry + 44);

    if (opts.metadata.loras.length > 0) {
      ctx.font = '700 11px "Segoe UI", sans-serif';
      ctx.fillStyle = '#64748b';
      ctx.fillText('LORAS', rx + 14, ry + 74);

      ctx.font = '600 13px Consolas, "Yu Gothic UI", monospace';
      let chipX = rx + 14;
      const chipY = ry + 84;
      const maxRight = rx + rw - 14;
      for (const lora of opts.metadata.loras.slice(0, 3)) {
        const label =
          lora.modelStrength !== undefined ? `${lora.name} (${lora.modelStrength})` : lora.name;
        const maxChipTextW = Math.min(240, maxRight - chipX - 24);
        if (maxChipTextW < 50) break;
        const txt = truncateSingleLine(ctx, label, maxChipTextW);
        const w = ctx.measureText(txt).width + 18;
        drawRoundedRect(ctx, chipX, chipY, w, 22, 6);
        ctx.fillStyle = 'rgba(34,211,238,0.14)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(34,211,238,0.32)';
        ctx.stroke();
        ctx.fillStyle = '#a5f3fc';
        ctx.fillText(txt, chipX + 9, chipY + 15);
        chipX += w + 8;
      }
      ry += 128;
    } else {
      ry += 76;
    }
  }

  // Parameters Row (Sampler / Steps / CFG / Seed)
  const paramItems: Array<[string, string]> = [
    ['SAMPLER', opts.metadata.sampler || '—'],
    ['STEPS', opts.metadata.steps !== undefined ? String(opts.metadata.steps) : '—'],
    ['CFG', opts.metadata.cfgScale !== undefined ? String(opts.metadata.cfgScale) : '—'],
    ['SEED', opts.metadata.seed || '—'],
  ];
  const gap = 10;
  const colW = (rw - gap * 3) / 4;
  for (let i = 0; i < paramItems.length; i++) {
    const px = rx + i * (colW + gap);
    drawRoundedRect(ctx, px, ry, colW, 56, 10);
    ctx.fillStyle = '#0e131e';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.stroke();

    ctx.font = '700 10px "Segoe UI", sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.fillText(paramItems[i][0], px + 10, ry + 20);

    ctx.font = '600 14px Consolas, monospace';
    ctx.fillStyle = '#f1f5f9';
    ctx.fillText(truncateSingleLine(ctx, paramItems[i][1], colW - 20), px + 10, ry + 42);
  }
  ry += 72;

  // Prompt Box (supports show / blur / hide cleanly)
  const footerTop = CARD_H - 72;
  const promptBoxH = Math.max(130, footerTop - ry - 16);
  drawRoundedRect(ctx, rx, ry, rw, promptBoxH, 12);
  ctx.fillStyle = '#0b0f18';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.stroke();

  ctx.font = '700 11px "Segoe UI", sans-serif';
  ctx.fillStyle = '#64748b';
  ctx.fillText('PROMPT', rx + 14, ry + 22);

  if (opts.promptMode === 'hide') {
    ctx.font = '600 14px "Segoe UI", "Yu Gothic UI", sans-serif';
    ctx.fillStyle = '#94a3b8';
    const hiddenMsg =
      opts.lang === 'ja'
        ? 'プロンプト非表示（作成者設定）'
        : 'Prompt hidden by creator';
    const tw = ctx.measureText(hiddenMsg).width;
    ctx.fillText(hiddenMsg, rx + (rw - tw) / 2, ry + promptBoxH / 2 + 6);
  } else {
    const textX = rx + 14;
    const textY = ry + 44;
    const maxW = rw - 28;
    const lineH = 22;
    const maxLines = Math.max(2, Math.floor((promptBoxH - 46) / lineH));
    const displayPrompt =
      opts.promptText.trim() ||
      (opts.lang === 'ja' ? '（プロンプト情報なし）' : '(No prompt text)');

    ctx.font = '500 14px Consolas, "Yu Gothic UI", monospace';
    const lines = wrapTextLines(ctx, displayPrompt, maxW, maxLines);

    if (opts.promptMode === 'blur') {
      // Draw text with genuine canvas blur filter + centered privacy badge
      ctx.save();
      drawRoundedRect(ctx, rx + 6, ry + 28, rw - 12, promptBoxH - 34, 8);
      ctx.clip();
      ctx.filter = 'blur(6px)';
      ctx.fillStyle = '#cbd5e1';
      lines.forEach((line, idx) => {
        ctx.fillText(line, textX, textY + idx * lineH);
      });
      ctx.restore();

      const badge =
        opts.lang === 'ja' ? 'プロンプト保護（ぼかし表示）' : 'Prompt Blurred for Privacy';
      ctx.font = '700 12px "Segoe UI", "Yu Gothic UI", sans-serif';
      const bw = ctx.measureText(badge).width + 26;
      const bx = rx + (rw - bw) / 2;
      const by = ry + promptBoxH / 2 - 12;
      drawRoundedRect(ctx, bx, by, bw, 30, 15);
      ctx.fillStyle = 'rgba(15,23,42,0.88)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148,163,184,0.35)';
      ctx.stroke();
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(badge, bx + 13, by + 19);
    } else {
      ctx.fillStyle = '#e2e8f0';
      lines.forEach((line, idx) => {
        ctx.fillText(line, textX, textY + idx * lineH);
      });
    }
  }

  // 4. Clean Brand Footer (Slate Vault "G" + Subtle URL)
  const fy = CARD_H - 54;
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.beginPath();
  ctx.moveTo(rx, fy - 12);
  ctx.lineTo(rx + rw, fy - 12);
  ctx.stroke();

  drawSlateVaultMark(ctx, rx, fy - 2, 28);
  ctx.font = '700 14px "Segoe UI", sans-serif';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('Izopix', rx + 36, fy + 17);

  ctx.font = '500 12px "Segoe UI", sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('Metadata Cleaned · 100% Local', rx + 92, fy + 17);

  const site = 'izopix.itatail.com';
  ctx.font = '600 13px Consolas, monospace';
  ctx.fillStyle = '#34d399';
  const siteW = ctx.measureText(site).width;
  ctx.fillText(site, rx + rw - siteW, fy + 17);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode recipe card PNG'));
    }, 'image/png');
  });
}
