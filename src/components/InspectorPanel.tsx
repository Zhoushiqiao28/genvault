import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Copy,
  EyeOff,
  FileJson,
  Film,
  FolderOpen,
  GitCompareArrows,
  Maximize2,
  Plus,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { AssetRecord } from '../../core/types.js';

interface InspectorPanelProps {
  asset: AssetRecord | null;
  existingTags: string[];
  t: (k: string, v?: Record<string, string | number>) => string;
  onRate: (id: string, rating: number) => void;
  onTogglePick: (id: string) => void;
  onUpdateTags: (id: string, tags: string[]) => void;
  onSetCompareA: (id: string) => void;
  onSetCompareB: (id: string) => void;
  onSanitizeOne: (id: string) => void;
  onCopyCleanImage: (id: string) => void;
  onFindSimilar: (id: string) => void;
  onPreview: (asset: AssetRecord) => void;
  onTrash: (id: string) => void;
  compareIdA?: string;
  compareIdB?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  asset,
  existingTags,
  t,
  onRate,
  onTogglePick,
  onUpdateTags,
  onSetCompareA,
  onSetCompareB,
  onSanitizeOne,
  onCopyCleanImage,
  onFindSimilar,
  onPreview,
  onTrash,
  compareIdA,
  compareIdB,
}) => {
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [showRawJson, setShowRawJson] = useState(false);
  const [lazyRawJson, setLazyRawJson] = useState('');
  const [videoFailed, setVideoFailed] = useState(false);
  const [tagInput, setTagInput] = useState('');

  useEffect(() => {
    setVideoFailed(false);
    setShowRawJson(false);
    setLazyRawJson('');
    setTagInput('');
  }, [asset?.id]);

  const addTagsFromRaw = (raw: string) => {
    if (!asset) return;
    const incoming = raw
      .split(/[,、\n]/)
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (incoming.length === 0) return;

    const existingLower = new Set(asset.userTags.map((tg) => tg.toLowerCase()));
    const next = [...asset.userTags];
    for (const tg of incoming) {
      if (!existingLower.has(tg.toLowerCase())) {
        existingLower.add(tg.toLowerCase());
        next.push(tg);
      }
    }
    if (next.length !== asset.userTags.length) {
      onUpdateTags(asset.id, next);
    }
    setTagInput('');
  };

  const removeTag = (tagToRemove: string) => {
    if (!asset) return;
    onUpdateTags(
      asset.id,
      asset.userTags.filter((tg) => tg.toLowerCase() !== tagToRemove.toLowerCase()),
    );
  };

  const loadRawWorkflowText = async (): Promise<string> => {
    if (!asset) return '';
    if (asset.metadata.rawWorkflowJson || asset.metadata.rawPromptJson) {
      return asset.metadata.rawWorkflowJson || asset.metadata.rawPromptJson || '';
    }
    if (lazyRawJson) return lazyRawJson;
    const fetched = (await window.genvault?.getRawWorkflow(asset.id)) ?? '';
    setLazyRawJson(fetched);
    return fetched;
  };

  const copyText = async (field: string, value: string) => {
    if (!value) return;
    await navigator.clipboard.writeText(value);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1500);
  };

  if (!asset) {
    return (
      <aside className="w-88 shrink-0 border-l border-white/[0.07] bg-[#101520] flex flex-col items-center justify-center p-6 text-center text-slate-500">
        <Sparkles className="w-8 h-8 mb-3 opacity-35 text-indigo-400" />
        <p className="text-xs leading-relaxed">{t('inspector.noSelection')}</p>
      </aside>
    );
  }

  const m = asset.metadata;
  const isImage = asset.format === 'png' || asset.format === 'webp' || asset.format === 'jpeg';
  const isVideo = asset.format === 'mp4' || asset.format === 'webm';
  const mediaSrc = `gv-file://asset?id=${encodeURIComponent(asset.id)}`;

  return (
    <aside className="w-[360px] shrink-0 border-l border-white/[0.07] bg-[#101520] flex flex-col h-full overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/[0.07] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-xs font-semibold text-slate-200 truncate" title={asset.fileName}>
            {asset.fileName}
          </h2>
          <p className="text-[11px] text-slate-500 truncate" title={asset.filePath}>
            {asset.relativeDir} · {formatBytes(asset.sizeBytes)}
            {m.width > 0 ? ` · ${m.width}×${m.height}` : ''}
          </p>
        </div>
        <button
          onClick={() => window.genvault?.revealInExplorer(asset.filePath)}
          title={t('inspector.reveal')}
          className="p-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.1] text-slate-300 transition cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Preview */}
        <div
          draggable
          onDragStart={(e) => {
            e.preventDefault();
            window.genvault?.startDrag(asset.id);
          }}
          className="relative rounded-lg overflow-hidden bg-[#090c12] border border-white/[0.07] flex items-center justify-center min-h-[170px] max-h-[240px] cursor-grab active:cursor-grabbing group"
        >
          {isImage && (
            <img
              src={asset.thumbUrl || mediaSrc}
              alt={asset.fileName}
              onDoubleClick={() => onPreview(asset)}
              className="max-h-[236px] w-auto object-contain"
            />
          )}
          {isVideo && !videoFailed && (
            <video
              key={asset.id}
              src={mediaSrc}
              controls
              loop
              muted
              playsInline
              onError={() => setVideoFailed(true)}
              className="max-h-[236px] w-full object-contain bg-black"
            />
          )}
          {isVideo && videoFailed && (
            <div className="flex flex-col items-center justify-center py-8 px-4 text-center text-cyan-300 gap-2">
              <Film className="w-10 h-10 opacity-80" />
              <span className="text-xs font-mono uppercase tracking-wider">
                {asset.format} · {m.width}×{m.height}
              </span>
              <span className="text-[10px] text-slate-400">{t('inspector.videoFallback')}</span>
            </div>
          )}
          {asset.format === 'json' && (
            <div className="flex flex-col items-center justify-center py-8 text-indigo-300 gap-2">
              <FileJson className="w-10 h-10 opacity-80" />
              <span className="text-xs font-mono">
                ComfyUI Workflow ({m.comfyNodes?.length ?? 0} nodes)
              </span>
            </div>
          )}
          <div className="absolute top-2 left-2 flex gap-1.5 pointer-events-none">
            <span className="px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-indigo-500/80 text-white backdrop-blur-sm">
              {m.generator}
            </span>
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase bg-black/70 text-slate-200 border border-white/10">
              {asset.format}
            </span>
          </div>
          <button
            onClick={() => onPreview(asset)}
            title="Quick Preview (Space)"
            className="absolute top-2 right-2 p-1.5 rounded-md bg-black/70 hover:bg-indigo-600/80 border border-white/15 text-slate-200 opacity-0 group-hover:opacity-100 transition cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Triage + Quick Actions */}
        <div className="space-y-2">
          <div className="flex items-center justify-between bg-[#151c2c] rounded-lg px-3 py-2 border border-white/[0.06]">
            <div className="flex items-center gap-1">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  onClick={() => onRate(asset.id, asset.rating === star ? 0 : star)}
                  className="p-0.5 hover:scale-110 transition cursor-pointer"
                >
                  <Star
                    className={`w-4 h-4 ${
                      star <= asset.rating
                        ? 'fill-amber-400 text-amber-400'
                        : 'text-slate-600 hover:text-slate-400'
                    }`}
                  />
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => onTogglePick(asset.id)}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold transition cursor-pointer ${
                  asset.picked
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : 'bg-white/[0.05] text-slate-400 hover:text-slate-200 border border-white/[0.06]'
                }`}
              >
                {asset.picked ? '✓ Picked' : 'Pick (P)'}
              </button>
              <button
                onClick={() => onTrash(asset.id)}
                title="Move to Recycle Bin"
                className="p-1.5 rounded bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 border border-rose-500/20 transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <button
              onClick={() => onSetCompareA(asset.id)}
              className={`px-2 py-1.5 rounded-md text-[11px] font-medium flex items-center justify-center gap-1 border transition cursor-pointer ${
                compareIdA === asset.id
                  ? 'bg-indigo-500/25 border-indigo-400/50 text-indigo-200'
                  : 'bg-[#151c2c] border-white/[0.07] text-slate-300 hover:bg-[#1c253a]'
              }`}
            >
              <GitCompareArrows className="w-3 h-3" />
              {t('inspector.setA')}
            </button>
            <button
              onClick={() => onSetCompareB(asset.id)}
              className={`px-2 py-1.5 rounded-md text-[11px] font-medium flex items-center justify-center gap-1 border transition cursor-pointer ${
                compareIdB === asset.id
                  ? 'bg-cyan-500/25 border-cyan-400/50 text-cyan-200'
                  : 'bg-[#151c2c] border-white/[0.07] text-slate-300 hover:bg-[#1c253a]'
              }`}
            >
              <GitCompareArrows className="w-3 h-3" />
              {t('inspector.setB')}
            </button>
            <button
              onClick={() => onSanitizeOne(asset.id)}
              className="px-2 py-1.5 rounded-md text-[11px] font-medium flex items-center justify-center gap-1 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 transition cursor-pointer"
            >
              <ShieldCheck className="w-3 h-3" />
              Clean
            </button>
          </div>

          {(isImage || asset.dhash) && (
            <div className="grid grid-cols-2 gap-1.5">
              {isImage && (
                <button
                  onClick={() => onCopyCleanImage(asset.id)}
                  className="px-2 py-1.5 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/35 text-emerald-200 transition cursor-pointer"
                >
                  <ClipboardCopy className="w-3 h-3" />
                  {t('inspector.copyClean')}
                </button>
              )}
              {asset.dhash && (
                <button
                  onClick={() => onFindSimilar(asset.id)}
                  className="px-2 py-1.5 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1 bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-200 transition cursor-pointer"
                >
                  <ScanSearch className="w-3 h-3" />
                  {t('inspector.findSimilar')}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Custom Tags Block */}
        <section className="rounded-lg p-3 bg-[#151c2c]/70 border border-white/[0.06] space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold flex items-center gap-1.5 text-slate-300">
              <Tag className="w-3 h-3 text-indigo-300" />
              {t('inspector.tagsTitle')}
            </span>
            {asset.userTags.length > 0 && (
              <span className="text-[10px] font-mono text-slate-500">{asset.userTags.length}</span>
            )}
          </div>

          {asset.userTags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {asset.userTags.map((tg) => (
                <span
                  key={tg}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-500/20 border border-indigo-400/35 text-indigo-100 text-[11px]"
                >
                  <span>{tg}</span>
                  <button
                    type="button"
                    onClick={() => removeTag(tg)}
                    className="text-indigo-300 hover:text-white cursor-pointer"
                    aria-label={`Remove ${tg}`}
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              addTagsFromRaw(tagInput);
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                // Stop propagation so Space/Arrow/0-5 global shortcuts never fire while editing tags
                e.stopPropagation();
              }}
              placeholder={t('inspector.tagsPlaceholder')}
              className="flex-1 bg-[#090c12] border border-white/[0.1] focus:border-indigo-400 rounded-md px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            <button
              type="submit"
              className="p-1 rounded-md bg-white/[0.08] hover:bg-indigo-600/60 text-slate-200 cursor-pointer transition"
              title="Add tag"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </form>

          {(() => {
            const currentLower = new Set(asset.userTags.map((tg) => tg.toLowerCase()));
            const suggestions = existingTags
              .filter((tg) => !currentLower.has(tg.toLowerCase()))
              .slice(0, 6);
            if (suggestions.length === 0) return null;
            return (
              <div className="pt-0.5 space-y-1">
                <div className="text-[10px] text-slate-500">{t('inspector.tagsSuggestions')}</div>
                <div className="flex flex-wrap gap-1">
                  {suggestions.map((sg) => (
                    <button
                      key={sg}
                      type="button"
                      onClick={() => addTagsFromRaw(sg)}
                      className="px-1.5 py-0.5 rounded bg-white/[0.05] hover:bg-indigo-500/25 border border-white/[0.08] text-[10px] text-slate-300 hover:text-indigo-200 cursor-pointer transition"
                    >
                      + {sg}
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}
        </section>

        {/* Privacy Audit Block */}
        <section
          className={`rounded-lg p-3 border ${
            m.privacyFindings.length > 0
              ? 'bg-rose-950/30 border-rose-500/35'
              : 'bg-emerald-950/20 border-emerald-500/20'
          }`}
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] font-semibold flex items-center gap-1.5 text-slate-200">
              {m.privacyFindings.length > 0 ? (
                <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              )}
              {t('inspector.privacy')}
            </span>
            {m.hasStealthMetadata && (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/35 flex items-center gap-1">
                <EyeOff className="w-2.5 h-2.5" /> STEALTH
              </span>
            )}
          </div>
          {m.privacyFindings.length === 0 ? (
            <p className="text-[11px] text-emerald-300/80">{t('inspector.privacyClean')}</p>
          ) : (
            <ul className="space-y-1.5 mt-2">
              {m.privacyFindings.slice(0, 6).map((f, idx) => (
                <li
                  key={idx}
                  className="text-[11px] bg-black/40 rounded px-2.5 py-1.5 border border-rose-500/25 flex items-start gap-1.5"
                >
                  <AlertTriangle className="w-3 h-3 text-rose-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[10px] font-bold text-rose-300">
                      {t(`privacy.type.${f.type}`)}
                      <span className="ml-1.5 font-mono font-normal text-slate-400">
                        ({f.field})
                      </span>
                    </div>
                    <div className="text-slate-100 break-all font-mono text-[10px]">{f.match}</div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Positive Prompt */}
        {m.positivePrompt && (
          <section>
            <div className="flex items-center justify-between mb-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {t('inspector.positive')}
              </h3>
              <button
                onClick={() => copyText('pos', m.positivePrompt)}
                className="text-[11px] text-indigo-300 hover:text-indigo-200 flex items-center gap-1 cursor-pointer"
              >
                {copiedField === 'pos' ? (
                  <>
                    <Check className="w-3 h-3" /> {t('inspector.copied')}
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" /> {t('inspector.copy')}
                  </>
                )}
              </button>
            </div>
            <div className="bg-[#0b0f19] border border-white/[0.07] rounded-lg p-2.5 text-xs text-slate-200 leading-relaxed max-h-36 overflow-y-auto font-mono select-text">
              {m.positivePrompt}
            </div>
          </section>
        )}

        {/* Negative Prompt */}
        {m.negativePrompt && (
          <section>
            <div className="flex items-center justify-between mb-1.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                {t('inspector.negative')}
              </h3>
              <button
                onClick={() => copyText('neg', m.negativePrompt)}
                className="text-[11px] text-slate-400 hover:text-slate-200 flex items-center gap-1 cursor-pointer"
              >
                {copiedField === 'neg' ? (
                  <>
                    <Check className="w-3 h-3" /> {t('inspector.copied')}
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" /> {t('inspector.copy')}
                  </>
                )}
              </button>
            </div>
            <div className="bg-[#0b0f19] border border-white/[0.07] rounded-lg p-2.5 text-xs text-rose-200/80 leading-relaxed max-h-24 overflow-y-auto font-mono select-text">
              {m.negativePrompt}
            </div>
          </section>
        )}

        {/* Models & LoRAs */}
        {(m.models.length > 0 || m.loras.length > 0) && (
          <section className="space-y-2.5">
            {m.models.length > 0 && (
              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                  {t('inspector.models')}
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {m.models.map((mod) => (
                    <span
                      key={mod}
                      className="px-2 py-1 rounded-md text-[11px] font-mono bg-indigo-500/15 border border-indigo-400/30 text-indigo-200 break-all"
                    >
                      {mod}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {m.loras.length > 0 && (
              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                  {t('inspector.loras')}
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {m.loras.map((l) => (
                    <span
                      key={l.name}
                      className="px-2 py-1 rounded-md text-[11px] font-mono bg-cyan-500/12 border border-cyan-400/25 text-cyan-200 flex items-center gap-1.5"
                    >
                      <span className="truncate max-w-[200px]">{l.name}</span>
                      {l.modelStrength !== undefined && (
                        <span className="px-1 rounded bg-cyan-500/25 text-cyan-100 text-[10px]">
                          {l.modelStrength}
                        </span>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Parameters Grid */}
        <section>
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
            {t('inspector.params')}
          </h3>
          <div className="grid grid-cols-2 gap-1.5 text-xs">
            {[
              [t('meta.sampler'), m.sampler],
              [t('meta.scheduler'), m.scheduler],
              [t('meta.steps'), m.steps],
              [t('meta.cfg'), m.cfgScale],
              [t('meta.seed'), m.seed],
              [t('meta.denoise'), m.denoise],
              [t('meta.vae'), m.vae],
            ]
              .filter(([, v]) => v !== undefined && v !== '')
              .map(([label, val]) => (
                <div
                  key={String(label)}
                  className="bg-[#151c2c] rounded-md px-2.5 py-1.5 border border-white/[0.05]"
                >
                  <div className="text-[10px] text-slate-500">{label}</div>
                  <div className="font-mono text-[11px] text-slate-200 truncate" title={String(val)}>
                    {String(val)}
                  </div>
                </div>
              ))}
          </div>
        </section>

        {/* Raw Workflow JSON (lazily fetched from source file for slim 50k+ cache) */}
        {(m.hasWorkflow || m.rawWorkflowJson || m.rawPromptJson) && (
          <section>
            <div className="flex items-center justify-between mb-1.5">
              <button
                onClick={async () => {
                  const next = !showRawJson;
                  setShowRawJson(next);
                  if (next) await loadRawWorkflowText();
                }}
                className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 hover:text-slate-200 cursor-pointer"
              >
                {t('inspector.workflow')} {showRawJson ? '▾' : '▸'}
              </button>
              <button
                onClick={async () => {
                  const raw = await loadRawWorkflowText();
                  await copyText('wf', raw);
                }}
                className="text-[11px] text-indigo-300 hover:text-indigo-200 flex items-center gap-1 cursor-pointer"
              >
                {copiedField === 'wf' ? (
                  <>
                    <Check className="w-3 h-3" /> {t('inspector.copied')}
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" /> {t('inspector.copy')}
                  </>
                )}
              </button>
            </div>
            {showRawJson && (
              <pre className="bg-[#090c12] border border-white/[0.07] rounded-lg p-2.5 text-[10px] font-mono text-slate-400 max-h-48 overflow-auto">
                {(m.rawWorkflowJson || m.rawPromptJson || lazyRawJson || 'Loading...').slice(0, 6000)}
              </pre>
            )}
          </section>
        )}
      </div>
    </aside>
  );
};
