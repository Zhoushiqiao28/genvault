import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compareMetadata } from '../core/diff/diffEngine.js';
import {
  buildBurstGroups,
  computeDHash,
  findSimilarAssets,
  hammingDistanceHex64,
  stripQualityBoilerplate,
} from '../core/hash/dhash.js';
import type { AssetRecord } from '../core/types.js';
import { VaultIndexer } from '../core/indexer/vaultIndexer.js';
import { GENVAULT_CONFIG } from '../core/license/config.js';
import {
  activatePolarKey,
  deactivatePolarKey,
  evaluateStoredPolarLicense,
} from '../core/license/polarLicense.js';
import { signLicenseKey, verifyLicenseKey } from '../core/license/licenseManager.js';
import { parseAssetBuffer, parseAssetFile } from '../core/parsers/index.js';
import { sanitizeFileToDir } from '../core/sanitizer/index.js';
import { isSupportedWatchFile, validateWatchFolders } from '../core/sanitizer/watchGuard.js';
import {
  buildStoreZip,
  MAX_ZIP_TOTAL_BYTES,
  sanitizeZipEntryName,
} from '../web/src/zipWriter.js';
import {
  createA1111Jpeg,
  createComfyMp4,
  createComfyWebp,
  createGradientPng,
  createStealthNovelAiPng,
  injectPngTextChunks,
  SAMPLE_COMFY_PROMPT_A,
  SAMPLE_COMFY_PROMPT_B,
} from './fixturesHelper.js';

let tmpDir = '';

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'genvault-test-'));
});

afterAll(async () => {
  if (tmpDir) {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

describe('GenVault Core Metadata Parsers & Lossless Sanitizer', () => {
  it('parses ComfyUI PNG (including rgthree Power Lora Loader + privacy paths) and strips losslessly', async () => {
    const basePng = await createGradientPng(128, 128, [16, 185, 129], [59, 130, 246]);
    const comfyPng = injectPngTextChunks(basePng, {
      prompt: JSON.stringify(SAMPLE_COMFY_PROMPT_A),
      workflow: JSON.stringify({ nodes: [{ id: 1, type: 'SaveImage', widgets_values: ['C:\\Users\\TaroYamada\\secret'] }] }),
    });

    const srcPath = path.join(tmpDir, 'comfy_a.png');
    await fs.writeFile(srcPath, comfyPng);

    const parsed = await parseAssetFile(srcPath, { customKeywords: ['client_secret_project'] });
    expect(parsed.generator).toBe('comfyui');
    expect(parsed.width).toBe(128);
    expect(parsed.height).toBe(128);
    expect(parsed.positivePrompt).toContain('cyberpunk rooftop');
    expect(parsed.negativePrompt).toContain('bad anatomy');
    expect(parsed.models).toEqual(['animagineXL_v40Opt.safetensors']);
    expect(parsed.loras.map((l) => l.name)).toEqual([
      'cyberpunk_neon_xl_v2.safetensors',
      'detail_tweaker_xl.safetensors',
    ]);
    expect(parsed.steps).toBe(28);
    expect(parsed.cfgScale).toBe(6.5);
    expect(parsed.seed).toBe('4281994021');
    expect(parsed.privacyFindings.some((f) => f.type === 'windows_path')).toBe(true);
    expect(parsed.privacyFindings.some((f) => f.type === 'custom_keyword')).toBe(true);

    // Lossless sanitize to export directory
    const outDir = path.join(tmpDir, 'clean_export');
    const res = await sanitizeFileToDir(srcPath, {
      outputDir: outDir,
      stripMetadata: true,
      stripStealth: true,
      sanitizeJsonPaths: true,
      customKeywords: ['client_secret_project'],
      preserveSubfolders: false,
    });
    expect(res.verifiedClean).toBe(true);
    expect(res.strippedChunks).toContain('tEXt');
    expect(res.bytesAfter).toBeLessThan(res.bytesBefore);

    // Original must remain untouched!
    const origCheck = await parseAssetFile(srcPath);
    expect(origCheck.hasWorkflow).toBe(true);
  });

  it('detects and completely destroys NovelAI Stealth PNG LSB metadata', async () => {
    const stealthPayload = JSON.stringify({
      Software: 'NovelAI',
      Source: 'NovelAI Diffusion V4',
      Description: '1girl, starlight library, floating books, masterpiece',
      Comment: JSON.stringify({
        prompt: '1girl, starlight library, floating books, masterpiece',
        uc: 'lowres, bad hands',
        steps: 28,
        scale: 5.5,
        seed: 77712345,
        sampler: 'k_euler_ancestral',
      }),
    });

    const stealthPng = await createStealthNovelAiPng(160, 160, stealthPayload);
    const srcPath = path.join(tmpDir, 'novelai_stealth.png');
    await fs.writeFile(srcPath, stealthPng);

    const parsed = await parseAssetFile(srcPath);
    expect(parsed.hasStealthMetadata).toBe(true);
    expect(parsed.stealthMode).toBe('alpha');
    expect(parsed.generator).toBe('novelai');
    expect(parsed.positivePrompt).toContain('starlight library');
    expect(parsed.privacyFindings.some((f) => f.type === 'stealth_metadata')).toBe(true);

    const outDir = path.join(tmpDir, 'clean_stealth');
    const res = await sanitizeFileToDir(srcPath, {
      outputDir: outDir,
      stripMetadata: true,
      stripStealth: true,
      sanitizeJsonPaths: false,
      customKeywords: [],
      preserveSubfolders: false,
    });

    expect(res.stealthRemoved).toBe(true);
    expect(res.verifiedClean).toBe(true);

    const cleanParsed = await parseAssetFile(res.outputPath);
    expect(cleanParsed.hasStealthMetadata).toBe(false);
    expect(cleanParsed.positivePrompt).toBe('');
  });

  it('parses ComfyUI WebP EXIF and losslessly strips without re-encoding', async () => {
    const webpBuf = await createComfyWebp(
      128,
      96,
      JSON.stringify(SAMPLE_COMFY_PROMPT_A),
      JSON.stringify({ nodes: [] }),
    );
    const srcPath = path.join(tmpDir, 'comfy_flux.webp');
    await fs.writeFile(srcPath, webpBuf);

    const parsed = await parseAssetFile(srcPath);
    expect(parsed.generator).toBe('comfyui');
    expect(parsed.width).toBe(128);
    expect(parsed.height).toBe(96);
    expect(parsed.positivePrompt).toContain('cyberpunk rooftop');

    const res = await sanitizeFileToDir(srcPath, {
      outputDir: path.join(tmpDir, 'clean_webp'),
      stripMetadata: true,
      stripStealth: true,
      sanitizeJsonPaths: false,
      customKeywords: [],
      preserveSubfolders: false,
    });
    expect(res.verifiedClean).toBe(true);
    expect(res.strippedChunks).toContain('EXIF');
  });

  it('parses A1111/Forge JPEG EXIF UserComment (UTF-16BE) and strips losslessly', async () => {
    const params = [
      'masterpiece, 1boy, mecha pilot, dramatic lighting, <lora:mechaStyleV3:0.85>',
      'Negative prompt: ugly, worst quality, text',
      'Steps: 30, Sampler: DPM++ 2M, Schedule type: Karras, CFG scale: 7, Seed: 11223344, Size: 832x1216, Model: ponyDiffusionV6XL, Version: f2.0.1v1.10.1-previous-555-gforge',
    ].join('\n');

    const jpgBuf = await createA1111Jpeg(128, 128, params);
    const srcPath = path.join(tmpDir, 'forge_mecha.jpg');
    await fs.writeFile(srcPath, jpgBuf);

    const parsed = await parseAssetFile(srcPath);
    expect(parsed.generator).toBe('forge');
    expect(parsed.positivePrompt).toContain('mecha pilot');
    expect(parsed.negativePrompt).toContain('worst quality');
    expect(parsed.models).toEqual(['ponyDiffusionV6XL']);
    expect(parsed.loras[0]).toEqual({ name: 'mechaStyleV3', modelStrength: 0.85, clipStrength: undefined });
    expect(parsed.steps).toBe(30);

    const res = await sanitizeFileToDir(srcPath, {
      outputDir: path.join(tmpDir, 'clean_jpg'),
      stripMetadata: true,
      stripStealth: false,
      sanitizeJsonPaths: false,
      customKeywords: [],
      preserveSubfolders: false,
    });
    expect(res.verifiedClean).toBe(true);
    expect(res.strippedChunks).toContain('APP1');
  });

  it('parses ComfyUI VideoHelperSuite / Wan2.1 MP4 metadata and scrubs to free box losslessly', async () => {
    const mp4Buf = createComfyMp4(
      720,
      480,
      JSON.stringify({ prompt: SAMPLE_COMFY_PROMPT_A }),
    );
    const srcPath = path.join(tmpDir, 'wan21_clip.mp4');
    await fs.writeFile(srcPath, mp4Buf);

    const parsed = await parseAssetFile(srcPath);
    expect(parsed.generator).toBe('comfyui');
    expect(parsed.width).toBe(720);
    expect(parsed.height).toBe(480);
    expect(parsed.positivePrompt).toContain('cyberpunk rooftop');

    const res = await sanitizeFileToDir(srcPath, {
      outputDir: path.join(tmpDir, 'clean_mp4'),
      stripMetadata: true,
      stripStealth: false,
      sanitizeJsonPaths: false,
      customKeywords: [],
      preserveSubfolders: false,
    });
    expect(res.verifiedClean).toBe(true);
    expect(res.strippedChunks).toContain('udta');
    // Identical file size proves chunk offsets (stco/co64) are untouched!
    expect(res.bytesAfter).toBe(res.bytesBefore);
  });

  it('sanitizes ComfyUI .json workflow removing Windows paths, API keys, and local IPs while keeping valid JSON', async () => {
    const dirtyWorkflow = {
      nodes: [
        {
          id: 1,
          type: 'LoadImage',
          widgets_values: ['C:\\Users\\HanakoSato\\Desktop\\private_ref.png'],
        },
        {
          id: 2,
          type: 'OpenAINode',
          widgets_values: ['sk-proj-1234567890abcdefghijklmnop', 'http://192.168.1.55:8188'],
        },
      ],
    };
    const srcPath = path.join(tmpDir, 'dirty_workflow.json');
    await fs.writeFile(srcPath, JSON.stringify(dirtyWorkflow, null, 2), 'utf8');

    const parsed = await parseAssetFile(srcPath);
    expect(parsed.privacyFindings.length).toBeGreaterThanOrEqual(3);

    const res = await sanitizeFileToDir(srcPath, {
      outputDir: path.join(tmpDir, 'clean_json'),
      stripMetadata: false,
      stripStealth: false,
      sanitizeJsonPaths: true,
      customKeywords: [],
      preserveSubfolders: false,
    });
    expect(res.verifiedClean).toBe(true);

    const cleanedText = await fs.readFile(res.outputPath, 'utf8');
    expect(cleanedText).not.toContain('HanakoSato');
    expect(cleanedText).not.toContain('sk-proj-');
    expect(cleanedText).not.toContain('192.168.1.55');
    expect(cleanedText).toContain('<REDACTED_PATH>/private_ref.png');
    expect(() => JSON.parse(cleanedText)).not.toThrow();
  });
});

describe('A/B Parameter & ComfyUI Node Diff Engine', () => {
  it('highlights weight changes, added/removed prompt tokens, LoRA diffs, and ComfyUI node diffs', async () => {
    const metaA = await parseAssetBuffer(
      Buffer.from(JSON.stringify(SAMPLE_COMFY_PROMPT_A)),
      'json',
    );
    const metaB = await parseAssetBuffer(
      Buffer.from(JSON.stringify(SAMPLE_COMFY_PROMPT_B)),
      'json',
    );

    const report = compareMetadata(metaA, metaB);
    expect(report.totalDifferences).toBeGreaterThan(0);
    expect(
      report.positiveTokens.some(
        (t) => t.status === 'weight_changed' && t.weightA === '1.2' && t.weightB === '1.4',
      ),
    ).toBe(true);
    expect(report.positiveTokens.some((t) => t.status === 'added' && t.token.includes('golden bokeh'))).toBe(true);
    expect(report.positiveTokens.some((t) => t.status === 'removed' && t.token.includes('neon reflections'))).toBe(true);
    expect(report.loraDiffs.some((l) => l.name === 'cyberpunk_neon_xl_v2.safetensors' && l.status === 'modified')).toBe(true);
    expect(report.comfyNodeDiffs.some((n) => n.classType === 'KSampler' && n.status === 'modified')).toBe(true);
  });
});

describe('Perceptual dHash & VaultIndexer Burst Grouping', () => {
  it('computes close dHash for similar images and groups seed bursts', async () => {
    const img1 = await createGradientPng(128, 128, [30, 64, 175], [236, 72, 153], 0.1);
    const img2 = await createGradientPng(128, 128, [32, 66, 178], [234, 70, 150], 0.12);
    const img3 = await createGradientPng(128, 128, [250, 204, 21], [20, 83, 45], 3.8);

    const h1 = await computeDHash(img1);
    const h2 = await computeDHash(img2);
    const h3 = await computeDHash(img3);
    expect(h1).toBeDefined();
    expect(h2).toBeDefined();
    expect(h3).toBeDefined();
    expect(hammingDistanceHex64(h1!, h2!)).toBeLessThanOrEqual(6);

    const vaultDir = path.join(tmpDir, 'vault_burst');
    await fs.mkdir(vaultDir, { recursive: true });
    await fs.writeFile(
      path.join(vaultDir, 'burst_01.png'),
      injectPngTextChunks(img1, { prompt: JSON.stringify(SAMPLE_COMFY_PROMPT_A) }),
    );
    await fs.writeFile(
      path.join(vaultDir, 'burst_02.png'),
      injectPngTextChunks(img2, { prompt: JSON.stringify(SAMPLE_COMFY_PROMPT_A) }),
    );
    await fs.writeFile(
      path.join(vaultDir, 'other.png'),
      injectPngTextChunks(img3, { prompt: JSON.stringify(SAMPLE_COMFY_PROMPT_B) }),
    );

    const indexer = new VaultIndexer(
      path.join(tmpDir, 'cache.json'),
      path.join(tmpDir, 'thumbs'),
    );
    const { assets, burstGroups, stats } = await indexer.indexFolder(vaultDir, false, undefined, {
      generateThumbs: false,
      checkStealthPng: false,
    });

    expect(assets.length).toBe(3);
    expect(stats.truncatedByFreeLimit).toBe(false);
    expect(burstGroups.length).toBe(1);
    expect(burstGroups[0].count).toBe(2);
    expect(stats.models[0].name).toBe('animagineXL_v40Opt.safetensors');

    const searchRes = indexer.searchAssets({
      query: 'cyberpunk -golden',
      generator: 'all',
      format: 'all',
      model: '',
      lora: '',
      minRating: 0,
      onlyPicked: false,
      onlyPrivacyAlerts: false,
      onlyHasWorkflow: false,
      sortBy: 'mtime_desc',
      groupBursts: true,
    });
    expect(searchRes.length).toBe(1); // Burst collapsed to 1 representative!
  });

  it('classifies exact binary duplicates, rejects shared boilerplate false positives, and prevents transitive chaining', () => {
    const mkAsset = (overrides: Partial<AssetRecord> & { id: string }): AssetRecord => ({
      filePath: `/vault/${overrides.id}.png`,
      fileName: `${overrides.id}.png`,
      dirPath: '/vault',
      relativeDir: '.',
      sizeBytes: 100000,
      mtimeMs: 1000,
      format: 'png',
      rating: 0,
      picked: false,
      rejected: false,
      userTags: [],
      metadata: {
        generator: 'comfyui',
        format: 'png',
        width: 1024,
        height: 1024,
        positivePrompt: '',
        negativePrompt: '',
        models: ['testModel.safetensors'],
        loras: [],
        hasWorkflow: false,
        hasStealthMetadata: false,
        privacyFindings: [],
      },
      ...overrides,
    });

    // 1. Exact duplicate pair (same size + contentHash)
    const dupA = mkAsset({ id: 'dup_a', sizeBytes: 512000, contentHash: 'deadbeef0001' });
    const dupB = mkAsset({ id: 'dup_b', sizeBytes: 512000, contentHash: 'deadbeef0001' });

    // 2. Two completely different images sharing an identical >200-char quality boilerplate prefix
    const boilerplate =
      '(masterpiece:1.2), (best quality:1.3), ultra detailed, extremely detailed, absurdres, highres, very aesthetic, intricate details, 8k, 4k, newest, score_9, score_8_up, score_7_up, source_anime, sharp focus, ';
    expect(stripQualityBoilerplate(boilerplate + 'crimson knight, volcano')).toBe(
      'crimson knight, volcano',
    );
    const bpKnight = mkAsset({
      id: 'bp_knight',
      dhash: '5555555555555555',
      contentHash: 'hash_knight',
      metadata: {
        ...dupA.metadata,
        positivePrompt: boilerplate + 'crimson knight standing on volcano, burning sword',
      },
    });
    const bpOcean = mkAsset({
      id: 'bp_ocean',
      dhash: 'aaaaaaaaaaaaaaaa',
      contentHash: 'hash_ocean',
      metadata: {
        ...dupA.metadata,
        positivePrompt: boilerplate + 'blue whale swimming in deep coral ocean, sunlight rays',
      },
    });

    // 3. Anchor chaining test: A(0 bits), B(5 bits from A), C(10 bits from A, 5 bits from B)
    // With balanced maxDist=6, A and C must NOT be chained together into one group!
    const chainA = mkAsset({
      id: 'chain_a',
      mtimeMs: 100,
      dhash: '0000000000000000',
      contentHash: 'chain_1',
    });
    const chainB = mkAsset({
      id: 'chain_b',
      mtimeMs: 200,
      dhash: '000000000000001f', // 5 bits different from A
      contentHash: 'chain_2',
    });
    const chainC = mkAsset({
      id: 'chain_c',
      mtimeMs: 300,
      dhash: '00000000000003ff', // 10 bits different from A, 5 from B
      contentHash: 'chain_3',
    });

    // 4. Same boilerplate-stripped core prompt (seed burst) with totally different dHash
    const seedA = mkAsset({
      id: 'seed_a',
      dhash: '0f0f0f0f0f0f0f0f',
      contentHash: 'seed_1',
      metadata: {
        ...dupA.metadata,
        positivePrompt: '(masterpiece:1.2), silver-haired elf archer in misty cedar forest, moonlit',
      },
    });
    const seedB = mkAsset({
      id: 'seed_b',
      dhash: 'f0f0f0f0f0f0f0f0',
      contentHash: 'seed_2',
      metadata: {
        ...dupA.metadata,
        positivePrompt: 'best quality, silver-haired elf archer in misty cedar forest, moonlit',
      },
    });

    const pool = [dupA, dupB, bpKnight, bpOcean, chainA, chainB, chainC, seedA, seedB];
    const balanced = buildBurstGroups(pool, 'balanced');

    // Exact duplicate group comes first with 100% and 512000 reclaimableBytes
    const exactGrp = balanced.groups.find((g) => g.reason === 'exact_duplicate');
    expect(exactGrp).toBeDefined();
    expect(exactGrp!.assetIds.sort()).toEqual(['dup_a', 'dup_b']);
    expect(exactGrp!.similarityPct).toBe(100);
    expect(exactGrp!.reclaimableBytes).toBe(512000);

    // Distinct colors with identical dHash must NOT be falsely merged as visual_similar
    const redSameHash = mkAsset({
      id: 'red_same',
      dhash: '1234567890abcdef',
      colorSig: 'ff0000'.repeat(16),
      contentHash: 'hash_red',
    });
    const blueSameHash = mkAsset({
      id: 'blue_same',
      dhash: '1234567890abcdef',
      colorSig: '0000ff'.repeat(16),
      contentHash: 'hash_blue',
    });
    const colorCheck = buildBurstGroups([redSameHash, blueSameHash], 'balanced');
    expect(colorCheck.groups.length).toBe(0);

    // Boilerplate pair must NOT be grouped
    expect(balanced.assetToGroup.get('bp_knight')).toBeUndefined();
    expect(balanced.assetToGroup.get('bp_ocean')).toBeUndefined();

    // Anchor chaining prevented: chainC is NOT in chainA's group!
    const chainGrp = balanced.groups.find((g) => g.reason === 'visual_similar');
    expect(chainGrp).toBeDefined();
    expect(chainGrp!.assetIds).toContain('chain_a');
    expect(chainGrp!.assetIds).toContain('chain_b');
    expect(chainGrp!.assetIds).not.toContain('chain_c');

    // Seed burst matched after stripping different quality wrappers
    const seedGrp = balanced.groups.find((g) => g.reason === 'seed_burst');
    expect(seedGrp).toBeDefined();
    expect(seedGrp!.assetIds.sort()).toEqual(['seed_a', 'seed_b']);

    // Strict mode skips seed_burst and tightens dHash to <= 3 (excludes 5-bit chainA/chainB)
    const strict = buildBurstGroups(pool, 'strict');
    expect(strict.groups.some((g) => g.reason === 'exact_duplicate')).toBe(true);
    expect(strict.groups.some((g) => g.reason === 'seed_burst')).toBe(false);
    expect(strict.groups.some((g) => g.reason === 'visual_similar')).toBe(false);

    // findSimilarAssets ranks chainB closer to chainA than chainC
    const sim = findSimilarAssets(chainA, [chainA, chainB, chainC, bpOcean], 4);
    expect(sim.map((s) => s.asset.id)).toEqual(['chain_a', 'chain_b', 'chain_c', 'bp_ocean']);
    expect(sim[1].similarityPct).toBeGreaterThan(sim[2].similarityPct);
  });
});

describe('Ed25519 Offline License Key System', () => {
  it('validates properly signed Pro keys and rejects tampered or garbage keys', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const key = signLicenseKey(
      { id: 'GV-TEST01', plan: 'pro', licensee: 'Test Buyer', issuedAt: '2026-12-28' },
      privateKey,
    );

    const verified = verifyLicenseKey(key, publicKey);
    expect(verified.isPro).toBe(true);
    expect(verified.licensee).toBe('Test Buyer');
    expect(verified.licenseId).toBe('GV-TEST01');

    // Tamper trailing padding char AND middle signature char AND payload -> all must reject!
    const tamperedEnd = key.slice(0, -1) + (key.endsWith('A') ? 'B' : 'A');
    const midIdx = key.length - 12;
    const tamperedMid = key.slice(0, midIdx) + (key[midIdx] === 'X' ? 'Y' : 'X') + key.slice(midIdx + 1);
    const tamperedPayload = key.slice(0, 12) + (key[12] === 'X' ? 'Y' : 'X') + key.slice(13);
    expect(verifyLicenseKey(tamperedEnd, publicKey).isPro).toBe(false);
    expect(verifyLicenseKey(tamperedMid, publicKey).isPro).toBe(false);
    expect(verifyLicenseKey(tamperedPayload, publicKey).isPro).toBe(false);
    expect(verifyLicenseKey('GVPRO-fake.key', publicKey).isPro).toBe(false);
  });
});

describe('Polar.sh 2-Device Online License Engine', () => {
  const mockJsonResponse = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  it('activates a valid key, rejects limit reached, wrong benefit & unconfigured org, and supports deactivation', async () => {
    const okFetch = (async () =>
      mockJsonResponse({
        id: 'act_polar_123',
        license_key_id: 'lk_9001',
        label: 'GenVault-gv-1111',
        license_key: {
          id: 'lk_9001',
          benefit_id: 'ben_genvault_pro',
          status: 'granted',
          limit_activations: 2,
          activations: [{ id: 'act_polar_123' }],
          customer: { name: 'Alice Dev' },
        },
      })) as unknown as typeof fetch;

    const okRes = await activatePolarKey('GV-KEY-VALID', 'gv-1111', {
      fetchImpl: okFetch,
      organizationId: 'org_genvault_01',
      benefitId: 'ben_genvault_pro',
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.status.isPro).toBe(true);
    expect(okRes.status.provider).toBe('polar');
    expect(okRes.status.activationUsage).toBe(1);
    expect(okRes.status.activationLimit).toBe(2);
    expect(okRes.stored?.activationId).toBe('act_polar_123');

    // Empty orgId safely reports NOT_CONFIGURED without network call
    const uncfg = await activatePolarKey('GV-KEY-VALID', 'gv-1111', {
      fetchImpl: okFetch,
      organizationId: '',
    });
    expect(uncfg.ok).toBe(false);
    expect(uncfg.errorCode).toBe('NOT_CONFIGURED');

    // Limit reached (3rd PC trying leaked key)
    const limitFetch = (async () =>
      mockJsonResponse(
        { detail: 'License key activation limit already reached' },
        403,
      )) as unknown as typeof fetch;

    const limitRes = await activatePolarKey('GV-KEY-LEAKED', 'gv-3333', {
      fetchImpl: limitFetch,
      organizationId: 'org_genvault_01',
    });
    expect(limitRes.ok).toBe(false);
    expect(limitRes.errorCode).toBe('LIMIT_REACHED');

    // Wrong benefit rejected & auto-deactivated
    let deactivateCalled = false;
    const wrongProdFetch = (async (url: string) => {
      if (url.endsWith('/deactivate')) {
        deactivateCalled = true;
        return new Response(null, { status: 204 });
      }
      return mockJsonResponse({
        id: 'act_wrong',
        license_key: {
          id: 'lk_other',
          benefit_id: 'ben_other_product',
          status: 'granted',
          limit_activations: 2,
        },
      });
    }) as unknown as typeof fetch;

    const wrongRes = await activatePolarKey('GV-OTHER', 'gv-1111', {
      fetchImpl: wrongProdFetch,
      organizationId: 'org_genvault_01',
      benefitId: 'ben_genvault_pro',
    });
    expect(wrongRes.ok).toBe(false);
    expect(wrongRes.errorCode).toBe('WRONG_PRODUCT');
    expect(deactivateCalled).toBe(true);

    // Explicit deactivation frees device slot
    const deact = await deactivatePolarKey(
      'GV-KEY-VALID',
      'act_polar_123',
      'org_genvault_01',
      wrongProdFetch,
    );
    expect(deact.ok).toBe(true);
  });

  it('handles 24h cache, instant revocation (refund/BAN), and 14-day offline grace window', async () => {
    const baseTime = 1_700_000_000_000;
    const stored = {
      key: 'GV-KEY-VALID',
      activationId: 'act_polar_123',
      organizationId: 'org_genvault_01',
      licensee: 'Alice Dev',
      licenseId: 'POLAR-lk_9001',
      activationUsage: 1,
      activationLimit: 2,
      activatedAt: '2026-12-01',
      lastValidatedAt: baseTime,
    };

    // 1. Within 24h -> trusts cache with zero network calls
    let calls = 0;
    const neverFetch = (async () => {
      calls++;
      throw new Error('Should not be called');
    }) as unknown as typeof fetch;

    const fresh = await evaluateStoredPolarLicense(stored, {
      nowMs: baseTime + 2 * 3600 * 1000,
      fetchImpl: neverFetch,
    });
    expect(fresh.status.isPro).toBe(true);
    expect(fresh.status.offlineGrace).toBe(false);
    expect(calls).toBe(0);

    // 2. Older than 24h + Polar returns 404/revoked -> immediately revokes Pro!
    const revokeFetch = (async () =>
      mockJsonResponse({ detail: 'License key revoked' }, 404)) as unknown as typeof fetch;
    const revoked = await evaluateStoredPolarLicense(stored, {
      nowMs: baseTime + 30 * 3600 * 1000,
      fetchImpl: revokeFetch,
    });
    expect(revoked.status.isPro).toBe(false);
    expect(revoked.revoked).toBe(true);

    // 3. Offline at day 5 -> grants offline grace (isPro=true, offlineGrace=true)
    const offlineFetch = (async () => {
      throw new Error('ENOTFOUND');
    }) as unknown as typeof fetch;
    const graceOk = await evaluateStoredPolarLicense(stored, {
      nowMs: baseTime + 5 * 24 * 3600 * 1000,
      fetchImpl: offlineFetch,
    });
    expect(graceOk.status.isPro).toBe(true);
    expect(graceOk.status.offlineGrace).toBe(true);

    // 4. Offline past 14-day grace (day 16) -> reverts to Free!
    const graceExpired = await evaluateStoredPolarLicense(stored, {
      nowMs: baseTime + 16 * 24 * 3600 * 1000,
      fetchImpl: offlineFetch,
    });
    expect(graceExpired.status.isPro).toBe(false);
  });
});

describe('v1.4.0 2026 AI Parsers, EXIF GPS Audit, 7-Slice LSH Scale & Slim Cache', () => {
  it('parses ComfyUI GGUF, LoraLoaderModelOnly & WanVideoLoraSelect nodes', async () => {
    const graph = {
      '1': { class_type: 'UnetLoaderGGUF', inputs: { unet_name: 'flux1-dev-Q4_K_S.gguf' } },
      '2': { class_type: 'LoraLoaderModelOnly', inputs: { lora_name: 'styles/anime_flux.safetensors', strength_model: 0.75 } },
      '3': { class_type: 'WanVideoLoraSelect', inputs: { lora: 'wan21_camera_pan.safetensors', strength: 0.9 } },
      '4': { class_type: 'WanVideoTextEncode', inputs: { positive_prompt: 'neon city drone shot', negative_prompt: 'blurry' } },
      '5': { class_type: 'KSampler', inputs: { steps: 20, cfg: 3.5, sampler_name: 'euler', seed: 987654, positive: ['4', 0], negative: ['4', 0] } },
    };
    const meta = await parseAssetBuffer(Buffer.from(JSON.stringify(graph)), 'json');
    expect(meta.generator).toBe('comfyui');
    expect(meta.models).toContain('flux1-dev-Q4_K_S.gguf');
    expect(meta.loras.some((l) => l.name === 'anime_flux.safetensors' && l.modelStrength === 0.75)).toBe(true);
    expect(meta.loras.some((l) => l.name === 'wan21_camera_pan.safetensors' && l.modelStrength === 0.9)).toBe(true);
  });

  it('parses A1111 Civitai resources, Fooocus JSON, and InvokeAI metadata', async () => {
    // 1. A1111 with Civitai resources
    const a1111Params =
      'silver fox spirit, misty shrine\nNegative prompt: worst quality\nSteps: 28, Sampler: DPM++ 2M, CFG scale: 6, Seed: 42, Size: 832x1216, Civitai resources: [{"type":"checkpoint","modelName":"IllustriousXL","modelVersionName":"v2.0"},{"type":"lora","modelName":"ShrineGlow","weight":0.65}]';
    const basePng = await createGradientPng(64, 64, [20, 40, 80], [200, 120, 180]);
    const a1111Png = injectPngTextChunks(basePng, { parameters: a1111Params });
    const parsedA1111 = await parseAssetBuffer(a1111Png, 'png', { checkStealthPng: false });
    expect(parsedA1111.models).toContain('IllustriousXL (v2.0)');
    expect(parsedA1111.loras.some((l) => l.name === 'ShrineGlow' && l.modelStrength === 0.65)).toBe(true);

    // 2. Fooocus JSON parameters
    const fooocusJson = JSON.stringify({
      Prompt: 'cozy cyberpunk ramen stall',
      'Negative Prompt': 'lowres',
      'Base Model': 'juggernautXL_v8Rundiffusion.safetensors',
      'LoRA 1': ['ramen_detail.safetensors', 0.8],
      Sampler: 'dpmpp_2m_sde_gpu',
      Scheduler: 'karras',
      Steps: 30,
      'Guidance Scale': 4.0,
      Seed: 777123,
      Resolution: [1024, 1024],
    });
    const fooocusPng = injectPngTextChunks(basePng, { parameters: fooocusJson });
    const parsedFooocus = await parseAssetBuffer(fooocusPng, 'png', { checkStealthPng: false });
    expect(parsedFooocus.generator).toBe('fooocus');
    expect(parsedFooocus.models).toEqual(['juggernautXL_v8Rundiffusion.safetensors']);
    expect(parsedFooocus.loras[0]).toEqual({ name: 'ramen_detail.safetensors', modelStrength: 0.8 });

    // 3. InvokeAI metadata chunk
    const invokeJson = JSON.stringify({
      positive_prompt: 'solarpunk greenhouse interior',
      negative_prompt: 'dark',
      model: { name: 'sdxl_base_1.0' },
      loras: [{ lora: { name: 'botanical_style' }, weight: 0.6 }],
      steps: 24,
      cfg_scale: 7,
      scheduler: 'euler_a',
      seed: 112233,
      width: 1024,
      height: 1024,
    });
    const invokePng = injectPngTextChunks(basePng, { invokeai_metadata: invokeJson });
    const parsedInvoke = await parseAssetBuffer(invokePng, 'png', { checkStealthPng: false });
    expect(parsedInvoke.generator).toBe('invokeai');
    expect(parsedInvoke.models).toEqual(['sdxl_base_1.0']);
    expect(parsedInvoke.loras[0]).toEqual({ name: 'botanical_style', modelStrength: 0.6 });
  });

  it('detects EXIF GPS coordinates and DeviceModel and strips them losslessly', async () => {
    // Build a minimal TIFF/EXIF header with DeviceModel (0x0110) and GPSInfoIFD (0x8825)
    const modelStr = Buffer.from('iPhone 16 Pro\0', 'ascii');
    const exif = Buffer.alloc(160, 0);
    exif.write('Exif\0\0II', 0, 'ascii');
    exif.writeUInt16LE(42, 8); // TIFF magic
    exif.writeUInt32LE(8, 10); // IFD0 offset (relative to byte 6)
    // IFD0 at TIFF+8 = buf+14
    exif.writeUInt16LE(2, 14); // 2 entries
    // Entry 1: Model (0x0110), ASCII(2), count=14, ptr=38
    exif.writeUInt16LE(0x0110, 16);
    exif.writeUInt16LE(2, 18);
    exif.writeUInt32LE(modelStr.length, 20);
    exif.writeUInt32LE(38, 24);
    // Entry 2: GPSInfoIFDPointer (0x8825), LONG(4), count=1, value=56
    exif.writeUInt16LE(0x8825, 28);
    exif.writeUInt16LE(4, 30);
    exif.writeUInt32LE(1, 32);
    exif.writeUInt32LE(56, 36);
    // Next IFD = 0 at 40..43
    modelStr.copy(exif, 6 + 38);
    // GPS IFD at TIFF+56 = buf+62
    exif.writeUInt16LE(4, 62); // 4 entries
    // GPSLatitudeRef 'N'
    exif.writeUInt16LE(0x0001, 64); exif.writeUInt16LE(2, 66); exif.writeUInt32LE(2, 68); exif.write('N\0', 72, 'ascii');
    // GPSLatitude (3 rationals = 24 bytes at TIFF+106 = buf+112)
    exif.writeUInt16LE(0x0002, 76); exif.writeUInt16LE(5, 78); exif.writeUInt32LE(3, 80); exif.writeUInt32LE(106, 84);
    // GPSLongitudeRef 'E'
    exif.writeUInt16LE(0x0003, 88); exif.writeUInt16LE(2, 90); exif.writeUInt32LE(2, 92); exif.write('E\0', 96, 'ascii');
    // GPSLongitude (3 rationals = 24 bytes at TIFF+130 = buf+136)
    exif.writeUInt16LE(0x0004, 100); exif.writeUInt16LE(5, 102); exif.writeUInt32LE(3, 104); exif.writeUInt32LE(130, 108);
    // Lat = 35° 40' 52" N
    exif.writeUInt32LE(35, 112); exif.writeUInt32LE(1, 116);
    exif.writeUInt32LE(40, 120); exif.writeUInt32LE(1, 124);
    exif.writeUInt32LE(52, 128); exif.writeUInt32LE(1, 132);
    // Lon = 139° 46' 1" E
    exif.writeUInt32LE(139, 136); exif.writeUInt32LE(1, 140);
    exif.writeUInt32LE(46, 144); exif.writeUInt32LE(1, 148);
    exif.writeUInt32LE(1, 152); exif.writeUInt32LE(1, 156);

    // Embed into a valid JPEG via APP1
    const baseJpg = await createA1111Jpeg(64, 64, 'test prompt\nSteps: 1, Seed: 1');
    const app1Len = exif.length + 2;
    const app1 = Buffer.alloc(2 + 2 + exif.length);
    app1[0] = 0xff;
    app1[1] = 0xe1;
    app1.writeUInt16BE(app1Len, 2);
    exif.copy(app1, 4);
    const gpsJpg = Buffer.concat([baseJpg.subarray(0, 2), app1, baseJpg.subarray(2)]);

    const src = path.join(tmpDir, 'gps_test.jpg');
    await fs.writeFile(src, gpsJpg);
    const parsed = await parseAssetFile(src);
    expect(parsed.privacyFindings.some((f) => f.type === 'exif_gps' && f.match.includes('35.681'))).toBe(true);
    expect(parsed.privacyFindings.some((f) => f.type === 'device_info' && f.match.includes('iPhone 16 Pro'))).toBe(true);

    const outDir = path.join(tmpDir, 'gps_clean');
    const res = await sanitizeFileToDir(src, {
      outputDir: outDir,
      stripMetadata: true,
      stripStealth: false,
      sanitizeJsonPaths: false,
      customKeywords: [],
      preserveSubfolders: false,
    });
    expect(res.verifiedClean).toBe(true);
  });

  it('clusters 2,500 synthetic assets across subfolders quickly using 7-slice LSH with zero chaining', () => {
    const mkRandHex64 = (idx: number) => {
      const h = crypto.createHash('sha256').update(`img-${idx}`).digest('hex');
      return h.slice(0, 16);
    };
    const pool: AssetRecord[] = [];
    for (let i = 0; i < 2496; i++) {
      pool.push({
        id: `s_${i}`,
        filePath: `/vault/sub_${i % 10}/s_${i}.png`,
        fileName: `s_${i}.png`,
        dirPath: `/vault/sub_${i % 10}`,
        relativeDir: `sub_${i % 10}`,
        sizeBytes: 100000 + i,
        mtimeMs: 1_000_000 + i * 1000,
        format: 'png',
        dhash: mkRandHex64(i),
        contentHash: `ch_${i}`,
        rating: 0,
        picked: false,
        rejected: false,
        userTags: [],
        metadata: {
          generator: 'comfyui',
          format: 'png',
          width: 1024,
          height: 1024,
          positivePrompt: '',
          negativePrompt: '',
          models: [],
          loras: [],
          hasWorkflow: false,
          hasStealthMetadata: false,
          privacyFindings: [],
        },
      });
    }
    // Inject a 5-bit similar pair across DIFFERENT subfolders (sub_0 vs sub_9)
    const baseHash = '0123456789abcdef';
    const pairHash = (BigInt('0x' + baseHash) ^ 0x1fn).toString(16).padStart(16, '0');
    pool.push(
      { ...pool[0], id: 'lsh_a', filePath: '/vault/sub_0/lsh_a.png', dirPath: '/vault/sub_0', dhash: baseHash, contentHash: 'la', mtimeMs: 1 },
      { ...pool[1], id: 'lsh_b', filePath: '/vault/sub_9/lsh_b.png', dirPath: '/vault/sub_9', dhash: pairHash, contentHash: 'lb', mtimeMs: 9_999_999 },
    );

    const t0 = Date.now();
    const { groups } = buildBurstGroups(pool, 'balanced');
    const elapsedMs = Date.now() - t0;

    expect(elapsedMs).toBeLessThan(1000);
    const hit = groups.find((g) => g.assetIds.includes('lsh_a') && g.assetIds.includes('lsh_b'));
    expect(hit).toBeDefined();
    expect(hit!.reason).toBe('visual_similar');
  });

  it('stores slim cache without rawWorkflowJson, loads full metadata lazily, and handles smart rename collisions', async () => {
    const vDir = path.join(tmpDir, 'slim_vault');
    const cacheFile = path.join(tmpDir, 'slim_cache.json');
    await fs.mkdir(vDir, { recursive: true });
    const basePng = await createGradientPng(64, 64, [10, 120, 200], [200, 100, 20]);
    const p1 = path.join(vDir, 'shot_1.png');
    const p2 = path.join(vDir, 'shot_2.png');
    const rawBuf = injectPngTextChunks(basePng, {
      prompt: JSON.stringify(SAMPLE_COMFY_PROMPT_A),
      workflow: JSON.stringify({ nodes: [{ id: 1, type: 'SaveImage' }] }),
    });
    await fs.writeFile(p1, rawBuf);
    await fs.writeFile(p2, rawBuf);

    const idx = new VaultIndexer(cacheFile, path.join(tmpDir, 'slim_thumbs'));
    const { assets } = await idx.indexFolder(vDir, false, undefined, { generateThumbs: false, checkStealthPng: false });
    expect(assets[0].metadata.hasWorkflow).toBe(true);
    expect(assets[0].metadata.rawWorkflowJson).toBeUndefined();

    const cacheText = await fs.readFile(cacheFile, 'utf8');
    expect(cacheText).not.toContain('rawWorkflowJson');

    const full = await idx.getFullAssetMetadata(assets[0].id);
    expect(full?.rawWorkflowJson).toContain('SaveImage');

    // Smart rename collision check (same model & seed -> shot 2 gets _2)
    const outDir = path.join(tmpDir, 'smart_renamed');
    const r1 = await sanitizeFileToDir(p1, {
      outputDir: outDir,
      stripMetadata: true,
      stripStealth: false,
      sanitizeJsonPaths: false,
      customKeywords: [],
      preserveSubfolders: false,
      renamePattern: 'date_model_seed',
    });
    const r2 = await sanitizeFileToDir(p2, {
      outputDir: outDir,
      stripMetadata: true,
      stripStealth: false,
      sanitizeJsonPaths: false,
      customKeywords: [],
      preserveSubfolders: false,
      renamePattern: 'date_model_seed',
    });
    expect(path.basename(r1.outputPath)).toMatch(/^\d{8}_animagineXL_v40Opt_.*\.png$/);
    expect(path.basename(r2.outputPath)).toMatch(/_2\.png$/);
    expect(r1.verifiedClean).toBe(true);
    expect(r2.verifiedClean).toBe(true);
  });
});

describe('v1.5.0 Pricing Alignment, UTF-8 ZIP Writer (Windows Expand-Archive), Watch Boundary Guard & Custom Tags', () => {
  it('unifies central config pricing to $9 and version 1.5.0', () => {
    expect(GENVAULT_CONFIG.proPriceUsd).toBe(9);
    expect(GENVAULT_CONFIG.appVersion).toBe('1.5.0');
  });

  it('builds UTF-8 ZIP with 0x0800 flags on both local & central headers, sanitizes names, enforces 250MB guard, and extracts cleanly via Windows Expand-Archive', async () => {
    const used = new Set<string>();
    expect(sanitizeZipEntryName('/../../bad:name*?.png', used)).toBe('bad_name_.png');
    expect(sanitizeZipEntryName('Shot.PNG', used)).toBe('Shot.PNG');
    expect(sanitizeZipEntryName('shot.png', used)).toBe('shot_2.png'); // case-insensitive collision!
    expect(sanitizeZipEntryName('trailing.dots...', used)).toBe('trailing.dots');

    const payloadA = new TextEncoder().encode('Clean PNG bytes A 日本語');
    const payloadB = new TextEncoder().encode('Clean PNG bytes B collision');
    const payloadJson = new TextEncoder().encode('{"ok":true,"label":"安全"}');

    // Guard check (custom low limit)
    expect(() =>
      buildStoreZip([{ name: 'big.bin', data: new Uint8Array(64) }], 32),
    ).toThrow(/ZIP_LIMIT_EXCEEDED/);
    expect(MAX_ZIP_TOTAL_BYTES).toBe(250 * 1024 * 1024);

    const zip = buildStoreZip([
      { name: '星降る図書館_clean.png', data: payloadA },
      { name: '衝突テスト.PNG', data: payloadA },
      { name: '衝突テスト.png', data: payloadB },
      { name: '/unsafe/日本語データ.json', data: payloadJson },
    ]);

    expect(zip.entryNames).toEqual([
      '星降る図書館_clean.png',
      '衝突テスト.PNG',
      '衝突テスト_2.png',
      '日本語データ.json',
    ]);

    // Verify 0x0800 UTF-8 bit flag in BOTH Local File Header (PK\x03\x04) and Central Directory Header (PK\x01\x02)
    const dv = new DataView(zip.bytes.buffer, zip.bytes.byteOffset, zip.bytes.byteLength);
    expect(dv.getUint32(0, true)).toBe(0x04034b50);
    expect(dv.getUint16(6, true) & 0x0800).toBe(0x0800);

    // Locate first Central Directory Header signature (0x02014b50)
    let cdOffset = -1;
    for (let i = 0; i <= zip.bytes.length - 4; i++) {
      if (dv.getUint32(i, true) === 0x02014b50) {
        cdOffset = i;
        break;
      }
    }
    expect(cdOffset).toBeGreaterThan(0);
    expect(dv.getUint16(cdOffset + 8, true) & 0x0800).toBe(0x0800);

    // Real Windows PowerShell Expand-Archive round-trip verifying zero Japanese mojibake!
    if (process.platform === 'win32') {
      const zipDir = path.join(tmpDir, 'zip_expand_test');
      const extractDir = path.join(zipDir, 'out');
      await fs.mkdir(extractDir, { recursive: true });
      const zipPath = path.join(zipDir, 'genvault_test.zip');
      await fs.writeFile(zipPath, zip.bytes);

      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${extractDir}' -Force`,
        ],
        { stdio: 'pipe' },
      );

      const extractedFiles = await fs.readdir(extractDir);
      expect(extractedFiles).toContain('星降る図書館_clean.png');
      expect(extractedFiles).toContain('衝突テスト_2.png');
      expect(extractedFiles).toContain('日本語データ.json');

      const readBackA = await fs.readFile(path.join(extractDir, '星降る図書館_clean.png'));
      const readBackB = await fs.readFile(path.join(extractDir, '衝突テスト_2.png'));
      const readBackJson = await fs.readFile(path.join(extractDir, '日本語データ.json'));
      expect(Buffer.compare(readBackA, Buffer.from(payloadA))).toBe(0);
      expect(Buffer.compare(readBackB, Buffer.from(payloadB))).toBe(0);
      expect(Buffer.compare(readBackJson, Buffer.from(payloadJson))).toBe(0);
    }
  });

  it('enforces strict path.relative() boundaries in Watch & Auto-Clean (blocks nesting, allows sibling prefix, filters temp files)', async () => {
    const base = path.join(tmpDir, 'watch_boundary');
    const out = path.join(base, 'output');
    const outChild = path.join(out, 'clean');
    const outSibling = path.join(base, 'output_clean');
    const vaultRoot = path.join(base, 'my_vault');
    const insideVault = path.join(vaultRoot, 'exports');
    await fs.mkdir(outChild, { recursive: true });
    await fs.mkdir(outSibling, { recursive: true });
    await fs.mkdir(insideVault, { recursive: true });

    // Reject identical
    expect((await validateWatchFolders(out, out)).ok).toBe(false);
    // Reject source -> nested child output
    expect((await validateWatchFolders(out, outChild)).ok).toBe(false);
    // Reject nested source -> parent output
    expect((await validateWatchFolders(outChild, out)).ok).toBe(false);
    // ALLOW distinct sibling prefix (`output` vs `output_clean` — breaks naive startsWith!)
    const siblingRes = await validateWatchFolders(out, outSibling, vaultRoot);
    expect(siblingRes.ok).toBe(true);
    expect(siblingRes.warningVaultOverlap).toBe(false);

    // Warn when outputDir is inside currently open Vault folder
    const overlapRes = await validateWatchFolders(out, insideVault, vaultRoot);
    expect(overlapRes.ok).toBe(true);
    expect(overlapRes.warningVaultOverlap).toBe(true);

    // Extension & temp file filters
    expect(isSupportedWatchFile('C:\\drop\\art.png')).toBe(true);
    expect(isSupportedWatchFile('C:\\drop\\ART.JPG')).toBe(true);
    expect(isSupportedWatchFile('C:\\drop\\workflow.json')).toBe(true);
    expect(isSupportedWatchFile('C:\\drop\\download.crdownload')).toBe(false);
    expect(isSupportedWatchFile('C:\\drop\\saving.tmp')).toBe(false);
    expect(isSupportedWatchFile('C:\\drop\\saving.part')).toBe(false);
    expect(isSupportedWatchFile('C:\\drop\\.hidden.png')).toBe(false);
    expect(isSupportedWatchFile('C:\\drop\\readme.txt')).toBe(false);
  });

  it('persists custom userTags and indexes them in Vault search', async () => {
    const tagVault = path.join(tmpDir, 'tag_vault');
    await fs.mkdir(tagVault, { recursive: true });
    const imgPath = path.join(tagVault, 'tagged_sample.png');
    await fs.writeFile(imgPath, await createGradientPng(64, 64, [10, 20, 30], [80, 90, 100]));

    const idx = new VaultIndexer(
      path.join(tmpDir, 'tag-cache.json'),
      path.join(tmpDir, 'tag-thumbs'),
    );
    const { assets } = await idx.indexFolder(tagVault, false, undefined, {
      generateThumbs: false,
      checkStealthPng: false,
    });
    expect(assets.length).toBe(1);

    await idx.setAssetTriage(assets[0].id, { userTags: ['SNS投稿済', 'ClientA'] });
    const hits = idx.searchAssets({
      query: 'SNS投稿済',
      generator: 'all',
      format: 'all',
      model: '',
      lora: '',
      minRating: 0,
      onlyPicked: false,
      onlyPrivacyAlerts: false,
      onlyHasWorkflow: false,
      sortBy: 'mtime_desc',
      groupBursts: false,
    });
    expect(hits.length).toBe(1);
    expect(hits[0].userTags).toEqual(['SNS投稿済', 'ClientA']);
  });
});
