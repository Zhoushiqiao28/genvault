import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  CopyCheck,
  Crown,
  FileSpreadsheet,
  FolderOpen,
  GitCompareArrows,
  Globe,
  Grid2x2,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
  Workflow,
} from 'lucide-react';
import type {
  AssetDiffReport,
  AssetRecord,
  BurstGroup,
  BurstSensitivity,
  GridViewMode,
  LicenseStatus,
  MediaFormat,
  SearchFilter,
  SourceGenerator,
  VaultStats,
} from '../core/types.js';
import { AssetGrid } from './components/AssetGrid.js';
import { CompareStudio } from './components/CompareStudio.js';
import {
  ContextMenu,
  ToastHost,
  type ContextMenuState,
  type ToastMessage,
} from './components/ContextMenu.js';
import { formatBytesCompact } from './components/DuplicatesView.js';
import { InspectorPanel } from './components/InspectorPanel.js';
import { LicenseModal } from './components/LicenseModal.js';
import { QuickLightbox } from './components/QuickLightbox.js';
import { SanitizerWorkbench } from './components/SanitizerWorkbench.js';
import { createTranslator, type Lang } from './i18n.js';

type ActiveTab = 'grid' | 'compare' | 'sanitizer';

const DEFAULT_FILTER: SearchFilter = {
  query: '',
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
};

export const App: React.FC = () => {
  const [lang, setLang] = useState<Lang>('ja');
  const [version, setVersion] = useState('1.5.0');
  const [license, setLicense] = useState<LicenseStatus>({
    isPro: false,
    plan: 'free',
    maxFreeFiles: 0,
  });
  const [licenseOpen, setLicenseOpen] = useState(false);
  const [licenseReason, setLicenseReason] = useState<string | undefined>(undefined);
  const openLicenseModal = useCallback((reason?: string) => {
    setLicenseReason(reason);
    setLicenseOpen(true);
  }, []);
  const [checkoutUrl, setCheckoutUrl] = useState('https://buy.polar.sh/polar_cl_DnVMAWz8ROfLPAbjn1X9dbu3NHB9JJoQ8PLLt3KbyOs');
  const [customKeywords, setCustomKeywords] = useState<string[]>([]);
  const [lastOutputDir, setLastOutputDir] = useState('');
  const [recentFolders, setRecentFolders] = useState<string[]>([]);
  const [recentsOpen, setRecentsOpen] = useState(false);
  const [dragOverlay, setDragOverlay] = useState(false);

  const [folderPath, setFolderPath] = useState('');
  const [allAssets, setAllAssets] = useState<AssetRecord[]>([]);
  const [visibleAssets, setVisibleAssets] = useState<AssetRecord[]>([]);
  const [stats, setStats] = useState<VaultStats | null>(null);
  const [burstGroups, setBurstGroups] = useState<BurstGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('grid');
  const [viewMode, setViewMode] = useState<GridViewMode>('stacked');
  const [aspectMode, setAspectMode] = useState<'cover' | 'contain'>('cover');
  const [cardSize, setCardSize] = useState(200);
  const [sensitivity, setSensitivity] = useState<BurstSensitivity>('balanced');

  const [filter, setFilter] = useState<SearchFilter>(DEFAULT_FILTER);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);

  const [compareIdA, setCompareIdA] = useState<string | undefined>(undefined);
  const [compareIdB, setCompareIdB] = useState<string | undefined>(undefined);
  const [diffReport, setDiffReport] = useState<AssetDiffReport | null>(null);

  const [lightboxId, setLightboxId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastSeq = useRef(1);

  const t = useMemo(() => createTranslator(lang), [lang]);
  const allAssetsMap = useMemo(() => new Map(allAssets.map((a) => [a.id, a])), [allAssets]);
  const activeAsset = activeId ? allAssetsMap.get(activeId) ?? null : null;
  const lightboxAsset = lightboxId ? allAssetsMap.get(lightboxId) ?? null : null;
  const similarToAsset = filter.similarToAssetId
    ? allAssetsMap.get(filter.similarToAssetId) ?? null
    : null;

  const pushToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = toastSeq.current++;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3200);
  }, []);

  // Keep filter.groupBursts synced with viewMode & similar search
  useEffect(() => {
    const shouldGroup = viewMode === 'stacked' && !filter.similarToAssetId;
    setFilter((f) => (f.groupBursts === shouldGroup ? f : { ...f, groupBursts: shouldGroup }));
  }, [viewMode, filter.similarToAssetId]);

  // Initialize from Electron Main
  useEffect(() => {
    const api = window.genvault;
    if (!api) return;

    api.init().then((info) => {
      setVersion(info.version);
      setLicense(info.license);
      setLang(info.language);
      setCustomKeywords(info.customKeywords);
      setLastOutputDir(info.lastOutputDir || '');
      setRecentFolders(info.recentFolders || []);
      setSensitivity(info.burstSensitivity || 'balanced');
      if (info.checkoutUrl) setCheckoutUrl(info.checkoutUrl);
      if (info.lastFolder) {
        loadFolder(info.lastFolder);
      }
    });

    const offProgress = api.onProgress((p) => setProgress(p));
    const offUpdated = api.onVaultUpdated((evt) => {
      setStats(evt.stats);
      setBurstGroups(evt.burstGroups);
      setAllAssets((prev) => {
        if (evt.type === 'add' && evt.asset) {
          return [evt.asset, ...prev.filter((a) => a.id !== evt.asset!.id)];
        }
        if (evt.type === 'remove' && evt.id) {
          return prev.filter((a) => a.id !== evt.id);
        }
        return prev;
      });
    });

    return () => {
      offProgress();
      offUpdated();
    };
  }, []);

  const loadFolder = async (dir: string) => {
    const api = window.genvault;
    if (!api) return;
    setLoading(true);
    setProgress(null);
    try {
      const res = await api.openFolder(dir);
      setFolderPath(res.folderPath);
      setAllAssets(res.assets);
      setStats(res.stats);
      setBurstGroups(res.burstGroups);
      setLicense(res.license);
      if (res.recentFolders) setRecentFolders(res.recentFolders);
      setSelectedIds([]);
      setActiveId(res.assets[0]?.id ?? null);
    } finally {
      setLoading(false);
      setProgress(null);
    }
  };

  const handlePickAndOpenFolder = async () => {
    const dir = await window.genvault?.pickFolder();
    if (dir) await loadFolder(dir);
  };

  const handleOpenDemo = async () => {
    const api = window.genvault;
    if (!api) return;
    setLoading(true);
    try {
      const res = await api.openDemoFolder();
      setFolderPath(res.folderPath);
      setAllAssets(res.assets);
      setStats(res.stats);
      setBurstGroups(res.burstGroups);
      setLicense(res.license);
      if (res.recentFolders) setRecentFolders(res.recentFolders);
      setSelectedIds([]);
      setActiveId(res.assets[0]?.id ?? null);
    } finally {
      setLoading(false);
    }
  };

  // Run faceted search whenever filter or allAssets changes
  useEffect(() => {
    const api = window.genvault;
    if (!api || !folderPath) {
      setVisibleAssets(allAssets);
      return;
    }
    let cancelled = false;
    api.search(filter).then((res) => {
      if (!cancelled) setVisibleAssets(res);
    });
    return () => {
      cancelled = true;
    };
  }, [filter, allAssets, folderPath]);

  // Run A/B diff whenever compareIdA/B change
  useEffect(() => {
    if (!compareIdA || !compareIdB || !window.genvault) {
      setDiffReport(null);
      return;
    }
    window.genvault.compare(compareIdA, compareIdB).then((rep) => setDiffReport(rep));
  }, [compareIdA, compareIdB]);

  const handleRate = useCallback(async (id: string, rating: number) => {
    const res = await window.genvault?.triage(id, { rating });
    if (res?.asset) {
      setAllAssets((prev) => prev.map((a) => (a.id === id ? res.asset! : a)));
      setStats(res.stats);
    }
  }, []);

  const handleUpdateTags = useCallback(async (id: string, userTags: string[]) => {
    const res = await window.genvault?.triage(id, { userTags });
    if (res?.asset) {
      setAllAssets((prev) => prev.map((a) => (a.id === id ? res.asset! : a)));
      setStats(res.stats);
    }
  }, []);

  const allExistingTags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const a of allAssets) {
      for (const tg of a.userTags) {
        const key = tg.toLowerCase();
        const cur = counts.get(key);
        if (cur) cur.count++;
        else counts.set(key, { label: tg, count: 1 });
      }
    }
    return Array.from(counts.values())
      .sort((x, y) => y.count - x.count || x.label.localeCompare(y.label))
      .map((x) => x.label);
  }, [allAssets]);

  const handleTogglePick = useCallback(
    async (id: string) => {
      const cur = allAssetsMap.get(id);
      if (!cur) return;
      const res = await window.genvault?.triage(id, { picked: !cur.picked });
      if (res?.asset) {
        setAllAssets((prev) => prev.map((a) => (a.id === id ? res.asset! : a)));
        setStats(res.stats);
      }
    },
    [allAssetsMap],
  );

  const handleTrashIds = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      if (ids.length >= 10) {
        const ok = window.confirm(t('confirm.trashMany', { n: ids.length }));
        if (!ok) return;
      }
      const res = await window.genvault?.trashAssets(ids);
      if (!res) return;
      const removed = new Set(res.trashed);
      setAllAssets((prev) => prev.filter((a) => !removed.has(a.id)));
      setSelectedIds((prev) => prev.filter((id) => !removed.has(id)));
      setActiveId((cur) => (cur && removed.has(cur) ? null : cur));
      setStats(res.stats);
      setBurstGroups(res.burstGroups);
      if (res.trashed.length > 0) {
        pushToast('success', t('toast.trashedCount', { n: res.trashed.length }));
      }
    },
    [t, pushToast],
  );

  const handleCopyCleanImage = useCallback(
    async (id: string) => {
      const res = await window.genvault?.copyCleanImage(id);
      if (res?.ok) {
        pushToast('success', t('toast.cleanCopied'));
      } else {
        pushToast('error', t('toast.cleanCopyFailed', { err: res?.error || 'unknown' }));
      }
    },
    [t, pushToast],
  );

  const handleCopyText = useCallback(
    async (label: string, text: string) => {
      await navigator.clipboard.writeText(text);
      pushToast('info', t('toast.copiedText', { label }));
    },
    [t, pushToast],
  );

  const handleCopyWorkflow = useCallback(
    async (id: string) => {
      const raw = (await window.genvault?.getRawWorkflow(id)) ?? '';
      if (!raw) return;
      await navigator.clipboard.writeText(raw);
      pushToast('info', t('toast.copiedText', { label: 'Workflow JSON' }));
    },
    [t, pushToast],
  );

  const handleExportCatalog = useCallback(
    async (fmt: 'csv' | 'json') => {
      const targets = selectedIds.length > 0 ? selectedIds : visibleAssets.map((a) => a.id);
      if (!license.isPro) {
        openLicenseModal(t('license.contextExport', { n: targets.length }));
        return;
      }
      if (targets.length === 0) return;
      const res = await window.genvault?.exportCatalog(targets, fmt);
      if (res?.ok && res.count !== undefined) {
        pushToast('success', t('toast.exportedCatalog', { n: res.count, fmt: fmt.toUpperCase() }));
      }
    },
    [license.isPro, selectedIds, visibleAssets, openLicenseModal, t, pushToast],
  );

  const handleRootDrop = useCallback(
    async (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setDragOverlay(false);
      const api = window.genvault;
      if (!api || !e.dataTransfer.files.length) return;
      const file = e.dataTransfer.files[0];
      let droppedPath = '';
      try {
        droppedPath = api.getPathForFile(file);
      } catch {
        return;
      }
      if (!droppedPath) return;
      const resolved = await api.resolveDropPath(droppedPath);
      if (!resolved) return;
      // Guard against self-drop when dragging cards inside the same open vault
      if (folderPath && resolved.folderPath.toLowerCase() === folderPath.toLowerCase()) {
        return;
      }
      await loadFolder(resolved.folderPath);
    },
    [folderPath],
  );

  const handleFindSimilar = useCallback((id: string) => {
    setViewMode('flat');
    setActiveTab('grid');
    setFilter((f) => ({ ...f, similarToAssetId: id, groupBursts: false }));
  }, []);

  const handleChangeSensitivity = useCallback(async (s: BurstSensitivity) => {
    setSensitivity(s);
    const res = await window.genvault?.setBurstSensitivity(s);
    if (res) {
      setAllAssets(res.assets);
      setStats(res.stats);
      setBurstGroups(res.burstGroups);
    }
  }, []);

  const handleAutoCleanAllGroups = useCallback(async () => {
    if (!license.isPro) {
      setLicenseOpen(true);
      return;
    }
    const toTrashIds = new Set<string>();
    let estBytes = 0;
    for (const g of burstGroups) {
      for (const id of g.assetIds) {
        if (id === g.representativeId) continue;
        const rec = allAssetsMap.get(id);
        if (!rec || rec.picked) continue;
        if (!toTrashIds.has(id)) {
          toTrashIds.add(id);
          estBytes += rec.sizeBytes;
        }
      }
    }
    if (toTrashIds.size === 0) return;
    const ok = window.confirm(
      t('confirm.autoClean', {
        g: burstGroups.length,
        n: toTrashIds.size,
        size: formatBytesCompact(estBytes),
      }),
    );
    if (!ok) return;

    const res = await window.genvault?.autoCleanAllGroups();
    if (res) {
      const removed = new Set(res.trashed);
      setAllAssets((prev) => prev.filter((a) => !removed.has(a.id)));
      setSelectedIds((prev) => prev.filter((id) => !removed.has(id)));
      setStats(res.stats);
      setBurstGroups(res.burstGroups);
      pushToast(
        'success',
        t('toast.autoCleaned', {
          n: res.trashed.length,
          size: formatBytesCompact(res.reclaimedBytes),
        }),
      );
    }
  }, [license.isPro, burstGroups, allAssetsMap, t, pushToast]);

  const handleSelect = (id: string, multi: boolean, range: boolean) => {
    setActiveId(id);
    if (range && activeId) {
      const idxA = visibleAssets.findIndex((a) => a.id === activeId);
      const idxB = visibleAssets.findIndex((a) => a.id === id);
      if (idxA >= 0 && idxB >= 0) {
        const [lo, hi] = idxA < idxB ? [idxA, idxB] : [idxB, idxA];
        setSelectedIds(visibleAssets.slice(lo, hi + 1).map((a) => a.id));
        return;
      }
    }
    if (multi) {
      setSelectedIds((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    } else {
      setSelectedIds([id]);
    }
  };

  // Global keyboard triage shortcuts when in Grid tab & no modal/lightbox open
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (lightboxId || licenseOpen || e.isComposing) return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      if (activeTab !== 'grid' || viewMode === 'groups' || visibleAssets.length === 0) return;

      const curIdx = activeId ? visibleAssets.findIndex((a) => a.id === activeId) : -1;

      if (e.key === ' ') {
        if (activeId) {
          e.preventDefault();
          setLightboxId(activeId);
        }
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = visibleAssets[Math.min(visibleAssets.length - 1, Math.max(0, curIdx + 1))];
        if (next) {
          setActiveId(next.id);
          setSelectedIds([next.id]);
        }
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = visibleAssets[Math.max(0, curIdx - 1)];
        if (prev) {
          setActiveId(prev.id);
          setSelectedIds([prev.id]);
        }
      } else if (activeId && /^[0-5]$/.test(e.key)) {
        handleRate(activeId, Number(e.key));
      } else if (activeId && (e.key === 'p' || e.key === 'P')) {
        handleTogglePick(activeId);
      } else if (activeId && (e.key === 'c' || e.key === 'C')) {
        if (!compareIdA || (compareIdA && compareIdB)) {
          setCompareIdA(activeId);
          setCompareIdB(undefined);
        } else if (compareIdA !== activeId) {
          setCompareIdB(activeId);
          setActiveTab('compare');
        }
      } else if (e.key === 'Delete' && selectedIds.length > 0) {
        handleTrashIds(selectedIds);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    lightboxId,
    licenseOpen,
    activeTab,
    viewMode,
    visibleAssets,
    activeId,
    selectedIds,
    compareIdA,
    compareIdB,
    handleRate,
    handleTogglePick,
    handleTrashIds,
  ]);

  const toggleLanguage = async () => {
    const next: Lang = lang === 'ja' ? 'en' : 'ja';
    setLang(next);
    await window.genvault?.setLanguage(next);
  };

  const handleActivateLicense = async (
    key: string,
  ): Promise<{ ok: boolean; errorCode?: string; errorMessage?: string }> => {
    const res = await window.genvault?.activateLicense(key);
    if (res?.ok) {
      setLicense(res.status);
      if (folderPath) await loadFolder(folderPath);
      return { ok: true };
    }
    return {
      ok: false,
      errorCode: res?.errorCode,
      errorMessage: res?.errorMessage,
    };
  };

  const handleDeactivateLicense = async () => {
    const status = await window.genvault?.deactivateLicense();
    if (status) setLicense(status);
  };

  const handleSaveKeywords = async (kws: string[]) => {
    const res = await window.genvault?.setCustomKeywords(kws);
    if (res) {
      setCustomKeywords(res.keywords);
      if (res.assets) setAllAssets(res.assets);
      if (res.stats) setStats(res.stats);
      if (res.burstGroups) setBurstGroups(res.burstGroups);
    }
  };

  // Candidate filmstrip for Compare Studio (prefer burst group of A, else visible still images)
  const compareCandidates = useMemo(() => {
    const assetA = compareIdA ? allAssetsMap.get(compareIdA) : undefined;
    if (assetA?.burstGroupId) {
      const grp = burstGroups.find((g) => g.id === assetA.burstGroupId);
      if (grp) {
        return grp.assetIds
          .map((id) => allAssetsMap.get(id))
          .filter((a): a is AssetRecord => Boolean(a));
      }
    }
    return visibleAssets.filter(
      (a) => a.format === 'png' || a.format === 'webp' || a.format === 'jpeg',
    );
  }, [compareIdA, allAssetsMap, burstGroups, visibleAssets]);

  const lightboxList = useMemo(() => {
    if (viewMode === 'groups') {
      return allAssets;
    }
    return visibleAssets;
  }, [viewMode, allAssets, visibleAssets]);

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOverlay(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOverlay(false);
      }}
      onDrop={handleRootDrop}
      className="h-screen w-screen flex flex-col bg-[#0b0e14] text-slate-100 overflow-hidden relative"
    >
      {dragOverlay && (
        <div className="pointer-events-none fixed inset-0 z-[90] bg-indigo-950/75 backdrop-blur-sm border-4 border-dashed border-indigo-400 flex items-center justify-center">
          <div className="px-6 py-4 rounded-2xl bg-[#0f1420] border border-indigo-400/50 text-sm font-bold text-indigo-100 flex items-center gap-2.5 shadow-2xl">
            <FolderOpen className="w-5 h-5 text-indigo-300" />
            {t('grid.dropOpenFolder')}
          </div>
        </div>
      )}

      {/* Top Studio Bar */}
      <header className="h-13 shrink-0 border-b border-white/[0.08] bg-[#0f141f] px-4 flex items-center justify-between gap-3">
        {/* Brand + Open Folder + Recent + Rescan */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <img
              src="./icon.png"
              alt="GenVault"
              className="w-7 h-7 rounded-lg shadow-md shadow-black/40"
            />
            <span className="font-bold tracking-tight text-sm text-white">GenVault</span>
            <span
              className={`px-1.5 py-0.5 rounded text-[9px] font-bold tracking-wider ${
                license.isPro
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
                  : 'bg-white/[0.07] text-slate-400'
              }`}
            >
              {license.isPro ? t('btn.proActive') : t('btn.freePlan')}
            </span>
          </div>

          <div className="relative flex items-center">
            <button
              onClick={handlePickAndOpenFolder}
              className={`px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                recentFolders.length > 0 ? 'rounded-l-lg' : 'rounded-lg'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {t('btn.openFolder')}
            </button>
            {recentFolders.length > 0 && (
              <button
                onClick={() => setRecentsOpen((v) => !v)}
                title={t('btn.recentFolders')}
                className="px-1.5 py-1.5 rounded-r-lg bg-indigo-700 hover:bg-indigo-500 border-l border-white/15 text-white cursor-pointer"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            )}
            {recentsOpen && recentFolders.length > 0 && (
              <div
                onMouseLeave={() => setRecentsOpen(false)}
                className="absolute left-0 top-10 z-50 w-80 rounded-xl bg-[#131926] border border-white/[0.12] shadow-2xl py-1.5"
              >
                <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  {t('btn.recentFolders')}
                </div>
                {recentFolders.map((rf) => (
                  <button
                    key={rf}
                    onClick={() => {
                      setRecentsOpen(false);
                      loadFolder(rf);
                    }}
                    title={rf}
                    className="w-full px-3 py-1.5 text-left text-[11px] font-mono text-slate-200 hover:bg-indigo-600/30 truncate cursor-pointer"
                  >
                    {rf}
                  </button>
                ))}
              </div>
            )}
          </div>

          {folderPath && (
            <button
              onClick={() => loadFolder(folderPath)}
              disabled={loading}
              title={t('btn.rescan')}
              className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] disabled:opacity-40 text-slate-200 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}

          {!folderPath && (
            <button
              onClick={handleOpenDemo}
              className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-cyan-300 text-xs font-medium cursor-pointer"
            >
              {t('btn.demoVault')}
            </button>
          )}
        </div>

        {/* Power Search */}
        <div className="flex-1 max-w-xl relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
          <input
            type="text"
            value={filter.query}
            onChange={(e) => setFilter((f) => ({ ...f, query: e.target.value }))}
            placeholder={t('search.placeholder')}
            className="w-full bg-[#090c12] border border-white/[0.09] focus:border-indigo-400 rounded-lg pl-9 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
        </div>

        {/* Navigation + Controls */}
        <div className="flex items-center gap-2 shrink-0">
          <nav className="inline-flex rounded-lg bg-[#090c12] p-0.5 border border-white/[0.08]">
            {[
              { id: 'grid' as const, icon: Grid2x2, label: t('nav.grid') },
              { id: 'compare' as const, icon: GitCompareArrows, label: t('nav.compare') },
              { id: 'sanitizer' as const, icon: ShieldCheck, label: t('nav.sanitizer') },
            ].map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                    activeTab === tab.id
                      ? 'bg-indigo-600 text-white shadow'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {allAssets.length > 0 && (
            <button
              onClick={() => handleExportCatalog('csv')}
              title={t('btn.exportCsv')}
              className="px-2 py-1.5 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
            >
              {!license.isPro && <Lock className="w-3 h-3 text-amber-400" />}
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">CSV</span>
            </button>
          )}

          <button
            onClick={toggleLanguage}
            title="Switch Language (JA / EN)"
            className="px-2 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 text-[11px] font-mono flex items-center gap-1 cursor-pointer"
          >
            <Globe className="w-3.5 h-3.5" />
            {lang.toUpperCase()}
          </button>

          <button
            onClick={() => openLicenseModal()}
            className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-amber-300 text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Crown className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{t('btn.license')}</span>
          </button>
        </div>
      </header>

      {/* Main 3-Pane Body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Facet Sidebar */}
        <aside className="w-56 shrink-0 border-r border-white/[0.07] bg-[#0e131d] overflow-y-auto p-3 space-y-5 text-xs">
          {/* Smart Views */}
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 px-2 mb-1.5">
              {t('sidebar.smartViews')}
            </div>
            <div className="space-y-0.5">
              <button
                onClick={() => {
                  setActiveTab('grid');
                  setViewMode('stacked');
                  setFilter((f) => ({
                    ...f,
                    onlyPicked: false,
                    onlyPrivacyAlerts: false,
                    onlyHasWorkflow: false,
                    model: '',
                    lora: '',
                    generator: 'all',
                    format: 'all',
                    similarToAssetId: undefined,
                  }));
                }}
                className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between transition cursor-pointer ${
                  activeTab === 'grid' &&
                  viewMode !== 'groups' &&
                  !filter.onlyPicked &&
                  !filter.onlyPrivacyAlerts &&
                  !filter.onlyHasWorkflow
                    ? 'bg-indigo-500/20 text-indigo-200 font-medium'
                    : 'text-slate-300 hover:bg-white/[0.04]'
                }`}
              >
                <span>{t('sidebar.all')}</span>
                <span className="font-mono text-[10px] text-slate-400">
                  {stats?.indexedFiles ?? 0}
                </span>
              </button>

              <button
                onClick={() => {
                  setActiveTab('grid');
                  setViewMode('groups');
                }}
                className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between transition cursor-pointer ${
                  activeTab === 'grid' && viewMode === 'groups'
                    ? 'bg-cyan-500/20 text-cyan-200 font-medium'
                    : 'text-slate-300 hover:bg-white/[0.04]'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <CopyCheck className="w-3 h-3 text-cyan-400" /> {t('sidebar.duplicatesView')}
                </span>
                <span className="px-1.5 rounded-full font-mono text-[10px] bg-cyan-500/20 text-cyan-300">
                  {stats?.burstGroupCount ?? 0}
                </span>
              </button>

              <button
                onClick={() => {
                  setActiveTab('grid');
                  setFilter((f) => ({
                    ...f,
                    onlyPicked: !f.onlyPicked,
                    onlyPrivacyAlerts: false,
                  }));
                }}
                className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between transition cursor-pointer ${
                  filter.onlyPicked
                    ? 'bg-emerald-500/20 text-emerald-200 font-medium'
                    : 'text-slate-300 hover:bg-white/[0.04]'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Star className="w-3 h-3 text-emerald-400" /> {t('sidebar.picked')}
                </span>
                <span className="font-mono text-[10px] text-slate-400">
                  {allAssets.filter((a) => a.picked).length}
                </span>
              </button>

              <button
                onClick={() => {
                  setActiveTab('grid');
                  setFilter((f) => ({
                    ...f,
                    onlyPrivacyAlerts: !f.onlyPrivacyAlerts,
                    onlyPicked: false,
                  }));
                }}
                className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between transition cursor-pointer ${
                  filter.onlyPrivacyAlerts
                    ? 'bg-rose-500/20 text-rose-200 font-medium'
                    : 'text-slate-300 hover:bg-white/[0.04]'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <ShieldAlert className="w-3 h-3 text-rose-400" /> {t('sidebar.privacy')}
                </span>
                <span className="px-1.5 rounded-full font-mono text-[10px] bg-rose-500/25 text-rose-300">
                  {stats?.privacyAlertCount ?? 0}
                </span>
              </button>

              <button
                onClick={() => {
                  setActiveTab('grid');
                  setFilter((f) => ({ ...f, onlyHasWorkflow: !f.onlyHasWorkflow }));
                }}
                className={`w-full px-2.5 py-1.5 rounded-md flex items-center justify-between transition cursor-pointer ${
                  filter.onlyHasWorkflow
                    ? 'bg-indigo-500/20 text-indigo-200 font-medium'
                    : 'text-slate-300 hover:bg-white/[0.04]'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Workflow className="w-3 h-3 text-indigo-400" /> {t('sidebar.workflow')}
                </span>
              </button>
            </div>
          </div>

          {/* Sort & Rating */}
          <div className="space-y-2.5 px-1">
            <div>
              <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 block mb-1">
                {t('sidebar.sort')}
              </label>
              <select
                value={filter.sortBy}
                onChange={(e) =>
                  setFilter((f) => ({ ...f, sortBy: e.target.value as SearchFilter['sortBy'] }))
                }
                className="w-full bg-[#090c12] border border-white/[0.09] rounded-md px-2 py-1.5 text-xs text-slate-200"
              >
                <option value="mtime_desc">{t('sort.mtime_desc')}</option>
                <option value="mtime_asc">{t('sort.mtime_asc')}</option>
                <option value="rating_desc">{t('sort.rating_desc')}</option>
                <option value="name_asc">{t('sort.name_asc')}</option>
                <option value="size_desc">{t('sort.size_desc')}</option>
              </select>
            </div>

            <div>
              <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 block mb-1">
                {t('sidebar.rating')}
              </label>
              <div className="flex gap-1">
                {[0, 1, 2, 3, 4, 5].map((r) => (
                  <button
                    key={r}
                    onClick={() => setFilter((f) => ({ ...f, minRating: r }))}
                    className={`flex-1 py-1 rounded text-[11px] font-mono cursor-pointer ${
                      filter.minRating === r
                        ? 'bg-amber-500/25 text-amber-300 border border-amber-400/40'
                        : 'bg-[#151c2c] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {r === 0 ? 'All' : `${r}★`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Generators */}
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 px-2 mb-1.5">
              {t('sidebar.generators')}
            </div>
            <div className="flex flex-wrap gap-1 px-1">
              {(['all', 'comfyui', 'forge', 'a1111', 'novelai', 'swarmui'] as const).map((g) => (
                <button
                  key={g}
                  onClick={() =>
                    setFilter((f) => ({ ...f, generator: g as SourceGenerator | 'all' }))
                  }
                  className={`px-2 py-1 rounded text-[10px] font-mono uppercase cursor-pointer ${
                    filter.generator === g
                      ? 'bg-indigo-600 text-white'
                      : 'bg-[#151c2c] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          {/* Formats */}
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 px-2 mb-1.5">
              {t('sidebar.formats')}
            </div>
            <div className="flex flex-wrap gap-1 px-1">
              {(['all', 'png', 'webp', 'jpeg', 'mp4', 'json'] as const).map((fmt) => (
                <button
                  key={fmt}
                  onClick={() => setFilter((f) => ({ ...f, format: fmt as MediaFormat | 'all' }))}
                  className={`px-2 py-1 rounded text-[10px] font-mono uppercase cursor-pointer ${
                    filter.format === fmt
                      ? 'bg-cyan-600 text-white'
                      : 'bg-[#151c2c] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>
          </div>

          {/* Top Models */}
          {stats && stats.models.length > 0 && (
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 px-2 mb-1.5">
                {t('sidebar.models')}
              </div>
              <div className="space-y-0.5">
                {stats.models.slice(0, 8).map((m) => (
                  <button
                    key={m.name}
                    onClick={() =>
                      setFilter((f) => ({ ...f, model: f.model === m.name ? '' : m.name }))
                    }
                    className={`w-full px-2 py-1 rounded text-[11px] flex items-center justify-between gap-2 cursor-pointer ${
                      filter.model === m.name
                        ? 'bg-indigo-500/25 text-indigo-200'
                        : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                    }`}
                  >
                    <span className="truncate font-mono" title={m.name}>
                      {m.name}
                    </span>
                    <span className="font-mono text-[10px] opacity-60">{m.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Top LoRAs */}
          {stats && stats.loras.length > 0 && (
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 px-2 mb-1.5">
                {t('sidebar.loras')}
              </div>
              <div className="space-y-0.5">
                {stats.loras.slice(0, 8).map((l) => (
                  <button
                    key={l.name}
                    onClick={() =>
                      setFilter((f) => ({ ...f, lora: f.lora === l.name ? '' : l.name }))
                    }
                    className={`w-full px-2 py-1 rounded text-[11px] flex items-center justify-between gap-2 cursor-pointer ${
                      filter.lora === l.name
                        ? 'bg-cyan-500/25 text-cyan-200'
                        : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                    }`}
                  >
                    <span className="truncate font-mono" title={l.name}>
                      {l.name}
                    </span>
                    <span className="font-mono text-[10px] opacity-60">{l.count}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>

        {/* Center Main Panel */}
        <main className="flex-1 flex min-w-0 overflow-hidden">
          {activeTab === 'grid' && (
            <AssetGrid
              assets={visibleAssets}
              allAssetsMap={allAssetsMap}
              burstGroups={burstGroups}
              totalReclaimableBytes={stats?.reclaimableBytes ?? 0}
              selectedIds={selectedIds}
              activeId={activeId}
              loading={loading}
              progress={progress}
              folderPath={folderPath}
              isPro={license.isPro}
              viewMode={viewMode}
              aspectMode={aspectMode}
              cardSize={cardSize}
              sensitivity={sensitivity}
              similarToAsset={similarToAsset}
              t={t}
              onChangeViewMode={setViewMode}
              onChangeAspectMode={setAspectMode}
              onChangeCardSize={setCardSize}
              onChangeSensitivity={handleChangeSensitivity}
              onClearSimilar={() => setFilter((f) => ({ ...f, similarToAssetId: undefined }))}
              onSelect={handleSelect}
              onSelectAll={() => setSelectedIds(visibleAssets.map((a) => a.id))}
              onClearSelection={() => setSelectedIds([])}
              onOpenFolder={handlePickAndOpenFolder}
              onOpenDemo={handleOpenDemo}
              onCompareSelected={() => {
                if (selectedIds.length === 2) {
                  setCompareIdA(selectedIds[0]);
                  setCompareIdB(selectedIds[1]);
                  setActiveTab('compare');
                }
              }}
              onComparePair={(idA, idB) => {
                setCompareIdA(idA);
                setCompareIdB(idB);
                setActiveTab('compare');
              }}
              onSanitizeSelected={() => setActiveTab('sanitizer')}
              onTrashIds={handleTrashIds}
              onAutoCleanAllGroups={handleAutoCleanAllGroups}
              onTogglePick={handleTogglePick}
              onPreview={(asset) => setLightboxId(asset.id)}
              onContextMenu={(e, asset) => setContextMenu({ x: e.clientX, y: e.clientY, asset })}
              onOpenLicense={openLicenseModal}
            />
          )}

          {activeTab === 'compare' && (
            <CompareStudio
              assetA={compareIdA ? allAssetsMap.get(compareIdA) ?? null : null}
              assetB={compareIdB ? allAssetsMap.get(compareIdB) ?? null : null}
              candidates={compareCandidates}
              diffReport={diffReport}
              isPro={license.isPro}
              t={t}
              onOpenLicense={openLicenseModal}
              onSwap={() => {
                setCompareIdA(compareIdB);
                setCompareIdB(compareIdA);
              }}
              onSelectA={(id) => setCompareIdA(id)}
              onSelectB={(id) => setCompareIdB(id)}
              onTogglePick={handleTogglePick}
              onTrashAsset={(id) => handleTrashIds([id])}
            />
          )}

          {activeTab === 'sanitizer' && (
            <SanitizerWorkbench
              visibleAssets={visibleAssets}
              selectedIds={selectedIds}
              stats={stats}
              isPro={license.isPro}
              customKeywords={customKeywords}
              initialOutputDir={lastOutputDir}
              vaultFolderPath={folderPath}
              t={t}
              onSaveKeywords={handleSaveKeywords}
              onOpenLicense={openLicenseModal}
            />
          )}
        </main>

        {/* Right Inspector */}
        {activeTab === 'grid' && viewMode !== 'groups' && (
          <InspectorPanel
            asset={activeAsset}
            existingTags={allExistingTags}
            t={t}
            onRate={handleRate}
            onTogglePick={handleTogglePick}
            onUpdateTags={handleUpdateTags}
            onSetCompareA={(id) => {
              setCompareIdA(id);
              if (compareIdB && compareIdB !== id) setActiveTab('compare');
            }}
            onSetCompareB={(id) => {
              setCompareIdB(id);
              if (compareIdA && compareIdA !== id) setActiveTab('compare');
            }}
            onSanitizeOne={(id) => {
              setSelectedIds([id]);
              setActiveTab('sanitizer');
            }}
            onCopyCleanImage={handleCopyCleanImage}
            onFindSimilar={handleFindSimilar}
            onPreview={(asset) => setLightboxId(asset.id)}
            onTrash={(id) => handleTrashIds([id])}
            compareIdA={compareIdA}
            compareIdB={compareIdB}
          />
        )}
      </div>

      {/* Footer status bar */}
      <footer className="h-6 shrink-0 border-t border-white/[0.06] bg-[#0a0d13] px-3 flex items-center justify-between text-[10px] text-slate-500 font-mono">
        <span className="truncate max-w-[60%]">
          {folderPath
            ? /[\\/]demo-library$/i.test(folderPath)
              ? 'Watching (In-Place): Demo Vault (demo-library)'
              : `Watching (In-Place): ${folderPath}`
            : t('app.tagline')}
        </span>
        <span>GenVault v{version} · 100% Local & Offline</span>
      </footer>

      <QuickLightbox
        asset={lightboxAsset}
        assets={lightboxList}
        t={t}
        onClose={() => setLightboxId(null)}
        onNavigate={(id) => {
          setLightboxId(id);
          setActiveId(id);
        }}
        onRate={handleRate}
        onTogglePick={handleTogglePick}
        onCopyCleanImage={handleCopyCleanImage}
        onSetCompareA={(id) => setCompareIdA(id)}
        onSetCompareB={(id) => {
          setCompareIdB(id);
          if (compareIdA && compareIdA !== id) setActiveTab('compare');
        }}
        onTrash={(id) => handleTrashIds([id])}
      />

      <ContextMenu
        menu={contextMenu}
        t={t}
        onClose={() => setContextMenu(null)}
        onPreview={(asset) => setLightboxId(asset.id)}
        onTogglePick={handleTogglePick}
        onCopyCleanImage={handleCopyCleanImage}
        onFindSimilar={handleFindSimilar}
        onSetCompareA={(id) => {
          setCompareIdA(id);
          if (compareIdB && compareIdB !== id) setActiveTab('compare');
        }}
        onSetCompareB={(id) => {
          setCompareIdB(id);
          if (compareIdA && compareIdA !== id) setActiveTab('compare');
        }}
        onCopyText={handleCopyText}
        onCopyWorkflow={handleCopyWorkflow}
        onReveal={(fp) => window.genvault?.revealInExplorer(fp)}
        onTrash={(id) => handleTrashIds([id])}
      />

      <ToastHost toasts={toasts} />

      <LicenseModal
        open={licenseOpen}
        license={license}
        checkoutUrl={checkoutUrl}
        contextMessage={licenseReason}
        t={t}
        onClose={() => {
          setLicenseOpen(false);
          setLicenseReason(undefined);
        }}
        onActivate={handleActivateLicense}
        onDeactivate={handleDeactivateLicense}
      />
    </div>
  );
};
