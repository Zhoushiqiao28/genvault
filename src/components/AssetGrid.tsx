import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CopyCheck,
  Crop,
  EyeOff,
  FileJson,
  Film,
  FolderOpen,
  GitCompareArrows,
  Layers,
  LayoutGrid,
  Maximize2,
  ScanEye,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AssetRecord,
  BurstGroup,
  BurstSensitivity,
  GridViewMode,
} from '../../core/types.js';
import { DuplicatesView, formatBytesCompact, getReasonStyle } from './DuplicatesView.js';

interface AssetGridProps {
  assets: AssetRecord[];
  allAssetsMap: Map<string, AssetRecord>;
  burstGroups: BurstGroup[];
  totalReclaimableBytes: number;
  selectedIds: string[];
  activeId: string | null;
  loading: boolean;
  progress: { done: number; total: number } | null;
  folderPath: string;
  isPro: boolean;
  viewMode: GridViewMode;
  aspectMode: 'cover' | 'contain';
  cardSize: number;
  sensitivity: BurstSensitivity;
  similarToAsset: AssetRecord | null;
  t: (k: string, v?: Record<string, string | number>) => string;
  onChangeViewMode: (m: GridViewMode) => void;
  onChangeAspectMode: (m: 'cover' | 'contain') => void;
  onChangeCardSize: (px: number) => void;
  onChangeSensitivity: (s: BurstSensitivity) => void;
  onClearSimilar: () => void;
  onSelect: (id: string, multi: boolean, range: boolean) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onOpenFolder: () => void;
  onOpenDemo: () => void;
  onCompareSelected: () => void;
  onComparePair: (idA: string, idB: string) => void;
  onSanitizeSelected: () => void;
  onTrashIds: (ids: string[]) => void;
  onAutoCleanAllGroups: () => void;
  onTogglePick: (id: string) => void;
  onPreview: (asset: AssetRecord) => void;
  onContextMenu: (e: React.MouseEvent, asset: AssetRecord) => void;
  onOpenLicense: (reason?: string) => void;
}

const GROUP_HIGHLIGHT_PALETTE = [
  'border-cyan-400/70 bg-cyan-950/35 text-cyan-200',
  'border-fuchsia-400/70 bg-fuchsia-950/35 text-fuchsia-200',
  'border-amber-400/70 bg-amber-950/35 text-amber-200',
  'border-emerald-400/70 bg-emerald-950/35 text-emerald-200',
  'border-violet-400/70 bg-violet-950/35 text-violet-200',
];

export const AssetGrid: React.FC<AssetGridProps> = ({
  assets,
  allAssetsMap,
  burstGroups,
  totalReclaimableBytes,
  selectedIds,
  activeId,
  loading,
  progress,
  folderPath,
  isPro,
  viewMode,
  aspectMode,
  cardSize,
  sensitivity,
  similarToAsset,
  t,
  onChangeViewMode,
  onChangeAspectMode,
  onChangeCardSize,
  onChangeSensitivity,
  onClearSimilar,
  onSelect,
  onSelectAll,
  onClearSelection,
  onOpenFolder,
  onOpenDemo,
  onCompareSelected,
  onComparePair,
  onSanitizeSelected,
  onTrashIds,
  onAutoCleanAllGroups,
  onTogglePick,
  onPreview,
  onContextMenu,
  onOpenLicense,
}) => {
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null);

  // Virtual grid measurements
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(960);
  const [viewportHeight, setViewportHeight] = useState(640);
  const [scrollTop, setScrollTop] = useState(0);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => {
      setContainerWidth(el.clientWidth || 960);
      setViewportHeight(el.clientHeight || 640);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode, folderPath, assets.length]);

  useEffect(() => {
    // Collapse inline expansion if view mode changes or group no longer exists
    if (expandedGroupId && !burstGroups.some((g) => g.id === expandedGroupId)) {
      setExpandedGroupId(null);
    }
    if (viewMode !== 'stacked') {
      setExpandedGroupId(null);
    }
  }, [viewMode, burstGroups, expandedGroupId]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const burstMap = useMemo(() => new Map(burstGroups.map((g) => [g.id, g])), [burstGroups]);

  // Build grid layout metrics for virtualization
  const gap = 14;
  const horizontalPad = 32; // p-4 both sides
  const usableWidth = Math.max(320, containerWidth - horizontalPad);
  const columns = Math.max(2, Math.floor((usableWidth + gap) / (cardSize + gap)));
  const cardWidth = Math.floor((usableWidth - gap * (columns - 1)) / columns);
  const cardFooterHeight = 52;
  const estimatedRowHeight = cardWidth + cardFooterHeight + gap;

  const canVirtualize =
    viewMode !== 'groups' && expandedGroupId === null && assets.length > 60;
  const totalRows = Math.ceil(assets.length / columns);
  const overscan = 3;
  const firstRow = canVirtualize
    ? Math.max(0, Math.floor(scrollTop / estimatedRowHeight) - overscan)
    : 0;
  const lastRow = canVirtualize
    ? Math.min(totalRows - 1, Math.ceil((scrollTop + viewportHeight) / estimatedRowHeight) + overscan)
    : totalRows - 1;
  const visibleSlice = canVirtualize
    ? assets.slice(firstRow * columns, (lastRow + 1) * columns)
    : assets;
  const topPad = canVirtualize ? firstRow * estimatedRowHeight : 0;
  const bottomPad = canVirtualize ? Math.max(0, (totalRows - 1 - lastRow) * estimatedRowHeight) : 0;

  if (!folderPath && assets.length === 0 && !loading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-10 text-center bg-[#0b0e14]">
        <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-indigo-500/25 to-cyan-500/20 border border-indigo-400/30 flex items-center justify-center mb-5 shadow-xl shadow-indigo-950/50">
          <Sparkles className="w-8 h-8 text-indigo-300" />
        </div>
        <h2 className="text-lg font-bold text-slate-100 mb-2">{t('grid.emptyTitle')}</h2>
        <p className="text-xs text-slate-400 max-w-md leading-relaxed mb-6">
          {t('grid.emptyDesc')}
        </p>
        <div className="flex items-center gap-3">
          <button
            onClick={onOpenFolder}
            className="px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-2 shadow-lg shadow-indigo-950/60 transition cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            {t('btn.openFolder')}
          </button>
          <button
            onClick={onOpenDemo}
            className="px-5 py-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] text-slate-200 text-xs font-semibold flex items-center gap-2 transition cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-cyan-300" />
            {t('btn.demoVault')}
          </button>
        </div>
        <div className="mt-8 grid grid-cols-3 gap-3 max-w-2xl text-left">
          {[
            ['ComfyUI / A1111 / Forge / NovelAI', 'PNG · WebP · JPEG · MP4 · JSON'],
            ['Sync Zoom A/B + Node Diff', 'Spot exact prompt, LoRA & KSampler changes'],
            ['Lossless Privacy Sanitizer', 'Strip EXIF, Stealth PNG & C:\\Users paths safely'],
          ].map(([head, sub]) => (
            <div key={head} className="bg-[#101520] border border-white/[0.06] rounded-lg p-3">
              <div className="text-[11px] font-semibold text-slate-200 mb-1">{head}</div>
              <div className="text-[10px] text-slate-500 leading-relaxed">{sub}</div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const getStackBadgeMeta = (g: BurstGroup) => {
    if (g.reason === 'exact_duplicate') {
      return {
        label: `${t('grid.stackBadgeExact')} ×${g.count}`,
        cls: 'bg-rose-600/95 hover:bg-rose-500 text-white border-rose-300/40',
        backBorder: 'border-rose-500/35 bg-rose-950/35',
        icon: CopyCheck,
      };
    }
    if (g.reason === 'visual_similar') {
      return {
        label: `${t('grid.stackBadgeVisual')} ${g.similarityPct}% ×${g.count}`,
        cls: 'bg-cyan-600/95 hover:bg-cyan-500 text-white border-cyan-300/40',
        backBorder: 'border-cyan-500/35 bg-cyan-950/35',
        icon: ScanEye,
      };
    }
    return {
      label: `${t('grid.stackBadgeSeed')} ×${g.count}`,
      cls: 'bg-indigo-600/95 hover:bg-indigo-500 text-white border-indigo-300/40',
      backBorder: 'border-indigo-400/35 bg-indigo-950/35',
      icon: Layers,
    };
  };

  const renderSingleCard = (
    asset: AssetRecord,
    opts?: { inInlinePanel?: boolean; groupForPanel?: BurstGroup },
  ) => {
    const isSelected = selectedSet.has(asset.id);
    const isActive = activeId === asset.id;
    const burst = asset.burstGroupId ? burstMap.get(asset.burstGroupId) : undefined;
    const isImage = asset.format === 'png' || asset.format === 'webp' || asset.format === 'jpeg';
    const hasAlert = asset.metadata.privacyFindings.length > 0;
    const showStackDeck =
      viewMode === 'stacked' && !opts?.inInlinePanel && burst && burst.count > 1 && !similarToAsset;
    const isGroupHighlighted =
      viewMode === 'flat' && hoveredGroupId && asset.burstGroupId === hoveredGroupId;
    const paletteCls = burst
      ? GROUP_HIGHLIGHT_PALETTE[(burst.groupNumber - 1) % GROUP_HIGHLIGHT_PALETTE.length]
      : '';
    const stackMeta = burst ? getStackBadgeMeta(burst) : undefined;
    const StackIcon = stackMeta?.icon ?? Layers;

    return (
      <div
        key={asset.id}
        className={`relative ${showStackDeck ? 'pr-2 pb-2' : ''}`}
        onMouseEnter={() => {
          if (viewMode === 'flat' && asset.burstGroupId) {
            setHoveredGroupId(asset.burstGroupId);
          }
        }}
        onMouseLeave={() => {
          if (viewMode === 'flat') setHoveredGroupId(null);
        }}
      >
        {/* Physical stacked-card backplates in Stacked mode */}
        {showStackDeck && stackMeta && (
          <>
            <div
              className={`absolute top-2 left-2 right-0 bottom-0 rounded-xl border ${stackMeta.backBorder} pointer-events-none transition-transform`}
            />
            <div
              className={`absolute top-1 left-1 right-1 bottom-1 rounded-xl border ${stackMeta.backBorder} pointer-events-none opacity-85`}
            />
          </>
        )}

        <div
          data-asset-card="true"
          onClick={(e) => onSelect(asset.id, e.ctrlKey || e.metaKey, e.shiftKey)}
          onDoubleClick={() => onPreview(asset)}
          onContextMenu={(e) => {
            e.preventDefault();
            onContextMenu(e, asset);
          }}
          className={`group relative rounded-xl overflow-hidden bg-[#121826] border transition-all cursor-pointer select-none ${
            isGroupHighlighted
              ? 'border-cyan-400 ring-2 ring-cyan-400/80 shadow-[0_0_20px_rgba(34,211,238,0.35)]'
              : isActive
                ? 'border-indigo-400 ring-2 ring-indigo-500/45 shadow-lg shadow-indigo-950/60'
                : isSelected
                  ? 'border-cyan-400/75 ring-1 ring-cyan-400/40'
                  : asset.picked
                    ? 'border-emerald-500/55 hover:border-emerald-400'
                    : 'border-white/[0.08] hover:border-white/25'
          }`}
        >
          {/* Thumbnail area */}
          <div className="aspect-square bg-[#080b11] flex items-center justify-center overflow-hidden relative">
            {isImage ? (
              <img
                src={asset.thumbUrl || `gv-file://asset?id=${encodeURIComponent(asset.id)}`}
                alt={asset.fileName}
                loading="lazy"
                className={`w-full h-full transition-transform duration-200 ${
                  aspectMode === 'contain'
                    ? 'object-contain p-1'
                    : 'object-cover group-hover:scale-[1.03]'
                }`}
              />
            ) : asset.format === 'mp4' || asset.format === 'webm' ? (
              <div className="flex flex-col items-center text-cyan-300 gap-1.5">
                <Film className="w-9 h-9 opacity-80" />
                <span className="text-[10px] font-mono uppercase bg-cyan-500/15 px-2 py-0.5 rounded">
                  AI VIDEO · {asset.format}
                </span>
              </div>
            ) : (
              <div className="flex flex-col items-center text-indigo-300 gap-1.5 p-3 text-center">
                <FileJson className="w-9 h-9 opacity-80" />
                <span className="text-[10px] font-mono bg-indigo-500/15 px-2 py-0.5 rounded">
                  WORKFLOW JSON
                </span>
              </div>
            )}

            {/* Top-left badges */}
            <div className="absolute top-1.5 left-1.5 flex flex-wrap gap-1">
              <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wide bg-black/75 text-slate-200 backdrop-blur-sm border border-white/10">
                {asset.metadata.generator}
              </span>
              {asset.picked && (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500 text-slate-950 flex items-center gap-0.5">
                  <Check className="w-2.5 h-2.5 stroke-[3]" /> PICK
                </span>
              )}
              {asset.similarityPct !== undefined && similarToAsset && (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold font-mono bg-cyan-500/90 text-slate-950">
                  {asset.id === similarToAsset.id ? 'TARGET' : `${asset.similarityPct}%`}
                </span>
              )}
            </div>

            {/* Top-right warning / stack badges */}
            <div className="absolute top-1.5 right-1.5 flex flex-col items-end gap-1">
              {asset.metadata.hasStealthMetadata && (
                <span
                  title="Stealth PNG LSB Metadata Detected"
                  className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/90 text-slate-950 flex items-center gap-0.5"
                >
                  <EyeOff className="w-2.5 h-2.5" /> STEALTH
                </span>
              )}
              {hasAlert && (
                <span
                  title={`${asset.metadata.privacyFindings.length} Privacy Leak(s) Detected`}
                  className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/90 text-white flex items-center gap-0.5"
                >
                  <ShieldAlert className="w-2.5 h-2.5" /> {asset.metadata.privacyFindings.length}
                </span>
              )}
              {showStackDeck && burst && stackMeta && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setExpandedGroupId((cur) => (cur === burst.id ? null : burst.id));
                  }}
                  title={t('grid.burstInspect')}
                  className={`px-2 py-0.5 rounded border text-[10px] font-bold flex items-center gap-1 shadow-md cursor-pointer transition ${stackMeta.cls}`}
                >
                  <StackIcon className="w-2.5 h-2.5" />
                  {stackMeta.label}
                </button>
              )}
              {viewMode === 'flat' && !opts?.inInlinePanel && burst && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onChangeViewMode('groups');
                  }}
                  title={`#G${burst.groupNumber} · ${burst.count} items`}
                  className={`px-1.5 py-0.5 rounded border text-[10px] font-bold font-mono flex items-center gap-0.5 cursor-pointer ${paletteCls}`}
                >
                  #G{burst.groupNumber} · ×{burst.count}
                </button>
              )}
            </div>

            {/* Bottom rating overlay */}
            {asset.rating > 0 && (
              <div className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-sm flex items-center gap-0.5">
                {Array.from({ length: asset.rating }).map((_, idx) => (
                  <Star key={idx} className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                ))}
              </div>
            )}
          </div>

          {/* Card footer */}
          <div className="px-2.5 py-2 bg-[#121826] h-[52px]">
            <div className="text-[11px] font-medium text-slate-200 truncate" title={asset.fileName}>
              {asset.fileName}
            </div>
            <div className="text-[10px] text-slate-500 truncate mt-0.5 flex items-center justify-between gap-2">
              <span className="truncate">
                {asset.metadata.models[0] || asset.metadata.positivePrompt || asset.format.toUpperCase()}
              </span>
              {asset.metadata.width > 0 && (
                <span className="font-mono text-[9px] text-slate-600 shrink-0">
                  {asset.metadata.width}×{asset.metadata.height}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden relative bg-[#0b0e14]">
      {/* Loading progress bar */}
      {loading && (
        <div className="px-4 py-2 bg-indigo-950/50 border-b border-indigo-500/30 flex items-center justify-between text-xs text-indigo-200">
          <span>
            Indexing in-place... {progress ? `${progress.done} / ${progress.total}` : ''}
          </span>
          {progress && progress.total > 0 && (
            <div className="w-48 h-1.5 rounded-full bg-black/40 overflow-hidden">
              <div
                className="h-full bg-indigo-400 transition-all"
                style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Similar Search Active Banner */}
      {similarToAsset && (
        <div className="px-4 py-2 bg-cyan-950/50 border-b border-cyan-500/35 flex items-center justify-between gap-3 text-xs text-cyan-100">
          <div className="flex items-center gap-2 min-w-0">
            <ScanSearch className="w-4 h-4 text-cyan-400 shrink-0" />
            <span className="truncate">
              {t('grid.similarBanner', { name: similarToAsset.fileName })}
            </span>
          </div>
          <button
            onClick={onClearSimilar}
            className="px-2.5 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/40 text-cyan-100 text-[11px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <X className="w-3 h-3" /> {t('grid.similarClear')}
          </button>
        </div>
      )}

      {/* Prominent 3-Mode Toolbar */}
      <div className="px-4 py-2 border-b border-white/[0.07] bg-[#0d121c] flex flex-wrap items-center justify-between gap-3 text-[11px]">
        <div className="flex items-center gap-3 flex-wrap">
          {/* 3-Way View Mode Switch */}
          <div className="inline-flex rounded-lg bg-[#090c12] p-0.5 border border-white/[0.09]">
            <button
              onClick={() => onChangeViewMode('stacked')}
              className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                viewMode === 'stacked'
                  ? 'bg-indigo-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              {t('grid.viewStacked')}
            </button>
            <button
              onClick={() => onChangeViewMode('groups')}
              className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                viewMode === 'groups'
                  ? 'bg-cyan-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <CopyCheck className="w-3.5 h-3.5" />
              {t('grid.viewGroups')}
              <span className="px-1.5 rounded-full text-[10px] font-mono bg-black/35">
                {burstGroups.length}
              </span>
            </button>
            <button
              onClick={() => onChangeViewMode('flat')}
              className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                viewMode === 'flat'
                  ? 'bg-slate-600 text-white shadow'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              {t('grid.viewFlat')}
            </button>
          </div>

          {viewMode !== 'groups' && (
            <div className="flex items-center gap-2.5 text-slate-400">
              <span className="font-mono text-slate-300">{assets.length} items</span>
              <button onClick={onSelectAll} className="hover:text-indigo-300 cursor-pointer">
                {t('grid.selectAll')}
              </button>
              {selectedIds.length > 0 && (
                <button onClick={onClearSelection} className="hover:text-slate-200 cursor-pointer">
                  {t('grid.clearSelection')} ({selectedIds.length})
                </button>
              )}
            </div>
          )}
        </div>

        {/* Right Controls: Sensitivity (in stacked), Aspect Toggle, Card Size Slider */}
        <div className="flex items-center gap-3">
          {viewMode === 'stacked' && (
            <div className="hidden lg:inline-flex items-center rounded-md bg-[#090c12] p-0.5 border border-white/[0.08]">
              {(['strict', 'balanced', 'broad'] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => onChangeSensitivity(s)}
                  className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer transition ${
                    sensitivity === s
                      ? 'bg-indigo-500/35 text-indigo-200'
                      : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  {t(`dup.sens_${s}`)}
                </button>
              ))}
            </div>
          )}

          <button
            onClick={() => onChangeAspectMode(aspectMode === 'cover' ? 'contain' : 'cover')}
            title={aspectMode === 'cover' ? t('grid.aspectContain') : t('grid.aspectCover')}
            className={`px-2 py-1 rounded-md border flex items-center gap-1 cursor-pointer transition ${
              aspectMode === 'contain'
                ? 'bg-cyan-500/20 border-cyan-400/45 text-cyan-200'
                : 'bg-[#090c12] border-white/[0.09] text-slate-400 hover:text-slate-200'
            }`}
          >
            {aspectMode === 'contain' ? (
              <Maximize2 className="w-3.5 h-3.5" />
            ) : (
              <Crop className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">
              {aspectMode === 'contain' ? t('grid.aspectContain') : t('grid.aspectCover')}
            </span>
          </button>

          {viewMode !== 'groups' && (
            <div className="hidden md:flex items-center gap-1.5 text-slate-500">
              <span className="text-[10px] font-mono">S</span>
              <input
                type="range"
                min={140}
                max={300}
                step={20}
                value={cardSize}
                onChange={(e) => onChangeCardSize(Number(e.target.value))}
                className="w-20 accent-indigo-500 cursor-pointer"
              />
              <span className="text-[10px] font-mono">XL</span>
            </div>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      {viewMode === 'groups' ? (
        <DuplicatesView
          burstGroups={burstGroups}
          allAssetsMap={allAssetsMap}
          totalReclaimableBytes={totalReclaimableBytes}
          sensitivity={sensitivity}
          aspectMode={aspectMode}
          isPro={isPro}
          t={t}
          onChangeSensitivity={onChangeSensitivity}
          onTogglePick={onTogglePick}
          onPreview={onPreview}
          onContextMenu={onContextMenu}
          onComparePair={onComparePair}
          onTrashIds={onTrashIds}
          onAutoCleanAllGroups={onAutoCleanAllGroups}
          onOpenLicense={onOpenLicense}
        />
      ) : (
        <div
          ref={scrollRef}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          className="flex-1 overflow-y-auto p-4 pb-24"
        >
          {canVirtualize && topPad > 0 && <div style={{ height: topPad }} />}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              gap: `${gap}px`,
            }}
          >
            {visibleSlice.map((asset) => {
              const burst = asset.burstGroupId ? burstMap.get(asset.burstGroupId) : undefined;
              const isExpandedHere =
                viewMode === 'stacked' && burst && expandedGroupId === burst.id;

              if (isExpandedHere && burst) {
                const members = burst.assetIds
                  .map((id) => allAssetsMap.get(id))
                  .filter((a): a is AssetRecord => Boolean(a));
                const style = getReasonStyle(burst.reason);
                const keepIds = new Set<string>([burst.representativeId]);
                for (const m of members) {
                  if (m.picked) keepIds.add(m.id);
                }
                const trashTargets = members.filter((m) => !keepIds.has(m.id));
                const stackMeta = getStackBadgeMeta(burst);

                return (
                  <div
                    key={`expanded_${burst.id}`}
                    style={{ gridColumn: '1 / -1' }}
                    className={`rounded-2xl border-2 ${style.border} bg-[#0e1422] overflow-hidden shadow-2xl`}
                  >
                    <div
                      className={`px-4 py-2.5 border-b border-white/[0.08] ${style.headerBg} flex flex-wrap items-center justify-between gap-2`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="px-2 py-0.5 rounded font-mono text-[11px] font-bold bg-black/50 text-white">
                          #G{burst.groupNumber}
                        </span>
                        <span className={`px-2 py-0.5 rounded border text-[11px] font-semibold ${style.pill}`}>
                          {stackMeta.label}
                        </span>
                        <span className="text-[11px] font-mono text-emerald-300">
                          {t('dup.saveSpace')} {formatBytesCompact(burst.reclaimableBytes)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {members.length >= 2 && (
                          <button
                            onClick={() => onComparePair(members[0].id, members[1].id)}
                            className="px-2.5 py-1 rounded-lg bg-indigo-500/25 hover:bg-indigo-500/40 border border-indigo-400/40 text-indigo-100 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <GitCompareArrows className="w-3 h-3" />
                            {t('dup.compareTwo')}
                          </button>
                        )}
                        <button
                          disabled={trashTargets.length === 0}
                          onClick={() => {
                            onTrashIds(trashTargets.map((x) => x.id));
                            setExpandedGroupId(null);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-rose-600/90 hover:bg-rose-500 disabled:opacity-35 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          {t('dup.keepBestTrashRest', { n: trashTargets.length })}
                        </button>
                        <button
                          onClick={() => setExpandedGroupId(null)}
                          className="px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-slate-200 text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                          {t('grid.stackCollapse')}
                        </button>
                      </div>
                    </div>
                    <div
                      className="p-3.5"
                      style={{
                        display: 'grid',
                        gridTemplateColumns: `repeat(${Math.min(columns, Math.max(2, members.length))}, minmax(0, 1fr))`,
                        gap: '12px',
                      }}
                    >
                      {members.map((m) =>
                        renderSingleCard(m, { inInlinePanel: true, groupForPanel: burst }),
                      )}
                    </div>
                  </div>
                );
              }

              return renderSingleCard(asset);
            })}
          </div>

          {canVirtualize && bottomPad > 0 && <div style={{ height: bottomPad }} />}

          <div className="mt-4 text-center text-[10px] text-slate-600 font-mono">
            {t('grid.shortcutsHint')}
          </div>
        </div>
      )}

      {/* Floating Multi-Select Action Dock */}
      {selectedIds.length > 0 && viewMode !== 'groups' && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-30 bg-[#161d2e]/95 backdrop-blur-md border border-indigo-400/35 rounded-xl px-4 py-2.5 shadow-2xl flex items-center gap-3">
          <span className="text-xs font-semibold text-indigo-200 font-mono">
            {selectedIds.length} {t('grid.selectedCount')}
          </span>
          <div className="h-4 w-px bg-white/15" />
          {selectedIds.length === 2 && (
            <button
              onClick={onCompareSelected}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              {t('grid.compareSelected')}
            </button>
          )}
          <button
            onClick={onSanitizeSelected}
            className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            {t('grid.sanitizeSelected')}
          </button>
          <button
            onClick={() => onTrashIds(selectedIds)}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t('grid.trashSelected')}
          </button>
        </div>
      )}
    </div>
  );
};
