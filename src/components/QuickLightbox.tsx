import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Film,
  FileJson,
  GitCompareArrows,
  RotateCcw,
  Star,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { AssetRecord } from '../../core/types.js';

interface QuickLightboxProps {
  asset: AssetRecord | null;
  assets: AssetRecord[];
  t: (k: string, v?: Record<string, string | number>) => string;
  onClose: () => void;
  onNavigate: (id: string) => void;
  onRate: (id: string, rating: number) => void;
  onTogglePick: (id: string) => void;
  onCopyCleanImage: (id: string) => void;
  onSetCompareA: (id: string) => void;
  onSetCompareB: (id: string) => void;
  onTrash: (id: string) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const QuickLightbox: React.FC<QuickLightboxProps> = ({
  asset,
  assets,
  t,
  onClose,
  onNavigate,
  onRate,
  onTogglePick,
  onCopyCleanImage,
  onSetCompareA,
  onSetCompareB,
  onTrash,
}) => {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [videoError, setVideoError] = useState(false);
  const dragging = useRef(false);
  const lastPos = useRef({ x: 0, y: 0 });

  useEffect(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setVideoError(false);
  }, [asset?.id]);

  useEffect(() => {
    if (!asset) return;
    const idx = assets.findIndex((a) => a.id === asset.id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'ArrowRight' && idx >= 0 && idx < assets.length - 1) {
        e.preventDefault();
        onNavigate(assets[idx + 1].id);
      } else if (e.key === 'ArrowLeft' && idx > 0) {
        e.preventDefault();
        onNavigate(assets[idx - 1].id);
      } else if (/^[0-5]$/.test(e.key)) {
        onRate(asset.id, Number(e.key));
      } else if (e.key === 'p' || e.key === 'P') {
        onTogglePick(asset.id);
      } else if (e.key === 'Delete') {
        const nextId = assets[idx + 1]?.id ?? assets[idx - 1]?.id;
        onTrash(asset.id);
        if (nextId) onNavigate(nextId);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [asset, assets, onClose, onNavigate, onRate, onTogglePick, onTrash]);

  if (!asset) return null;

  const idx = assets.findIndex((a) => a.id === asset.id);
  const isImage = asset.format === 'png' || asset.format === 'webp' || asset.format === 'jpeg';
  const isVideo = asset.format === 'mp4' || asset.format === 'webm';
  const mediaSrc = `gv-file://asset?id=${encodeURIComponent(asset.id)}`;

  const handleWheel: React.WheelEventHandler = (e) => {
    if (!isImage) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 1.2 : 1 / 1.2;
    setZoom((z) => Math.max(0.5, Math.min(6, Number((z * delta).toFixed(2)))));
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/92 backdrop-blur-md flex flex-col select-none"
      onWheel={handleWheel}
    >
      {/* Top Bar */}
      <div className="h-13 px-4 border-b border-white/[0.08] bg-[#0b0e14]/85 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-indigo-600/80 text-white">
            {asset.metadata.generator}
          </span>
          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase bg-white/10 text-slate-200">
            {asset.format}
          </span>
          <span className="text-xs font-semibold text-slate-100 truncate">{asset.fileName}</span>
          <span className="text-[11px] font-mono text-slate-400 shrink-0">
            {asset.metadata.width > 0 ? `${asset.metadata.width}×${asset.metadata.height} · ` : ''}
            {formatBytes(asset.sizeBytes)}
            {idx >= 0 ? ` · ${idx + 1}/${assets.length}` : ''}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isImage && (
            <>
              <button
                onClick={() => setZoom((z) => Math.max(0.5, Number((z / 1.25).toFixed(2))))}
                className="p-1.5 rounded bg-white/[0.07] hover:bg-white/[0.14] text-slate-200 cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-xs font-mono text-indigo-300 w-12 text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                onClick={() => setZoom((z) => Math.min(6, Number((z * 1.25).toFixed(2))))}
                className="p-1.5 rounded bg-white/[0.07] hover:bg-white/[0.14] text-slate-200 cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
                className="px-2 py-1 rounded text-[11px] bg-white/[0.07] hover:bg-white/[0.14] text-slate-200 flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> {t('lightbox.fit')}
              </button>
              <button
                onClick={() => {
                  setZoom(2);
                  setPan({ x: 0, y: 0 });
                }}
                className="px-2 py-1 rounded text-[11px] bg-white/[0.07] hover:bg-white/[0.14] text-slate-200 cursor-pointer"
              >
                200%
              </button>
            </>
          )}
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.18] text-slate-200 cursor-pointer ml-2"
            title="Close (Esc / Space)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Main Viewport */}
      <div
        className={`flex-1 relative flex items-center justify-center overflow-hidden ${
          isImage && zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
        onMouseDown={(e) => {
          if (!isImage || zoom <= 1) return;
          dragging.current = true;
          lastPos.current = { x: e.clientX, y: e.clientY };
        }}
        onMouseMove={(e) => {
          if (!dragging.current) return;
          const dx = e.clientX - lastPos.current.x;
          const dy = e.clientY - lastPos.current.y;
          lastPos.current = { x: e.clientX, y: e.clientY };
          setPan((p) => ({ x: p.x + dx, y: p.y + dy }));
        }}
        onMouseUp={() => {
          dragging.current = false;
        }}
        onMouseLeave={() => {
          dragging.current = false;
        }}
      >
        {idx > 0 && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onNavigate(assets[idx - 1].id);
            }}
            className="absolute left-4 z-10 p-3 rounded-full bg-black/60 hover:bg-indigo-600/80 border border-white/15 text-white transition cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
        )}

        {isImage && (
          <img
            src={mediaSrc}
            alt={asset.fileName}
            draggable={false}
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
            className={`max-h-[92%] max-w-[92%] object-contain transition-transform duration-75 ${
              zoom >= 2 ? 'pixel-crisp' : ''
            }`}
          />
        )}

        {isVideo && !videoError && (
          <video
            key={asset.id}
            src={mediaSrc}
            controls
            autoPlay
            loop
            muted
            playsInline
            onError={() => setVideoError(true)}
            className="max-h-[90%] max-w-[90%] rounded-lg shadow-2xl"
          />
        )}

        {isVideo && videoError && (
          <div className="flex flex-col items-center justify-center gap-3 p-8 rounded-2xl bg-[#111622] border border-white/[0.1] text-cyan-300">
            <Film className="w-12 h-12 opacity-80" />
            <div className="text-sm font-semibold text-slate-200">{asset.fileName}</div>
            <div className="text-xs font-mono text-slate-400">
              {asset.format.toUpperCase()} · {asset.metadata.width}×{asset.metadata.height} ·{' '}
              {t('inspector.videoFallback')}
            </div>
          </div>
        )}

        {asset.format === 'json' && (
          <div className="max-w-3xl w-full max-h-[80%] overflow-auto bg-[#0e131e] border border-white/[0.12] rounded-xl p-5 font-mono text-xs text-slate-300">
            <div className="flex items-center gap-2 text-indigo-300 font-semibold mb-3">
              <FileJson className="w-4 h-4" />
              ComfyUI Workflow ({asset.metadata.comfyNodes?.length ?? 0} nodes)
            </div>
            <pre className="whitespace-pre-wrap break-all text-[11px]">
              {(asset.metadata.rawWorkflowJson || asset.metadata.rawPromptJson || '').slice(0, 12000)}
            </pre>
          </div>
        )}

        {idx >= 0 && idx < assets.length - 1 && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onNavigate(assets[idx + 1].id);
            }}
            className="absolute right-4 z-10 p-3 rounded-full bg-black/60 hover:bg-indigo-600/80 border border-white/15 text-white transition cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Bottom Action HUD */}
      <div className="h-14 px-5 border-t border-white/[0.08] bg-[#0b0e14]/90 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1">
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                onClick={() => onRate(asset.id, asset.rating === star ? 0 : star)}
                className="p-1 hover:scale-110 transition cursor-pointer"
              >
                <Star
                  className={`w-4 h-4 ${
                    star <= asset.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-600'
                  }`}
                />
              </button>
            ))}
          </div>

          <button
            onClick={() => onTogglePick(asset.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer border ${
              asset.picked
                ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                : 'bg-white/[0.06] border-white/[0.1] text-slate-200 hover:bg-white/[0.12]'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
            {asset.picked ? 'Picked' : 'Pick (P)'}
          </button>
        </div>

        <div className="flex items-center gap-2">
          {isImage && (
            <button
              onClick={() => onCopyCleanImage(asset.id)}
              className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <ClipboardCopy className="w-3.5 h-3.5" />
              {t('inspector.copyClean')}
            </button>
          )}
          <button
            onClick={() => {
              onSetCompareA(asset.id);
              onClose();
            }}
            className="px-3 py-1.5 rounded-lg bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-400/40 text-indigo-200 text-xs font-medium flex items-center gap-1 cursor-pointer"
          >
            <GitCompareArrows className="w-3.5 h-3.5" /> {t('inspector.setA')}
          </button>
          <button
            onClick={() => {
              onSetCompareB(asset.id);
              onClose();
            }}
            className="px-3 py-1.5 rounded-lg bg-cyan-600/25 hover:bg-cyan-600/40 border border-cyan-400/40 text-cyan-200 text-xs font-medium flex items-center gap-1 cursor-pointer"
          >
            <GitCompareArrows className="w-3.5 h-3.5" /> {t('inspector.setB')}
          </button>
          <button
            onClick={() => {
              const nextId = assets[idx + 1]?.id ?? assets[idx - 1]?.id;
              onTrash(asset.id);
              if (nextId) onNavigate(nextId);
              else onClose();
            }}
            className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> Del
          </button>
        </div>
      </div>
    </div>
  );
};
