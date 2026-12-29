import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { encodeStealthAlphaIntoRgba } from '../core/parsers/stealthPng.js';
import {
  createA1111Jpeg,
  createComfyMp4,
  createComfyWebp,
  injectPngTextChunks,
  SAMPLE_COMFY_PROMPT_A,
  SAMPLE_COMFY_PROMPT_B,
} from '../tests/fixturesHelper.js';

const ART_DIR = path.resolve(process.cwd(), 'build-resources', 'demo-art');

async function loadArtPng(
  fileName: string,
  width: number,
  height: number,
  options?: {
    brightness?: number;
    saturation?: number;
    hue?: number;
    goldenBokeh?: boolean;
  },
): Promise<Buffer> {
  const srcPath = path.join(ART_DIR, fileName);
  let pipeline = sharp(srcPath).resize(width, height, { fit: 'cover', position: 'attention' });

  if (options?.goldenBokeh) {
    // Rich warm golden-hour sunset re-lighting with pixel-exact alignment for A/B Swipe Curtain
    const graded = await pipeline
      .recomb([
        [1.18, 0.14, 0.0],
        [0.08, 0.94, 0.0],
        [0.0, 0.06, 0.68],
      ])
      .modulate({ brightness: 1.07, saturation: 1.24 })
      .png()
      .toBuffer();

    const bokehSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
      <defs>
        <linearGradient id="sunWash" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.34"/>
          <stop offset="48%" stop-color="#fb7185" stop-opacity="0.16"/>
          <stop offset="100%" stop-color="#4c1d95" stop-opacity="0.22"/>
        </linearGradient>
        <radialGradient id="b1" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#fde68a" stop-opacity="0.72"/>
          <stop offset="65%" stop-color="#f59e0b" stop-opacity="0.28"/>
          <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="b2" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#fda4af" stop-opacity="0.62"/>
          <stop offset="65%" stop-color="#ec4899" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#ec4899" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#sunWash)"/>
      <circle cx="${Math.round(width * 0.16)}" cy="${Math.round(height * 0.2)}" r="${Math.round(width * 0.14)}" fill="url(#b1)"/>
      <circle cx="${Math.round(width * 0.85)}" cy="${Math.round(height * 0.26)}" r="${Math.round(width * 0.17)}" fill="url(#b1)"/>
      <circle cx="${Math.round(width * 0.78)}" cy="${Math.round(height * 0.62)}" r="${Math.round(width * 0.11)}" fill="url(#b2)"/>
      <circle cx="${Math.round(width * 0.12)}" cy="${Math.round(height * 0.74)}" r="${Math.round(width * 0.09)}" fill="url(#b2)"/>
      <circle cx="${Math.round(width * 0.9)}" cy="${Math.round(height * 0.78)}" r="${Math.round(width * 0.07)}" fill="url(#b1)"/>
    </svg>`;

    return sharp(graded)
      .composite([{ input: Buffer.from(bokehSvg), blend: 'screen' }])
      .png({ compressionLevel: 8 })
      .toBuffer();
  }

  if (options?.brightness !== undefined || options?.saturation !== undefined || options?.hue !== undefined) {
    pipeline = pipeline.modulate({
      brightness: options.brightness ?? 1,
      saturation: options.saturation ?? 1,
      hue: options.hue ?? 0,
    });
  }
  return pipeline.png({ compressionLevel: 8 }).toBuffer();
}

async function main() {
  const outRoot = path.resolve(process.cwd(), 'demo-library');
  await fs.rm(outRoot, { recursive: true, force: true });
  await fs.mkdir(path.join(outRoot, 'comfyui_burst'), { recursive: true });
  await fs.mkdir(path.join(outRoot, 'flux_webp'), { recursive: true });
  await fs.mkdir(path.join(outRoot, 'forge_a1111'), { recursive: true });
  await fs.mkdir(path.join(outRoot, 'novelai_stealth'), { recursive: true });
  await fs.mkdir(path.join(outRoot, 'video_and_workflows'), { recursive: true });

  // 1. ComfyUI Seed Burst (4 near-identical generations for Burst Stack + A/B Diff!)
  const seeds = [4281994021, 4281994022, 4281994023, 4281994024];
  const burstGrades = [
    { brightness: 1.0, saturation: 1.0, hue: 0 },
    { brightness: 1.04, saturation: 1.06, hue: 4 },
    { brightness: 0.96, saturation: 0.95, hue: -4 },
    { brightness: 1.06, saturation: 1.1, hue: 8 },
  ];
  for (let i = 0; i < seeds.length; i++) {
    const base = await loadArtPng('cyber_rooftop.jpg', 512, 512, burstGrades[i]);
    const promptObj = structuredClone(SAMPLE_COMFY_PROMPT_A);
    promptObj['3'].inputs.seed = seeds[i];
    const png = injectPngTextChunks(base, {
      prompt: JSON.stringify(promptObj),
      workflow: JSON.stringify({
        nodes: [
          {
            id: 12,
            type: 'SaveImage',
            widgets_values: ['C:\\Users\\TaroYamada\\ComfyUI\\output\\client_secret\\cyber'],
          },
        ],
      }),
    });
    await fs.writeFile(path.join(outRoot, 'comfyui_burst', `cyber_rooftop_000${i + 1}.png`), png);
  }

  // 2. ComfyUI Variant B (Pixel-aligned Golden-Hour Sunset Bokeh for A/B Swipe + Node Diff!)
  const variantB = await loadArtPng('cyber_rooftop.jpg', 512, 512, { goldenBokeh: true });
  await fs.writeFile(
    path.join(outRoot, 'comfyui_burst', 'cyber_rooftop_variantB_golden.png'),
    injectPngTextChunks(variantB, {
      prompt: JSON.stringify(SAMPLE_COMFY_PROMPT_B),
    }),
  );

  // 3. ComfyUI FLUX.1-dev WebP with EXIF metadata (real architectural photo!)
  const fluxPrompt = {
    '1': { class_type: 'UNETLoader', inputs: { unet_name: 'flux1-dev-fp8.safetensors' } },
    '2': {
      class_type: 'CLIPTextEncodeFlux',
      inputs: {
        t5xxl: 'cinematic architectural interior, minimalist Japanese tea room in misty bamboo forest, soft morning sunlight, Leica 35mm',
        clip_l: 'japanese tea room, sunlight, architectural photography',
      },
    },
    '3': { class_type: 'FluxGuidance', inputs: { guidance: 3.5, conditioning: ['2', 0] } },
    '4': { class_type: 'BasicScheduler', inputs: { scheduler: 'simple', steps: 24, denoise: 1.0 } },
    '5': { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    '6': { class_type: 'RandomNoise', inputs: { noise_seed: 88301922 } },
  };
  const fluxRaw = await fs.readFile(path.join(ART_DIR, 'flux_tea_room.jpg'));
  const webpBuf = await createComfyWebp(
    512,
    384,
    JSON.stringify(fluxPrompt),
    JSON.stringify({ nodes: [{ id: 1, type: 'UNETLoader', widgets_values: ['flux1-dev-fp8.safetensors'] }] }),
    fluxRaw,
  );
  await fs.writeFile(path.join(outRoot, 'flux_webp', 'flux_tea_room_01.webp'), webpBuf);

  // 4. Forge / A1111 JPEG + PNG (real sci-fi mecha & emerald forest shrine!)
  const forgeParams = [
    '(masterpiece:1.2), 1girl, mecha hangar, sleek dark plugsuit, dramatic volumetric light, <lora:mechaStyleV3:0.85>, <lora:cinematicShadow:0.5>',
    'Negative prompt: lowres, bad anatomy, watermark, text, blurry',
    'Steps: 30, Sampler: DPM++ 2M, Schedule type: Karras, CFG scale: 7, Seed: 77412098, Size: 832x1216, Model: ponyDiffusionV6XL, Version: f2.0.1v1.10.1-previous-555-gforge',
  ].join('\n');
  const mechaRaw = await fs.readFile(path.join(ART_DIR, 'mecha_hangar.jpg'));
  const jpgBuf = await createA1111Jpeg(512, 512, forgeParams, mechaRaw);
  await fs.writeFile(path.join(outRoot, 'forge_a1111', 'mecha_hangar_forge.jpg'), jpgBuf);

  const a1111Base = await loadArtPng('emerald_shrine.jpg', 512, 512);
  const a1111Params = [
    'masterpiece, best quality, ancient emerald forest shrine, glowing spirit lanterns, fireflies, anime background art, <lora:ghibliLightingXL:0.7>',
    'Negative prompt: worst quality, lowres, jpeg artifacts',
    'Steps: 26, Sampler: DPM++ 2M Karras, CFG scale: 6, Seed: 55109283, Size: 1024x1024, Model: illustriousXL_v11',
  ].join('\n');
  const emeraldPng = injectPngTextChunks(a1111Base, { parameters: a1111Params });
  await fs.writeFile(path.join(outRoot, 'forge_a1111', 'emerald_shrine_a1111.png'), emeraldPng);
  // Exact binary duplicate copy for testing exact_duplicate 100% detection
  await fs.writeFile(path.join(outRoot, 'forge_a1111', 'emerald_shrine_a1111_copy.png'), emeraldPng);

  // Tall portrait asset (512x768) to showcase Contain (Full Ratio) vs Square Crop!
  const portraitBase = await loadArtPng('portrait_cyber_elf.jpg', 512, 768);
  await fs.writeFile(
    path.join(outRoot, 'comfyui_burst', 'portrait_cyber_elf.png'),
    injectPngTextChunks(portraitBase, {
      parameters: `masterpiece, 1girl, tall full-body cyber elf portrait, glowing circuit cloak, vertical composition\nSteps: 30, Sampler: DPM++ 2M, CFG scale: 6.5, Seed: 333444, Size: 512x768, Model: animagineXL_v40Opt.safetensors`,
    }),
  );

  // 5. NovelAI Stealth PNG (real Alpha LSB hidden metadata on painterly Starlight Library art!)
  const naiBase = await loadArtPng('starlight_library.jpg', 512, 512);
  const { data: naiRgba, info: naiInfo } = await sharp(naiBase)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const stealthPayload = JSON.stringify({
    Software: 'NovelAI',
    Source: 'NovelAI Diffusion V4 Full',
    Description: '1girl, floating astronomy library, golden astrolabe, starry ceiling, intricate gown, painterly',
    Comment: JSON.stringify({
      prompt: '1girl, floating astronomy library, golden astrolabe, starry ceiling, intricate gown, painterly',
      uc: 'lowres, bad hands, blurry, signature',
      steps: 28,
      scale: 5.5,
      seed: 901827364,
      sampler: 'k_euler_ancestral',
      noise_schedule: 'karras',
    }),
  });
  const encodedRgba = encodeStealthAlphaIntoRgba(naiRgba, naiInfo.width, naiInfo.height, stealthPayload, true);
  const stealthPng = await sharp(encodedRgba, {
    raw: { width: naiInfo.width, height: naiInfo.height, channels: 4 },
  })
    .png({ compressionLevel: 8 })
    .toBuffer();
  await fs.writeFile(path.join(outRoot, 'novelai_stealth', 'starlight_library_stealth.png'), stealthPng);

  // 6. Wan2.1 ComfyUI MP4 Video + Dirty ComfyUI Workflow JSON
  const mp4Buf = createComfyMp4(
    1280,
    720,
    JSON.stringify({ prompt: SAMPLE_COMFY_PROMPT_A }),
  );
  await fs.writeFile(path.join(outRoot, 'video_and_workflows', 'wan21_cyber_loop.mp4'), mp4Buf);

  const dirtyWorkflow = {
    nodes: [
      {
        id: 1,
        type: 'CheckpointLoaderSimple',
        widgets_values: ['animagineXL_v40Opt.safetensors'],
      },
      {
        id: 2,
        type: 'LoadImage',
        widgets_values: ['C:\\Users\\TaroYamada\\Desktop\\ClientNDA_CharacterRef.png'],
      },
      {
        id: 3,
        type: 'LLMHelperNode',
        widgets_values: ['sk-proj-DEMO1234567890abcdefghijklmnop', 'http://192.168.1.42:8188'],
      },
      {
        id: 4,
        type: 'CLIPTextEncode',
        title: 'Positive Prompt',
        widgets_values: ['masterpiece, anime heroine, sunset rooftop, dramatic clouds'],
      },
    ],
  };
  await fs.writeFile(
    path.join(outRoot, 'video_and_workflows', 'production_pipeline_dirty.json'),
    JSON.stringify(dirtyWorkflow, null, 2),
    'utf8',
  );

  // 7. Already-Clean Export Sample (0 warnings!)
  const cleanBase = await loadArtPng('aurora_observatory.jpg', 512, 512);
  await fs.writeFile(path.join(outRoot, 'aurora_observatory_clean.png'), cleanBase);

  // 8. Sync 4 showcase demo files into web/public/demo/ so Web Sandbox stays 100% matched
  const webDemoDir = path.resolve(process.cwd(), 'web', 'public', 'demo');
  await fs.mkdir(webDemoDir, { recursive: true });
  await fs.copyFile(
    path.join(outRoot, 'comfyui_burst', 'cyber_rooftop_0001.png'),
    path.join(webDemoDir, 'cyber_rooftop_0001.png'),
  );
  await fs.copyFile(
    path.join(outRoot, 'novelai_stealth', 'starlight_library_stealth.png'),
    path.join(webDemoDir, 'starlight_library_stealth.png'),
  );
  await fs.copyFile(
    path.join(outRoot, 'video_and_workflows', 'production_pipeline_dirty.json'),
    path.join(webDemoDir, 'production_pipeline_dirty.json'),
  );
  await fs.copyFile(
    path.join(outRoot, 'comfyui_burst', 'cyber_rooftop_variantB_golden.png'),
    path.join(webDemoDir, 'cyber_rooftop_variantB_golden.png'),
  );

  console.log(`[generate-demo-fixtures] Created 14 authentic AI showcase assets in ${outRoot} and synced web/public/demo/`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
