import zlib from 'node:zlib';

export interface StealthExtractResult {
  found: boolean;
  mode?: 'alpha' | 'rgb';
  compressed?: boolean;
  text?: string;
}

const SIGNATURES: Array<{ sig: string; mode: 'alpha' | 'rgb'; compressed: boolean }> = [
  { sig: 'stealth_pnginfo', mode: 'alpha', compressed: false },
  { sig: 'stealth_pngcomp', mode: 'alpha', compressed: true },
  { sig: 'stealth_rgbinfo', mode: 'rgb', compressed: false },
  { sig: 'stealth_rgbcomp', mode: 'rgb', compressed: true },
];

/**
 * Column-major LSB bit reader matching NovelAI & sd-webui-stealth-pnginfo spec.
 */
function readStealthChannel(
  rgba: Buffer,
  width: number,
  height: number,
  mode: 'alpha' | 'rgb',
): StealthExtractResult {
  const sigByteLen = 15; // all 4 signatures are 15 ASCII bytes
  const headerBits = (sigByteLen + 4) * 8; // 15-byte sig + 32-bit big-endian bit-length
  const totalPixels = width * height;
  const maxBits = mode === 'alpha' ? totalPixels : totalPixels * 3;
  if (maxBits < headerBits + 8) return { found: false };

  let bitPos = 0;
  const readBitAt = (x: number, y: number, c: number): number => {
    const idx = (y * width + x) * 4 + c;
    return rgba[idx] & 1;
  };

  // Stream bits in column-major order (x = 0..width-1, y = 0..height-1)
  const bits: number[] = [];
  let targetBits = headerBits;
  let sigMatched: (typeof SIGNATURES)[number] | undefined;

  outer: for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (mode === 'alpha') {
        bits.push(readBitAt(x, y, 3));
        bitPos++;
      } else {
        bits.push(readBitAt(x, y, 0), readBitAt(x, y, 1), readBitAt(x, y, 2));
        bitPos += 3;
      }

      if (!sigMatched && bitPos >= sigByteLen * 8) {
        const sigBytes = Buffer.alloc(sigByteLen);
        for (let b = 0; b < sigByteLen; b++) {
          let val = 0;
          for (let k = 0; k < 8; k++) {
            val = (val << 1) | bits[b * 8 + k];
          }
          sigBytes[b] = val;
        }
        const sigStr = sigBytes.toString('ascii');
        sigMatched = SIGNATURES.find((s) => s.sig === sigStr && s.mode === mode);
        if (!sigMatched) {
          return { found: false };
        }
      }

      if (sigMatched && targetBits === headerBits && bitPos >= headerBits) {
        let paramBitLen = 0;
        for (let k = 0; k < 32; k++) {
          paramBitLen = (paramBitLen * 2) + bits[sigByteLen * 8 + k];
        }
        if (paramBitLen <= 0 || paramBitLen > 4 * 1024 * 1024 * 8 || headerBits + paramBitLen > maxBits) {
          return { found: false };
        }
        targetBits = headerBits + paramBitLen;
      }

      if (sigMatched && bitPos >= targetBits) {
        break outer;
      }
    }
  }

  if (!sigMatched || bitPos < targetBits) {
    return { found: false };
  }

  const payloadBitLen = targetBits - headerBits;
  const payloadByteLen = Math.floor(payloadBitLen / 8);
  const payload = Buffer.alloc(payloadByteLen);
  for (let b = 0; b < payloadByteLen; b++) {
    let val = 0;
    for (let k = 0; k < 8; k++) {
      val = (val << 1) | bits[headerBits + b * 8 + k];
    }
    payload[b] = val;
  }

  try {
    const decoded = sigMatched.compressed ? zlib.gunzipSync(payload).toString('utf8') : payload.toString('utf8');
    return {
      found: true,
      mode: sigMatched.mode,
      compressed: sigMatched.compressed,
      text: decoded,
    };
  } catch {
    return { found: false };
  }
}

export function extractStealthPngFromRgba(
  rgba: Buffer,
  width: number,
  height: number,
): StealthExtractResult {
  const alphaRes = readStealthChannel(rgba, width, height, 'alpha');
  if (alphaRes.found) return alphaRes;
  return readStealthChannel(rgba, width, height, 'rgb');
}

/**
 * Encodes a real NovelAI/sd-webui-stealth-pnginfo alpha payload into an RGBA buffer.
 * Used for comprehensive automated test fixtures.
 */
export function encodeStealthAlphaIntoRgba(
  rgba: Buffer,
  width: number,
  height: number,
  text: string,
  compressed = true,
): Buffer {
  const out = Buffer.from(rgba);
  const sig = compressed ? 'stealth_pngcomp' : 'stealth_pnginfo';
  const payload = compressed ? zlib.gzipSync(Buffer.from(text, 'utf8')) : Buffer.from(text, 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(payload.length * 8, 0);
  const full = Buffer.concat([Buffer.from(sig, 'ascii'), lenBuf, payload]);

  const totalBits = full.length * 8;
  if (totalBits > width * height) {
    throw new Error('Image too small to hold stealth payload');
  }

  let bitIdx = 0;
  outer: for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (bitIdx >= totalBits) break outer;
      const byte = full[bitIdx >> 3];
      const bit = (byte >> (7 - (bitIdx & 7))) & 1;
      const idx = (y * width + x) * 4 + 3;
      // NovelAI keeps alpha at 254 or 255 (imperceptible visually!)
      out[idx] = (out[idx] & 0xfe) | bit;
      bitIdx++;
    }
  }
  return out;
}

/**
 * Destroys stealth metadata in an RGBA pixel buffer without perceptible visual change:
 * - For alpha stealth: clears LSB of alpha (sets 254 -> 255 for opaque pixels, masks LSB to 0 otherwise)
 * - For rgb stealth: clears LSB of R/G/B channels
 */
export function scrubStealthFromRgba(
  rgba: Buffer,
  mode: 'alpha' | 'rgb',
): Buffer {
  const out = Buffer.from(rgba);
  if (mode === 'alpha') {
    for (let i = 3; i < out.length; i += 4) {
      if (out[i] >= 254) {
        out[i] = 255;
      } else {
        out[i] = out[i] & 0xfe;
      }
    }
  } else {
    for (let i = 0; i < out.length; i += 4) {
      out[i] = out[i] & 0xfe;
      out[i + 1] = out[i + 1] & 0xfe;
      out[i + 2] = out[i + 2] & 0xfe;
    }
  }
  return out;
}
