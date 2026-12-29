import sharp from 'sharp';
import { encodeStealthAlphaIntoRgba } from '../core/parsers/stealthPng.js';

// Standard IEEE 802.3 CRC32 for valid PNG chunks
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function makePngTextChunk(keyword: string, text: string): Buffer {
  const keyBuf = Buffer.from(keyword, 'latin1');
  const textBuf = Buffer.from(text, 'utf8');
  const data = Buffer.concat([keyBuf, Buffer.from([0]), textBuf]);
  const typeBuf = Buffer.from('tEXt', 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function injectPngTextChunks(pngBuf: Buffer, entries: Record<string, string>): Buffer {
  // Insert right before IEND (last 12 bytes)
  const iendStart = pngBuf.length - 12;
  const chunks = Object.entries(entries).map(([k, v]) => makePngTextChunk(k, v));
  return Buffer.concat([pngBuf.subarray(0, iendStart), ...chunks, pngBuf.subarray(iendStart)]);
}

export async function createGradientPng(
  width: number,
  height: number,
  colorA: [number, number, number],
  colorB: [number, number, number],
  seedShift = 0,
): Promise<Buffer> {
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const ty = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x++) {
      const tx = x / Math.max(1, width - 1);
      const wave = 0.5 + 0.5 * Math.sin((tx * 5 + ty * 3 + seedShift) * Math.PI);
      const t = Math.min(1, Math.max(0, 0.65 * ty + 0.35 * wave));
      const idx = (y * width + x) * 4;
      raw[idx] = Math.round(colorA[0] * (1 - t) + colorB[0] * t);
      raw[idx + 1] = Math.round(colorA[1] * (1 - t) + colorB[1] * t);
      raw[idx + 2] = Math.round(colorA[2] * (1 - t) + colorB[2] * t);
      raw[idx + 3] = 255;
    }
  }
  return sharp(raw, { raw: { width, height, channels: 4 } })
    .png({ compressionLevel: 6 })
    .toBuffer();
}

export async function createStealthNovelAiPng(
  width: number,
  height: number,
  stealthJson: string,
): Promise<Buffer> {
  const basePng = await createGradientPng(width, height, [28, 35, 88], [244, 114, 182], 1.1);
  const { data, info } = await sharp(basePng)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const encoded = encodeStealthAlphaIntoRgba(data, info.width, info.height, stealthJson, true);
  return sharp(encoded, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png({ compressionLevel: 6 })
    .toBuffer();
}

/**
 * Builds a minimal little-endian TIFF/EXIF buffer with Make, ImageDescription, and/or ExifIFD UserComment.
 */
export function buildExifTiffBuffer(tags: {
  make?: string;
  imageDescription?: string;
  userCommentUtf16?: string;
}): Buffer {
  const entries: Array<{ tag: number; type: number; count: number; data: Buffer }> = [];

  if (tags.imageDescription) {
    const b = Buffer.from(tags.imageDescription + '\0', 'utf8');
    entries.push({ tag: 0x010e, type: 2, count: b.length, data: b });
  }
  if (tags.make) {
    const b = Buffer.from(tags.make + '\0', 'utf8');
    entries.push({ tag: 0x010f, type: 2, count: b.length, data: b });
  }

  const hasSubIfd = Boolean(tags.userCommentUtf16);
  const ifd0EntryCount = entries.length + (hasSubIfd ? 1 : 0);
  const ifd0Offset = 8;
  const ifd0Size = 2 + ifd0EntryCount * 12 + 4;
  let dataCursor = ifd0Offset + ifd0Size;

  const extraBuffers: Buffer[] = [];
  const ifd0Buf = Buffer.alloc(ifd0Size);
  ifd0Buf.writeUInt16LE(ifd0EntryCount, 0);

  let pos = 2;
  for (const e of entries) {
    ifd0Buf.writeUInt16LE(e.tag, pos);
    ifd0Buf.writeUInt16LE(e.type, pos + 2);
    ifd0Buf.writeUInt32LE(e.count, pos + 4);
    if (e.data.length <= 4) {
      e.data.copy(ifd0Buf, pos + 8);
    } else {
      ifd0Buf.writeUInt32LE(dataCursor, pos + 8);
      extraBuffers.push(e.data);
      dataCursor += e.data.length;
    }
    pos += 12;
  }

  if (hasSubIfd && tags.userCommentUtf16) {
    const subIfdOffset = dataCursor;
    ifd0Buf.writeUInt16LE(0x8769, pos);
    ifd0Buf.writeUInt16LE(4, pos + 2);
    ifd0Buf.writeUInt32LE(1, pos + 4);
    ifd0Buf.writeUInt32LE(subIfdOffset, pos + 8);

    // UTF-16BE with UNICODE\0 prefix (matches A1111 piexif output!)
    const leBuf = Buffer.from(tags.userCommentUtf16, 'utf16le');
    const beBuf = Buffer.alloc(leBuf.length);
    for (let i = 0; i < leBuf.length; i += 2) {
      beBuf[i] = leBuf[i + 1];
      beBuf[i + 1] = leBuf[i];
    }
    const ucPayload = Buffer.concat([Buffer.from('UNICODE\0', 'ascii'), beBuf]);

    const subIfdSize = 2 + 12 + 4;
    const subIfdBuf = Buffer.alloc(subIfdSize);
    subIfdBuf.writeUInt16LE(1, 0);
    subIfdBuf.writeUInt16LE(0x9286, 2);
    subIfdBuf.writeUInt16LE(7, 4);
    subIfdBuf.writeUInt32LE(ucPayload.length, 6);
    subIfdBuf.writeUInt32LE(subIfdOffset + subIfdSize, 10);

    extraBuffers.push(subIfdBuf, ucPayload);
  }

  const tiffHeader = Buffer.alloc(8);
  tiffHeader.write('II', 0, 'ascii');
  tiffHeader.writeUInt16LE(42, 2);
  tiffHeader.writeUInt32LE(ifd0Offset, 4);

  return Buffer.concat([tiffHeader, ifd0Buf, ...extraBuffers]);
}

export async function createComfyWebp(
  width: number,
  height: number,
  promptJson: string,
  workflowJson: string,
  sourceImageBuf?: Buffer,
): Promise<Buffer> {
  const png = sourceImageBuf
    ? await sharp(sourceImageBuf).resize(width, height, { fit: 'cover' }).png().toBuffer()
    : await createGradientPng(width, height, [14, 165, 233], [99, 102, 241], 0.4);
  const rawWebp = await sharp(png).webp({ quality: 88 }).toBuffer();

  // Extract the image bitstream chunk (VP8 or VP8L) from simple WebP
  const bitstreamChunks = rawWebp.subarray(12);

  // Build VP8X chunk with EXIF flag (bit 3 = 0x08)
  const vp8xData = Buffer.alloc(10);
  vp8xData[0] = 0x08; // EXIF flag
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  vp8xData[4] = wMinus1 & 0xff;
  vp8xData[5] = (wMinus1 >> 8) & 0xff;
  vp8xData[6] = (wMinus1 >> 16) & 0xff;
  vp8xData[7] = hMinus1 & 0xff;
  vp8xData[8] = (hMinus1 >> 8) & 0xff;
  vp8xData[9] = (hMinus1 >> 16) & 0xff;
  const vp8xHeader = Buffer.alloc(8);
  vp8xHeader.write('VP8X', 0, 'ascii');
  vp8xHeader.writeUInt32LE(10, 4);

  const exifBody = buildExifTiffBuffer({
    make: `Prompt:${promptJson}`,
    imageDescription: `Workflow:${workflowJson}`,
  });
  const exifHeader = Buffer.alloc(8);
  exifHeader.write('EXIF', 0, 'ascii');
  exifHeader.writeUInt32LE(exifBody.length, 4);
  const exifPad = exifBody.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0);

  const body = Buffer.concat([vp8xHeader, vp8xData, bitstreamChunks, exifHeader, exifBody, exifPad]);
  const riffHeader = Buffer.alloc(12);
  riffHeader.write('RIFF', 0, 'ascii');
  riffHeader.writeUInt32LE(4 + body.length, 4);
  riffHeader.write('WEBP', 8, 'ascii');
  return Buffer.concat([riffHeader, body]);
}

export async function createA1111Jpeg(
  width: number,
  height: number,
  parametersText: string,
  sourceImageBuf?: Buffer,
): Promise<Buffer> {
  const png = sourceImageBuf
    ? await sharp(sourceImageBuf).resize(width, height, { fit: 'cover' }).png().toBuffer()
    : await createGradientPng(width, height, [234, 88, 12], [190, 24, 93], 2.2);
  const rawJpeg = await sharp(png).jpeg({ quality: 90 }).toBuffer();

  const exifTiff = buildExifTiffBuffer({ userCommentUtf16: parametersText });
  const app1Data = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), exifTiff]);
  const app1Header = Buffer.alloc(4);
  app1Header[0] = 0xff;
  app1Header[1] = 0xe1;
  app1Header.writeUInt16BE(app1Data.length + 2, 2);

  // Insert APP1 right after SOI (FF D8)
  return Buffer.concat([rawJpeg.subarray(0, 2), app1Header, app1Data, rawJpeg.subarray(2)]);
}

function makeMp4Box(type: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + payload.length, 0);
  header.write(type, 4, 'latin1');
  return Buffer.concat([header, payload]);
}

export function createComfyMp4(
  width: number,
  height: number,
  commentJson: string,
): Buffer {
  const ftyp = makeMp4Box('ftyp', Buffer.from('isom\0\0\x02\0isomiso2mp41', 'latin1'));

  // Minimal tkhd box (version 0, 84 bytes payload)
  const tkhdPayload = Buffer.alloc(84);
  tkhdPayload.writeUInt32BE(width << 16, 76);
  tkhdPayload.writeUInt32BE(height << 16, 80);
  const trak = makeMp4Box('trak', makeMp4Box('tkhd', tkhdPayload));

  // Build udta -> meta -> ilst -> ©cmt -> data
  const dataPayload = Buffer.concat([
    Buffer.from([0, 0, 0, 1, 0, 0, 0, 0]), // UTF-8 type indicator + locale
    Buffer.from(commentJson, 'utf8'),
  ]);
  const dataBox = makeMp4Box('data', dataPayload);
  const cmtBox = makeMp4Box('\u00a9cmt', dataBox);
  const ilstBox = makeMp4Box('ilst', cmtBox);
  const metaBox = makeMp4Box('meta', Buffer.concat([Buffer.alloc(4), ilstBox]));
  const udtaBox = makeMp4Box('udta', metaBox);

  const moov = makeMp4Box('moov', Buffer.concat([trak, udtaBox]));
  const mdat = makeMp4Box('mdat', Buffer.from('FAKE_H264_FRAME_STREAM_DATA_0123456789'));

  return Buffer.concat([ftyp, moov, mdat]);
}

export const SAMPLE_COMFY_PROMPT_A = {
  '3': {
    class_type: 'KSampler',
    inputs: {
      seed: 4281994021,
      steps: 28,
      cfg: 6.5,
      sampler_name: 'dpmpp_2m_sde',
      scheduler: 'karras',
      denoise: 1.0,
      model: ['10', 0],
      positive: ['6', 0],
      negative: ['7', 0],
      latent_image: ['5', 0],
    },
  },
  '4': {
    class_type: 'CheckpointLoaderSimple',
    inputs: {
      ckpt_name: 'animagineXL_v40Opt.safetensors',
    },
  },
  '5': {
    class_type: 'EmptyLatentImage',
    inputs: { width: 1024, height: 1024, batch_size: 1 },
  },
  '6': {
    class_type: 'CLIPTextEncode',
    _meta: { title: 'Positive Prompt' },
    inputs: {
      text: '(masterpiece:1.2), best quality, 1girl, cyberpunk rooftop at rainy midnight, neon reflections, glowing umbrella, silver hair, cinematic rim lighting',
      clip: ['10', 1],
    },
  },
  '7': {
    class_type: 'CLIPTextEncode',
    _meta: { title: 'Negative Prompt' },
    inputs: {
      text: 'lowres, bad anatomy, watermark, blurry, extra fingers',
      clip: ['10', 1],
    },
  },
  '10': {
    class_type: 'Power Lora Loader (rgthree)',
    inputs: {
      model: ['4', 0],
      clip: ['4', 1],
      lora_1: { on: true, lora: 'cyberpunk_neon_xl_v2.safetensors', strength: 0.75 },
      lora_2: { on: true, lora: 'detail_tweaker_xl.safetensors', strength: 0.45 },
      lora_3: { on: false, lora: 'disabled_style.safetensors', strength: 0.9 },
    },
  },
  '12': {
    class_type: 'SaveImage',
    inputs: {
      filename_prefix: 'C:\\Users\\TaroYamada\\ComfyUI\\output\\client_secret_project\\cyber',
      images: ['8', 0],
    },
  },
};

export const SAMPLE_COMFY_PROMPT_B = {
  ...SAMPLE_COMFY_PROMPT_A,
  '3': {
    ...SAMPLE_COMFY_PROMPT_A['3'],
    inputs: {
      ...SAMPLE_COMFY_PROMPT_A['3'].inputs,
      seed: 9912345678,
      steps: 34,
      cfg: 7.5,
    },
  },
  '6': {
    ...SAMPLE_COMFY_PROMPT_A['6'],
    inputs: {
      ...SAMPLE_COMFY_PROMPT_A['6'].inputs,
      text: '(masterpiece:1.4), best quality, 1girl, cyberpunk rooftop at rainy midnight, golden bokeh, volumetric fog, silver hair, cinematic rim lighting',
    },
  },
  '10': {
    class_type: 'Power Lora Loader (rgthree)',
    inputs: {
      model: ['4', 0],
      clip: ['4', 1],
      lora_1: { on: true, lora: 'cyberpunk_neon_xl_v2.safetensors', strength: 0.9 },
      lora_2: { on: true, lora: 'anime_cinematic_lighting.safetensors', strength: 0.6 },
    },
  },
};
