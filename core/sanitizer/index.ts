import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { MediaFormat, PrivacyFinding, SanitizeOptions, SanitizeResult } from '../types.js';
import { detectFormat, parseAssetBuffer } from '../parsers/index.js';
import { sanitizeJsonObject } from '../parsers/privacyScanner.js';
import { extractStealthPngFromRgba, scrubStealthFromRgba } from '../parsers/stealthPng.js';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEEP_CHUNKS = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'cHRM',
  'gAMA',
  'iCCP',
  'sBIT',
  'sRGB',
  'pHYs',
  'acTL',
  'fcTL',
  'fdAT',
]);

/**
 * Losslessly strips PNG metadata chunks (tEXt, zTXt, iTXt, eXIf, tIME, etc.)
 * while keeping image pixel data bit-for-bit identical.
 * If Stealth PNG LSB metadata is detected and stripStealth is true, scrubs the LSB cleanly.
 */
export async function stripPngBuffer(
  buf: Buffer,
  stripStealth = true,
): Promise<{ output: Buffer; strippedChunks: string[]; stealthRemoved: boolean }> {
  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('Invalid PNG header');
  }

  let stealthRemoved = false;
  const strippedChunks: string[] = [];

  if (stripStealth) {
    try {
      const { data, info } = await sharp(buf)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const stealth = extractStealthPngFromRgba(data, info.width, info.height);
      if (stealth.found && stealth.mode) {
        const scrubbed = scrubStealthFromRgba(data, stealth.mode);
        const rebuilt = await sharp(scrubbed, {
          raw: { width: info.width, height: info.height, channels: 4 },
        })
          .png({ compressionLevel: 9 })
          .toBuffer();
        stealthRemoved = true;
        strippedChunks.push(`stealth_${stealth.mode}`);
        // Also ensure no ancillary chunks remain
        const chunkRes = stripPngChunksOnly(rebuilt);
        return {
          output: chunkRes.output,
          strippedChunks: [...strippedChunks, ...chunkRes.strippedChunks],
          stealthRemoved: true,
        };
      }
    } catch {
      // Fallback to chunk stripping
    }
  }

  const res = stripPngChunksOnly(buf);
  return { ...res, stealthRemoved };
}

function stripPngChunksOnly(buf: Buffer): { output: Buffer; strippedChunks: string[] } {
  const parts: Buffer[] = [PNG_SIG];
  const strippedChunks: string[] = [];
  let offset = 8;

  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const chunkTotal = 12 + length;
    if (offset + chunkTotal > buf.length) break;

    if (PNG_KEEP_CHUNKS.has(type)) {
      parts.push(buf.subarray(offset, offset + chunkTotal));
    } else {
      strippedChunks.push(type);
    }

    offset += chunkTotal;
    if (type === 'IEND') break;
  }

  return { output: Buffer.concat(parts), strippedChunks };
}

/**
 * Losslessly strips EXIF and XMP chunks from WebP RIFF container without re-encoding pixels.
 */
export function stripWebpBuffer(buf: Buffer): { output: Buffer; strippedChunks: string[] } {
  if (
    buf.length < 16 ||
    buf.toString('ascii', 0, 4) !== 'RIFF' ||
    buf.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    throw new Error('Invalid WebP header');
  }

  const keptChunks: Buffer[] = [];
  const strippedChunks: string[] = [];
  let offset = 12;

  while (offset + 8 <= buf.length) {
    const fourcc = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const paddedSize = size + (size % 2);
    const chunkEnd = Math.min(offset + 8 + paddedSize, buf.length);

    if (fourcc === 'EXIF' || fourcc === 'XMP ') {
      strippedChunks.push(fourcc.trim());
    } else {
      const chunkBuf = Buffer.from(buf.subarray(offset, chunkEnd));
      // Clear EXIF (bit 3 = 0x08) and XMP (bit 2 = 0x04) flags in VP8X header
      if (fourcc === 'VP8X' && chunkBuf.length >= 12) {
        chunkBuf[8] = chunkBuf[8] & ~(0x08 | 0x04);
      }
      keptChunks.push(chunkBuf);
    }

    offset = chunkEnd;
  }

  const body = Buffer.concat(keptChunks);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(4 + body.length, 4);
  header.write('WEBP', 8, 'ascii');

  return { output: Buffer.concat([header, body]), strippedChunks };
}

/**
 * Losslessly strips APP1 (EXIF/XMP), APP13 (IPTC), and COM markers from JPEG without re-encoding.
 */
export function stripJpegBuffer(buf: Buffer): { output: Buffer; strippedChunks: string[] } {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    throw new Error('Invalid JPEG header');
  }

  const parts: Buffer[] = [buf.subarray(0, 2)];
  const strippedChunks: string[] = [];
  let offset = 2;

  while (offset + 2 <= buf.length) {
    if (buf[offset] !== 0xff) {
      parts.push(buf.subarray(offset));
      break;
    }
    const segStart = offset;
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;
    const marker = buf[offset++];

    // SOS (0xDA) starts entropy-coded scan data through EOI
    if (marker === 0xda) {
      parts.push(buf.subarray(segStart));
      break;
    }
    if (marker === 0xd9) {
      parts.push(buf.subarray(segStart, offset));
      break;
    }

    if (offset + 2 > buf.length) break;
    const len = buf.readUInt16BE(offset);
    const segEnd = offset + len;
    if (segEnd > buf.length) break;

    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
      const label = marker === 0xe1 ? 'APP1' : marker === 0xed ? 'APP13' : 'COM';
      strippedChunks.push(label);
    } else {
      parts.push(buf.subarray(segStart, segEnd));
    }

    offset = segEnd;
  }

  return { output: Buffer.concat(parts), strippedChunks };
}

/**
 * Losslessly scrubs MP4 / MOV metadata by replacing udta/meta boxes with
 * identical-length zero-filled `free` boxes (ISO/IEC 14496-12 compliant).
 * Keeps 100% of video/audio frames and stco/co64 chunk offsets untouched!
 */
export function stripMp4Buffer(buf: Buffer): { output: Buffer; strippedChunks: string[] } {
  const out = Buffer.from(buf);
  const strippedChunks: string[] = [];

  const scrub = (start: number, end: number, depth = 0) => {
    if (depth > 8) return;
    let offset = start;
    while (offset + 8 <= end) {
      let size = out.readUInt32BE(offset);
      const type = out.toString('latin1', offset + 4, offset + 8);
      let headerSize = 8;
      if (size === 1 && offset + 16 <= end) {
        size = Number(out.readBigUInt64BE(offset + 8));
        headerSize = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < headerSize || offset + size > end) break;
      const boxEnd = offset + size;

      if (type === 'udta' || type === 'meta') {
        out.write('free', offset + 4, 'latin1');
        out.fill(0, offset + headerSize, boxEnd);
        strippedChunks.push(type);
      } else if (type === 'moov' || type === 'trak') {
        scrub(offset + headerSize, boxEnd, depth + 1);
      }

      offset = boxEnd;
    }
  };

  scrub(0, out.length);
  return { output: out, strippedChunks };
}

function sanitizeFileSegment(raw: string, maxLen = 36): string {
  const clean = raw
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (clean || 'unknown').slice(0, maxLen);
}

async function resolveUniqueOutputPath(
  dir: string,
  baseStem: string,
  ext: string,
  sourcePath: string,
): Promise<string> {
  const sourceLower = path.resolve(sourcePath).toLowerCase();
  let candidate = path.join(dir, `${baseStem}${ext}`);
  if (path.resolve(candidate).toLowerCase() === sourceLower) {
    throw new Error('Refusing to overwrite original file in-place. Choose a different output folder or suffix.');
  }
  for (let n = 2; n <= 999; n++) {
    try {
      await fs.access(candidate);
      candidate = path.join(dir, `${baseStem}_${n}${ext}`);
    } catch {
      return candidate;
    }
  }
  return path.join(dir, `${baseStem}_${Date.now()}${ext}`);
}

export async function sanitizeFileToDir(
  sourcePath: string,
  options: SanitizeOptions,
): Promise<SanitizeResult> {
  const format = detectFormat(sourcePath);
  if (!format) {
    return {
      sourcePath,
      outputPath: '',
      format: 'png',
      bytesBefore: 0,
      bytesAfter: 0,
      strippedChunks: [],
      stealthRemoved: false,
      redactedFindings: [],
      verifiedClean: false,
      error: `Unsupported format: ${sourcePath}`,
    };
  }

  const rawBuf = await fs.readFile(sourcePath);
  const bytesBefore = rawBuf.length;

  let targetDir = options.outputDir;
  if (options.preserveSubfolders && options.baseDir) {
    const rel = path.relative(options.baseDir, path.dirname(sourcePath));
    if (rel && !rel.startsWith('..')) {
      targetDir = path.join(options.outputDir, rel);
    }
  }
  await fs.mkdir(targetDir, { recursive: true });

  const ext = path.extname(sourcePath);
  const stem = path.basename(sourcePath, ext);
  const suffix = options.filenameSuffix ?? '';
  const pattern = options.renamePattern ?? 'suffix';
  let finalStem = `${stem}${suffix}`;

  if (pattern !== 'suffix') {
    const meta = await parseAssetBuffer(rawBuf, format, { checkStealthPng: false });
    const safeSeed = sanitizeFileSegment(meta.seed ?? 'noseed', 20);
    if (pattern === 'date_model_seed') {
      const stat = await fs.stat(sourcePath).catch(() => null);
      const dt = stat ? new Date(stat.mtimeMs) : new Date();
      const yyyyMMdd = `${dt.getFullYear()}${String(dt.getMonth() + 1).padStart(2, '0')}${String(dt.getDate()).padStart(2, '0')}`;
      const safeModel = sanitizeFileSegment(meta.models[0] ?? meta.generator ?? 'ai', 28);
      finalStem = `${yyyyMMdd}_${safeModel}_${safeSeed}${suffix}`;
    } else if (pattern === 'generator_seed') {
      const safeGen = sanitizeFileSegment(meta.generator ?? 'ai', 16);
      const shortOrig = sanitizeFileSegment(stem, 24);
      finalStem = `${safeGen}_${safeSeed}_${shortOrig}${suffix}`;
    }
  }

  const outputPath = await resolveUniqueOutputPath(targetDir, finalStem, ext, sourcePath);

  let outputBuf: Buffer = rawBuf;
  let strippedChunks: string[] = [];
  let stealthRemoved = false;
  let redactedFindings: PrivacyFinding[] = [];

  if (format === 'json') {
    const text = rawBuf.toString('utf8');
    if (options.sanitizeJsonPaths) {
      const parsed = JSON.parse(text);
      const { sanitized, findings } = sanitizeJsonObject(parsed, options.customKeywords);
      redactedFindings = findings;
      outputBuf = Buffer.from(JSON.stringify(sanitized, null, 2), 'utf8');
      strippedChunks = findings.length > 0 ? ['redacted_json_fields'] : [];
    }
  } else if (format === 'png' && options.stripMetadata) {
    const res = await stripPngBuffer(rawBuf, options.stripStealth);
    outputBuf = res.output;
    strippedChunks = res.strippedChunks;
    stealthRemoved = res.stealthRemoved;
  } else if (format === 'webp' && options.stripMetadata) {
    const res = stripWebpBuffer(rawBuf);
    outputBuf = res.output;
    strippedChunks = res.strippedChunks;
  } else if (format === 'jpeg' && options.stripMetadata) {
    const res = stripJpegBuffer(rawBuf);
    outputBuf = res.output;
    strippedChunks = res.strippedChunks;
  } else if (format === 'mp4' && options.stripMetadata) {
    const res = stripMp4Buffer(rawBuf);
    outputBuf = res.output;
    strippedChunks = res.strippedChunks;
  }

  await fs.writeFile(outputPath, outputBuf);

  // Re-parse output buffer to guarantee 100% verified clean export
  const verify = await parseAssetBuffer(outputBuf, format, {
    customKeywords: options.customKeywords,
    checkStealthPng: format === 'png',
  });

  const verifiedClean =
    format === 'json'
      ? verify.privacyFindings.length === 0
      : !verify.positivePrompt &&
        !verify.hasWorkflow &&
        !verify.hasStealthMetadata &&
        verify.privacyFindings.length === 0;

  return {
    sourcePath,
    outputPath,
    format,
    bytesBefore,
    bytesAfter: outputBuf.length,
    strippedChunks,
    stealthRemoved,
    redactedFindings,
    verifiedClean,
  };
}
