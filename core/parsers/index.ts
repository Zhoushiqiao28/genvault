import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type { MediaFormat, ParsedMetadata, PrivacyFinding } from '../types.js';
import {
  readJpegSegments,
  readMp4Boxes,
  readPngChunks,
  readWebpChunks,
} from './binaryReaders.js';
import { parseComfyPromptGraph, parseComfyWorkflowFallback } from './comfyParser.js';
import { scanPrivacyText } from './privacyScanner.js';
import { extractStealthPngFromRgba } from './stealthPng.js';
import { extractExifPrivacyFindings, interpretTextMap } from './textInterpreter.js';

export function detectFormat(filePath: string): MediaFormat | null {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.png') return 'png';
  if (ext === '.webp') return 'webp';
  if (ext === '.jpg' || ext === '.jpeg') return 'jpeg';
  if (ext === '.mp4' || ext === '.mov') return 'mp4';
  if (ext === '.webm') return 'webm';
  if (ext === '.json') return 'json';
  return null;
}

export interface ParseOptions {
  customKeywords?: string[];
  checkStealthPng?: boolean;
  /** Skips full pixel RGBA decode on PNGs that already carry ComfyUI/non-NovelAI metadata during 50k+ bulk scans */
  fastIndexMode?: boolean;
}

export async function parseAssetBuffer(
  buf: Buffer,
  format: MediaFormat,
  options: ParseOptions = {},
): Promise<ParsedMetadata> {
  const customKeywords = options.customKeywords ?? [];
  let textMap: Record<string, string> = {};
  let width = 0;
  let height = 0;
  let rawChunks: string[] = [];
  let hasStealthMetadata = false;
  let stealthMode: 'alpha' | 'rgb' | undefined;

  if (format === 'json') {
    const rawStr = buf.toString('utf8');
    let parsed: ParsedMetadata;
    try {
      const obj = JSON.parse(rawStr);
      if (obj && typeof obj === 'object' && Array.isArray(obj.nodes)) {
        parsed = parseComfyWorkflowFallback(rawStr, { format: 'json' });
      } else if (obj && typeof obj === 'object' && Object.values(obj).some((v: any) => v && typeof v === 'object' && typeof v.class_type === 'string')) {
        parsed = parseComfyPromptGraph(rawStr, undefined, { format: 'json' });
      } else {
        parsed = {
          generator: 'unknown',
          format: 'json',
          width: 0,
          height: 0,
          positivePrompt: '',
          negativePrompt: '',
          models: [],
          loras: [],
          hasWorkflow: false,
          hasStealthMetadata: false,
          rawWorkflowJson: rawStr,
          privacyFindings: [],
        };
      }
    } catch {
      parsed = {
        generator: 'unknown',
        format: 'json',
        width: 0,
        height: 0,
        positivePrompt: '',
        negativePrompt: '',
        models: [],
        loras: [],
        hasWorkflow: false,
        hasStealthMetadata: false,
        rawWorkflowJson: rawStr,
        privacyFindings: [],
      };
    }
    parsed.privacyFindings = scanPrivacyText(rawStr, 'workflow_json', customKeywords);
    return parsed;
  }

  if (format === 'png') {
    const res = readPngChunks(buf);
    width = res.width;
    height = res.height;
    textMap = res.textMap;
    rawChunks = res.chunkNames;

    // Detect NovelAI / sd-webui Stealth PNG Info (IHDR colorType 2 = RGB, 6 = RGBA)
    const ihdrColorType = buf.length > 26 ? buf[25] : -1;
    const isRgbOrRgba = ihdrColorType === 2 || ihdrColorType === 6;
    const shouldCheckStealth =
      options.checkStealthPng !== false &&
      width > 0 &&
      height > 0 &&
      isRgbOrRgba &&
      (!options.fastIndexMode ||
        (!textMap['prompt'] && !textMap['workflow']) ||
        /novelai|stealth/i.test(textMap['Software'] ?? ''));

    if (shouldCheckStealth) {
      try {
        const { data, info } = await sharp(buf, { failOn: 'none' })
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const stealth = extractStealthPngFromRgba(data, info.width, info.height);
        if (stealth.found && stealth.text) {
          hasStealthMetadata = true;
          stealthMode = stealth.mode;
          // If no chunk metadata existed, feed stealth payload into textMap!
          if (Object.keys(textMap).length === 0) {
            try {
              const sObj = JSON.parse(stealth.text);
              if (sObj.Comment || sObj.Description || sObj.Software) {
                for (const [k, v] of Object.entries(sObj)) {
                  textMap[k] = typeof v === 'string' ? v : JSON.stringify(v);
                }
              } else if (sObj.prompt || sObj.uc) {
                textMap['Software'] = 'NovelAI';
                textMap['Comment'] = stealth.text;
              } else if (sObj.nodes) {
                textMap['workflow'] = stealth.text;
              } else {
                textMap['parameters'] = stealth.text;
              }
            } catch {
              textMap['parameters'] = stealth.text;
            }
          }
        }
      } catch {
        // Ignore stealth scan failures on corrupt PNGs
      }
    }
  } else if (format === 'webp') {
    const res = readWebpChunks(buf);
    width = res.width;
    height = res.height;
    textMap = res.textMap;
    rawChunks = res.chunkNames;
  } else if (format === 'jpeg') {
    const res = readJpegSegments(buf);
    width = res.width;
    height = res.height;
    textMap = res.textMap;
    rawChunks = res.chunkNames;
  } else if (format === 'mp4') {
    const res = readMp4Boxes(buf);
    width = res.width;
    height = res.height;
    textMap = res.textMap;
    rawChunks = res.chunkNames;
  }

  const parsed = interpretTextMap(
    textMap,
    format,
    width,
    height,
    rawChunks,
    hasStealthMetadata,
    stealthMode,
  );

  // Collect all privacy findings across raw metadata, chunks & EXIF GPS/device
  const findings: PrivacyFinding[] = [];
  if (hasStealthMetadata) {
    findings.push({
      type: 'stealth_metadata',
      match: `Stealth PNG (${stealthMode ?? 'alpha'} LSB)`,
      field: 'pixel_lsb',
      severity: 'high',
    });
  }
  findings.push(...extractExifPrivacyFindings(textMap));
  for (const [key, val] of Object.entries(textMap)) {
    if (key === 'GPSData' || key === 'DeviceModel') continue;
    findings.push(...scanPrivacyText(val, key, customKeywords));
  }
  parsed.privacyFindings = findings;
  return parsed;
}

export async function parseAssetFile(
  filePath: string,
  options: ParseOptions = {},
): Promise<ParsedMetadata> {
  const format = detectFormat(filePath);
  if (!format) {
    throw new Error(`Unsupported file format: ${filePath}`);
  }
  const buf = await fs.readFile(filePath);
  return parseAssetBuffer(buf, format, options);
}
