/**
 * Zero-dependency browser-safe ZIP archive writer (STORE / uncompressed method 0).
 * Ideal for already-compressed media (PNG / WebP / JPEG / MP4) + small JSON files:
 *  - Sets UTF-8 flag (0x0800) on BOTH Local File Header and Central Directory Header
 *    so Japanese / Unicode filenames extract cleanly on Windows Explorer & PowerShell.
 *  - Sanitizes Windows-forbidden filename chars, strips leading slashes/traversal,
 *    and deduplicates collisions case-insensitively (a.png, a_2.png, a_3.png).
 *  - Enforces a configurable browser-memory safety cap (default 250 MB).
 */

export const MAX_ZIP_TOTAL_BYTES = 250 * 1024 * 1024; // 250 MB safety guard

export interface ZipInputEntry {
  name: string;
  data: Uint8Array;
  mtime?: Date;
}

const teUtf8 = new TextEncoder();

// Standard IEEE 802.3 CRC32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32Bytes(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Sanitizes a single zip entry filename for safe cross-platform / Windows extraction
 * and resolves case-insensitive collisions inside `usedLower`.
 */
export function sanitizeZipEntryName(rawName: string, usedLower: Set<string>): string {
  // Take only basename segments safely (never allow leading /, \, or .. traversal)
  const stripped = rawName
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .pop() || 'file';

  // Replace Windows forbidden chars (<>:"/\|?*) and ASCII control chars (0x00-0x1F)
  let clean = stripped
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip trailing dots & spaces (disallowed on Windows filesystems)
  clean = clean.replace(/[. ]+$/g, '');
  if (!clean) clean = 'file';

  const dot = clean.lastIndexOf('.');
  const stem = dot > 0 ? clean.slice(0, dot).replace(/[. ]+$/g, '') || 'file' : clean;
  const ext = dot > 0 ? clean.slice(dot) : '';

  let candidate = `${stem}${ext}`;
  let idx = 2;
  while (usedLower.has(candidate.toLowerCase())) {
    candidate = `${stem}_${idx}${ext}`;
    idx++;
  }
  usedLower.add(candidate.toLowerCase());
  return candidate;
}

function toDosTimeDate(d: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = Math.floor(d.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

export function buildStoreZip(
  entries: ZipInputEntry[],
  maxTotalBytes: number = MAX_ZIP_TOTAL_BYTES,
): { bytes: Uint8Array; entryNames: string[]; totalPayloadBytes: number } {
  let totalPayloadBytes = 0;
  for (const e of entries) totalPayloadBytes += e.data.byteLength;
  if (totalPayloadBytes > maxTotalBytes) {
    throw new Error(`ZIP_LIMIT_EXCEEDED:${totalPayloadBytes}`);
  }

  const usedLower = new Set<string>();
  const prepared = entries.map((e) => {
    const safeName = sanitizeZipEntryName(e.name, usedLower);
    const nameBytes = teUtf8.encode(safeName);
    const crc = crc32Bytes(e.data);
    const { dosTime, dosDate } = toDosTimeDate(e.mtime ?? new Date());
    return {
      safeName,
      nameBytes,
      data: e.data,
      crc,
      dosTime,
      dosDate,
      localHeaderOffset: 0,
    };
  });

  // Compute exact byte sizes for single contiguous allocation
  let localSectionSize = 0;
  let centralDirSize = 0;
  for (const item of prepared) {
    item.localHeaderOffset = localSectionSize;
    localSectionSize += 30 + item.nameBytes.length + item.data.byteLength;
    centralDirSize += 46 + item.nameBytes.length;
  }

  const totalSize = localSectionSize + centralDirSize + 22;
  const out = new Uint8Array(totalSize);
  const dv = new DataView(out.buffer);
  const UTF8_FLAG = 0x0800;

  // 1. Write Local File Headers + File Data
  let offset = 0;
  for (const item of prepared) {
    dv.setUint32(offset, 0x04034b50, true); // Local file header signature
    dv.setUint16(offset + 4, 20, true); // Version needed to extract (2.0)
    dv.setUint16(offset + 6, UTF8_FLAG, true); // General purpose bit flag (UTF-8!)
    dv.setUint16(offset + 8, 0, true); // Compression method: 0 = STORE
    dv.setUint16(offset + 10, item.dosTime, true);
    dv.setUint16(offset + 12, item.dosDate, true);
    dv.setUint32(offset + 14, item.crc, true);
    dv.setUint32(offset + 18, item.data.byteLength, true);
    dv.setUint32(offset + 22, item.data.byteLength, true);
    dv.setUint16(offset + 26, item.nameBytes.length, true);
    dv.setUint16(offset + 28, 0, true); // Extra field length
    out.set(item.nameBytes, offset + 30);
    offset += 30 + item.nameBytes.length;
    out.set(item.data, offset);
    offset += item.data.byteLength;
  }

  // 2. Write Central Directory Headers (also with UTF-8 flag 0x0800!)
  const centralDirOffset = offset;
  for (const item of prepared) {
    dv.setUint32(offset, 0x02014b50, true); // Central file header signature
    dv.setUint16(offset + 4, 20, true); // Version made by
    dv.setUint16(offset + 6, 20, true); // Version needed
    dv.setUint16(offset + 8, UTF8_FLAG, true); // General purpose bit flag (UTF-8!)
    dv.setUint16(offset + 10, 0, true); // Compression method: 0 = STORE
    dv.setUint16(offset + 12, item.dosTime, true);
    dv.setUint16(offset + 14, item.dosDate, true);
    dv.setUint32(offset + 16, item.crc, true);
    dv.setUint32(offset + 20, item.data.byteLength, true);
    dv.setUint32(offset + 24, item.data.byteLength, true);
    dv.setUint16(offset + 28, item.nameBytes.length, true);
    dv.setUint16(offset + 30, 0, true); // Extra field length
    dv.setUint16(offset + 32, 0, true); // File comment length
    dv.setUint16(offset + 34, 0, true); // Disk number start
    dv.setUint16(offset + 36, 0, true); // Internal file attributes
    dv.setUint32(offset + 38, 0, true); // External file attributes
    dv.setUint32(offset + 42, item.localHeaderOffset, true);
    out.set(item.nameBytes, offset + 46);
    offset += 46 + item.nameBytes.length;
  }

  // 3. End of Central Directory Record (EOCD)
  dv.setUint32(offset, 0x06054b50, true);
  dv.setUint16(offset + 4, 0, true); // Disk number
  dv.setUint16(offset + 6, 0, true); // Disk with central dir
  dv.setUint16(offset + 8, prepared.length, true);
  dv.setUint16(offset + 10, prepared.length, true);
  dv.setUint32(offset + 12, centralDirSize, true);
  dv.setUint32(offset + 16, centralDirOffset, true);
  dv.setUint16(offset + 20, 0, true); // ZIP file comment length

  return {
    bytes: out,
    entryNames: prepared.map((p) => p.safeName),
    totalPayloadBytes,
  };
}
