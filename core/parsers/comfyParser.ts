import type { ComfyNodeSummary, LoraEntry, ParsedMetadata } from '../types.js';

interface ComfyPromptNode {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta?: { title?: string };
}

type ComfyPromptGraph = Record<string, ComfyPromptNode>;

interface ComfyWorkflowNode {
  id: number | string;
  type: string;
  title?: string;
  widgets_values?: unknown[];
}

interface ComfyWorkflowFile {
  nodes?: ComfyWorkflowNode[];
  links?: unknown[];
}

function isLinkRef(val: unknown): val is [string, number] {
  return Array.isArray(val) && val.length === 2 && (typeof val[0] === 'string' || typeof val[0] === 'number');
}

function cleanFileName(val: string): string {
  const normalized = val.replace(/\\/g, '/').replace(/\/+$/, '');
  return normalized.split('/').pop() ?? normalized;
}

function collectTextFromNode(
  graph: ComfyPromptGraph,
  nodeId: string,
  visited = new Set<string>(),
): string[] {
  if (visited.has(nodeId)) return [];
  visited.add(nodeId);
  const node = graph[nodeId];
  if (!node || !node.inputs) return [];

  const texts: string[] = [];
  const ct = node.class_type ?? '';
  const inputs = node.inputs;

  // Direct text fields on CLIP / Prompt / Flux / SDXL / String / Wildcard / WanVideo nodes
  const textKeys = [
    'text',
    'text_g',
    'text_l',
    'clip_l',
    't5xxl',
    'prompt',
    'positive_prompt',
    'negative_prompt',
    'wildcard_text',
    'populated_text',
    'string',
    'value',
    'text_positive',
    'text_negative',
  ];

  for (const key of textKeys) {
    const v = inputs[key];
    if (typeof v === 'string' && v.trim()) {
      texts.push(v.trim());
    } else if (isLinkRef(v)) {
      texts.push(...collectTextFromNode(graph, String(v[0]), visited));
    }
  }

  // Conditioning combinators / Guidance / ControlNet pass-through
  if (
    /Conditioning|FluxGuidance|ControlNet|Apply|Combine|Concat|Wildcard|Switch|String/i.test(ct)
  ) {
    for (const key of [
      'conditioning',
      'conditioning_1',
      'conditioning_2',
      'conditioning_to',
      'conditioning_from',
      'positive',
      'negative',
      'string_a',
      'string_b',
      'text_a',
      'text_b',
    ]) {
      const v = inputs[key];
      if (isLinkRef(v)) {
        texts.push(...collectTextFromNode(graph, String(v[0]), visited));
      }
    }
  }

  return texts;
}

export function parseComfyPromptGraph(
  rawPromptJson: string,
  rawWorkflowJson: string | undefined,
  base: Partial<ParsedMetadata>,
): ParsedMetadata {
  let graph: ComfyPromptGraph = {};
  try {
    graph = JSON.parse(rawPromptJson);
  } catch {
    return parseComfyWorkflowFallback(rawWorkflowJson ?? rawPromptJson, base);
  }

  const positiveParts: string[] = [];
  const negativeParts: string[] = [];
  const modelSet = new Set<string>();
  const loraMap = new Map<string, LoraEntry>();
  const comfyNodes: ComfyNodeSummary[] = [];

  let sampler: string | undefined;
  let scheduler: string | undefined;
  let steps: number | undefined;
  let cfgScale: number | undefined;
  let seed: string | undefined;
  let denoise: number | undefined;
  let vae: string | undefined;
  let width = base.width ?? 0;
  let height = base.height ?? 0;

  const entries = Object.entries(graph);

  // Build node summaries
  for (const [id, node] of entries) {
    if (!node || typeof node !== 'object' || !node.class_type) continue;
    comfyNodes.push({
      id,
      classType: node.class_type,
      title: node._meta?.title,
      inputs: node.inputs ?? {},
    });
  }

  // First pass: samplers, loaders, dimensions
  for (const [, node] of entries) {
    if (!node || !node.class_type || !node.inputs) continue;
    const ct = node.class_type;
    const inp = node.inputs;

    // Samplers
    if (/KSampler|SamplerCustom/i.test(ct)) {
      if (isLinkRef(inp.positive)) {
        positiveParts.push(...collectTextFromNode(graph, String(inp.positive[0])));
      }
      if (isLinkRef(inp.negative)) {
        negativeParts.push(...collectTextFromNode(graph, String(inp.negative[0])));
      }
      if (steps === undefined && typeof inp.steps === 'number') steps = inp.steps;
      if (cfgScale === undefined && typeof inp.cfg === 'number') cfgScale = inp.cfg;
      if (sampler === undefined && typeof inp.sampler_name === 'string') sampler = inp.sampler_name;
      if (scheduler === undefined && typeof inp.scheduler === 'string') scheduler = inp.scheduler;
      if (denoise === undefined && typeof inp.denoise === 'number') denoise = inp.denoise;
      if (seed === undefined && (typeof inp.seed === 'number' || typeof inp.noise_seed === 'number')) {
        seed = String(inp.seed ?? inp.noise_seed);
      }
    }

    // Separate Scheduler / Sampler / Noise / FluxGuidance nodes (SamplerCustomAdvanced workflow)
    if (/BasicScheduler|KarrasScheduler|AlignYourSteps/i.test(ct)) {
      if (steps === undefined && typeof inp.steps === 'number') steps = inp.steps;
      if (scheduler === undefined && typeof inp.scheduler === 'string') scheduler = inp.scheduler;
      if (denoise === undefined && typeof inp.denoise === 'number') denoise = inp.denoise;
    }
    if (/KSamplerSelect/i.test(ct) && sampler === undefined && typeof inp.sampler_name === 'string') {
      sampler = inp.sampler_name;
    }
    if (/RandomNoise/i.test(ct) && seed === undefined && typeof inp.noise_seed === 'number') {
      seed = String(inp.noise_seed);
    }
    if (/FluxGuidance|CFGGuider/i.test(ct)) {
      if (cfgScale === undefined && typeof inp.guidance === 'number') cfgScale = inp.guidance;
      if (cfgScale === undefined && typeof inp.cfg === 'number') cfgScale = inp.cfg;
      if (isLinkRef(inp.conditioning)) {
        positiveParts.push(...collectTextFromNode(graph, String(inp.conditioning[0])));
      }
      if (isLinkRef(inp.positive)) {
        positiveParts.push(...collectTextFromNode(graph, String(inp.positive[0])));
      }
      if (isLinkRef(inp.negative)) {
        negativeParts.push(...collectTextFromNode(graph, String(inp.negative[0])));
      }
    }

    // Checkpoint / UNET / GGUF / Diffusion / WanVideo models
    if (/CheckpointLoader|UNETLoader|UnetLoader|UnetLoaderGGUF|DiffusionModelLoader|ModelLoader|WanVideoModelLoader|HyVideoModelLoader/i.test(ct)) {
      const mName = inp.ckpt_name ?? inp.unet_name ?? inp.model_name ?? inp.model;
      if (typeof mName === 'string' && mName.trim()) {
        modelSet.add(cleanFileName(mName.trim()));
      }
    }

    // VAE
    if (/VAELoader/i.test(ct) && typeof inp.vae_name === 'string') {
      vae = cleanFileName(inp.vae_name.trim());
    }

    // Standard LoRA loaders + LoraLoaderModelOnly + BlockWeight + WanVideo / HyVideo LoRAs
    if (
      /LoraLoader|LoraLoaderModelOnly|LoraLoaderBlockWeight|WanVideoLoraSelect|HyVideoLoraSelect/i.test(ct)
    ) {
      const lRaw = inp.lora_name ?? inp.lora;
      if (typeof lRaw === 'string' && lRaw.trim() && lRaw !== 'None') {
        const name = cleanFileName(lRaw.trim());
        const rawStrength = inp.strength_model ?? inp.strength;
        loraMap.set(name.toLowerCase(), {
          name,
          modelStrength: typeof rawStrength === 'number' ? rawStrength : undefined,
          clipStrength: typeof inp.strength_clip === 'number' ? inp.strength_clip : undefined,
        });
      }
    }

    // rgthree Power Lora Loader (super common in real ComfyUI workflows!)
    if (/Power Lora Loader/i.test(ct)) {
      for (const [k, v] of Object.entries(inp)) {
        if (/^lora_\d+$/i.test(k) && v && typeof v === 'object') {
          const obj = v as { on?: boolean; lora?: string; strength?: number };
          if (obj.on !== false && typeof obj.lora === 'string' && obj.lora && obj.lora !== 'None') {
            const name = cleanFileName(obj.lora.trim());
            loraMap.set(name.toLowerCase(), {
              name,
              modelStrength: typeof obj.strength === 'number' ? obj.strength : undefined,
            });
          }
        }
      }
    }

    // CR LoRA Stack / multi-slot LoRA stacks
    if (/LoRA Stack|LoraStack/i.test(ct)) {
      for (let slot = 1; slot <= 10; slot++) {
        const sw = inp[`switch_${slot}`];
        const lName = inp[`lora_name_${slot}`];
        if (sw !== 'Off' && typeof lName === 'string' && lName && lName !== 'None') {
          const name = cleanFileName(lName.trim());
          const mw = inp[`model_weight_${slot}`] ?? inp[`lora_wt_${slot}`];
          const cw = inp[`clip_weight_${slot}`];
          loraMap.set(name.toLowerCase(), {
            name,
            modelStrength: typeof mw === 'number' ? mw : undefined,
            clipStrength: typeof cw === 'number' ? cw : undefined,
          });
        }
      }
    }

    // Latent size fallback
    if (/Empty.*Latent/i.test(ct) && (!width || !height)) {
      if (typeof inp.width === 'number') width = inp.width;
      if (typeof inp.height === 'number') height = inp.height;
    }
  }

  // Fallback if no KSampler link traced prompts directly
  if (positiveParts.length === 0) {
    for (const [, node] of entries) {
      if (!node || !node.class_type || !node.inputs) continue;
      if (/CLIPTextEncode|WanVideoTextEncode|ImpactWildcardProcessor|PrimitiveStringMultiline/i.test(node.class_type)) {
        const posCand =
          node.inputs.positive_prompt ??
          node.inputs.populated_text ??
          node.inputs.text ??
          node.inputs.t5xxl ??
          node.inputs.clip_l ??
          node.inputs.wildcard_text;
        const negCand = node.inputs.negative_prompt;
        if (typeof negCand === 'string' && negCand.trim()) {
          negativeParts.push(negCand.trim());
        }
        if (typeof posCand === 'string' && posCand.trim()) {
          const title = (node._meta?.title ?? '').toLowerCase();
          if (title.includes('neg')) negativeParts.push(posCand.trim());
          else positiveParts.push(posCand.trim());
        }
      }
    }
  }

  const dedupeJoin = (arr: string[]) => Array.from(new Set(arr.filter(Boolean))).join(', ');

  return {
    generator: 'comfyui',
    format: base.format ?? 'png',
    width,
    height,
    positivePrompt: dedupeJoin(positiveParts),
    negativePrompt: dedupeJoin(negativeParts),
    models: Array.from(modelSet),
    loras: Array.from(loraMap.values()),
    sampler,
    scheduler,
    steps,
    cfgScale,
    seed,
    denoise,
    vae,
    hasWorkflow: Boolean(rawWorkflowJson || rawPromptJson),
    hasStealthMetadata: Boolean(base.hasStealthMetadata),
    stealthMode: base.stealthMode,
    rawWorkflowJson,
    rawPromptJson,
    comfyNodes,
    privacyFindings: base.privacyFindings ?? [],
  };
}

export function parseComfyWorkflowFallback(
  rawWorkflowJson: string,
  base: Partial<ParsedMetadata>,
): ParsedMetadata {
  let wf: ComfyWorkflowFile = {};
  try {
    wf = JSON.parse(rawWorkflowJson);
  } catch {
    return {
      generator: 'unknown',
      format: base.format ?? 'json',
      width: base.width ?? 0,
      height: base.height ?? 0,
      positivePrompt: '',
      negativePrompt: '',
      models: [],
      loras: [],
      hasWorkflow: false,
      hasStealthMetadata: Boolean(base.hasStealthMetadata),
      rawWorkflowJson,
      privacyFindings: base.privacyFindings ?? [],
    };
  }

  const nodes = Array.isArray(wf.nodes) ? wf.nodes : [];
  const positiveParts: string[] = [];
  const negativeParts: string[] = [];
  const models = new Set<string>();
  const loras: LoraEntry[] = [];
  const comfyNodes: ComfyNodeSummary[] = [];

  let steps: number | undefined;
  let cfgScale: number | undefined;
  let sampler: string | undefined;
  let scheduler: string | undefined;
  let seed: string | undefined;

  for (const n of nodes) {
    if (!n || !n.type) continue;
    const vals = Array.isArray(n.widgets_values) ? n.widgets_values : [];
    const inputObj: Record<string, unknown> = {};
    vals.forEach((v, idx) => {
      inputObj[`widget_${idx}`] = v;
    });
    comfyNodes.push({
      id: String(n.id),
      classType: n.type,
      title: n.title,
      inputs: inputObj,
    });

    if (/CheckpointLoader|UNETLoader|UnetLoader|UnetLoaderGGUF|WanVideoModelLoader/i.test(n.type) && typeof vals[0] === 'string') {
      models.add(cleanFileName(vals[0]));
    }
    if (/Power Lora Loader/i.test(n.type)) {
      for (const v of vals) {
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          const obj = v as { on?: boolean; lora?: string; strength?: number };
          if (obj.on !== false && typeof obj.lora === 'string' && obj.lora && obj.lora !== 'None') {
            loras.push({
              name: cleanFileName(obj.lora),
              modelStrength: typeof obj.strength === 'number' ? obj.strength : undefined,
            });
          }
        }
      }
    } else if (/LoraLoaderModelOnly|WanVideoLoraSelect/i.test(n.type) && typeof vals[0] === 'string' && vals[0] !== 'None') {
      loras.push({
        name: cleanFileName(vals[0]),
        modelStrength: typeof vals[1] === 'number' ? vals[1] : undefined,
      });
    } else if (/LoraLoader/i.test(n.type) && typeof vals[0] === 'string' && vals[0] !== 'None') {
      loras.push({
        name: cleanFileName(vals[0]),
        modelStrength: typeof vals[1] === 'number' ? vals[1] : undefined,
        clipStrength: typeof vals[2] === 'number' ? vals[2] : undefined,
      });
    }
    if (/CLIPTextEncode/i.test(n.type) && typeof vals[0] === 'string' && vals[0].trim()) {
      const t = (n.title ?? '').toLowerCase();
      if (t.includes('neg')) negativeParts.push(vals[0].trim());
      else positiveParts.push(vals[0].trim());
    }
    if (/^KSampler$/i.test(n.type) && vals.length >= 6) {
      if (seed === undefined && (typeof vals[0] === 'number' || typeof vals[0] === 'string')) {
        seed = String(vals[0]);
      }
      if (steps === undefined && typeof vals[2] === 'number') steps = vals[2];
      if (cfgScale === undefined && typeof vals[3] === 'number') cfgScale = vals[3];
      if (sampler === undefined && typeof vals[4] === 'string') sampler = vals[4];
      if (scheduler === undefined && typeof vals[5] === 'string') scheduler = vals[5];
    }
  }

  return {
    generator: nodes.length > 0 ? 'comfyui' : 'unknown',
    format: base.format ?? 'json',
    width: base.width ?? 0,
    height: base.height ?? 0,
    positivePrompt: positiveParts.join(', '),
    negativePrompt: negativeParts.join(', '),
    models: Array.from(models),
    loras,
    sampler,
    scheduler,
    steps,
    cfgScale,
    seed,
    hasWorkflow: nodes.length > 0,
    hasStealthMetadata: Boolean(base.hasStealthMetadata),
    rawWorkflowJson,
    comfyNodes,
    privacyFindings: base.privacyFindings ?? [],
  };
}
