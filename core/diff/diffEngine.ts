import type {
  AssetDiffReport,
  ComfyNodeDiff,
  ComfyNodeSummary,
  LoraEntry,
  ParamDiffRow,
  ParsedMetadata,
  PromptDiffToken,
} from '../types.js';

interface ParsedTag {
  raw: string;
  base: string;
  weight?: string;
}

/**
 * Splits AI prompts cleanly by comma/newline while keeping weighted tags like (masterpiece:1.2) intact.
 */
function tokenizePrompt(prompt: string): ParsedTag[] {
  if (!prompt.trim()) return [];
  const rawParts: string[] = [];
  let current = '';
  let depth = 0;

  for (let i = 0; i < prompt.length; i++) {
    const ch = prompt[i];
    if (ch === '(' || ch === '[' || ch === '<') depth++;
    else if (ch === ')' || ch === ']' || ch === '>') depth = Math.max(0, depth - 1);

    if ((ch === ',' || ch === '\n') && depth === 0) {
      if (current.trim()) rawParts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) rawParts.push(current.trim());

  return rawParts.map((raw) => {
    // Match (tag:1.25) or <lora:name:0.8>
    const parenMatch = raw.match(/^\((.+):([+-]?\d*\.?\d+)\)$/);
    if (parenMatch) {
      return {
        raw,
        base: parenMatch[1].trim().toLowerCase(),
        weight: parenMatch[2],
      };
    }
    const loraMatch = raw.match(/^<lora:([^:>]+):([^>]+)>$/i);
    if (loraMatch) {
      return {
        raw,
        base: `lora:${loraMatch[1].trim().toLowerCase()}`,
        weight: loraMatch[2],
      };
    }
    return {
      raw,
      base: raw.replace(/^[(\[]+|[)\]]+$/g, '').trim().toLowerCase(),
    };
  });
}

export function diffPromptStrings(promptA: string, promptB: string): PromptDiffToken[] {
  const tagsA = tokenizePrompt(promptA);
  const tagsB = tokenizePrompt(promptB);

  const mapA = new Map<string, ParsedTag>();
  for (const t of tagsA) mapA.set(t.base, t);
  const mapB = new Map<string, ParsedTag>();
  for (const t of tagsB) mapB.set(t.base, t);

  const tokens: PromptDiffToken[] = [];
  const handledB = new Set<string>();

  for (const tA of tagsA) {
    const tB = mapB.get(tA.base);
    if (!tB) {
      tokens.push({ token: tA.raw, status: 'removed' });
    } else {
      handledB.add(tA.base);
      if (tA.raw === tB.raw) {
        tokens.push({ token: tA.raw, status: 'unchanged' });
      } else {
        tokens.push({
          token: tB.base,
          status: 'weight_changed',
          weightA: tA.weight ?? '1.0',
          weightB: tB.weight ?? '1.0',
        });
      }
    }
  }

  for (const tB of tagsB) {
    if (!handledB.has(tB.base)) {
      tokens.push({ token: tB.raw, status: 'added' });
    }
  }

  return tokens;
}

function formatLoraStrength(l: LoraEntry): string {
  if (l.modelStrength === undefined && l.clipStrength === undefined) return 'default';
  if (l.clipStrength !== undefined && l.clipStrength !== l.modelStrength) {
    return `M:${l.modelStrength ?? '-'} / C:${l.clipStrength}`;
  }
  return String(l.modelStrength);
}

function diffLoras(lorasA: LoraEntry[], lorasB: LoraEntry[]) {
  const mapA = new Map(lorasA.map((l) => [l.name.toLowerCase(), l]));
  const mapB = new Map(lorasB.map((l) => [l.name.toLowerCase(), l]));
  const allNames = new Set([...mapA.keys(), ...mapB.keys()]);

  const diffs: AssetDiffReport['loraDiffs'] = [];
  for (const key of allNames) {
    const a = mapA.get(key);
    const b = mapB.get(key);
    if (a && !b) {
      diffs.push({ name: a.name, status: 'removed', strengthA: formatLoraStrength(a) });
    } else if (!a && b) {
      diffs.push({ name: b.name, status: 'added', strengthB: formatLoraStrength(b) });
    } else if (a && b) {
      const sA = formatLoraStrength(a);
      const sB = formatLoraStrength(b);
      diffs.push({
        name: b.name,
        status: sA === sB ? 'unchanged' : 'modified',
        strengthA: sA,
        strengthB: sB,
      });
    }
  }
  return diffs;
}

function stringifyVal(v: unknown): string {
  if (v === undefined || v === null) return '—';
  if (Array.isArray(v)) return `[link → #${v[0]}]`;
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function diffComfyNodes(
  nodesA: ComfyNodeSummary[] | undefined,
  nodesB: ComfyNodeSummary[] | undefined,
): ComfyNodeDiff[] {
  if (!nodesA?.length && !nodesB?.length) return [];
  const mapA = new Map((nodesA ?? []).map((n) => [`#${n.id}:${n.classType}`, n]));
  const mapB = new Map((nodesB ?? []).map((n) => [`#${n.id}:${n.classType}`, n]));
  const keys = new Set([...mapA.keys(), ...mapB.keys()]);

  const diffs: ComfyNodeDiff[] = [];
  for (const key of keys) {
    const a = mapA.get(key);
    const b = mapB.get(key);
    if (a && !b) {
      diffs.push({ nodeKey: key, classType: a.classType, status: 'removed', changes: [] });
    } else if (!a && b) {
      diffs.push({ nodeKey: key, classType: b.classType, status: 'added', changes: [] });
    } else if (a && b) {
      const paramKeys = new Set([...Object.keys(a.inputs), ...Object.keys(b.inputs)]);
      const changes: Array<{ param: string; valueA: string; valueB: string }> = [];
      for (const pk of paramKeys) {
        const vA = stringifyVal(a.inputs[pk]);
        const vB = stringifyVal(b.inputs[pk]);
        if (vA !== vB) {
          changes.push({ param: pk, valueA: vA, valueB: vB });
        }
      }
      if (changes.length > 0) {
        diffs.push({ nodeKey: key, classType: b.classType, status: 'modified', changes });
      }
    }
  }
  return diffs;
}

export function compareMetadata(a: ParsedMetadata, b: ParsedMetadata): AssetDiffReport {
  const positiveTokens = diffPromptStrings(a.positivePrompt, b.positivePrompt);
  const negativeTokens = diffPromptStrings(a.negativePrompt, b.negativePrompt);

  const fmt = (v: unknown) => (v === undefined || v === null || v === '' ? '—' : String(v));
  const row = (field: string, labelKey: string, valA: string, valB: string): ParamDiffRow => ({
    field,
    labelKey,
    valueA: valA,
    valueB: valB,
    changed: valA !== valB,
  });

  const paramRows: ParamDiffRow[] = [
    row('generator', 'meta.generator', a.generator, b.generator),
    row('models', 'meta.model', a.models.join(', ') || '—', b.models.join(', ') || '—'),
    row('resolution', 'meta.resolution', `${a.width}×${a.height}`, `${b.width}×${b.height}`),
    row('sampler', 'meta.sampler', fmt(a.sampler), fmt(b.sampler)),
    row('scheduler', 'meta.scheduler', fmt(a.scheduler), fmt(b.scheduler)),
    row('steps', 'meta.steps', fmt(a.steps), fmt(b.steps)),
    row('cfgScale', 'meta.cfg', fmt(a.cfgScale), fmt(b.cfgScale)),
    row('seed', 'meta.seed', fmt(a.seed), fmt(b.seed)),
    row('denoise', 'meta.denoise', fmt(a.denoise), fmt(b.denoise)),
    row('vae', 'meta.vae', fmt(a.vae), fmt(b.vae)),
  ];

  const loraDiffs = diffLoras(a.loras, b.loras);
  const comfyNodeDiffs = diffComfyNodes(a.comfyNodes, b.comfyNodes);

  const totalDifferences =
    positiveTokens.filter((t) => t.status !== 'unchanged').length +
    negativeTokens.filter((t) => t.status !== 'unchanged').length +
    paramRows.filter((r) => r.changed).length +
    loraDiffs.filter((l) => l.status !== 'unchanged').length +
    comfyNodeDiffs.length;

  return {
    positiveTokens,
    negativeTokens,
    paramRows,
    loraDiffs,
    comfyNodeDiffs,
    totalDifferences,
  };
}
