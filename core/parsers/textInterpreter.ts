import type { LoraEntry, MediaFormat, ParsedMetadata, PrivacyFinding } from '../types.js';
import { parseA1111Parameters, parseNovelAIMetadata } from './a1111Parser.js';
import { parseComfyPromptGraph, parseComfyWorkflowFallback } from './comfyParser.js';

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

function parseInvokeAIMetadata(
  rawJson: string,
  base: Partial<ParsedMetadata>,
): ParsedMetadata | null {
  try {
    const obj = JSON.parse(rawJson);
    if (!obj || typeof obj !== 'object') return null;

    const imageObj = obj.image && typeof obj.image === 'object' ? obj.image : obj;
    const positivePrompt = String(
      obj.positive_prompt ?? imageObj.positive_prompt ?? obj.prompt ?? imageObj.prompt ?? '',
    );
    const negativePrompt = String(
      obj.negative_prompt ?? imageObj.negative_prompt ?? '',
    );

    const models: string[] = [];
    const modelObj = obj.model ?? imageObj.model;
    if (typeof modelObj === 'string' && modelObj.trim()) {
      models.push(modelObj.trim());
    } else if (modelObj && typeof modelObj === 'object') {
      const mName = modelObj.name ?? modelObj.model_name;
      if (typeof mName === 'string' && mName.trim()) models.push(mName.trim());
    } else if (typeof obj.model_weights === 'string' && obj.model_weights.trim()) {
      models.push(obj.model_weights.trim());
    }

    const loras: LoraEntry[] = [];
    const rawLoras = Array.isArray(obj.loras)
      ? obj.loras
      : Array.isArray(imageObj.loras)
        ? imageObj.loras
        : [];
    for (const l of rawLoras) {
      if (!l || typeof l !== 'object') continue;
      const name = l.lora?.name ?? l.lora?.model_name ?? l.name ?? l.model_name;
      if (typeof name === 'string' && name.trim()) {
        const w = typeof l.weight === 'number' ? l.weight : undefined;
        loras.push({ name: name.trim(), modelStrength: w });
      }
    }

    const num = (v: unknown) => {
      const n = Number(v);
      return v !== undefined && v !== null && Number.isFinite(n) ? n : undefined;
    };

    return {
      generator: 'invokeai',
      format: base.format ?? 'png',
      width: base.width || num(obj.width ?? imageObj.width) || 0,
      height: base.height || num(obj.height ?? imageObj.height) || 0,
      positivePrompt,
      negativePrompt,
      models,
      loras,
      scheduler: obj.scheduler ?? imageObj.scheduler ? String(obj.scheduler ?? imageObj.scheduler) : undefined,
      steps: num(obj.steps ?? imageObj.steps),
      cfgScale: num(obj.cfg_scale ?? imageObj.cfg_scale),
      seed:
        obj.seed !== undefined || imageObj.seed !== undefined
          ? String(obj.seed ?? imageObj.seed)
          : undefined,
      hasWorkflow: false,
      hasStealthMetadata: Boolean(base.hasStealthMetadata),
      stealthMode: base.stealthMode,
      rawParameters: rawJson,
      rawChunks: base.rawChunks,
      privacyFindings: base.privacyFindings ?? [],
    };
  } catch {
    return null;
  }
}

export function extractExifPrivacyFindings(textMap: Record<string, string>): PrivacyFinding[] {
  const findings: PrivacyFinding[] = [];
  if (textMap['GPSData']) {
    findings.push({
      type: 'exif_gps',
      match: textMap['GPSData'],
      field: 'EXIF:GPS',
      severity: 'high',
    });
  }
  const device = textMap['DeviceModel']?.trim();
  if (
    device &&
    !device.startsWith('{') &&
    !/^(Prompt|Workflow)\s*:/i.test(device)
  ) {
    findings.push({
      type: 'device_info',
      match: device,
      field: 'EXIF:Device',
      severity: 'medium',
    });
  }
  return findings;
}

/**
 * Shared browser-isomorphic metadata textMap interpreter.
 * Supports ComfyUI (incl. GGUF / WanVideo / VHS MP4), A1111, Forge, SwarmUI,
 * Fooocus, InvokeAI, NovelAI, and Midjourney.
 */
export function interpretTextMap(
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
        // fall through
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

  // 2. InvokeAI metadata
  const invokeRaw = textMap['invokeai_metadata'] ?? textMap['sd-metadata'];
  if (invokeRaw) {
    const inv = parseInvokeAIMetadata(invokeRaw, base);
    if (inv) return inv;
  }

  // 3. NovelAI check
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

  // 4. Fooocus scheme / JSON parameters / Automatic1111 / Forge / SwarmUI
  const params = textMap['parameters'] ?? textMap['Parameters'] ?? userComment;
  if (params && params.trim()) {
    const parsed = parseA1111Parameters(params, base);
    if (textMap['fooocus_scheme'] && parsed.generator === 'a1111') {
      parsed.generator = 'fooocus';
    }
    return parsed;
  }

  // 5. Midjourney / generic Description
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
