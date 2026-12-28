import type { LoraEntry, ParsedMetadata, SourceGenerator } from '../types.js';

const LORA_TAG_RE = /<lora:([^:>]+):([+-]?\d*\.?\d+)(?::([+-]?\d*\.?\d+))?>/gi;

export function extractA1111Loras(prompt: string, paramsLine: string): LoraEntry[] {
  const map = new Map<string, LoraEntry>();

  for (const m of prompt.matchAll(LORA_TAG_RE)) {
    const name = m[1].trim();
    const modelStrength = Number.parseFloat(m[2]);
    const clipStrength = m[3] ? Number.parseFloat(m[3]) : undefined;
    map.set(name.toLowerCase(), {
      name,
      modelStrength: Number.isFinite(modelStrength) ? modelStrength : undefined,
      clipStrength: clipStrength !== undefined && Number.isFinite(clipStrength) ? clipStrength : undefined,
    });
  }

  const loraHashesMatch = paramsLine.match(/Lora hashes:\s*"([^"]+)"/i);
  if (loraHashesMatch) {
    for (const part of loraHashesMatch[1].split(',')) {
      const [rawName] = part.split(':');
      const name = rawName?.trim();
      if (name && !map.has(name.toLowerCase())) {
        map.set(name.toLowerCase(), { name });
      }
    }
  }

  return Array.from(map.values());
}

function parseKeyValueParams(line: string): Record<string, string> {
  const result: Record<string, string> = {};
  let i = 0;
  const n = line.length;

  while (i < n) {
    while (i < n && (line[i] === ' ' || line[i] === ',')) i++;
    const keyStart = i;
    while (i < n && line[i] !== ':') i++;
    if (i >= n) break;
    const key = line.slice(keyStart, i).trim();
    i++; // skip ':'
    while (i < n && line[i] === ' ') i++;

    let value = '';
    if (line[i] === '"') {
      i++;
      const valStart = i;
      while (i < n && line[i] !== '"') {
        if (line[i] === '\\' && i + 1 < n) i += 2;
        else i++;
      }
      value = line.slice(valStart, i);
      if (line[i] === '"') i++;
    } else if (line[i] === '{' || line[i] === '[') {
      const open = line[i];
      const close = open === '{' ? '}' : ']';
      let depth = 0;
      const valStart = i;
      while (i < n) {
        if (line[i] === open) depth++;
        else if (line[i] === close) {
          depth--;
          if (depth === 0) {
            i++;
            break;
          }
        }
        i++;
      }
      value = line.slice(valStart, i);
    } else {
      const valStart = i;
      while (i < n && line[i] !== ',') i++;
      value = line.slice(valStart, i).trim();
    }

    if (key) {
      result[key] = value;
    }
  }
  return result;
}

export function parseA1111Parameters(
  rawParameters: string,
  base: Partial<ParsedMetadata>,
): ParsedMetadata {
  const text = rawParameters.trim();

  // Check for SwarmUI JSON embedded inside parameters
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      if (parsed.sui_image_params) {
        const p = parsed.sui_image_params;
        const models: string[] = p.model ? [String(p.model)] : [];
        const loras: LoraEntry[] = [];
        if (Array.isArray(p.loras)) {
          p.loras.forEach((l: string, idx: number) => {
            const w = Array.isArray(p.loraweights) ? Number(p.loraweights[idx]) : undefined;
            loras.push({ name: String(l), modelStrength: Number.isFinite(w) ? w : undefined });
          });
        }
        return {
          generator: 'swarmui',
          format: base.format ?? 'png',
          width: base.width ?? Number(p.width ?? 0),
          height: base.height ?? Number(p.height ?? 0),
          positivePrompt: String(p.prompt ?? ''),
          negativePrompt: String(p.negativeprompt ?? ''),
          models,
          loras,
          sampler: p.sampler ? String(p.sampler) : undefined,
          scheduler: p.scheduler ? String(p.scheduler) : undefined,
          steps: p.steps !== undefined ? Number(p.steps) : undefined,
          cfgScale: p.cfgscale !== undefined ? Number(p.cfgscale) : undefined,
          seed: p.seed !== undefined ? String(p.seed) : undefined,
          hasWorkflow: false,
          hasStealthMetadata: Boolean(base.hasStealthMetadata),
          stealthMode: base.stealthMode,
          rawParameters: text,
          privacyFindings: base.privacyFindings ?? [],
        };
      }
    } catch {
      // fall through to standard A1111 parsing
    }
  }

  let positivePrompt = '';
  let negativePrompt = '';
  let paramsLine = '';

  const lines = text.split(/\r?\n/);
  // Find the last line starting with "Steps:"
  let stepsLineIdx = -1;
  for (let idx = lines.length - 1; idx >= 0; idx--) {
    if (/^Steps:\s*\d+/i.test(lines[idx].trim())) {
      stepsLineIdx = idx;
      break;
    }
  }

  const promptBlock =
    stepsLineIdx >= 0 ? lines.slice(0, stepsLineIdx).join('\n') : text;
  if (stepsLineIdx >= 0) {
    paramsLine = lines.slice(stepsLineIdx).join(', ');
  }

  const negIdx = promptBlock.search(/^Negative prompt:\s*/im);
  if (negIdx >= 0) {
    positivePrompt = promptBlock.slice(0, negIdx).trim();
    negativePrompt = promptBlock
      .slice(negIdx)
      .replace(/^Negative prompt:\s*/i, '')
      .trim();
  } else {
    positivePrompt = promptBlock.trim();
  }

  const kv = parseKeyValueParams(paramsLine);

  let generator: SourceGenerator = 'a1111';
  const versionStr = kv['Version'] ?? '';
  if (/forge|reforge/i.test(versionStr)) generator = 'forge';
  else if (/fooocus/i.test(versionStr)) generator = 'fooocus';

  let width = base.width ?? 0;
  let height = base.height ?? 0;
  if ((!width || !height) && kv['Size']) {
    const m = kv['Size'].match(/(\d+)\s*x\s*(\d+)/i);
    if (m) {
      width = Number(m[1]);
      height = Number(m[2]);
    }
  }

  const models: string[] = [];
  if (kv['Model']) models.push(kv['Model']);

  const loras = extractA1111Loras(positivePrompt, paramsLine);

  const num = (v?: string) => {
    if (!v) return undefined;
    const n = Number.parseFloat(v);
    return Number.isFinite(n) ? n : undefined;
  };

  return {
    generator,
    format: base.format ?? 'png',
    width,
    height,
    positivePrompt,
    negativePrompt,
    models,
    loras,
    sampler: kv['Sampler'],
    scheduler: kv['Schedule type'],
    steps: num(kv['Steps']),
    cfgScale: num(kv['CFG scale'] ?? kv['Distilled CFG Scale']),
    seed: kv['Seed'],
    denoise: num(kv['Denoising strength']),
    vae: kv['VAE'],
    hasWorkflow: false,
    hasStealthMetadata: Boolean(base.hasStealthMetadata),
    stealthMode: base.stealthMode,
    rawParameters: text,
    privacyFindings: base.privacyFindings ?? [],
  };
}

export function parseNovelAIMetadata(
  commentJson: string,
  description: string | undefined,
  source: string | undefined,
  base: Partial<ParsedMetadata>,
): ParsedMetadata {
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(commentJson);
  } catch {
    // ignore
  }

  const models: string[] = [];
  if (source) models.push(source);
  else models.push('NovelAI Diffusion');

  const v4Prompt = (parsed.v4_prompt as { caption?: { base_caption?: string } } | undefined)
    ?.caption?.base_caption;
  const v4Neg = (parsed.v4_negative_prompt as { caption?: { base_caption?: string } } | undefined)
    ?.caption?.base_caption;

  return {
    generator: 'novelai',
    format: base.format ?? 'png',
    width: base.width ?? Number(parsed.width ?? 0),
    height: base.height ?? Number(parsed.height ?? 0),
    positivePrompt: String(v4Prompt ?? parsed.prompt ?? description ?? ''),
    negativePrompt: String(v4Neg ?? parsed.uc ?? ''),
    models,
    loras: [],
    sampler: parsed.sampler ? String(parsed.sampler) : undefined,
    scheduler: parsed.noise_schedule ? String(parsed.noise_schedule) : undefined,
    steps: parsed.steps !== undefined ? Number(parsed.steps) : undefined,
    cfgScale: parsed.scale !== undefined ? Number(parsed.scale) : undefined,
    seed: parsed.seed !== undefined ? String(parsed.seed) : undefined,
    hasWorkflow: false,
    hasStealthMetadata: Boolean(base.hasStealthMetadata),
    stealthMode: base.stealthMode,
    rawParameters: commentJson,
    privacyFindings: base.privacyFindings ?? [],
  };
}
