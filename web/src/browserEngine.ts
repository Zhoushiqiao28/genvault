import { parseComfyPromptGraph, parseComfyWorkflowFallback } from '@core/parsers/comfyParser.js';
import { sanitizeJsonObject, scanPrivacyText } from '@core/parsers/privacyScanner.js';
import { extractExifPrivacyFindings, interpretTextMap } from '@core/parsers/textInterpreter.js';
import type { MediaFormat, ParsedMetadata, PrivacyFinding } from '@core/types.js';

export interface WebAnalyzedFile {
  id: string;
  name: string;
  format: MediaFormat;
  sizeBytes: number;
  bytes: Uint8Array;
  objectUrl?: string;
  metadata: ParsedMetadata;
}

export interface WebSanitizeResult {
  cleanBytes: Uint8Array;
  mime: string;
  outName: string;
  bytesBefore: number;
  bytesAfter: number;
  strippedChunks: string[];
  stealthRemoved: boolean;
  redactedCount: number;
  verifiedClean: boolean;
}

const tdUtf8 = new TextDecoder('utf-8', { fatal: false });
const tdLatin1 = new TextDecoder('latin1');
const tdUtf16Le = new TextDecoder('utf-16le');
const teUtf8 = new TextEncoder();

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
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

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function asciiStr(buf: Uint8Array, start: number, end: number): string {
  return tdLatin1.decode(buf.subarray(start, end));
}

async function decompressBytes(
  data: Uint8Array,
  format: 'deflate' | 'gzip',
): Promise<Uint8Array> {
  const ds = new DecompressionStream(format);
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const stream = new Blob([copy]).stream().pipeThrough(ds);
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export function detectWebFormat(name: string): MediaFormat | null {
  const ext = name.toLowerCase().split('.').pop() || '';
  if (ext === 'png') return 'png';
  if (ext === 'webp') return 'webp';
  if (ext === 'jpg' || ext === 'jpeg') return 'jpeg';
  if (ext === 'mp4' || ext === 'mov') return 'mp4';
  if (ext === 'webm') return 'webm';
  if (ext === 'json') return 'json';
  return null;
}

function parseExifTiffBrowser(raw: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {};
  let buf = raw;
  if (buf.length >= 6 && asciiStr(buf, 0, 6) === 'Exif\0\0') {
    buf = buf.subarray(6);
  }
  if (buf.length < 8) return out;

  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const byteOrder = asciiStr(buf, 0, 2);
  const le = byteOrder === 'II';
  if (!le && byteOrder !== 'MM') return out;
  if (dv.getUint16(2, le) !== 42) return out;
  const ifd0Offset = dv.getUint32(4, le);

  const decodeUserComment = (slice: Uint8Array): string => {
    if (slice.length < 8) return tdUtf8.decode(slice).replace(/\0+$/g, '');
    const prefix = asciiStr(slice, 0, 8);
    const body = slice.subarray(8);
    if (prefix.startsWith('UNICODE')) {
      let zeroEven = 0;
      let zeroOdd = 0;
      const sample = Math.min(body.length, 64);
      for (let i = 0; i + 1 < sample; i += 2) {
        if (body[i] === 0) zeroEven++;
        if (body[i + 1] === 0) zeroOdd++;
      }
      if (zeroEven > zeroOdd) {
        const swapped = new Uint8Array(body.length - (body.length % 2));
        for (let i = 0; i + 1 < swapped.length; i += 2) {
          swapped[i] = body[i + 1];
          swapped[i + 1] = body[i];
        }
        return tdUtf16Le.decode(swapped).replace(/\0+$/g, '');
      }
      return tdUtf16Le.decode(body).replace(/\0+$/g, '');
    }
    if (prefix.startsWith('ASCII')) {
      return tdUtf8.decode(body).replace(/\0+$/g, '');
    }
    return tdUtf8.decode(slice).replace(/\0+$/g, '');
  };

  const readRationalTripletBrowser = (slice: Uint8Array): number | undefined => {
    if (slice.length < 24) return undefined;
    const sdv = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
    const vals: number[] = [];
    for (let k = 0; k < 3; k++) {
      const off = k * 8;
      const num = sdv.getUint32(off, le);
      const den = sdv.getUint32(off + 4, le);
      if (den === 0) return undefined;
      vals.push(num / den);
    }
    return vals[0] + vals[1] / 60 + vals[2] / 3600;
  };

  const readGpsIfd = (offset: number) => {
    if (offset <= 0 || offset + 2 > buf.length) return;
    const count = dv.getUint16(offset, le);
    let pos = offset + 2;
    let latRef = '';
    let lonRef = '';
    let lat: number | undefined;
    let lon: number | undefined;
    let sawAnyGpsTag = false;

    for (let i = 0; i < count; i++) {
      if (pos + 12 > buf.length) break;
      const tag = dv.getUint16(pos, le);
      const type = dv.getUint16(pos + 2, le);
      const valCount = dv.getUint32(pos + 4, le);
      const valField = pos + 8;
      const typeSizes: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
      const byteSize = (typeSizes[type] ?? 1) * valCount;
      let slice: Uint8Array;
      if (byteSize <= 4) {
        slice = buf.subarray(valField, valField + byteSize);
      } else {
        const ptr = dv.getUint32(valField, le);
        if (ptr + byteSize > buf.length) {
          pos += 12;
          continue;
        }
        slice = buf.subarray(ptr, ptr + byteSize);
      }

      if (tag === 0x0001) {
        latRef = tdLatin1.decode(slice).replace(/\0+/g, '').trim().toUpperCase();
        sawAnyGpsTag = true;
      } else if (tag === 0x0002 && type === 5) {
        lat = readRationalTripletBrowser(slice);
        sawAnyGpsTag = true;
      } else if (tag === 0x0003) {
        lonRef = tdLatin1.decode(slice).replace(/\0+/g, '').trim().toUpperCase();
        sawAnyGpsTag = true;
      } else if (tag === 0x0004 && type === 5) {
        lon = readRationalTripletBrowser(slice);
        sawAnyGpsTag = true;
      }
      pos += 12;
    }

    if (lat !== undefined && lon !== undefined && (lat !== 0 || lon !== 0)) {
      const ns = latRef === 'S' ? 'S' : 'N';
      const ew = lonRef === 'W' ? 'W' : 'E';
      out['GPSData'] = `${lat.toFixed(4)}° ${ns}, ${lon.toFixed(4)}° ${ew}`;
    } else if (sawAnyGpsTag) {
      out['GPSData'] = 'EXIF GPS Coordinates Embedded';
    }
  };

  const readIfd = (offset: number, depth = 0) => {
    if (depth > 2 || offset <= 0 || offset + 2 > buf.length) return;
    const count = dv.getUint16(offset, le);
    let pos = offset + 2;
    for (let i = 0; i < count; i++) {
      if (pos + 12 > buf.length) break;
      const tag = dv.getUint16(pos, le);
      const type = dv.getUint16(pos + 2, le);
      const valCount = dv.getUint32(pos + 4, le);
      const valField = pos + 8;

      const typeSizes: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
      const byteSize = (typeSizes[type] ?? 1) * valCount;
      let slice: Uint8Array;
      if (byteSize <= 4) {
        slice = buf.subarray(valField, valField + byteSize);
      } else {
        const ptr = dv.getUint32(valField, le);
        if (ptr + byteSize > buf.length) {
          pos += 12;
          continue;
        }
        slice = buf.subarray(ptr, ptr + byteSize);
      }

      if (tag === 0x8769) {
        readIfd(dv.getUint32(valField, le), depth + 1);
      } else if (tag === 0x8825) {
        readGpsIfd(dv.getUint32(valField, le));
      } else if (tag === 0x010e) {
        out['ImageDescription'] = tdUtf8.decode(slice).replace(/\0+$/g, '');
      } else if (tag === 0x010f) {
        out['Make'] = tdUtf8.decode(slice).replace(/\0+$/g, '');
      } else if (tag === 0x0110) {
        out['DeviceModel'] = tdUtf8.decode(slice).replace(/\0+$/g, '');
      } else if (tag === 0x0131) {
        out['Software'] = tdUtf8.decode(slice).replace(/\0+$/g, '');
      } else if (tag === 0x9286) {
        out['UserComment'] = decodeUserComment(slice);
      }
      pos += 12;
    }
  };

  readIfd(ifd0Offset);
  return out;
}

/**
 * Pure-browser bit-exact PNG scanline decoder (8-bit RGB/RGBA, non-interlaced)
 * so Stealth PNG LSB detection is 100% immune to Canvas premultiplied-alpha quirks.
 */
function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

async function decodePngRawPixels(
  idatParts: Uint8Array[],
  width: number,
  height: number,
  bitDepth: number,
  colorType: number,
  interlace: number,
): Promise<{ pixels: Uint8Array; channels: number } | null> {
  if (bitDepth !== 8 || interlace !== 0 || (colorType !== 6 && colorType !== 2)) {
    return null;
  }
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const inflated = await decompressBytes(concatBytes(idatParts), 'deflate');
  if (inflated.length < height * (stride + 1)) return null;

  const pixels = new Uint8Array(height * stride);
  let inOff = 0;

  for (let y = 0; y < height; y++) {
    const filterType = inflated[inOff++];
    const rowStart = y * stride;
    const prevRowStart = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const rawByte = inflated[inOff++];
      const a = x >= channels ? pixels[rowStart + x - channels] : 0;
      const b = y > 0 ? pixels[prevRowStart + x] : 0;
      const c = y > 0 && x >= channels ? pixels[prevRowStart + x - channels] : 0;

      let recon = rawByte;
      if (filterType === 1) recon = (rawByte + a) & 0xff;
      else if (filterType === 2) recon = (rawByte + b) & 0xff;
      else if (filterType === 3) recon = (rawByte + ((a + b) >> 1)) & 0xff;
      else if (filterType === 4) recon = (rawByte + paethPredictor(a, b, c)) & 0xff;
      pixels[rowStart + x] = recon;
    }
  }

  return { pixels, channels };
}

const STEALTH_SIGS = [
  { sig: 'stealth_pnginfo', mode: 'alpha' as const, compressed: false },
  { sig: 'stealth_pngcomp', mode: 'alpha' as const, compressed: true },
  { sig: 'stealth_rgbinfo', mode: 'rgb' as const, compressed: false },
  { sig: 'stealth_rgbcomp', mode: 'rgb' as const, compressed: true },
];

async function extractStealthFromPixels(
  pixels: Uint8Array,
  width: number,
  height: number,
  channels: number,
  mode: 'alpha' | 'rgb',
): Promise<{ found: boolean; mode?: 'alpha' | 'rgb'; text?: string }> {
  if (mode === 'alpha' && channels !== 4) return { found: false };
  const sigByteLen = 15;
  const headerBits = (sigByteLen + 4) * 8;
  const maxBits = mode === 'alpha' ? width * height : width * height * 3;
  if (maxBits < headerBits + 8) return { found: false };

  const bits: number[] = [];
  let bitPos = 0;
  let targetBits = headerBits;
  let matched: (typeof STEALTH_SIGS)[number] | undefined;

  outer: for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const base = (y * width + x) * channels;
      if (mode === 'alpha') {
        bits.push(pixels[base + 3] & 1);
        bitPos++;
      } else {
        bits.push(pixels[base] & 1, pixels[base + 1] & 1, pixels[base + 2] & 1);
        bitPos += 3;
      }

      if (!matched && bitPos >= sigByteLen * 8) {
        const sigBytes = new Uint8Array(sigByteLen);
        for (let b = 0; b < sigByteLen; b++) {
          let v = 0;
          for (let k = 0; k < 8; k++) v = (v << 1) | bits[b * 8 + k];
          sigBytes[b] = v;
        }
        const sigStr = asciiStr(sigBytes, 0, sigByteLen);
        matched = STEALTH_SIGS.find((s) => s.sig === sigStr && s.mode === mode);
        if (!matched) return { found: false };
      }

      if (matched && targetBits === headerBits && bitPos >= headerBits) {
        let paramBitLen = 0;
        for (let k = 0; k < 32; k++) paramBitLen = paramBitLen * 2 + bits[sigByteLen * 8 + k];
        if (paramBitLen <= 0 || paramBitLen > 4 * 1024 * 1024 * 8 || headerBits + paramBitLen > maxBits) {
          return { found: false };
        }
        targetBits = headerBits + paramBitLen;
      }

      if (matched && bitPos >= targetBits) break outer;
    }
  }

  if (!matched || bitPos < targetBits) return { found: false };
  const byteLen = Math.floor((targetBits - headerBits) / 8);
  const payload = new Uint8Array(byteLen);
  for (let b = 0; b < byteLen; b++) {
    let v = 0;
    for (let k = 0; k < 8; k++) v = (v << 1) | bits[headerBits + b * 8 + k];
    payload[b] = v;
  }

  try {
    const finalBytes = matched.compressed ? await decompressBytes(payload, 'gzip') : payload;
    return { found: true, mode: matched.mode, text: tdUtf8.decode(finalBytes) };
  } catch {
    return { found: false };
  }
}

async function readPngBrowser(buf: Uint8Array) {
  const textMap: Record<string, string> = {};
  const chunkNames: string[] = [];
  const idatParts: Uint8Array[] = [];
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let interlace = 0;

  if (buf.length < 24 || !bytesEqual(buf.subarray(0, 8), PNG_SIG)) {
    return { width, height, textMap, chunkNames, hasStealth: false, stealthMode: undefined as 'alpha' | 'rgb' | undefined };
  }

  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let offset = 8;
  while (offset + 12 <= buf.length) {
    const len = dv.getUint32(offset, false);
    const type = asciiStr(buf, offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) break;

    chunkNames.push(type);
    const data = buf.subarray(dataStart, dataEnd);

    if (type === 'IHDR' && len >= 13) {
      width = dv.getUint32(dataStart, false);
      height = dv.getUint32(dataStart + 4, false);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idatParts.push(data);
    } else if (type === 'tEXt') {
      const nul = data.indexOf(0);
      if (nul > 0) {
        textMap[asciiStr(data, 0, nul)] = tdUtf8.decode(data.subarray(nul + 1));
      }
    } else if (type === 'zTXt') {
      const nul = data.indexOf(0);
      if (nul > 0 && nul + 2 <= data.length && data[nul + 1] === 0) {
        try {
          const inf = await decompressBytes(data.subarray(nul + 2), 'deflate');
          textMap[asciiStr(data, 0, nul)] = tdUtf8.decode(inf);
        } catch {
          // ignore
        }
      }
    } else if (type === 'iTXt') {
      const nul1 = data.indexOf(0);
      if (nul1 > 0 && nul1 + 3 <= data.length) {
        const key = tdUtf8.decode(data.subarray(0, nul1));
        const compFlag = data[nul1 + 1];
        const compMethod = data[nul1 + 2];
        const nul2 = data.indexOf(0, nul1 + 3);
        if (nul2 >= 0) {
          const nul3 = data.indexOf(0, nul2 + 1);
          if (nul3 >= 0) {
            const payload = data.subarray(nul3 + 1);
            try {
              const val =
                compFlag === 1 && compMethod === 0
                  ? tdUtf8.decode(await decompressBytes(payload, 'deflate'))
                  : tdUtf8.decode(payload);
              textMap[key] = val;
            } catch {
              // ignore
            }
          }
        }
      }
    } else if (type === 'eXIf') {
      Object.assign(textMap, parseExifTiffBrowser(data));
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  let hasStealth = false;
  let stealthMode: 'alpha' | 'rgb' | undefined;
  if (width > 0 && height > 0 && idatParts.length > 0 && width * height <= 25_000_000) {
    try {
      const decoded = await decodePngRawPixels(idatParts, width, height, bitDepth, colorType, interlace);
      if (decoded) {
        const alphaRes = await extractStealthFromPixels(
          decoded.pixels,
          width,
          height,
          decoded.channels,
          'alpha',
        );
        const res = alphaRes.found
          ? alphaRes
          : await extractStealthFromPixels(decoded.pixels, width, height, decoded.channels, 'rgb');
        if (res.found && res.text) {
          hasStealth = true;
          stealthMode = res.mode;
          if (Object.keys(textMap).length === 0) {
            try {
              const obj = JSON.parse(res.text);
              if (obj.Comment || obj.Description || obj.Software) {
                for (const [k, v] of Object.entries(obj)) {
                  textMap[k] = typeof v === 'string' ? v : JSON.stringify(v);
                }
              } else if (obj.prompt || obj.uc) {
                textMap['Software'] = 'NovelAI';
                textMap['Comment'] = res.text;
              } else {
                textMap['parameters'] = res.text;
              }
            } catch {
              textMap['parameters'] = res.text;
            }
          }
        }
      }
    } catch {
      // skip stealth check on unusual PNG
    }
  }

  return { width, height, textMap, chunkNames, hasStealth, stealthMode };
}

function readWebpBrowser(buf: Uint8Array) {
  const textMap: Record<string, string> = {};
  const chunkNames: string[] = [];
  let width = 0;
  let height = 0;

  if (buf.length < 16 || asciiStr(buf, 0, 4) !== 'RIFF' || asciiStr(buf, 8, 12) !== 'WEBP') {
    return { width, height, textMap, chunkNames };
  }
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const fourcc = asciiStr(buf, offset, offset + 4);
    const size = dv.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = Math.min(dataStart + size, buf.length);
    chunkNames.push(fourcc);
    const data = buf.subarray(dataStart, dataEnd);

    if (fourcc === 'VP8X' && data.length >= 10) {
      width = 1 + (data[4] | (data[5] << 8) | (data[6] << 16));
      height = 1 + (data[7] | (data[8] << 8) | (data[9] << 16));
    } else if (fourcc === 'EXIF') {
      Object.assign(textMap, parseExifTiffBrowser(data));
    } else if (fourcc === 'XMP ') {
      textMap['XMP'] = tdUtf8.decode(data);
    }
    offset = dataStart + size + (size % 2);
  }
  return { width, height, textMap, chunkNames };
}

function readJpegBrowser(buf: Uint8Array) {
  const textMap: Record<string, string> = {};
  const chunkNames: string[] = [];
  let width = 0;
  let height = 0;
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return { width, height, textMap, chunkNames };
  }
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) break;
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;
    const marker = buf[offset++];
    if (marker === 0xd9 || marker === 0xda) break;
    if (offset + 2 > buf.length) break;
    const len = dv.getUint16(offset, false);
    if (len < 2 || offset + len > buf.length) break;
    const data = buf.subarray(offset + 2, offset + len);

    if ((marker === 0xc0 || marker === 0xc2) && data.length >= 5) {
      const sdv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      height = sdv.getUint16(1, false);
      width = sdv.getUint16(3, false);
    } else if (marker === 0xe1) {
      chunkNames.push('APP1');
      if (data.length > 6 && asciiStr(data, 0, 6) === 'Exif\0\0') {
        Object.assign(textMap, parseExifTiffBrowser(data));
      } else if (asciiStr(data, 0, Math.min(29, data.length)).startsWith('http://ns.adobe.com/xap/1.0/')) {
        textMap['XMP'] = tdUtf8.decode(data.subarray(29));
      }
    } else if (marker === 0xfe) {
      chunkNames.push('COM');
      textMap['COM'] = tdUtf8.decode(data);
    }
    offset += len;
  }
  return { width, height, textMap, chunkNames };
}

function readMp4Browser(buf: Uint8Array) {
  const textMap: Record<string, string> = {};
  const chunkNames: string[] = [];
  let width = 0;
  let height = 0;
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  const walk = (start: number, end: number, depth = 0) => {
    if (depth > 8) return;
    let offset = start;
    while (offset + 8 <= end) {
      let size = dv.getUint32(offset, false);
      const type = asciiStr(buf, offset + 4, offset + 8);
      let hdr = 8;
      if (size === 1 && offset + 16 <= end) {
        size = Number(dv.getBigUint64(offset + 8, false));
        hdr = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < hdr || offset + size > end) break;
      const dataStart = offset + hdr;
      const boxEnd = offset + size;

      if (type === 'moov' || type === 'trak' || type === 'udta' || type === 'ilst') {
        if (type === 'udta') chunkNames.push('udta');
        walk(dataStart, boxEnd, depth + 1);
      } else if (type === 'meta') {
        chunkNames.push('meta');
        if (dataStart + 4 <= boxEnd) walk(dataStart + 4, boxEnd, depth + 1);
      } else if (type === 'tkhd' && boxEnd - dataStart >= 84) {
        const ver = buf[dataStart];
        const dimOff = ver === 1 ? dataStart + 88 : dataStart + 76;
        if (dimOff + 8 <= boxEnd) {
          const w = dv.getUint32(dimOff, false) >>> 16;
          const h = dv.getUint32(dimOff + 4, false) >>> 16;
          if (w > 0 && h > 0) {
            width = w;
            height = h;
          }
        }
      } else if (type === '\u00a9cmt' || type === 'desc') {
        let p = dataStart;
        while (p + 8 <= boxEnd) {
          const sz = dv.getUint32(p, false);
          const tp = asciiStr(buf, p + 4, p + 8);
          if (sz < 8 || p + sz > boxEnd) break;
          if (tp === 'data' && sz > 16) {
            textMap['comment'] = tdUtf8.decode(buf.subarray(p + 16, p + sz));
            chunkNames.push(type);
          }
          p += sz;
        }
      }
      offset = boxEnd;
    }
  };
  walk(0, buf.length);
  return { width, height, textMap, chunkNames };
}

export async function analyzeBrowserFile(
  name: string,
  bytes: Uint8Array,
  customKeywords: string[] = [],
): Promise<WebAnalyzedFile> {
  const format = detectWebFormat(name) ?? 'png';
  let parsed: ParsedMetadata;

  if (format === 'json') {
    const rawStr = tdUtf8.decode(bytes);
    try {
      const obj = JSON.parse(rawStr);
      if (Array.isArray(obj?.nodes)) {
        parsed = parseComfyWorkflowFallback(rawStr, { format: 'json' });
      } else if (obj && Object.values(obj).some((v: any) => v && typeof v.class_type === 'string')) {
        parsed = parseComfyPromptGraph(rawStr, undefined, { format: 'json' });
      } else {
        parsed = interpretTextMap({}, 'json', 0, 0, [], false, undefined);
      }
    } catch {
      parsed = interpretTextMap({}, 'json', 0, 0, [], false, undefined);
    }
    parsed.rawWorkflowJson = rawStr;
    parsed.privacyFindings = scanPrivacyText(rawStr, 'workflow_json', customKeywords);
  } else {
    let width = 0;
    let height = 0;
    let textMap: Record<string, string> = {};
    let chunkNames: string[] = [];
    let hasStealth = false;
    let stealthMode: 'alpha' | 'rgb' | undefined;

    if (format === 'png') {
      const r = await readPngBrowser(bytes);
      width = r.width;
      height = r.height;
      textMap = r.textMap;
      chunkNames = r.chunkNames;
      hasStealth = r.hasStealth;
      stealthMode = r.stealthMode;
    } else if (format === 'webp') {
      const r = readWebpBrowser(bytes);
      width = r.width;
      height = r.height;
      textMap = r.textMap;
      chunkNames = r.chunkNames;
    } else if (format === 'jpeg') {
      const r = readJpegBrowser(bytes);
      width = r.width;
      height = r.height;
      textMap = r.textMap;
      chunkNames = r.chunkNames;
    } else if (format === 'mp4') {
      const r = readMp4Browser(bytes);
      width = r.width;
      height = r.height;
      textMap = r.textMap;
      chunkNames = r.chunkNames;
    }

    parsed = interpretTextMap(textMap, format, width, height, chunkNames, hasStealth, stealthMode);
    const findings: PrivacyFinding[] = [];
    if (hasStealth) {
      findings.push({
        type: 'stealth_metadata',
        match: `Stealth PNG (${stealthMode ?? 'alpha'} LSB)`,
        field: 'pixel_lsb',
        severity: 'high',
      });
    }
    findings.push(...extractExifPrivacyFindings(textMap));
    for (const [k, v] of Object.entries(textMap)) {
      if (k === 'GPSData' || k === 'DeviceModel') continue;
      findings.push(...scanPrivacyText(v, k, customKeywords));
    }
    parsed.privacyFindings = findings;
  }

  let objectUrl: string | undefined;
  if (format === 'png' || format === 'webp' || format === 'jpeg' || format === 'mp4' || format === 'webm') {
    const mimeMap: Record<string, string> = {
      png: 'image/png',
      webp: 'image/webp',
      jpeg: 'image/jpeg',
      mp4: 'video/mp4',
      webm: 'video/webm',
    };
    const blobCopy = new Uint8Array(bytes.byteLength);
    blobCopy.set(bytes);
    objectUrl = URL.createObjectURL(new Blob([blobCopy], { type: mimeMap[format] }));
  }

  return {
    id: `${name}-${bytes.length}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    format,
    sizeBytes: bytes.length,
    bytes,
    objectUrl,
    metadata: parsed,
  };
}

function stripPngChunksBrowser(buf: Uint8Array): { output: Uint8Array; strippedChunks: string[] } {
  const parts: Uint8Array[] = [PNG_SIG];
  const strippedChunks: string[] = [];
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let offset = 8;
  while (offset + 12 <= buf.length) {
    const len = dv.getUint32(offset, false);
    const type = asciiStr(buf, offset + 4, offset + 8);
    const total = 12 + len;
    if (offset + total > buf.length) break;
    if (PNG_KEEP_CHUNKS.has(type)) parts.push(buf.subarray(offset, offset + total));
    else strippedChunks.push(type);
    offset += total;
    if (type === 'IEND') break;
  }
  return { output: concatBytes(parts), strippedChunks };
}

async function scrubStealthPngInBrowser(
  buf: Uint8Array,
  mode: 'alpha' | 'rgb',
): Promise<Uint8Array> {
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  const blob = new Blob([copy], { type: 'image/png' });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = imgData.data;
  if (mode === 'alpha') {
    for (let i = 3; i < d.length; i += 4) {
      d[i] = d[i] >= 254 ? 255 : d[i] & 0xfe;
    }
  } else {
    for (let i = 0; i < d.length; i += 4) {
      d[i] = d[i] & 0xfe;
      d[i + 1] = d[i + 1] & 0xfe;
      d[i + 2] = d[i + 2] & 0xfe;
    }
  }
  ctx.putImageData(imgData, 0, 0);
  const outBlob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png'),
  );
  const outBytes = new Uint8Array(await outBlob.arrayBuffer());
  return stripPngChunksBrowser(outBytes).output;
}

function stripWebpBrowser(buf: Uint8Array): { output: Uint8Array; strippedChunks: string[] } {
  const kept: Uint8Array[] = [];
  const strippedChunks: string[] = [];
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const fourcc = asciiStr(buf, offset, offset + 4);
    const size = dv.getUint32(offset + 4, true);
    const chunkEnd = Math.min(offset + 8 + size + (size % 2), buf.length);
    if (fourcc === 'EXIF' || fourcc === 'XMP ') {
      strippedChunks.push(fourcc.trim());
    } else {
      const c = new Uint8Array(buf.subarray(offset, chunkEnd));
      if (fourcc === 'VP8X' && c.length >= 12) c[8] = c[8] & ~(0x08 | 0x04);
      kept.push(c);
    }
    offset = chunkEnd;
  }
  const body = concatBytes(kept);
  const hdr = new Uint8Array(12);
  hdr.set(teUtf8.encode('RIFF'), 0);
  new DataView(hdr.buffer).setUint32(4, 4 + body.length, true);
  hdr.set(teUtf8.encode('WEBP'), 8);
  return { output: concatBytes([hdr, body]), strippedChunks };
}

function stripJpegBrowser(buf: Uint8Array): { output: Uint8Array; strippedChunks: string[] } {
  const parts: Uint8Array[] = [buf.subarray(0, 2)];
  const strippedChunks: string[] = [];
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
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
    if (marker === 0xda) {
      parts.push(buf.subarray(segStart));
      break;
    }
    if (marker === 0xd9) {
      parts.push(buf.subarray(segStart, offset));
      break;
    }
    if (offset + 2 > buf.length) break;
    const len = dv.getUint16(offset, false);
    const segEnd = offset + len;
    if (segEnd > buf.length) break;
    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) {
      strippedChunks.push(marker === 0xe1 ? 'APP1' : marker === 0xed ? 'APP13' : 'COM');
    } else {
      parts.push(buf.subarray(segStart, segEnd));
    }
    offset = segEnd;
  }
  return { output: concatBytes(parts), strippedChunks };
}

function stripMp4Browser(buf: Uint8Array): { output: Uint8Array; strippedChunks: string[] } {
  const out = new Uint8Array(buf);
  const strippedChunks: string[] = [];
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const freeBytes = teUtf8.encode('free');

  const scrub = (start: number, end: number, depth = 0) => {
    if (depth > 8) return;
    let offset = start;
    while (offset + 8 <= end) {
      let size = dv.getUint32(offset, false);
      const type = asciiStr(out, offset + 4, offset + 8);
      let hdr = 8;
      if (size === 1 && offset + 16 <= end) {
        size = Number(dv.getBigUint64(offset + 8, false));
        hdr = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < hdr || offset + size > end) break;
      const boxEnd = offset + size;
      if (type === 'udta' || type === 'meta') {
        out.set(freeBytes, offset + 4);
        out.fill(0, offset + hdr, boxEnd);
        strippedChunks.push(type);
      } else if (type === 'moov' || type === 'trak') {
        scrub(offset + hdr, boxEnd, depth + 1);
      }
      offset = boxEnd;
    }
  };
  scrub(0, out.length);
  return { output: out, strippedChunks };
}

export async function sanitizeBrowserFile(
  file: WebAnalyzedFile,
  customKeywords: string[] = [],
): Promise<WebSanitizeResult> {
  const dot = file.name.lastIndexOf('.');
  const stem = dot > 0 ? file.name.slice(0, dot) : file.name;
  const ext = dot > 0 ? file.name.slice(dot) : '';
  const outName = `${stem}_clean${ext}`;

  let cleanBytes: Uint8Array = file.bytes;
  let strippedChunks: string[] = [];
  let stealthRemoved = false;
  let redactedCount = 0;

  if (file.format === 'json') {
    const parsed = JSON.parse(tdUtf8.decode(file.bytes));
    const { sanitized, findings } = sanitizeJsonObject(parsed, customKeywords);
    redactedCount = findings.length;
    strippedChunks = findings.length > 0 ? ['redacted_json_fields'] : [];
    cleanBytes = teUtf8.encode(JSON.stringify(sanitized, null, 2));
  } else if (file.format === 'png') {
    if (file.metadata.hasStealthMetadata) {
      cleanBytes = await scrubStealthPngInBrowser(
        file.bytes,
        file.metadata.stealthMode ?? 'alpha',
      );
      stealthRemoved = true;
      strippedChunks = [`stealth_${file.metadata.stealthMode ?? 'alpha'}`, 'tEXt'];
    } else {
      const r = stripPngChunksBrowser(file.bytes);
      cleanBytes = r.output;
      strippedChunks = r.strippedChunks;
    }
  } else if (file.format === 'webp') {
    const r = stripWebpBrowser(file.bytes);
    cleanBytes = r.output;
    strippedChunks = r.strippedChunks;
  } else if (file.format === 'jpeg') {
    const r = stripJpegBrowser(file.bytes);
    cleanBytes = r.output;
    strippedChunks = r.strippedChunks;
  } else if (file.format === 'mp4') {
    const r = stripMp4Browser(file.bytes);
    cleanBytes = r.output;
    strippedChunks = r.strippedChunks;
  }

  const recheck = await analyzeBrowserFile(outName, cleanBytes, customKeywords);
  if (recheck.objectUrl) URL.revokeObjectURL(recheck.objectUrl);

  const verifiedClean =
    file.format === 'json'
      ? recheck.metadata.privacyFindings.length === 0
      : !recheck.metadata.positivePrompt &&
        !recheck.metadata.hasWorkflow &&
        !recheck.metadata.hasStealthMetadata &&
        recheck.metadata.privacyFindings.length === 0;

  const mimeMap: Record<MediaFormat, string> = {
    png: 'image/png',
    webp: 'image/webp',
    jpeg: 'image/jpeg',
    mp4: 'video/mp4',
    webm: 'video/webm',
    json: 'application/json',
  };

  return {
    cleanBytes,
    mime: mimeMap[file.format],
    outName,
    bytesBefore: file.bytes.length,
    bytesAfter: cleanBytes.length,
    strippedChunks,
    stealthRemoved,
    redactedCount,
    verifiedClean,
  };
}

export async function copyCleanImageInBrowser(
  cleanBytes: Uint8Array,
  mime: string,
): Promise<boolean> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') return false;
  const copy = new Uint8Array(cleanBytes.byteLength);
  copy.set(cleanBytes);
  let pngBlob: Blob;

  if (mime === 'image/png') {
    pngBlob = new Blob([copy], { type: 'image/png' });
  } else {
    const bm = await createImageBitmap(new Blob([copy], { type: mime }));
    const canvas = document.createElement('canvas');
    canvas.width = bm.width;
    canvas.height = bm.height;
    canvas.getContext('2d')!.drawImage(bm, 0, 0);
    pngBlob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png'),
    );
  }

  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
  return true;
}
