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
import { parseA1111Parameters, parseNovelAIMetadata } from './a1111Parser.js';
import { parseComfyPromptGraph, parseComfyWorkflowFallback } from './comfyParser.js';
import { scanPrivacyText } from './privacyScanner.js';
import { extractStealthPngFromRgba } from './stealthPng.js';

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

function tryNormalizeComfyPrefix(raw: string | undefined, prefix: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const re = new RegExp(`^${prefix}\\s*:\\s*`, 'i');
  const stripped = trimmed.replace(re, '').trim();
  if (stripped.startsWith('{') && stripped.endsWith('}')) {
    return stripped;
  }
  return undefined;
}

function interpretTextMap(
  textMap: Record<string, string>,
  format: MediaFormat,
  width: number,
  height: number,
  rawChunks: string[],
  hasStealthMetadata: boolean,
  stealthMode: 'alpha' | 'rgb' | undefined,
): ParsedMetadata {
  // 1. Direct ComfyUI keys in PNG/MP4/WebP
  let promptJson =
    textMap['prompt'] ??
    textMap['Prompt'] ??
    tryNormalizeComfyPrefix(textMap['Make'], 'Prompt') ??
    tryNormalizeComfyPrefix(textMap['ImageDescription'], 'Prompt');

  let workflowJson =
    textMap['workflow'] ??
    textMap['Workflow'] ??
    tryNormalizeComfyPrefix(textMap['ImageDescription'], 'Workflow') ??
    tryNormalizeComfyPrefix(textMap['Make'], 'Workflow');

  // Check MP4 comment JSON wrapper: { "prompt": ..., "workflow": ... }
  if (!promptJson && !workflowJson && textMap['comment']) {
    try {
      const commentObj = JSON.parse(textMap['comment']);
      if (commentObj && typeof commentObj === 'object') {
        if (commentObj.prompt) {
          promptJson =
            typeof commentObj.prompt === 'string'
              ? commentObj.prompt
              : JSON.stringify(commentObj.prompt);
        }
        if (commentObj.workflow) {
          workflowJson =
            typeof commentObj.workflow === 'string'
              ? commentObj.workflow
              : JSON.stringify(commentObj.workflow);
        }
      }
    } catch {
      // not JSON
    }
  }

  // Check EXIF UserComment for ComfyUI JSON or A1111 parameters
  const userComment = textMap['UserComment'] ?? textMap['COM'];
  if (!promptJson && !workflowJson && userComment) {
    const trimmed = userComment.trim();
    if (trimmed.startsWith('{')) {
      try {
        const obj = JSON.parse(trimmed);
        if (obj.prompt || obj.workflow) {
          if (obj.prompt) {
            promptJson = typeof obj.prompt === 'string' ? obj.prompt : JSON.stringify(obj.prompt);
          }
          if (obj.workflow) {
            workflowJson =
              typeof obj.workflow === 'string' ? obj.workflow : JSON.stringify(obj.workflow);
          }
        } else if (Array.isArray(obj.nodes)) {
          workflowJson = trimmed;
        }
      } catch {
        // fall through to A1111
      }
    }
  }

  const base: Partial<ParsedMetadata> = {
    format,
    width,
    height,
    hasStealthMetadata,
    stealthMode,
    rawChunks,
  };

  if (promptJson) {
    return parseComfyPromptGraph(promptJson, workflowJson, base);
  }
  if (workflowJson) {
    return parseComfyWorkflowFallback(workflowJson, base);
  }

  // 2. NovelAI check
  if (
    textMap['Software']?.toLowerCase().includes('novelai') ||
    (textMap['Comment'] && textMap['Comment'].includes('"uc"'))
  ) {
    return parseNovelAIMetadata(
      textMap['Comment'] ?? '{}',
      textMap['Description'],
      textMap['Source'],
      base,
    );
  }

  // 3. Automatic1111 / Forge / SwarmUI / Fooocus
  const params = textMap['parameters'] ?? textMap['Parameters'] ?? userComment;
  if (params && params.trim()) {
    return parseA1111Parameters(params, base);
  }

  // 4. Midjourney / generic Description
  if (textMap['Description']) {
    const isMJ = /--ar\s|--v\s|--stylize|--chaos|Job ID:/i.test(textMap['Description']);
    return {
      generator: isMJ ? 'midjourney' : 'unknown',
      format,
      width,
      height,
      positivePrompt: textMap['Description'],
      negativePrompt: '',
      models: isMJ ? ['Midjourney'] : [],
      loras: [],
      hasWorkflow: false,
      hasStealthMetadata,
      stealthMode,
      rawParameters: textMap['Description'],
      rawChunks,
      privacyFindings: [],
    };
  }

  return {
    generator: 'unknown',
    format,
    width,
    height,
    positivePrompt: '',
    negativePrompt: '',
    models: [],
    loras: [],
    hasWorkflow: false,
    hasStealthMetadata,
    stealthMode,
    rawChunks,
    privacyFindings: [],
  };
}

export interface ParseOptions {
  customKeywords?: string[];
  checkStealthPng?: boolean;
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

    // Detect NovelAI / sd-webui Stealth PNG Info
    if (options.checkStealthPng !== false && width > 0 && height > 0) {
      try {
        const { data, info } = await sharp(buf)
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

  // Collect all privacy findings across raw metadata & chunks
  const findings: PrivacyFinding[] = [];
  if (hasStealthMetadata) {
    findings.push({
      type: 'stealth_metadata',
      match: `Stealth PNG (${stealthMode ?? 'alpha'} LSB)`,
      field: 'pixel_lsb',
      severity: 'high',
    });
  }
  for (const [key, val] of Object.entries(textMap)) {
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
