import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Columns2,
  GitCompareArrows,
  Lock,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AssetDiffReport, AssetRecord } from '../../core/types.js';

interface CompareStudioProps {
  assetA: AssetRecord | null;
  assetB: AssetRecord | null;
  candidates: AssetRecord[];
  diffReport: AssetDiffReport | null;
  isPro: boolean;
  t: (k: string, v?: Record<string, string | number>) => string;
  onOpenLicense: (reason?: string) => void;
  onSwap: () => void;
  onSelectA: (id: string) => void;
  onSelectB: (id: string) => void;
  onTogglePick: (id: string) => void;
  onTrashAsset: (id: string) => Promise<void>;
}

export const CompareStudio: React.FC<CompareStudioProps> = ({
  assetA,
  assetB,
  candidates,
  diffReport,
  isPro,
  t,
  onOpenLicense,
  onSwap,
  onSelectA,
  onSelectB,
  onTogglePick,
  onTrashAsset,
}) => {
  const [mode, setMode] = useState<'side' | 'swipe'>('side');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [swipePos, setSwipePos] = useState(50);
  const [onlyChanges, setOnlyChanges] = useState(true);
  const dragging = useRef(false);
  const lastPos = useRef({ x: 0, y: 0 });

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [assetA?.id, assetB?.id]);

  if (!assetA || !assetB) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center text-center p-10 text-slate-400">
        <GitCompareArrows className="w-12 h-12 mb-4 text-indigo-400/50" />
        <h2 className="text-base font-semibold text-slate-200 mb-2">{t('compare.title')}</h2>
        <p className="text-xs max-w-md text-slate-400 leading-relaxed">{t('compare.needTwo')}</p>
      </div>
    );
  }

  const srcA = `gv-file://asset?id=${encodeURIComponent(assetA.id)}`;
  const srcB = `gv-file://asset?id=${encodeURIComponent(assetB.id)}`;

  const handleWheel: React.WheelEventHandler = (e) => {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    setZoom((z) => Math.max(0.5, Math.min(8, Number((z * delta).toFixed(2)))));
  };

  const handleMouseDown: React.MouseEventHandler = (e) => {
    dragging.current = true;
    lastPos.current = { x: e.clientX, y: e.clientY };
  };

  const handleMouseMove: React.MouseEventHandler = (e) => {
    if (!dragging.current) return;
    const dx = e.clientX - lastPos.current.x;
    const dy = e.clientY - lastPos.current.y;
    lastPos.current = { x: e.clientX, y: e.clientY };
    setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
  };

  const stopDrag = () => {
    dragging.current = false;
  };

  const imgStyle: React.CSSProperties = {
    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
    transformOrigin: 'center center',
  };

  const visibleParams = diffReport
    ? onlyChanges
      ? diffReport.paramRows.filter((r) => r.changed)
      : diffReport.paramRows
    : [];

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-[#0b0e14]">
      {/* Toolbar */}
      <div className="px-4 py-2.5 border-b border-white/[0.07] bg-[#101520] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg bg-[#0b0e14] p-0.5 border border-white/[0.08]">
            <button
              onClick={() => setMode('side')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                mode === 'side' ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5" />
              {t('compare.modeSide')}
            </button>
            <button
              onClick={() => (isPro ? setMode('swipe') : onOpenLicense(t('license.contextCompare')))}
              className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                mode === 'swipe'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {!isPro && <Lock className="w-3 h-3 text-amber-400" />}
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {t('compare.modeSwipe')}
            </button>
          </div>

          <button
            onClick={onSwap}
            className="px-2.5 py-1 rounded-md text-xs bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 cursor-pointer"
          >
            A ⇄ B
          </button>

          <button
            onClick={() => onTogglePick(assetA.id)}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1 border transition cursor-pointer ${
              assetA.picked
                ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                : 'bg-white/[0.04] border-white/[0.08] text-slate-300 hover:text-emerald-200'
            }`}
          >
            <Check className="w-3 h-3" /> {t('compare.pickA')}
          </button>
          <button
            onClick={() => onTogglePick(assetB.id)}
            className={`px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1 border transition cursor-pointer ${
              assetB.picked
                ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                : 'bg-white/[0.04] border-white/[0.08] text-slate-300 hover:text-emerald-200'
            }`}
          >
            <Check className="w-3 h-3" /> {t('compare.pickB')}
          </button>
          <button
            onClick={async () => {
              const nextCandidate = candidates.find(
                (c) => c.id !== assetA.id && c.id !== assetB.id,
              );
              await onTrashAsset(assetB.id);
              if (nextCandidate) onSelectB(nextCandidate.id);
            }}
            className="px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1 bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/35 text-rose-200 transition cursor-pointer"
          >
            <Trash2 className="w-3 h-3" /> {t('compare.trashBNext')}
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setZoom((z) => Math.max(0.5, Number((z / 1.25).toFixed(2))))}
            className="p-1.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="text-xs font-mono text-indigo-300 w-12 text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            onClick={() => setZoom((z) => Math.min(8, Number((z * 1.25).toFixed(2))))}
            className="p-1.5 rounded bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="px-2 py-1 rounded text-xs bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            {t('compare.zoomReset')}
          </button>
        </div>
      </div>

      {/* Sync Zoom Viewport */}
      <div
        className="h-[46%] min-h-[240px] border-b border-white/[0.08] relative select-none overflow-hidden bg-[#07090e]"
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={stopDrag}
        onMouseLeave={stopDrag}
      >
        {mode === 'side' ? (
          <div className="grid grid-cols-2 h-full divide-x divide-white/[0.08]">
            {[
              { tag: 'A', asset: assetA, src: srcA, color: 'bg-indigo-600' },
              { tag: 'B', asset: assetB, src: srcB, color: 'bg-cyan-600' },
            ].map((pane) => (
              <div
                key={pane.tag}
                className="relative h-full w-full overflow-hidden flex items-center justify-center cursor-grab active:cursor-grabbing"
              >
                <div className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5 bg-black/75 backdrop-blur-sm px-2.5 py-1 rounded-md border border-white/10">
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold text-white ${pane.color}`}>
                    {pane.tag}
                  </span>
                  <span className="text-[11px] font-mono text-slate-200 truncate max-w-[220px]">
                    {pane.asset.fileName}
                  </span>
                </div>
                <img
                  src={pane.src}
                  alt={pane.asset.fileName}
                  draggable={false}
                  style={imgStyle}
                  className={`max-h-full max-w-full object-contain transition-transform duration-75 ${
                    zoom >= 2 ? 'pixel-crisp' : ''
                  }`}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="relative h-full w-full flex items-center justify-center overflow-hidden">
            <img
              src={srcB}
              alt={assetB.fileName}
              draggable={false}
              style={imgStyle}
              className={`max-h-full max-w-full object-contain ${zoom >= 2 ? 'pixel-crisp' : ''}`}
            />
            <div
              className="absolute inset-0 flex items-center justify-center overflow-hidden pointer-events-none"
              style={{ clipPath: `inset(0 ${100 - swipePos}% 0 0)` }}
            >
              <img
                src={srcA}
                alt={assetA.fileName}
                draggable={false}
                style={imgStyle}
                className={`max-h-full max-w-full object-contain ${zoom >= 2 ? 'pixel-crisp' : ''}`}
              />
            </div>
            {/* Divider line */}
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-cyan-400 shadow-[0_0_12px_rgba(34,211,238,0.9)] pointer-events-none"
              style={{ left: `${swipePos}%` }}
            />
            <input
              type="range"
              min={0}
              max={100}
              value={swipePos}
              onChange={(e) => setSwipePos(Number(e.target.value))}
              className="absolute bottom-4 left-1/2 -translate-x-1/2 w-72 accent-cyan-400 cursor-ew-resize z-20"
            />
            <div className="absolute top-3 left-3 bg-indigo-600/90 text-white text-[11px] font-mono px-2 py-0.5 rounded">
              A: {assetA.fileName}
            </div>
            <div className="absolute top-3 right-3 bg-cyan-600/90 text-white text-[11px] font-mono px-2 py-0.5 rounded">
              B: {assetB.fileName}
            </div>
          </div>
        )}
      </div>

      {/* Tournament Candidate Filmstrip */}
      {candidates.length > 1 && (
        <div className="px-4 py-2 border-b border-white/[0.07] bg-[#0e131d] flex items-center gap-3 shrink-0">
          <div className="text-[10px] font-mono text-slate-500 shrink-0 max-w-[140px] leading-tight">
            {t('compare.filmstripHint')}
          </div>
          <div className="flex-1 flex items-center gap-2 overflow-x-auto py-0.5">
            {candidates.slice(0, 30).map((cand) => {
              const isA = cand.id === assetA.id;
              const isB = cand.id === assetB.id;
              return (
                <button
                  key={cand.id}
                  onClick={(e) => {
                    if (e.shiftKey) onSelectA(cand.id);
                    else onSelectB(cand.id);
                  }}
                  title={cand.fileName}
                  className={`relative w-12 h-12 rounded-lg overflow-hidden shrink-0 border-2 transition cursor-pointer bg-black ${
                    isA
                      ? 'border-indigo-400 ring-1 ring-indigo-400/50'
                      : isB
                        ? 'border-cyan-400 ring-1 ring-cyan-400/50'
                        : cand.picked
                          ? 'border-emerald-500/70'
                          : 'border-white/10 opacity-75 hover:opacity-100 hover:border-white/30'
                  }`}
                >
                  <img
                    src={cand.thumbUrl || `gv-file://asset?id=${encodeURIComponent(cand.id)}`}
                    alt={cand.fileName}
                    className="w-full h-full object-cover"
                  />
                  {isA && (
                    <span className="absolute top-0.5 left-0.5 px-1 rounded text-[8px] font-bold bg-indigo-600 text-white">
                      A
                    </span>
                  )}
                  {isB && (
                    <span className="absolute top-0.5 left-0.5 px-1 rounded text-[8px] font-bold bg-cyan-600 text-white">
                      B
                    </span>
                  )}
                  {cand.picked && !isA && !isB && (
                    <span className="absolute bottom-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 text-slate-950 flex items-center justify-center">
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Structured Parameter & ComfyUI Node Diff Panel */}
      <div className="flex-1 overflow-y-auto p-4 relative">
        {!isPro && (
          <div className="absolute inset-0 z-20 bg-[#0b0e14]/82 backdrop-blur-[3px] flex flex-col items-center justify-center p-6 text-center">
            <Lock className="w-8 h-8 text-amber-400 mb-2" />
            <p className="text-sm font-semibold text-slate-100 mb-1">{t('compare.proOverlay')}</p>
            <p className="text-xs text-slate-400 mb-4 max-w-md">
              {diffReport
                ? `${diffReport.totalDifferences} ${t('compare.differences')} detected between A & B`
                : ''}
            </p>
            <button
              onClick={() => onOpenLicense(t('license.contextCompare'))}
              className="px-4 py-2 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 font-semibold text-xs shadow-lg hover:brightness-110 transition cursor-pointer"
            >
              {t('license.unlockPro')}
            </button>
          </div>
        )}

        {diffReport && (
          <div className="space-y-4 max-w-5xl mx-auto">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-200">{t('compare.promptDiff')}</span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-indigo-500/20 text-indigo-300 border border-indigo-400/30">
                  {diffReport.totalDifferences} {t('compare.differences')}
                </span>
              </div>
              <label className="flex items-center gap-1.5 text-xs text-slate-400 cursor-pointer">
                <input
                  type="checkbox"
                  checked={onlyChanges}
                  onChange={(e) => setOnlyChanges(e.target.checked)}
                  className="accent-indigo-500"
                />
                {t('compare.onlyChanges')}
              </label>
            </div>

            {/* Prompt Token Diff Chips */}
            <div className="bg-[#101520] border border-white/[0.07] rounded-lg p-3 flex flex-wrap gap-1.5 font-mono text-xs">
              {diffReport.positiveTokens
                .filter((tok) => (!onlyChanges ? true : tok.status !== 'unchanged'))
                .map((tok, i) => {
                  if (tok.status === 'added') {
                    return (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-200"
                      >
                        + {tok.token}
                      </span>
                    );
                  }
                  if (tok.status === 'removed') {
                    return (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-rose-200 line-through"
                      >
                        - {tok.token}
                      </span>
                    );
                  }
                  if (tok.status === 'weight_changed') {
                    return (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-200"
                      >
                        ~ {tok.token} ({tok.weightA} → {tok.weightB})
                      </span>
                    );
                  }
                  return (
                    <span
                      key={i}
                      className="px-2 py-0.5 rounded bg-white/[0.04] text-slate-400"
                    >
                      {tok.token}
                    </span>
                  );
                })}
            </div>

            {/* Parameters + LoRA Side-by-Side */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="bg-[#101520] border border-white/[0.07] rounded-lg overflow-hidden">
                <div className="px-3 py-2 border-b border-white/[0.06] text-xs font-semibold text-slate-300">
                  {t('compare.paramDiff')}
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-black/25 text-slate-500 text-left">
                      <th className="px-3 py-1.5 font-medium">Param</th>
                      <th className="px-3 py-1.5 font-medium text-indigo-300">Image A</th>
                      <th className="px-3 py-1.5 font-medium text-cyan-300">Image B</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05] font-mono">
                    {visibleParams.map((r) => (
                      <tr key={r.field} className={r.changed ? 'bg-amber-500/[0.06]' : ''}>
                        <td className="px-3 py-1.5 text-slate-400 font-sans">{t(r.labelKey)}</td>
                        <td className="px-3 py-1.5 text-slate-200">{r.valueA}</td>
                        <td className={`px-3 py-1.5 ${r.changed ? 'text-amber-300 font-semibold' : 'text-slate-200'}`}>
                          {r.valueB}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* LoRA & ComfyUI Node Diff */}
              <div className="space-y-4">
                {diffReport.loraDiffs.length > 0 && (
                  <div className="bg-[#101520] border border-white/[0.07] rounded-lg p-3">
                    <div className="text-xs font-semibold text-slate-300 mb-2">
                      {t('compare.loraDiff')}
                    </div>
                    <div className="space-y-1.5 font-mono text-xs">
                      {diffReport.loraDiffs.map((l) => (
                        <div
                          key={l.name}
                          className={`px-2.5 py-1.5 rounded flex items-center justify-between ${
                            l.status === 'added'
                              ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30'
                              : l.status === 'removed'
                                ? 'bg-rose-500/15 text-rose-200 border border-rose-500/30'
                                : l.status === 'modified'
                                  ? 'bg-amber-500/15 text-amber-200 border border-amber-500/30'
                                  : 'bg-white/[0.03] text-slate-400'
                          }`}
                        >
                          <span className="truncate mr-2">{l.name}</span>
                          <span className="shrink-0">
                            {l.status === 'added'
                              ? `+ ${l.strengthB}`
                              : l.status === 'removed'
                                ? `- ${l.strengthA}`
                                : l.status === 'modified'
                                  ? `${l.strengthA} → ${l.strengthB}`
                                  : l.strengthA}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {diffReport.comfyNodeDiffs.length > 0 && (
                  <div className="bg-[#101520] border border-white/[0.07] rounded-lg p-3">
                    <div className="text-xs font-semibold text-slate-300 mb-2">
                      {t('compare.nodeDiff')}
                    </div>
                    <div className="space-y-2 text-xs font-mono">
                      {diffReport.comfyNodeDiffs.map((nd) => (
                        <div
                          key={nd.nodeKey}
                          className="bg-[#0b0e14] border border-white/[0.06] rounded p-2"
                        >
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-indigo-300 font-semibold">{nd.nodeKey}</span>
                            <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                              {nd.status}
                            </span>
                          </div>
                          {nd.changes.map((c, idx) => (
                            <div key={idx} className="text-[11px] text-slate-300 truncate">
                              <span className="text-slate-500">{c.param}:</span>{' '}
                              <span className="text-rose-300">{c.valueA.slice(0, 40)}</span> →{' '}
                              <span className="text-emerald-300">{c.valueB.slice(0, 40)}</span>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
