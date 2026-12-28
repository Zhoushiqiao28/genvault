import { contextBridge, ipcRenderer } from 'electron';
import type {
  AssetDiffReport,
  AssetRecord,
  BurstGroup,
  BurstSensitivity,
  LicenseStatus,
  SanitizeOptions,
  SanitizeResult,
  SearchFilter,
  VaultStats,
} from '../core/types.js';

export interface GenVaultApi {
  init: () => Promise<{
    version: string;
    license: LicenseStatus;
    language: 'ja' | 'en';
    customKeywords: string[];
    lastFolder: string;
    lastOutputDir: string;
    burstSensitivity: BurstSensitivity;
    checkoutUrl: string;
  }>;
  pickFolder: () => Promise<string | null>;
  openFolder: (folderPath: string) => Promise<{
    folderPath: string;
    assets: AssetRecord[];
    stats: VaultStats;
    burstGroups: BurstGroup[];
    license: LicenseStatus;
  }>;
  openDemoFolder: () => Promise<{
    folderPath: string;
    assets: AssetRecord[];
    stats: VaultStats;
    burstGroups: BurstGroup[];
    license: LicenseStatus;
  }>;
  search: (filter: SearchFilter) => Promise<AssetRecord[]>;
  triage: (
    id: string,
    patch: { rating?: number; picked?: boolean; rejected?: boolean; userTags?: string[] },
  ) => Promise<{ asset: AssetRecord | null; stats: VaultStats }>;
  trashAssets: (ids: string[]) => Promise<{
    trashed: string[];
    failed: Array<{ id: string; error: string }>;
    stats: VaultStats;
    burstGroups: BurstGroup[];
  }>;
  compare: (idA: string, idB: string) => Promise<AssetDiffReport | null>;
  sanitize: (
    ids: string[],
    options: Omit<SanitizeOptions, 'baseDir'>,
  ) => Promise<SanitizeResult[]>;
  revealInExplorer: (filePath: string) => Promise<void>;
  openPath: (dirPath: string) => Promise<string>;
  copyCleanImage: (id: string) => Promise<{
    ok: boolean;
    stealthRemoved?: boolean;
    strippedChunks?: string[];
    error?: string;
  }>;
  setBurstSensitivity: (sensitivity: BurstSensitivity) => Promise<{
    assets: AssetRecord[];
    stats: VaultStats;
    burstGroups: BurstGroup[];
  }>;
  autoCleanAllGroups: () => Promise<{
    trashed: string[];
    failed: Array<{ id: string; error: string }>;
    reclaimedBytes: number;
    stats: VaultStats;
    burstGroups: BurstGroup[];
  }>;
  openExternal: (url: string) => Promise<void>;
  startDrag: (id: string) => void;
  setLanguage: (lang: 'ja' | 'en') => Promise<'ja' | 'en'>;
  setCustomKeywords: (keywords: string[]) => Promise<{
    keywords: string[];
    assets?: AssetRecord[];
    stats?: VaultStats;
    burstGroups?: BurstGroup[];
  }>;
  activateLicense: (key: string) => Promise<{
    ok: boolean;
    status: LicenseStatus;
    errorCode?: string;
    errorMessage?: string;
  }>;
  deactivateLicense: () => Promise<LicenseStatus>;
  onProgress: (cb: (p: { done: number; total: number }) => void) => () => void;
  onVaultUpdated: (
    cb: (evt: {
      type: 'add' | 'remove';
      asset?: AssetRecord;
      id?: string;
      stats: VaultStats;
      burstGroups: BurstGroup[];
    }) => void,
  ) => () => void;
}

const api: GenVaultApi = {
  init: () => ipcRenderer.invoke('app:init'),
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  openFolder: (folderPath) => ipcRenderer.invoke('vault:openFolder', folderPath),
  openDemoFolder: () => ipcRenderer.invoke('vault:openDemoFolder'),
  search: (filter) => ipcRenderer.invoke('vault:search', filter),
  triage: (id, patch) => ipcRenderer.invoke('vault:triage', id, patch),
  trashAssets: (ids) => ipcRenderer.invoke('vault:trashAssets', ids),
  compare: (idA, idB) => ipcRenderer.invoke('vault:compare', idA, idB),
  sanitize: (ids, options) => ipcRenderer.invoke('vault:sanitize', ids, options),
  revealInExplorer: (filePath) => ipcRenderer.invoke('vault:revealInExplorer', filePath),
  openPath: (dirPath) => ipcRenderer.invoke('vault:openPath', dirPath),
  copyCleanImage: (id) => ipcRenderer.invoke('vault:copyCleanImage', id),
  setBurstSensitivity: (sensitivity) => ipcRenderer.invoke('vault:setBurstSensitivity', sensitivity),
  autoCleanAllGroups: () => ipcRenderer.invoke('vault:autoCleanAllGroups'),
  openExternal: (url) => ipcRenderer.invoke('vault:openExternal', url),
  startDrag: (id) => ipcRenderer.send('vault:startDrag', id),
  setLanguage: (lang) => ipcRenderer.invoke('settings:setLanguage', lang),
  setCustomKeywords: (keywords) => ipcRenderer.invoke('settings:setCustomKeywords', keywords),
  activateLicense: (key) => ipcRenderer.invoke('license:activate', key),
  deactivateLicense: () => ipcRenderer.invoke('license:deactivate'),
  onProgress: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, data: { done: number; total: number }) => cb(data);
    ipcRenderer.on('vault:progress', handler);
    return () => ipcRenderer.removeListener('vault:progress', handler);
  },
  onVaultUpdated: (cb) => {
    const handler = (_e: Electron.IpcRendererEvent, data: any) => cb(data);
    ipcRenderer.on('vault:updated', handler);
    return () => ipcRenderer.removeListener('vault:updated', handler);
  },
};

contextBridge.exposeInMainWorld('genvault', api);
