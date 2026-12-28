import React, { useEffect, useRef } from 'react';
import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  Copy,
  Eye,
  FileJson,
  FolderOpen,
  GitCompareArrows,
  Info,
  ScanSearch,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import type { AssetRecord } from '../../core/types.js';

export interface ContextMenuState {
  x: number;
  y: number;
  asset: AssetRecord;
}

export interface ToastMessage {
  id: number;
  type: 'success' | 'info' | 'error';
  text: string;
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  t: (k: string, v?: Record<string, string | number>) => string;
  onClose: () => void;
  onPreview: (asset: AssetRecord) => void;
  onTogglePick: (id: string) => void;
  onCopyCleanImage: (id: string) => void;
  onFindSimilar: (id: string) => void;
  onSetCompareA: (id: string) => void;
  onSetCompareB: (id: string) => void;
  onCopyText: (label: string, text: string) => void;
  onReveal: (filePath: string) => void;
  onTrash: (id: string) => void;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  menu,
  t,
  onClose,
  onPreview,
  onTogglePick,
  onCopyCleanImage,
  onFindSimilar,
  onSetCompareA,
  onSetCompareB,
  onCopyText,
  onReveal,
  onTrash,
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const { asset } = menu;
  const isImage = asset.format === 'png' || asset.format === 'webp' || asset.format === 'jpeg';
  const left = Math.min(menu.x, window.innerWidth - 250);
  const top = Math.min(menu.y, window.innerHeight - 360);

  const itemClass =
    'w-full px-3 py-1.5 text-left text-xs flex items-center gap-2.5 text-slate-200 hover:bg-indigo-600/30 hover:text-white transition cursor-pointer';

  return (
    <div
      ref={ref}
      style={{ left: Math.max(8, left), top: Math.max(8, top) }}
      className="fixed z-[70] w-60 rounded-xl bg-[#131926]/98 backdrop-blur-md border border-white/[0.12] shadow-2xl py-1.5 overflow-hidden"
    >
      <div className="px-3 py-1.5 border-b border-white/[0.07] text-[10px] font-mono text-slate-400 truncate">
        {asset.fileName}
      </div>

      <button
        className={itemClass}
        onClick={() => {
          onPreview(asset);
          onClose();
        }}
      >
        <Eye className="w-3.5 h-3.5 text-indigo-300" />
        <span>{t('ctx.preview')}</span>
        <span className="ml-auto text-[10px] font-mono text-slate-500">Space</span>
      </button>

      <button
        className={itemClass}
        onClick={() => {
          onTogglePick(asset.id);
          onClose();
        }}
      >
        <Check className={`w-3.5 h-3.5 ${asset.picked ? 'text-emerald-400' : 'text-slate-400'}`} />
        <span>{asset.picked ? t('ctx.unpick') : t('ctx.pick')}</span>
        <span className="ml-auto text-[10px] font-mono text-slate-500">P</span>
      </button>

      <div className="my-1 border-t border-white/[0.07]" />

      {isImage && (
        <button
          className={itemClass}
          onClick={() => {
            onCopyCleanImage(asset.id);
            onClose();
          }}
        >
          <ClipboardCopy className="w-3.5 h-3.5 text-emerald-400" />
          <span>{t('ctx.copyCleanImage')}</span>
        </button>
      )}

      {asset.dhash && (
        <button
          className={itemClass}
          onClick={() => {
            onFindSimilar(asset.id);
            onClose();
          }}
        >
          <ScanSearch className="w-3.5 h-3.5 text-cyan-400" />
          <span>{t('ctx.findSimilar')}</span>
        </button>
      )}

      <button
        className={itemClass}
        onClick={() => {
          onSetCompareA(asset.id);
          onClose();
        }}
      >
        <GitCompareArrows className="w-3.5 h-3.5 text-indigo-400" />
        <span>{t('inspector.setA')}</span>
      </button>

      <button
        className={itemClass}
        onClick={() => {
          onSetCompareB(asset.id);
          onClose();
        }}
      >
        <GitCompareArrows className="w-3.5 h-3.5 text-cyan-400" />
        <span>{t('inspector.setB')}</span>
      </button>

      {(asset.metadata.positivePrompt || asset.metadata.seed || asset.metadata.rawWorkflowJson) && (
        <>
          <div className="my-1 border-t border-white/[0.07]" />
          {asset.metadata.positivePrompt && (
            <button
              className={itemClass}
              onClick={() => {
                onCopyText(t('inspector.positive'), asset.metadata.positivePrompt);
                onClose();
              }}
            >
              <Copy className="w-3.5 h-3.5 text-slate-400" />
              <span>{t('ctx.copyPrompt')}</span>
            </button>
          )}
          {asset.metadata.seed && (
            <button
              className={itemClass}
              onClick={() => {
                onCopyText('Seed', asset.metadata.seed!);
                onClose();
              }}
            >
              <Copy className="w-3.5 h-3.5 text-slate-400" />
              <span>{t('ctx.copySeed')}</span>
            </button>
          )}
          {(asset.metadata.rawWorkflowJson || asset.metadata.rawPromptJson) && (
            <button
              className={itemClass}
              onClick={() => {
                onCopyText(
                  'Workflow JSON',
                  asset.metadata.rawWorkflowJson || asset.metadata.rawPromptJson || '',
                );
                onClose();
              }}
            >
              <FileJson className="w-3.5 h-3.5 text-slate-400" />
              <span>{t('ctx.copyWorkflow')}</span>
            </button>
          )}
        </>
      )}

      <div className="my-1 border-t border-white/[0.07]" />

      <button
        className={itemClass}
        onClick={() => {
          onReveal(asset.filePath);
          onClose();
        }}
      >
        <FolderOpen className="w-3.5 h-3.5 text-slate-400" />
        <span>{t('inspector.reveal')}</span>
      </button>

      <button
        className="w-full px-3 py-1.5 text-left text-xs flex items-center gap-2.5 text-rose-300 hover:bg-rose-600/25 hover:text-rose-100 transition cursor-pointer"
        onClick={() => {
          onTrash(asset.id);
          onClose();
        }}
      >
        <Trash2 className="w-3.5 h-3.5" />
        <span>{t('grid.trashSelected')}</span>
      </button>
    </div>
  );
};

export const ToastHost: React.FC<{ toasts: ToastMessage[] }> = ({ toasts }) => {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-9 right-5 z-[80] flex flex-col gap-2 pointer-events-none">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`px-3.5 py-2.5 rounded-xl backdrop-blur-md border shadow-2xl text-xs font-medium flex items-center gap-2 animate-in fade-in slide-in-from-bottom-2 ${
            toast.type === 'success'
              ? 'bg-emerald-950/90 border-emerald-500/45 text-emerald-100'
              : toast.type === 'error'
                ? 'bg-rose-950/90 border-rose-500/45 text-rose-100'
                : 'bg-[#131a29]/95 border-indigo-400/40 text-slate-100'
          }`}
        >
          {toast.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
          {toast.type === 'error' && <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />}
          {toast.type === 'info' && <Info className="w-4 h-4 text-indigo-300 shrink-0" />}
          <span>{toast.text}</span>
        </div>
      ))}
    </div>
  );
};
