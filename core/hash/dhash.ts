import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import sharp from 'sharp';
import type { AssetRecord, BurstGroup, BurstReason, BurstSensitivity } from '../types.js';

const BOILERPLATE_TAGS = new Set([
  'masterpiece',
  'best quality',
  'high quality',
  'good quality',
  'normal quality',
  'amazing quality',
  'great quality',
  'very aesthetic',
  'absurdres',
  'highres',
  'ultra detailed',
  'ultra-detailed',
  'extremely detailed',
  'intricate details',
  'intricate detail',
  'highly detailed',
  '8k',
  '4k',
  'uhd',
  'hdr',
  'newest',
  'score_9',
  'score_8_up',
  'score_7_up',
  'score_6_up',
  'source_anime',
  'source_cartoon',
  'source_furry',
  'source_pony',
  'detailed',
  'sharp focus',
]);

export function computeDHashFromGray9x8(raw: Buffer | Uint8Array): string | undefined {
  if (raw.length < 72) return undefined;
  let bits = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const left = raw[y * 9 + x];
      const right = raw[y * 9 + x + 1];
      bits = (bits << 1n) | (left > right ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, '0');
}

export function computeColorSigFromRgb4x4(raw: Buffer | Uint8Array): string | undefined {
  if (raw.length < 48) return undefined;
  return Buffer.from(raw.subarray(0, 48)).toString('hex');
}

/**
 * Single-decode pipeline: computes 64-bit dHash, 4x4 RGB color signature, and optional WebP
 * thumbnail in a single libvips/sharp decode pass (3-4x faster on 10k-50k file libraries).
 */
export async function computeImageSignaturesAndThumb(
  buf: Buffer,
  thumbPath?: string,
): Promise<{ dhash?: string; colorSig?: string; thumbWritten: boolean }> {
  try {
    const base = sharp(buf, { failOn: 'none' });
    const grayPromise = base
      .clone()
      .resize(9, 8, { fit: 'fill' })
      .grayscale()
      .raw()
      .toBuffer();
    const colorPromise = base
      .clone()
      .resize(4, 4, { fit: 'fill' })
      .removeAlpha()
      .toColorspace('srgb')
      .raw()
      .toBuffer();
    const thumbPromise = thumbPath
      ? base
          .clone()
          .resize(360, 360, { fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 80 })
          .toFile(thumbPath)
          .then(() => true)
          .catch(() => false)
      : Promise.resolve(false);

    const [grayRaw, colorRaw, thumbWritten] = await Promise.all([
      grayPromise,
      colorPromise,
      thumbPromise,
    ]);
    return {
      dhash: computeDHashFromGray9x8(grayRaw),
      colorSig: computeColorSigFromRgb4x4(colorRaw),
      thumbWritten,
    };
  } catch {
    return { thumbWritten: false };
  }
}

/**
 * Computes a 64-bit Difference Hash (dHash) from an image file or buffer.
 * Resizes to 9x8 grayscale and compares adjacent horizontal pixels -> 64 bits -> 16-char hex.
 */
export async function computeDHash(input: string | Buffer): Promise<string | undefined> {
  try {
    const raw = await sharp(input, { failOn: 'none' })
      .resize(9, 8, { fit: 'fill' })
      .grayscale()
      .raw()
      .toBuffer();
    return computeDHashFromGray9x8(raw);
  } catch {
    return undefined;
  }
}

/**
 * Computes a compact 4x4 RGB color signature (48 bytes -> 96-char hex) so two images
 * with similar silhouette/layout but completely different colors are never falsely merged.
 */
export async function computeColorSignature(input: string | Buffer): Promise<string | undefined> {
  try {
    const raw = await sharp(input, { failOn: 'none' })
      .resize(4, 4, { fit: 'fill' })
      .removeAlpha()
      .toColorspace('srgb')
      .raw()
      .toBuffer();
    return computeColorSigFromRgb4x4(raw);
  } catch {
    return undefined;
  }
}

export function colorSignatureDistance(hexA: string, hexB: string): number {
  if (hexA.length !== 96 || hexB.length !== 96) return 255;
  const a = Buffer.from(hexA, 'hex');
  const b = Buffer.from(hexB, 'hex');
  let sum = 0;
  for (let i = 0; i < 48; i++) {
    sum += Math.abs(a[i] - b[i]);
  }
  return sum / 48; // Mean per-channel RGB difference (0..255)
}

export async function computeFileSha256(filePath: string): Promise<string | undefined> {
  try {
    const buf = await fs.readFile(filePath);
    return crypto.createHash('sha256').update(buf).digest('hex');
  } catch {
    return undefined;
  }
}

export function hammingDistanceHex64(hexA: string, hexB: string): number {
  if (hexA.length !== 16 || hexB.length !== 16) return 64;
  let xor = BigInt('0x' + hexA) ^ BigInt('0x' + hexB);
  let count = 0;
  while (xor > 0n) {
    xor &= xor - 1n;
    count++;
  }
  return count;
}

/**
 * Strips weighting wrappers and common quality boilerplate tags so that two distinct
 * prompts sharing the same quality prefix are never falsely grouped together.
 */
export function stripQualityBoilerplate(prompt: string): string {
  if (!prompt || !prompt.trim()) return '';
  const parts: string[] = [];
  let current = '';
  let depth = 0;

  for (let i = 0; i < prompt.length; i++) {
    const ch = prompt[i];
    if (ch === '(' || ch === '[' || ch === '<') depth++;
    else if (ch === ')' || ch === ']' || ch === '>') depth = Math.max(0, depth - 1);

    if ((ch === ',' || ch === '\n') && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());

  const kept: string[] = [];
  for (const raw of parts) {
    let cleaned = raw.trim().toLowerCase();
    // Strip outer paren/bracket weighting wrappers like (masterpiece:1.2) or ((best quality))
    while (/^\((.+)\)$/.test(cleaned) || /^\[(.+)\]$/.test(cleaned)) {
      cleaned = cleaned.slice(1, -1).trim();
    }
    cleaned = cleaned.replace(/:[+-]?\d*\.?\d+$/, '').trim();
    cleaned = cleaned.replace(/\s+/g, ' ');
    if (!cleaned || BOILERPLATE_TAGS.has(cleaned)) continue;
    kept.push(cleaned);
  }

  return kept.join(', ');
}

function isStillImage(asset: AssetRecord): boolean {
  return asset.format === 'png' || asset.format === 'webp' || asset.format === 'jpeg';
}

function aspectRatioCompatible(a: AssetRecord, b: AssetRecord): boolean {
  const wa = a.metadata.width;
  const ha = a.metadata.height;
  const wb = b.metadata.width;
  const hb = b.metadata.height;
  if (wa > 0 && ha > 0 && wb > 0 && hb > 0) {
    const ra = wa / ha;
    const rb = wb / hb;
    return Math.abs(ra - rb) <= 0.15;
  }
  return true;
}

function sortGroupMembers(members: AssetRecord[]): void {
  const copyRe = /(_copy|\(\d+\)|-copy|\s+copy)/i;
  members.sort((a, b) => {
    if (a.picked !== b.picked) return a.picked ? -1 : 1;
    if (a.rating !== b.rating) return b.rating - a.rating;
    const areaA = (a.metadata.width || 0) * (a.metadata.height || 0);
    const areaB = (b.metadata.width || 0) * (b.metadata.height || 0);
    if (areaA !== areaB) return areaB - areaA;
    // Prefer original filename over "_copy" / " - Copy" when otherwise tied
    const aIsCopy = copyRe.test(a.fileName) ? 1 : 0;
    const bIsCopy = copyRe.test(b.fileName) ? 1 : 0;
    if (aIsCopy !== bIsCopy) return aIsCopy - bIsCopy;
    // Higher file size typically means less compression / richer detail
    if (a.sizeBytes !== b.sizeBytes) return b.sizeBytes - a.sizeBytes;
    return b.mtimeMs - a.mtimeMs;
  });
}

const REASON_PRIORITY: Record<BurstReason, number> = {
  exact_duplicate: 0,
  visual_similar: 1,
  seed_burst: 2,
};

/**
 * 3-tier non-chaining duplicate & burst clustering engine:
 *   Pass 1 (exact_duplicate): SHA-256 + byte size match (all non-JSON assets)
 *   Pass 2 (visual_similar): Anchor-based greedy 64-bit dHash clustering (NO transitive chaining!)
 *   Pass 3 (seed_burst): Full boilerplate-stripped positive prompt SHA-1 + model + resolution match
 */
export function buildBurstGroups(
  assets: AssetRecord[],
  sensitivity: BurstSensitivity = 'balanced',
): { groups: BurstGroup[]; assetToGroup: Map<string, string> } {
  const assigned = new Set<string>();
  const rawGroups: Array<{
    reason: BurstReason;
    similarityPct: number;
    members: AssetRecord[];
  }> = [];

  // Pass 1: Exact file binary duplicates (non-JSON)
  const exactBuckets = new Map<string, AssetRecord[]>();
  for (const a of assets) {
    if (a.format === 'json' || !a.contentHash) continue;
    const key = `${a.sizeBytes}:${a.contentHash}`;
    const list = exactBuckets.get(key);
    if (list) list.push(a);
    else exactBuckets.set(key, [a]);
  }
  for (const members of exactBuckets.values()) {
    if (members.length < 2) continue;
    for (const m of members) assigned.add(m.id);
    rawGroups.push({
      reason: 'exact_duplicate',
      similarityPct: 100,
      members: [...members],
    });
  }

  // Pass 2: Anchor-based greedy visual similarity (prevents A~B~C transitive chaining)
  // Uses exact pairwise scan for <= 600 images and a 7-slice disjoint LSH index for 600..100,000+ images.
  // Pigeonhole guarantee: any pair with Hamming distance <= 6 (strict=3, balanced=6) ALWAYS collides in >= 1 slice.
  const maxDist = sensitivity === 'strict' ? 3 : sensitivity === 'broad' ? 10 : 6;
  const maxColorDiff = sensitivity === 'strict' ? 18 : sensitivity === 'broad' ? 42 : 28;
  const visualPool = assets
    .filter((a) => !assigned.has(a.id) && isStillImage(a) && Boolean(a.dhash))
    .sort((a, b) => a.mtimeMs - b.mtimeMs);

  const compareAll = visualPool.length <= 600;
  const LSH_SHIFTS = [0n, 9n, 18n, 27n, 36n, 45n, 54n];
  const LSH_MASKS = [0x1ffn, 0x1ffn, 0x1ffn, 0x1ffn, 0x1ffn, 0x1ffn, 0x3ffn];
  const lshTables: Array<Map<number, number[]>> = LSH_SHIFTS.map(() => new Map());
  const hashBigInts: bigint[] = [];

  if (!compareAll) {
    for (let i = 0; i < visualPool.length; i++) {
      const h = BigInt('0x' + visualPool[i].dhash!);
      hashBigInts.push(h);
      for (let s = 0; s < LSH_SHIFTS.length; s++) {
        const key = Number((h >> LSH_SHIFTS[s]) & LSH_MASKS[s]);
        const bucket = lshTables[s].get(key);
        if (bucket) bucket.push(i);
        else lshTables[s].set(key, [i]);
      }
    }
  }

  for (let i = 0; i < visualPool.length; i++) {
    const anchor = visualPool[i];
    if (assigned.has(anchor.id)) continue;

    const cluster: AssetRecord[] = [anchor];
    let maxFoundDist = 0;

    let candidateIndices: number[];
    if (compareAll) {
      candidateIndices = [];
      for (let j = i + 1; j < visualPool.length; j++) candidateIndices.push(j);
    } else {
      const candSet = new Set<number>();
      const h = hashBigInts[i];
      let sawOversaturated = false;
      for (let s = 0; s < LSH_SHIFTS.length; s++) {
        const key = Number((h >> LSH_SHIFTS[s]) & LSH_MASKS[s]);
        const bucket = lshTables[s].get(key);
        if (!bucket) continue;
        if (bucket.length > 800) {
          sawOversaturated = true;
          continue;
        }
        for (const idx of bucket) {
          if (idx !== i) candSet.add(idx);
        }
      }
      // Neighbor window for broad (maxDist=10) & oversaturated fallback
      const windowRadius = sawOversaturated ? 80 : 40;
      const wStart = Math.max(0, i - windowRadius);
      const wEnd = Math.min(visualPool.length - 1, i + windowRadius);
      for (let j = wStart; j <= wEnd; j++) {
        if (j !== i) candSet.add(j);
      }
      candidateIndices = Array.from(candSet).sort((a, b) => a - b);
    }

    for (const j of candidateIndices) {
      const cand = visualPool[j];
      if (assigned.has(cand.id)) continue;
      if (!aspectRatioCompatible(anchor, cand)) continue;
      if (anchor.colorSig && cand.colorSig) {
        if (colorSignatureDistance(anchor.colorSig, cand.colorSig) > maxColorDiff) continue;
      }

      const dist = hammingDistanceHex64(anchor.dhash!, cand.dhash!);
      if (dist <= maxDist) {
        cluster.push(cand);
        if (dist > maxFoundDist) maxFoundDist = dist;
      }
    }

    if (cluster.length >= 2) {
      for (const m of cluster) assigned.add(m.id);
      const similarityPct = Math.round(((64 - maxFoundDist) / 64) * 100);
      rawGroups.push({
        reason: 'visual_similar',
        similarityPct,
        members: cluster,
      });
    }
  }

  // Pass 3: Full boilerplate-stripped positive prompt seed bursts (skip in strict mode)
  if (sensitivity !== 'strict') {
    const promptBuckets = new Map<string, AssetRecord[]>();
    for (const a of assets) {
      if (assigned.has(a.id) || !isStillImage(a)) continue;
      const corePrompt = stripQualityBoilerplate(a.metadata.positivePrompt);
      if (corePrompt.length < 12) continue;
      const promptHash = crypto.createHash('sha1').update(corePrompt).digest('hex');
      const modelKey = a.metadata.models[0] ?? '';
      const bucketKey = `${modelKey}::${a.metadata.width}x${a.metadata.height}::${promptHash}`;
      const list = promptBuckets.get(bucketKey);
      if (list) list.push(a);
      else promptBuckets.set(bucketKey, [a]);
    }
    for (const members of promptBuckets.values()) {
      if (members.length < 2) continue;
      for (const m of members) assigned.add(m.id);
      rawGroups.push({
        reason: 'seed_burst',
        similarityPct: 100,
        members: [...members],
      });
    }
  }

  // Compute representative, reclaimableBytes, and sort by priority -> reclaimableBytes -> count
  const prepared = rawGroups.map((rg) => {
    sortGroupMembers(rg.members);
    const reclaimableBytes = rg.members.slice(1).reduce((sum, m) => sum + m.sizeBytes, 0);
    return {
      ...rg,
      reclaimableBytes,
    };
  });

  prepared.sort((a, b) => {
    const pDiff = REASON_PRIORITY[a.reason] - REASON_PRIORITY[b.reason];
    if (pDiff !== 0) return pDiff;
    if (b.reclaimableBytes !== a.reclaimableBytes) return b.reclaimableBytes - a.reclaimableBytes;
    return b.members.length - a.members.length;
  });

  const groups: BurstGroup[] = [];
  const assetToGroup = new Map<string, string>();

  prepared.forEach((g, idx) => {
    const groupNumber = idx + 1;
    const id = `burst_${groupNumber}`;
    for (const m of g.members) assetToGroup.set(m.id, id);
    groups.push({
      id,
      groupNumber,
      reason: g.reason,
      similarityPct: g.similarityPct,
      reclaimableBytes: g.reclaimableBytes,
      assetIds: g.members.map((m) => m.id),
      representativeId: g.members[0].id,
      count: g.members.length,
      promptPreview: g.members[0].metadata.positivePrompt.slice(0, 120) || g.members[0].fileName,
    });
  });

  return { groups, assetToGroup };
}

export function findSimilarAssets(
  target: AssetRecord,
  pool: AssetRecord[],
  maxResults = 60,
): Array<{ asset: AssetRecord; similarityPct: number; distance: number }> {
  if (!target.dhash) return [];
  const ranked: Array<{ asset: AssetRecord; similarityPct: number; distance: number }> = [];

  for (const item of pool) {
    if (!isStillImage(item) || !item.dhash) continue;
    const distance = hammingDistanceHex64(target.dhash, item.dhash);
    const similarityPct = Math.round(((64 - distance) / 64) * 100);
    ranked.push({ asset: item, similarityPct, distance });
  }

  ranked.sort((a, b) => {
    if (a.asset.id === target.id) return -1;
    if (b.asset.id === target.id) return 1;
    return a.distance - b.distance || b.asset.mtimeMs - a.asset.mtimeMs;
  });

  return ranked.slice(0, maxResults);
}
