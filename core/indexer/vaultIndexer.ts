import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import type {
  AssetRecord,
  BurstGroup,
  BurstSensitivity,
  SearchFilter,
  VaultStats,
} from '../types.js';
import {
  buildBurstGroups,
  computeColorSignature,
  computeDHash,
  computeFileSha256,
  findSimilarAssets,
} from '../hash/dhash.js';
import type { StoredPolarLicense } from '../license/polarLicense.js';
import { detectFormat, parseAssetFile } from '../parsers/index.js';

export interface PersistedUserState {
  ratings: Record<string, number>;
  picked: Record<string, boolean>;
  rejected: Record<string, boolean>;
  tags: Record<string, string[]>;
  customKeywords: string[];
  licenseKey?: string;
  polarLicense?: StoredPolarLicense;
  language?: 'ja' | 'en';
  lastFolder?: string;
  lastOutputDir?: string;
  burstSensitivity?: BurstSensitivity;
}

interface CachedEntry {
  mtimeMs: number;
  sizeBytes: number;
  metadata: AssetRecord['metadata'];
  dhash?: string;
  contentHash?: string;
  colorSig?: string;
}

interface CacheFileSchema {
  version: number;
  entries: Record<string, CachedEntry>;
  userState: PersistedUserState;
}

const CACHE_VERSION = 4;

export function makeAssetId(filePath: string): string {
  return crypto
    .createHash('sha1')
    .update(path.resolve(filePath).toLowerCase())
    .digest('hex')
    .slice(0, 16);
}

async function collectFilesRecursive(rootDir: string): Promise<string[]> {
  const results: string[] = [];
  const stack = [rootDir];

  while (stack.length > 0) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === 'node_modules' || ent.name === '__pycache__' || ent.name === '.git') {
          continue;
        }
        stack.push(full);
      } else if (ent.isFile()) {
        if (detectFormat(full)) {
          results.push(full);
        }
      }
    }
  }
  return results;
}

export class VaultIndexer {
  private assets = new Map<string, AssetRecord>();
  private burstGroups: BurstGroup[] = [];
  private cacheEntries: Record<string, CachedEntry> = {};
  private userState: PersistedUserState = {
    ratings: {},
    picked: {},
    rejected: {},
    tags: {},
    customKeywords: [],
    language: 'ja',
    burstSensitivity: 'balanced',
  };
  private rootFolder = '';
  private totalDiscovered = 0;
  private truncatedByFreeLimit = false;

  constructor(
    private readonly cacheFilePath: string,
    private readonly thumbDirPath: string,
  ) {}

  async loadCache(): Promise<PersistedUserState> {
    try {
      const raw = await fs.readFile(this.cacheFilePath, 'utf8');
      const parsed = JSON.parse(raw) as CacheFileSchema;
      if (parsed.version === CACHE_VERSION && parsed.entries) {
        this.cacheEntries = parsed.entries;
      }
      if (parsed.userState) {
        this.userState = {
          ratings: parsed.userState.ratings ?? {},
          picked: parsed.userState.picked ?? {},
          rejected: parsed.userState.rejected ?? {},
          tags: parsed.userState.tags ?? {},
          customKeywords: parsed.userState.customKeywords ?? [],
          licenseKey: parsed.userState.licenseKey,
          polarLicense: parsed.userState.polarLicense,
          language: parsed.userState.language ?? 'ja',
          lastFolder: parsed.userState.lastFolder,
          lastOutputDir: parsed.userState.lastOutputDir,
          burstSensitivity: parsed.userState.burstSensitivity ?? 'balanced',
        };
      }
    } catch {
      // Fresh cache
    }
    return this.userState;
  }

  async saveCache(): Promise<void> {
    await fs.mkdir(path.dirname(this.cacheFilePath), { recursive: true });
    const data: CacheFileSchema = {
      version: CACHE_VERSION,
      entries: this.cacheEntries,
      userState: this.userState,
    };
    await fs.writeFile(this.cacheFilePath, JSON.stringify(data), 'utf8');
  }

  getUserState(): PersistedUserState {
    return this.userState;
  }

  async updateUserState(patch: Partial<PersistedUserState>): Promise<PersistedUserState> {
    this.userState = { ...this.userState, ...patch };
    await this.saveCache();
    return this.userState;
  }

  getRootFolder(): string {
    return this.rootFolder;
  }

  async indexFolder(
    rootDir: string,
    _isPro = true,
    onProgress?: (done: number, total: number) => void,
    options?: { generateThumbs?: boolean; checkStealthPng?: boolean },
  ): Promise<{ assets: AssetRecord[]; stats: VaultStats; burstGroups: BurstGroup[] }> {
    this.rootFolder = path.resolve(rootDir);
    this.assets.clear();
    const generateThumbs = options?.generateThumbs ?? true;
    const checkStealthPng = options?.checkStealthPng ?? true;

    if (generateThumbs) {
      await fs.mkdir(this.thumbDirPath, { recursive: true });
    }

    const allFiles = await collectFilesRecursive(this.rootFolder);
    this.totalDiscovered = allFiles.length;

    // Free Edition indexes unlimited files so heavy users can test 50,000+ file folders freely
    const filesToIndex = allFiles;
    this.truncatedByFreeLimit = false;

    const concurrency = 8;
    let cursor = 0;
    let completed = 0;

    const worker = async () => {
      while (cursor < filesToIndex.length) {
        const idx = cursor++;
        const filePath = filesToIndex[idx];
        await this.indexSingleFile(filePath, generateThumbs, checkStealthPng);
        completed++;
        if (onProgress && (completed % 15 === 0 || completed === filesToIndex.length)) {
          onProgress(completed, filesToIndex.length);
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, filesToIndex.length)) }, () => worker()));

    this.recomputeBurstGroups();
    this.userState.lastFolder = this.rootFolder;
    await this.saveCache();

    return {
      assets: this.getAllAssets(),
      stats: this.getStats(),
      burstGroups: this.burstGroups,
    };
  }

  async indexSingleFile(
    filePath: string,
    generateThumb = true,
    checkStealthPng = true,
  ): Promise<AssetRecord | null> {
    const format = detectFormat(filePath);
    if (!format) return null;

    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      return null;
    }

    const id = makeAssetId(filePath);
    const cacheKey = path.resolve(filePath).toLowerCase();
    const cached = this.cacheEntries[cacheKey];

    let metadata: AssetRecord['metadata'];
    let dhash: string | undefined;
    let contentHash: string | undefined;
    let colorSig: string | undefined;

    if (
      cached &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.sizeBytes === stat.size &&
      this.userState.customKeywords.length === 0
    ) {
      metadata = cached.metadata;
      dhash = cached.dhash;
      contentHash = cached.contentHash;
      colorSig = cached.colorSig;
    } else {
      try {
        metadata = await parseAssetFile(filePath, {
          customKeywords: this.userState.customKeywords,
          checkStealthPng,
        });
      } catch {
        return null;
      }

      if (format === 'png' || format === 'webp' || format === 'jpeg') {
        dhash = await computeDHash(filePath);
        colorSig = await computeColorSignature(filePath);
      }
      if (format !== 'json') {
        contentHash = await computeFileSha256(filePath);
      }

      this.cacheEntries[cacheKey] = {
        mtimeMs: stat.mtimeMs,
        sizeBytes: stat.size,
        metadata,
        dhash,
        contentHash,
        colorSig,
      };
    }

    // Backfill contentHash if an older partial cache entry lacked it
    if (!contentHash && format !== 'json') {
      contentHash = await computeFileSha256(filePath);
      if (this.cacheEntries[cacheKey]) {
        this.cacheEntries[cacheKey].contentHash = contentHash;
      }
    }
    if (!colorSig && (format === 'png' || format === 'webp' || format === 'jpeg')) {
      colorSig = await computeColorSignature(filePath);
      if (this.cacheEntries[cacheKey]) {
        this.cacheEntries[cacheKey].colorSig = colorSig;
      }
    }

    let thumbUrl: string | undefined;
    if (generateThumb && (format === 'png' || format === 'webp' || format === 'jpeg')) {
      const thumbPath = path.join(this.thumbDirPath, `${id}.webp`);
      try {
        await fs.access(thumbPath);
        thumbUrl = `gv-thumb://${id}.webp`;
      } catch {
        try {
          await sharp(filePath)
            .resize(360, 360, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 80 })
            .toFile(thumbPath);
          thumbUrl = `gv-thumb://${id}.webp`;
        } catch {
          thumbUrl = undefined;
        }
      }
    }

    const dirPath = path.dirname(filePath);
    const rel = this.rootFolder ? path.relative(this.rootFolder, dirPath) : '';

    const record: AssetRecord = {
      id,
      filePath,
      fileName: path.basename(filePath),
      dirPath,
      relativeDir: rel || '.',
      sizeBytes: stat.size,
      mtimeMs: stat.mtimeMs,
      format,
      metadata,
      dhash,
      contentHash,
      colorSig,
      rating: this.userState.ratings[id] ?? 0,
      picked: Boolean(this.userState.picked[id]),
      rejected: Boolean(this.userState.rejected[id]),
      userTags: this.userState.tags[id] ?? [],
      thumbUrl,
    };

    this.assets.set(id, record);
    return record;
  }

  removeAsset(filePath: string): string | null {
    const id = makeAssetId(filePath);
    if (!this.assets.has(id)) return null;
    this.assets.delete(id);
    delete this.cacheEntries[path.resolve(filePath).toLowerCase()];
    this.recomputeBurstGroups();
    return id;
  }

  async setAssetTriage(
    id: string,
    patch: { rating?: number; picked?: boolean; rejected?: boolean; userTags?: string[] },
  ): Promise<AssetRecord | null> {
    const rec = this.assets.get(id);
    if (!rec) return null;
    if (patch.rating !== undefined) {
      rec.rating = Math.max(0, Math.min(5, patch.rating));
      this.userState.ratings[id] = rec.rating;
    }
    if (patch.picked !== undefined) {
      rec.picked = patch.picked;
      this.userState.picked[id] = rec.picked;
    }
    if (patch.rejected !== undefined) {
      rec.rejected = patch.rejected;
      this.userState.rejected[id] = rec.rejected;
    }
    if (patch.userTags !== undefined) {
      rec.userTags = patch.userTags;
      this.userState.tags[id] = rec.userTags;
    }
    await this.saveCache();
    return rec;
  }

  recomputeBurstGroups(sensitivity?: BurstSensitivity): BurstGroup[] {
    const sens = sensitivity ?? this.userState.burstSensitivity ?? 'balanced';
    const all = Array.from(this.assets.values());
    const { groups, assetToGroup } = buildBurstGroups(all, sens);
    for (const a of all) {
      a.burstGroupId = assetToGroup.get(a.id);
    }
    this.burstGroups = groups;
    return groups;
  }

  getAllAssets(): AssetRecord[] {
    return Array.from(this.assets.values());
  }

  getAssetById(id: string): AssetRecord | undefined {
    return this.assets.get(id);
  }

  getBurstGroups(): BurstGroup[] {
    return this.burstGroups;
  }

  searchAssets(filter: SearchFilter): AssetRecord[] {
    const q = filter.query.trim().toLowerCase();
    const tokens = q ? q.match(/"[^"]+"|\S+/g) ?? [] : [];

    const includeTerms: string[] = [];
    const excludeTerms: string[] = [];
    let seedFilter = '';

    for (const raw of tokens) {
      if (raw.startsWith('-') && raw.length > 1) {
        excludeTerms.push(raw.slice(1).replace(/^"|"$/g, ''));
      } else if (raw.startsWith('seed:')) {
        seedFilter = raw.slice(5);
      } else {
        includeTerms.push(raw.replace(/^"|"$/g, ''));
      }
    }

    let list = Array.from(this.assets.values()).filter((a) => {
      if (filter.generator !== 'all' && a.metadata.generator !== filter.generator) return false;
      if (filter.format !== 'all' && a.format !== filter.format) return false;
      if (filter.minRating > 0 && a.rating < filter.minRating) return false;
      if (filter.onlyPicked && !a.picked) return false;
      if (filter.onlyPrivacyAlerts && a.metadata.privacyFindings.length === 0) return false;
      if (filter.onlyHasWorkflow && !a.metadata.hasWorkflow) return false;

      if (filter.model && !a.metadata.models.some((m) => m.toLowerCase() === filter.model.toLowerCase())) {
        return false;
      }
      if (filter.lora && !a.metadata.loras.some((l) => l.name.toLowerCase() === filter.lora.toLowerCase())) {
        return false;
      }
      if (seedFilter && !(a.metadata.seed ?? '').includes(seedFilter)) {
        return false;
      }

      if (includeTerms.length > 0 || excludeTerms.length > 0) {
        const haystack = [
          a.fileName,
          a.relativeDir,
          a.metadata.positivePrompt,
          a.metadata.negativePrompt,
          a.metadata.models.join(' '),
          a.metadata.loras.map((l) => l.name).join(' '),
          a.metadata.sampler ?? '',
          a.metadata.seed ?? '',
          a.userTags.join(' '),
        ]
          .join('\n')
          .toLowerCase();

        for (const inc of includeTerms) {
          if (!haystack.includes(inc)) return false;
        }
        for (const exc of excludeTerms) {
          if (haystack.includes(exc)) return false;
        }
      }

      return true;
    });

    list.sort((a, b) => {
      switch (filter.sortBy) {
        case 'mtime_asc':
          return a.mtimeMs - b.mtimeMs;
        case 'name_asc':
          return a.fileName.localeCompare(b.fileName);
        case 'rating_desc':
          return b.rating - a.rating || b.mtimeMs - a.mtimeMs;
        case 'size_desc':
          return b.sizeBytes - a.sizeBytes;
        case 'mtime_desc':
        default:
          return b.mtimeMs - a.mtimeMs;
      }
    });

    if (filter.similarToAssetId) {
      const target = this.assets.get(filter.similarToAssetId);
      if (target?.dhash) {
        const ranked = findSimilarAssets(target, list, list.length);
        return ranked.map(({ asset, similarityPct }) => ({
          ...asset,
          similarityPct,
        }));
      }
    }

    if (filter.groupBursts) {
      const seenGroups = new Set<string>();
      const repMap = new Map(this.burstGroups.map((g) => [g.id, g.representativeId]));
      list = list.filter((a) => {
        if (!a.burstGroupId) return true;
        if (seenGroups.has(a.burstGroupId)) return false;
        const rep = repMap.get(a.burstGroupId);
        // Prefer representative if present in filtered list
        if (rep && rep !== a.id && list.some((x) => x.id === rep)) {
          return false;
        }
        seenGroups.add(a.burstGroupId);
        return true;
      });
    }

    return list;
  }

  getStats(): VaultStats {
    const all = Array.from(this.assets.values());
    const generators: Record<string, number> = {};
    const modelCounts = new Map<string, number>();
    const loraCounts = new Map<string, number>();
    let privacyAlertCount = 0;
    let stealthCount = 0;
    let totalBytes = 0;

    for (const a of all) {
      totalBytes += a.sizeBytes;
      generators[a.metadata.generator] = (generators[a.metadata.generator] ?? 0) + 1;
      if (a.metadata.privacyFindings.length > 0) privacyAlertCount++;
      if (a.metadata.hasStealthMetadata) stealthCount++;
      for (const m of a.metadata.models) {
        modelCounts.set(m, (modelCounts.get(m) ?? 0) + 1);
      }
      for (const l of a.metadata.loras) {
        loraCounts.set(l.name, (loraCounts.get(l.name) ?? 0) + 1);
      }
    }

    const reclaimableBytes = this.burstGroups.reduce((sum, g) => sum + g.reclaimableBytes, 0);

    return {
      totalFiles: this.totalDiscovered,
      indexedFiles: all.length,
      truncatedByFreeLimit: this.truncatedByFreeLimit,
      privacyAlertCount,
      stealthCount,
      totalBytes,
      burstGroupCount: this.burstGroups.length,
      reclaimableBytes,
      generators,
      models: Array.from(modelCounts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count),
      loras: Array.from(loraCounts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count),
    };
  }
}
