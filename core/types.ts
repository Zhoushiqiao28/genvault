export type SourceGenerator =
  | 'comfyui'
  | 'a1111'
  | 'forge'
  | 'novelai'
  | 'swarmui'
  | 'fooocus'
  | 'invokeai'
  | 'midjourney'
  | 'unknown';

export type MediaFormat = 'png' | 'webp' | 'jpeg' | 'mp4' | 'webm' | 'json';

export interface LoraEntry {
  name: string;
  modelStrength?: number;
  clipStrength?: number;
}

export type PrivacyFindingType =
  | 'windows_path'
  | 'unix_path'
  | 'api_key'
  | 'local_ip'
  | 'email'
  | 'stealth_metadata'
  | 'exif_gps'
  | 'device_info'
  | 'custom_keyword';

export interface PrivacyFinding {
  type: PrivacyFindingType;
  match: string;
  field: string;
  severity: 'high' | 'medium';
}

export interface ComfyNodeSummary {
  id: string;
  classType: string;
  title?: string;
  inputs: Record<string, unknown>;
}

export interface ParsedMetadata {
  generator: SourceGenerator;
  format: MediaFormat;
  width: number;
  height: number;
  positivePrompt: string;
  negativePrompt: string;
  models: string[];
  loras: LoraEntry[];
  sampler?: string;
  scheduler?: string;
  steps?: number;
  cfgScale?: number;
  seed?: string;
  denoise?: number;
  vae?: string;
  hasWorkflow: boolean;
  hasStealthMetadata: boolean;
  stealthMode?: 'alpha' | 'rgb';
  rawWorkflowJson?: string;
  rawPromptJson?: string;
  rawParameters?: string;
  rawChunks?: string[];
  comfyNodes?: ComfyNodeSummary[];
  privacyFindings: PrivacyFinding[];
}

export type BurstReason = 'exact_duplicate' | 'visual_similar' | 'seed_burst';
export type BurstSensitivity = 'strict' | 'balanced' | 'broad';
export type GridViewMode = 'stacked' | 'groups' | 'flat';

export interface AssetRecord {
  id: string;
  filePath: string;
  fileName: string;
  dirPath: string;
  relativeDir: string;
  sizeBytes: number;
  mtimeMs: number;
  format: MediaFormat;
  metadata: ParsedMetadata;
  dhash?: string;
  contentHash?: string;
  colorSig?: string;
  similarityPct?: number;
  rating: number;
  picked: boolean;
  rejected: boolean;
  userTags: string[];
  burstGroupId?: string;
  thumbUrl?: string;
}

export interface BurstGroup {
  id: string;
  groupNumber: number;
  reason: BurstReason;
  similarityPct: number;
  reclaimableBytes: number;
  assetIds: string[];
  representativeId: string;
  count: number;
  promptPreview: string;
}

export interface LicenseStatus {
  isPro: boolean;
  plan: 'free' | 'pro';
  provider?: 'polar' | 'offline_ed25519';
  licensee?: string;
  issuedAt?: string;
  licenseId?: string;
  instanceId?: string;
  activationUsage?: number;
  activationLimit?: number;
  lastValidatedAt?: number;
  offlineGrace?: boolean;
  /** 0 means unlimited in-place library indexing */
  maxFreeFiles: number;
}

export interface SanitizeOptions {
  outputDir: string;
  stripMetadata: boolean;
  stripStealth: boolean;
  sanitizeJsonPaths: boolean;
  customKeywords: string[];
  preserveSubfolders: boolean;
  baseDir?: string;
  filenameSuffix?: string;
  renamePattern?: 'suffix' | 'date_model_seed' | 'generator_seed';
}

export interface SanitizeResult {
  sourcePath: string;
  outputPath: string;
  format: MediaFormat;
  bytesBefore: number;
  bytesAfter: number;
  strippedChunks: string[];
  stealthRemoved: boolean;
  redactedFindings: PrivacyFinding[];
  verifiedClean: boolean;
  error?: string;
}

export interface AutoCleanWatchConfig {
  enabled: boolean;
  sourceDir: string;
  outputDir: string;
  renamePattern: 'suffix' | 'date_model_seed' | 'generator_seed';
  filenameSuffix: string;
  stripStealth: boolean;
  sanitizeJsonPaths: boolean;
}

export interface AutoCleanWatchEvent {
  timestamp: number;
  kind: 'cleaned' | 'error' | 'stopped';
  sourceFile: string;
  outputPath?: string;
  bytesBefore?: number;
  bytesAfter?: number;
  verifiedClean?: boolean;
  message?: string;
}

export interface PromptDiffToken {
  token: string;
  status: 'unchanged' | 'added' | 'removed' | 'weight_changed';
  weightA?: string;
  weightB?: string;
}

export interface ParamDiffRow {
  field: string;
  labelKey: string;
  valueA: string;
  valueB: string;
  changed: boolean;
}

export interface ComfyNodeDiff {
  nodeKey: string;
  classType: string;
  status: 'added' | 'removed' | 'modified';
  changes: Array<{ param: string; valueA: string; valueB: string }>;
}

export interface AssetDiffReport {
  positiveTokens: PromptDiffToken[];
  negativeTokens: PromptDiffToken[];
  paramRows: ParamDiffRow[];
  loraDiffs: Array<{
    name: string;
    status: 'unchanged' | 'added' | 'removed' | 'modified';
    strengthA?: string;
    strengthB?: string;
  }>;
  comfyNodeDiffs: ComfyNodeDiff[];
  totalDifferences: number;
}

export interface SearchFilter {
  query: string;
  generator: SourceGenerator | 'all';
  format: MediaFormat | 'all';
  model: string;
  lora: string;
  minRating: number;
  onlyPicked: boolean;
  onlyPrivacyAlerts: boolean;
  onlyHasWorkflow: boolean;
  sortBy: 'mtime_desc' | 'mtime_asc' | 'name_asc' | 'rating_desc' | 'size_desc';
  groupBursts: boolean;
  similarToAssetId?: string;
}

export interface VaultStats {
  totalFiles: number;
  indexedFiles: number;
  truncatedByFreeLimit: boolean;
  privacyAlertCount: number;
  stealthCount: number;
  totalBytes: number;
  burstGroupCount: number;
  reclaimableBytes: number;
  generators: Record<string, number>;
  models: Array<{ name: string; count: number }>;
  loras: Array<{ name: string; count: number }>;
}
