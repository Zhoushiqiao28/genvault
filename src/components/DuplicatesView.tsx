import React from 'react';
import {
  Check,
  CopyCheck,
  GitCompareArrows,
  Layers,
  Lock,
  ScanEye,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import type {
  AssetRecord,
  BurstGroup,
  BurstReason,
  BurstSensitivity,
} from '../../core/types.js';

interface DuplicatesViewProps {
  burstGroups: BurstGroup[];
  allAssetsMap: Map<string, AssetRecord>;
  totalReclaimableBytes: number;
  sensitivity: BurstSensitivity;
  aspectMode: 'cover' | 'contain';
  isPro: boolean;
  t: (k: string, v?: Record<string, string | number>) => string;
  onChangeSensitivity: (s: BurstSensitivity) => void;
  onTogglePick: (id: string) => void;
  onPreview: (asset: AssetRecord) => void;
  onContextMenu: (e: React.MouseEvent, asset: AssetRecord) => void;
  onComparePair: (idA: string, idB: string) => void;
  onTrashIds: (ids: string[]) => void;
  onAutoCleanAllGroups: () => void;
  onOpenLicense: (reason?: string) => void;
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function getReasonStyle(reason: BurstReason) {
  if (reason === 'exact_duplicate') {
    return {
      pill: 'bg-rose-500/20 text-rose-200 border-rose-500/45',
      border: 'border-rose-500/30',
      headerBg: 'bg-rose-950/20',
      icon: CopyCheck,
    };
  }
  if (reason === 'visual_similar') {
    return {
      pill: 'bg-cyan-500/20 text-cyan-200 border-cyan-500/45',
      border: 'border-cyan-500/25',
      headerBg: 'bg-cyan-950/15',
      icon: ScanEye,
    };
  }
  return {
    pill: 'bg-indigo-500/20 text-indigo-200 border-indigo-400/45',
    border: 'border-indigo-500/25',
    headerBg: 'bg-indigo-950/20',
    icon: Layers,
  };
}

export const DuplicatesView: React.FC<DuplicatesViewProps> = ({
  burstGroups,
  allAssetsMap,
  totalReclaimableBytes,
  sensitivity,
  aspectMode,
  isPro,
  t,
  onChangeSensitivity,
  onTogglePick,
  onPreview,
  onContextMenu,
  onComparePair,
  onTrashIds,
  onAutoCleanAllGroups,
  onOpenLicense,
}) => {
  const getReasonLabel = (g: BurstGroup) => {
    if (g.reason === 'exact_duplicate') return t('dup.reasonExact');
    if (g.reason === 'visual_similar') return `${t('dup.reasonVisual')} ${g.similarityPct}%`;
    return t('dup.reasonSeed');
  };

  if (burstGroups.length === 0) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-10 text-center bg-[#0b0e14]">
        <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mb-4">
          <Sparkles className="w-7 h-7 text-emerald-300" />
        </div>
        <h3 className="text-base font-bold text-slate-100 mb-1">{t('dup.emptyTitle')}</h3>
        <p className="text-xs text-slate-400 max-w-md mb-4">{t('dup.emptyDesc')}</p>
        <div className="inline-flex rounded-lg bg-[#101520] p-1 border border-white/[0.08] gap-1">
          {(['strict', 'balanced', 'broad'] as const).map((s) => (
            <button
              key={s}
              onClick={() => onChangeSensitivity(s)}
              className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
                sensitivity === s
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t(`dup.sens_${s}`)}
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 pb-16 space-y-4 bg-[#0b0e14]">
      {/* Summary Header */}
      <div className="bg-[#101520] border border-white/[0.08] rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-5">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
              {t('dup.groupsCount')}
            </div>
            <div className="text-lg font-bold font-mono text-white">
              {burstGroups.length}
            </div>
          </div>
          <div className="h-8 w-px bg-white/10" />
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
              {t('dup.reclaimable')}
            </div>
            <div className="text-lg font-bold font-mono text-emerald-300">
              {formatBytesCompact(totalReclaimableBytes)}
            </div>
          </div>
          <div className="h-8 w-px bg-white/10 hidden sm:block" />
          <div className="hidden sm:flex items-center gap-2">
            <span className="text-[11px] text-slate-400">{t('dup.sensitivity')}:</span>
            <div className="inline-flex rounded-lg bg-[#090c12] p-0.5 border border-white/[0.08]">
              {(['strict', 'balanced', 'broad'] as const).map((s) => (
                <button
                  key={s}
                  onClick={() => onChangeSensitivity(s)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition ${
                    sensitivity === s
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t(`dup.sens_${s}`)}
                </button>
              ))}
            </div>
          </div>
        </div>

        <button
          onClick={() =>
            isPro
              ? onAutoCleanAllGroups()
              : onOpenLicense(
                  t('license.contextDuplicates', {
                    g: burstGroups.length,
                    size: formatBytesCompact(totalReclaimableBytes),
                  }),
                )
          }
          className="px-4 py-2 rounded-lg bg-gradient-to-r from-rose-600 to-orange-500 hover:brightness-110 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg transition cursor-pointer"
        >
          {!isPro && <Lock className="w-3.5 h-3.5" />}
          <Trash2 className="w-3.5 h-3.5" />
          {t('dup.autoCleanAll')}
        </button>
      </div>

      {/* Group Rows */}
      <div className="space-y-4">
        {burstGroups.map((g) => {
          const members = g.assetIds
            .map((id) => allAssetsMap.get(id))
            .filter((a): a is AssetRecord => Boolean(a));
          if (members.length < 2) return null;

          const style = getReasonStyle(g.reason);
          const ReasonIcon = style.icon;
          const keepIds = new Set<string>([g.representativeId]);
          for (const m of members) {
            if (m.picked) keepIds.add(m.id);
          }
          const trashTargets = members.filter((m) => !keepIds.has(m.id));

          return (
            <section
              key={g.id}
              className={`rounded-xl border ${style.border} bg-[#101520] overflow-hidden shadow-lg`}
            >
              {/* Row Header */}
              <div
                className={`px-4 py-2.5 border-b border-white/[0.07] ${style.headerBg} flex flex-wrap items-center justify-between gap-2`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="px-2 py-0.5 rounded font-mono text-[11px] font-bold bg-black/50 text-slate-200 border border-white/10">
                    #G{g.groupNumber}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded border text-[11px] font-semibold flex items-center gap-1 ${style.pill}`}
                  >
                    <ReasonIcon className="w-3 h-3" />
                    {getReasonLabel(g)}
                  </span>
                  <span className="text-xs font-mono text-slate-300 shrink-0">
                    {g.count} {t('dup.items')} · {t('dup.saveSpace')}{' '}
                    <span className="text-emerald-300">{formatBytesCompact(g.reclaimableBytes)}</span>
                  </span>
                  <span className="hidden lg:inline text-[11px] text-slate-400 truncate max-w-sm">
                    {g.promptPreview}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => onComparePair(members[0].id, members[1].id)}
                    className="px-2.5 py-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/35 border border-indigo-400/35 text-indigo-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <GitCompareArrows className="w-3 h-3" />
                    {t('dup.compareTwo')}
                  </button>
                  <button
                    disabled={trashTargets.length === 0}
                    onClick={() => onTrashIds(trashTargets.map((x) => x.id))}
                    className="px-3 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 disabled:opacity-35 text-white text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    {t('dup.keepBestTrashRest', { n: trashTargets.length })}
                  </button>
                </div>
              </div>

              {/* Horizontal Wrapping Members Strip */}
              <div className="p-3.5 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3">
                {members.map((m) => {
                  const isKeep = keepIds.has(m.id);
                  const isRep = m.id === g.representativeId;
                  return (
                    <div
                      key={m.id}
                      data-asset-card="true"
                      onClick={() => onTogglePick(m.id)}
                      onDoubleClick={() => onPreview(m)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        onContextMenu(e, m);
                      }}
                      className={`rounded-xl overflow-hidden border transition cursor-pointer select-none ${
                        isKeep
                          ? 'border-emerald-400 ring-1 ring-emerald-500/40 bg-emerald-950/20'
                          : 'border-white/[0.08] bg-[#0b0e14] opacity-80 hover:opacity-100 hover:border-white/25'
                      }`}
                    >
                      <div className="aspect-square relative bg-[#070a10] flex items-center justify-center overflow-hidden">
                        <img
                          src={m.thumbUrl || `gv-file://asset?id=${encodeURIComponent(m.id)}`}
                          alt={m.fileName}
                          loading="lazy"
                          className={`w-full h-full ${
                            aspectMode === 'contain' ? 'object-contain' : 'object-cover'
                          }`}
                        />
                        <span
                          className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold flex items-center gap-0.5 ${
                            isKeep
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-black/75 text-slate-300 border border-white/10'
                          }`}
                        >
                          {isKeep ? (
                            <>
                              <Check className="w-2.5 h-2.5 stroke-[3]" />
                              {isRep && !m.picked ? 'BEST · KEEP' : 'PICK · KEEP'}
                            </>
                          ) : (
                            t('dup.trashCandidate')
                          )}
                        </span>
                        {m.rating > 0 && (
                          <span className="absolute bottom-1.5 left-1.5 px-1 py-0.5 rounded bg-black/75 flex items-center gap-0.5">
                            {Array.from({ length: m.rating }).map((_, idx) => (
                              <Star key={idx} className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                            ))}
                          </span>
                        )}
                      </div>
                      <div className="p-2 space-y-0.5">
                        <div className="text-[11px] font-medium text-slate-200 truncate" title={m.fileName}>
                          {m.fileName}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 truncate">
                          {m.metadata.width > 0 ? `${m.metadata.width}×${m.metadata.height} · ` : ''}
                          {formatBytesCompact(m.sizeBytes)}
                        </div>
                        {m.metadata.seed && (
                          <div className="text-[9px] font-mono text-indigo-300/80 truncate">
                            seed:{m.metadata.seed}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
