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

async function renderArtSvgToPng(
  width: number,
  height: number,
  palette: [string, string, string],
  title: string,
  subtitle: string,
  accentOffset = 0,
): Promise<Buffer> {
  const cx1 = Math.round(width * (0.28 + accentOffset * 0.06));
  const cy1 = Math.round(height * (0.32 - accentOffset * 0.04));
  const cx2 = Math.round(width * (0.72 - accentOffset * 0.05));
  const cy2 = Math.round(height * (0.68 + accentOffset * 0.03));

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${palette[0]}"/>
        <stop offset="55%" stop-color="${palette[1]}"/>
        <stop offset="100%" stop-color="${palette[2]}"/>
      </linearGradient>
      <radialGradient id="orb1" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.55"/>
        <stop offset="100%" stop-color="${palette[2]}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="orb2" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="${palette[1]}" stop-opacity="0.7"/>
        <stop offset="100%" stop-color="${palette[0]}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="100%" height="100%" fill="url(#bg)"/>
    <circle cx="${cx1}" cy="${cy1}" r="${Math.round(width * 0.36)}" fill="url(#orb1)"/>
    <circle cx="${cx2}" cy="${cy2}" r="${Math.round(width * 0.42)}" fill="url(#orb2)"/>
    <polygon points="0,${height} ${Math.round(width * 0.35)},${Math.round(height * 0.56)} ${Math.round(width * 0.68)},${Math.round(height * 0.78)} ${width},${Math.round(height * 0.48)} ${width},${height}" fill="#050811" fill-opacity="0.48"/>
    <rect x="28" y="${height - 112}" width="${width - 56}" height="82" rx="14" fill="#070a12" fill-opacity="0.65" stroke="#ffffff" stroke-opacity="0.16"/>
    <text x="48" y="${height - 74}" fill="#f8fafc" font-family="Segoe UI, sans-serif" font-size="24" font-weight="700">${title}</text>
    <text x="48" y="${height - 46}" fill="#cbd5e1" font-family="Consolas, monospace" font-size="14">${subtitle}</text>
  </svg>`;

  return sharp(Buffer.from(svg)).png({ compressionLevel: 6 }).toBuffer();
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
  for (let i = 0; i < seeds.length; i++) {
    const base = await renderArtSvgToPng(
      512,
      512,
      ['#0f172a', '#4f46e5', '#06b6d4'],
      `Cyberpunk Rooftop #${i + 1}`,
      `ComfyUI · AnimagineXL v4 · Seed ${seeds[i]}`,
      i * 0.15,
    );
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

  // 2. ComfyUI Variant B (for crisp A/B Prompt Weight + LoRA + KSampler Diff!)
  const variantB = await renderArtSvgToPng(
    512,
    512,
    ['#1e1b4b', '#db2777', '#f59e0b'],
    'Cyberpunk Rooftop (Golden Bokeh)',
    'ComfyUI · Steps 34 · CFG 7.5 · LoRA 0.90',
    0.8,
  );
  await fs.writeFile(
    path.join(outRoot, 'comfyui_burst', 'cyber_rooftop_variantB_golden.png'),
    injectPngTextChunks(variantB, {
      prompt: JSON.stringify(SAMPLE_COMFY_PROMPT_B),
    }),
  );

  // 3. ComfyUI FLUX.1-dev WebP with EXIF metadata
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
  const webpBuf = await createComfyWebp(
    512,
    384,
    JSON.stringify(fluxPrompt),
    JSON.stringify({ nodes: [{ id: 1, type: 'UNETLoader', widgets_values: ['flux1-dev-fp8.safetensors'] }] }),
  );
  await fs.writeFile(path.join(outRoot, 'flux_webp', 'flux_tea_room_01.webp'), webpBuf);

  // 4. Forge / A1111 JPEG + PNG
  const forgeParams = [
    '(masterpiece:1.2), 1girl, mecha hangar, glowing blue visor, dramatic volumetric light, <lora:mechaStyleV3:0.85>, <lora:cinematicShadow:0.5>',
    'Negative prompt: lowres, bad anatomy, watermark, text, blurry',
    'Steps: 30, Sampler: DPM++ 2M, Schedule type: Karras, CFG scale: 7, Seed: 77412098, Size: 832x1216, Model: ponyDiffusionV6XL, Version: f2.0.1v1.10.1-previous-555-gforge',
  ].join('\n');
  const jpgBuf = await createA1111Jpeg(512, 512, forgeParams);
  await fs.writeFile(path.join(outRoot, 'forge_a1111', 'mecha_hangar_forge.jpg'), jpgBuf);

  const a1111Base = await renderArtSvgToPng(
    512,
    512,
    ['#064e3b', '#0d9488', '#38bdf8'],
    'Emerald Forest Shrine',
    'A1111 · IllustriousXL · DPM++ 2M Karras',
    0.3,
  );
  const a1111Params = [
    'masterpiece, best quality, ancient emerald forest shrine, glowing spirit lanterns, fireflies, anime background art, <lora:ghibliLightingXL:0.7>',
    'Negative prompt: worst quality, lowres, jpeg artifacts',
    'Steps: 26, Sampler: DPM++ 2M Karras, CFG scale: 6, Seed: 55109283, Size: 1024x1024, Model: illustriousXL_v11',
  ].join('\n');
  const emeraldPng = injectPngTextChunks(a1111Base, { parameters: a1111Params });
  await fs.writeFile(
    path.join(outRoot, 'forge_a1111', 'emerald_shrine_a1111.png'),
    emeraldPng,
  );
  // Exact binary duplicate copy for testing exact_duplicate 100% detection
  await fs.writeFile(
    path.join(outRoot, 'forge_a1111', 'emerald_shrine_a1111_copy.png'),
    emeraldPng,
  );

  // Two distinct images sharing an identical 200-char quality boilerplate prefix (must NOT merge!)
  const sharedBoilerplate =
    '(masterpiece:1.2), (best quality:1.3), ultra detailed, extremely detailed, absurdres, highres, very aesthetic, intricate details, 8k, 4k, newest, score_9, score_8_up, score_7_up, source_anime, sharp focus, ';
  const knightPng = await renderArtSvgToPng(
    512,
    512,
    ['#450a0a', '#b91c1c', '#f59e0b'],
    'Crimson Knight (Boilerplate Test)',
    'Shared 200-char prefix · Must NOT merge',
    -0.4,
  );
  await fs.writeFile(
    path.join(outRoot, 'forge_a1111', 'boilerplate_test_knight.png'),
    injectPngTextChunks(knightPng, {
      parameters: `${sharedBoilerplate}crimson knight in volcanic fortress, greatsword\nSteps: 28, Sampler: Euler a, CFG scale: 6, Seed: 111111, Size: 512x512, Model: illustriousXL_v11`,
    }),
  );
  const oceanPng = await renderArtSvgToPng(
    512,
    512,
    ['#0c4a6e', '#0284c7', '#2dd4bf'],
    'Deep Ocean Whale (Boilerplate Test)',
    'Shared 200-char prefix · Must NOT merge',
    0.9,
  );
  await fs.writeFile(
    path.join(outRoot, 'forge_a1111', 'boilerplate_test_ocean.png'),
    injectPngTextChunks(oceanPng, {
      parameters: `${sharedBoilerplate}giant blue whale beneath sunlit coral ocean, bubbles\nSteps: 28, Sampler: Euler a, CFG scale: 6, Seed: 222222, Size: 512x512, Model: illustriousXL_v11`,
    }),
  );

  // Tall portrait asset (512x896) to showcase Contain (Full Ratio) vs Square Crop!
  const portraitBase = await renderArtSvgToPng(
    512,
    896,
    ['#0f172a', '#6d28d9', '#22d3ee'],
    'Portrait Cyber Elf (512×896)',
    'Tall Illustration · Test Full Ratio Toggle',
    0.2,
  );
  await fs.writeFile(
    path.join(outRoot, 'comfyui_burst', 'portrait_cyber_elf.png'),
    injectPngTextChunks(portraitBase, {
      parameters: `masterpiece, 1girl, tall full-body cyber elf portrait, glowing circuit cloak, vertical composition\nSteps: 30, Sampler: DPM++ 2M, CFG scale: 6.5, Seed: 333444, Size: 512x896, Model: animagineXL_v40Opt.safetensors`,
    }),
  );

  // 5. NovelAI Stealth PNG (real Alpha LSB hidden metadata!)
  const naiBase = await renderArtSvgToPng(
    512,
    512,
    ['#311042', '#9333ea', '#ec4899'],
    'Starlight Library (Stealth PNG)',
    'NovelAI V4 · Hidden Alpha LSB Payload',
    0.5,
  );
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
    .png({ compressionLevel: 6 })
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
  const cleanBase = await renderArtSvgToPng(
    512,
    512,
    ['#090d16', '#1e3a8a', '#10b981'],
    'Aurora Observatory (Clean)',
    'Zero Metadata · Safe for SNS / BOOTH',
    0.2,
  );
  await fs.writeFile(path.join(outRoot, 'aurora_observatory_clean.png'), cleanBase);

  console.log(`[generate-demo-fixtures] Created 16 realistic multi-format AI assets in ${outRoot}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
