import zlib from 'node:zlib';

export interface RawBinaryExtract {
  width: number;
  height: number;
  textMap: Record<string, string>;
  chunkNames: string[];
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function readPngChunks(buf: Buffer): RawBinaryExtract {
  const textMap: Record<string, string> = {};
  const chunkNames: string[] = [];
  let width = 0;
  let height = 0;

  if (buf.length < 24 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    return { width, height, textMap, chunkNames };
  }

  let offset = 8;
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) break;

    chunkNames.push(type);
    const data = buf.subarray(dataStart, dataEnd);

    if (type === 'IHDR' && length >= 8) {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
    } else if (type === 'tEXt') {
      const nul = data.indexOf(0);
      if (nul > 0) {
        const key = data.toString('latin1', 0, nul);
        const rawVal = data.subarray(nul + 1);
        // ComfyUI writes UTF-8 into tEXt chunks even though spec says latin1
        const utf8Val = rawVal.toString('utf8');
        textMap[key] = utf8Val;
      }
    } else if (type === 'zTXt') {
      const nul = data.indexOf(0);
      if (nul > 0 && nul + 2 <= data.length) {
        const key = data.toString('latin1', 0, nul);
        const compMethod = data[nul + 1];
        if (compMethod === 0) {
          try {
            textMap[key] = zlib.inflateSync(data.subarray(nul + 2)).toString('utf8');
          } catch {
            // skip malformed zTXt
          }
        }
      }
    } else if (type === 'iTXt') {
      const nul1 = data.indexOf(0);
      if (nul1 > 0 && nul1 + 3 <= data.length) {
        const key = data.toString('utf8', 0, nul1);
        const compFlag = data[nul1 + 1];
        const compMethod = data[nul1 + 2];
        const nul2 = data.indexOf(0, nul1 + 3); // end of language tag
        if (nul2 >= 0) {
          const nul3 = data.indexOf(0, nul2 + 1); // end of translated keyword
          if (nul3 >= 0) {
            const payload = data.subarray(nul3 + 1);
            try {
              const val =
                compFlag === 1 && compMethod === 0
                  ? zlib.inflateSync(payload).toString('utf8')
                  : payload.toString('utf8');
              textMap[key] = val;
            } catch {
              // ignore malformed iTXt
            }
          }
        }
      }
    } else if (type === 'eXIf') {
      const exifTags = parseExifTiff(data);
      Object.assign(textMap, exifTags);
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  return { width, height, textMap, chunkNames };
}

/**
 * Minimal, rock-solid TIFF/EXIF IFD parser for AI metadata tags:
 * - 0x010E ImageDescription (ComfyUI WebP Workflow)
 * - 0x010F Make (ComfyUI WebP Prompt)
 * - 0x0110 Model (Camera / Device Model)
 * - 0x0131 Software
 * - 0x8769 ExifIFDPointer -> 0x9286 UserComment (A1111/Forge JPEG & WebP)
 * - 0x8825 GPSInfoIFDPointer -> GPS Latitude / Longitude coordinates
 */
export function parseExifTiff(raw: Buffer): Record<string, string> {
  const out: Record<string, string> = {};
  let buf = raw;
  if (buf.length >= 6 && buf.toString('ascii', 0, 6) === 'Exif\0\0') {
    buf = buf.subarray(6);
  }
  if (buf.length < 8) return out;

  const byteOrder = buf.toString('ascii', 0, 2);
  const le = byteOrder === 'II';
  if (!le && byteOrder !== 'MM') return out;

  const u16 = (off: number) => (le ? buf.readUInt16LE(off) : buf.readUInt16BE(off));
  const u32 = (off: number) => (le ? buf.readUInt32LE(off) : buf.readUInt32BE(off));

  if (u16(2) !== 42) return out;
  const ifd0Offset = u32(4);

  const decodeUserComment = (slice: Buffer): string => {
    if (slice.length < 8) return slice.toString('utf8').replace(/\0+$/g, '');
    const prefix = slice.toString('ascii', 0, 8);
    const body = slice.subarray(8);
    if (prefix.startsWith('UNICODE')) {
      // Detect UTF-16BE vs UTF-16LE
      let zeroEven = 0;
      let zeroOdd = 0;
      const sample = Math.min(body.length, 64);
      for (let i = 0; i + 1 < sample; i += 2) {
        if (body[i] === 0) zeroEven++;
        if (body[i + 1] === 0) zeroOdd++;
      }
      if (zeroEven > zeroOdd) {
        // UTF-16BE -> swap bytes to decode as utf16le
        const swapped = Buffer.alloc(body.length - (body.length % 2));
        for (let i = 0; i + 1 < swapped.length; i += 2) {
          swapped[i] = body[i + 1];
          swapped[i + 1] = body[i];
        }
        return swapped.toString('utf16le').replace(/\0+$/g, '');
      }
      return body.toString('utf16le').replace(/\0+$/g, '');
    }
    if (prefix.startsWith('ASCII')) {
      return body.toString('utf8').replace(/\0+$/g, '');
    }
    return slice.toString('utf8').replace(/\0+$/g, '');
  };

  const readRationalTriplet = (slice: Buffer): number | undefined => {
    if (slice.length < 24) return undefined;
    const vals: number[] = [];
    for (let k = 0; k < 3; k++) {
      const off = k * 8;
      const num = le ? slice.readUInt32LE(off) : slice.readUInt32BE(off);
      const den = le ? slice.readUInt32LE(off + 4) : slice.readUInt32BE(off + 4);
      if (den === 0) return undefined;
      vals.push(num / den);
    }
    return vals[0] + vals[1] / 60 + vals[2] / 3600;
  };

  const readGpsIfd = (offset: number) => {
    if (offset <= 0 || offset + 2 > buf.length) return;
    const count = u16(offset);
    let pos = offset + 2;
    let latRef = '';
    let lonRef = '';
    let lat: number | undefined;
    let lon: number | undefined;
    let sawAnyGpsTag = false;

    for (let i = 0; i < count; i++) {
      if (pos + 12 > buf.length) break;
      const tag = u16(pos);
      const type = u16(pos + 2);
      const valCount = u32(pos + 4);
      const valueOffsetField = pos + 8;
      const typeSizes: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
      const byteSize = (typeSizes[type] ?? 1) * valCount;
      let valSlice: Buffer;
      if (byteSize <= 4) {
        valSlice = buf.subarray(valueOffsetField, valueOffsetField + byteSize);
      } else {
        const ptr = u32(valueOffsetField);
        if (ptr + byteSize > buf.length) {
          pos += 12;
          continue;
        }
        valSlice = buf.subarray(ptr, ptr + byteSize);
      }

      if (tag === 0x0001) {
        latRef = valSlice.toString('ascii').replace(/\0+/g, '').trim().toUpperCase();
        sawAnyGpsTag = true;
      } else if (tag === 0x0002 && type === 5) {
        lat = readRationalTriplet(valSlice);
        sawAnyGpsTag = true;
      } else if (tag === 0x0003) {
        lonRef = valSlice.toString('ascii').replace(/\0+/g, '').trim().toUpperCase();
        sawAnyGpsTag = true;
      } else if (tag === 0x0004 && type === 5) {
        lon = readRationalTriplet(valSlice);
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
    const count = u16(offset);
    let pos = offset + 2;
    for (let i = 0; i < count; i++) {
      if (pos + 12 > buf.length) break;
      const tag = u16(pos);
      const type = u16(pos + 2);
      const valCount = u32(pos + 4);
      const valueOffsetField = pos + 8;

      const typeSizes: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 };
      const byteSize = (typeSizes[type] ?? 1) * valCount;
      let valSlice: Buffer;
      if (byteSize <= 4) {
        valSlice = buf.subarray(valueOffsetField, valueOffsetField + byteSize);
      } else {
        const ptr = u32(valueOffsetField);
        if (ptr + byteSize > buf.length) {
          pos += 12;
          continue;
        }
        valSlice = buf.subarray(ptr, ptr + byteSize);
      }

      if (tag === 0x8769) {
        const subIfd = u32(valueOffsetField);
        readIfd(subIfd, depth + 1);
      } else if (tag === 0x8825) {
        const gpsIfd = u32(valueOffsetField);
        readGpsIfd(gpsIfd);
      } else if (tag === 0x010e) {
        out['ImageDescription'] = valSlice.toString('utf8').replace(/\0+$/g, '');
      } else if (tag === 0x010f) {
        out['Make'] = valSlice.toString('utf8').replace(/\0+$/g, '');
      } else if (tag === 0x0110) {
        out['DeviceModel'] = valSlice.toString('utf8').replace(/\0+$/g, '');
      } else if (tag === 0x0131) {
        out['Software'] = valSlice.toString('utf8').replace(/\0+$/g, '');
      } else if (tag === 0x9286) {
        out['UserComment'] = decodeUserComment(valSlice);
      }

      pos += 12;
    }
  };

  readIfd(ifd0Offset);
  return out;
}

export function readWebpChunks(buf: Buffer): RawBinaryExtract {
  const textMap: Record<string, string> = {};
  const chunkNames: string[] = [];
  let width = 0;
  let height = 0;

  if (
    buf.length < 16 ||
    buf.toString('ascii', 0, 4) !== 'RIFF' ||
    buf.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    return { width, height, textMap, chunkNames };
  }

  let offset = 12;
  while (offset + 8 <= buf.length) {
    const fourcc = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const dataStart = offset + 8;
    const dataEnd = Math.min(dataStart + size, buf.length);
    chunkNames.push(fourcc);

    const data = buf.subarray(dataStart, dataEnd);
    if (fourcc === 'VP8X' && data.length >= 10) {
      width = 1 + (data[4] | (data[5] << 8) | (data[6] << 16));
      height = 1 + (data[7] | (data[8] << 8) | (data[9] << 16));
    } else if (fourcc === 'VP8 ' && data.length >= 10 && (!width || !height)) {
      if (data[3] === 0x9d && data[4] === 0x01 && data[5] === 0x2a) {
        width = data.readUInt16LE(6) & 0x3fff;
        height = data.readUInt16LE(8) & 0x3fff;
      }
    } else if (fourcc === 'VP8L' && data.length >= 5 && (!width || !height)) {
      if (data[0] === 0x2f) {
        const bits = data.readUInt32LE(1);
        width = (bits & 0x3fff) + 1;
        height = ((bits >> 14) & 0x3fff) + 1;
      }
    } else if (fourcc === 'EXIF') {
      const tags = parseExifTiff(data);
      Object.assign(textMap, tags);
    } else if (fourcc === 'XMP ') {
      textMap['XMP'] = data.toString('utf8');
    }

    offset = dataStart + size + (size % 2); // RIFF chunks are padded to even bytes
  }

  return { width, height, textMap, chunkNames };
}

export function readJpegSegments(buf: Buffer): RawBinaryExtract {
  const textMap: Record<string, string> = {};
  const chunkNames: string[] = [];
  let width = 0;
  let height = 0;

  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return { width, height, textMap, chunkNames };
  }

  let offset = 2;
  while (offset + 4 <= buf.length) {
    if (buf[offset] !== 0xff) break;
    while (offset < buf.length && buf[offset] === 0xff) offset++;
    if (offset >= buf.length) break;
    const marker = buf[offset++];
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS

    if (offset + 2 > buf.length) break;
    const len = buf.readUInt16BE(offset);
    if (len < 2 || offset + len > buf.length) break;
    const data = buf.subarray(offset + 2, offset + len);

    if ((marker === 0xc0 || marker === 0xc2) && data.length >= 5) {
      height = data.readUInt16BE(1);
      width = data.readUInt16BE(3);
    } else if (marker === 0xe1) {
      chunkNames.push('APP1');
      if (data.length > 6 && data.toString('ascii', 0, 6) === 'Exif\0\0') {
        Object.assign(textMap, parseExifTiff(data));
      } else if (data.toString('ascii', 0, 29).startsWith('http://ns.adobe.com/xap/1.0/')) {
        textMap['XMP'] = data.subarray(29).toString('utf8');
      }
    } else if (marker === 0xfe) {
      chunkNames.push('COM');
      textMap['COM'] = data.toString('utf8');
    } else if (marker === 0xed) {
      chunkNames.push('APP13');
    }

    offset += len;
  }

  return { width, height, textMap, chunkNames };
}

/**
 * ISO BMFF (MP4 / MOV) reader for ComfyUI VideoHelperSuite / Wan2.1 / HunyuanVideo metadata
 */
export function readMp4Boxes(buf: Buffer): RawBinaryExtract {
  const textMap: Record<string, string> = {};
  const chunkNames: string[] = [];
  let width = 0;
  let height = 0;

  const walk = (start: number, end: number, depth = 0) => {
    if (depth > 8) return;
    let offset = start;
    while (offset + 8 <= end) {
      let size = buf.readUInt32BE(offset);
      const type = buf.toString('latin1', offset + 4, offset + 8);
      let headerSize = 8;
      if (size === 1 && offset + 16 <= end) {
        size = Number(buf.readBigUInt64BE(offset + 8));
        headerSize = 16;
      } else if (size === 0) {
        size = end - offset;
      }
      if (size < headerSize || offset + size > end) break;

      const dataStart = offset + headerSize;
      const boxEnd = offset + size;

      if (type === 'moov' || type === 'trak' || type === 'udta' || type === 'ilst') {
        if (type === 'udta') chunkNames.push('udta');
        walk(dataStart, boxEnd, depth + 1);
      } else if (type === 'meta') {
        chunkNames.push('meta');
        // FullBox meta has 4 bytes version+flags before children
        if (dataStart + 4 <= boxEnd) {
          walk(dataStart + 4, boxEnd, depth + 1);
        }
      } else if (type === 'tkhd' && boxEnd - dataStart >= 84) {
        const version = buf[dataStart];
        const dimOff = version === 1 ? dataStart + 88 : dataStart + 76;
        if (dimOff + 8 <= boxEnd) {
          const w = buf.readUInt32BE(dimOff) >>> 16;
          const h = buf.readUInt32BE(dimOff + 4) >>> 16;
          if (w > 0 && h > 0) {
            width = w;
            height = h;
          }
        }
      } else if (type === '\u00a9cmt' || type === 'desc' || type === '\u00a9nam' || type === '\u00a9too') {
        // Look for child 'data' atom
        const val = extractIlstDataAtom(buf, dataStart, boxEnd);
        if (val) {
          chunkNames.push(type);
          textMap[type === '\u00a9cmt' ? 'comment' : type] = val;
        }
      } else if (type === '----') {
        const kv = extractFreeformAtom(buf, dataStart, boxEnd);
        if (kv) {
          chunkNames.push(`----:${kv.name}`);
          textMap[kv.name] = kv.value;
        }
      }

      offset = boxEnd;
    }
  };

  walk(0, buf.length);
  return { width, height, textMap, chunkNames };
}

function extractIlstDataAtom(buf: Buffer, start: number, end: number): string | undefined {
  let offset = start;
  while (offset + 8 <= end) {
    const size = buf.readUInt32BE(offset);
    const type = buf.toString('latin1', offset + 4, offset + 8);
    if (size < 8 || offset + size > end) break;
    if (type === 'data' && size > 16) {
      return buf.subarray(offset + 16, offset + size).toString('utf8');
    }
    offset += size;
  }
  return undefined;
}

function extractFreeformAtom(
  buf: Buffer,
  start: number,
  end: number,
): { name: string; value: string } | undefined {
  let name = '';
  let value = '';
  let offset = start;
  while (offset + 8 <= end) {
    const size = buf.readUInt32BE(offset);
    const type = buf.toString('latin1', offset + 4, offset + 8);
    if (size < 8 || offset + size > end) break;
    if (type === 'name' && size > 12) {
      name = buf.subarray(offset + 12, offset + size).toString('utf8');
    } else if (type === 'data' && size > 16) {
      value = buf.subarray(offset + 16, offset + size).toString('utf8');
    }
    offset += size;
  }
  return name && value ? { name, value } : undefined;
}
