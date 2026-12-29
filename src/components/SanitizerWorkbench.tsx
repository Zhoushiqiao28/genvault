import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  FolderOutput,
  Lock,
  Play,
  Radio,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type {
  AssetRecord,
  AutoCleanWatchConfig,
  AutoCleanWatchEvent,
  SanitizeResult,
  VaultStats,
} from '../../core/types.js';

interface SanitizerWorkbenchProps {
  visibleAssets: AssetRecord[];
  selectedIds: string[];
  stats: VaultStats | null;
  isPro: boolean;
  customKeywords: string[];
  initialOutputDir: string;
  vaultFolderPath: string;
  t: (k: string, v?: Record<string, string | number>) => string;
  onSaveKeywords: (kw: string[]) => Promise<void>;
  onOpenLicense: (reason?: string) => void;
}

export const SanitizerWorkbench: React.FC<SanitizerWorkbenchProps> = ({
  visibleAssets,
  selectedIds,
  stats,
  isPro,
  customKeywords,
  initialOutputDir,
  vaultFolderPath,
  t,
  onSaveKeywords,
  onOpenLicense,
}) => {
  const alertAssets = visibleAssets.filter((a) => a.metadata.privacyFindings.length > 0);
  const [targetMode, setTargetMode] = useState<'selected' | 'alerts' | 'all'>(
    selectedIds.length > 0 ? 'selected' : alertAssets.length > 0 ? 'alerts' : 'all',
  );
  const [outputDir, setOutputDir] = useState(initialOutputDir);

  useEffect(() => {
    if (!outputDir && initialOutputDir) {
      setOutputDir(initialOutputDir);
    }
  }, [initialOutputDir, outputDir]);
  const [stripMetadata, setStripMetadata] = useState(true);
  const [stripStealth, setStripStealth] = useState(true);
  const [sanitizeJsonPaths, setSanitizeJsonPaths] = useState(true);
  const [preserveSubfolders, setPreserveSubfolders] = useState(true);
  const [suffix, setSuffix] = useState('_clean');
  const [renamePattern, setRenamePattern] = useState<'suffix' | 'date_model_seed' | 'generator_seed'>('suffix');
  const [kwInput, setKwInput] = useState(customKeywords.join(', '));
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<SanitizeResult[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  // Watch & Auto-Clean Folder [Pro] state
  const [watchCfg, setWatchCfg] = useState<AutoCleanWatchConfig>({
    enabled: false,
    sourceDir: '',
    outputDir: initialOutputDir || '',
    renamePattern: 'suffix',
    filenameSuffix: '_clean',
    stripStealth: true,
    sanitizeJsonPaths: true,
  });
  const [watchActive, setWatchActive] = useState(false);
  const [watchOverlapWarn, setWatchOverlapWarn] = useState(false);
  const [watchError, setWatchError] = useState('');
  const [watchEvents, setWatchEvents] = useState<AutoCleanWatchEvent[]>([]);

  useEffect(() => {
    const api = window.genvault;
    if (!api?.getAutoCleanConfig) return;
    api.getAutoCleanConfig().then((res) => {
      setWatchCfg(res.config);
      setWatchActive(res.active);
      setWatchOverlapWarn(res.warningVaultOverlap);
    });
    const off = api.onAutoCleanEvent((evt) => {
      setWatchEvents((prev) => [evt, ...prev].slice(0, 12));
      if (evt.kind === 'stopped') {
        setWatchActive(false);
        setWatchCfg((c) => ({ ...c, enabled: false }));
        if (evt.message) setWatchError(evt.message);
      }
    });
    return () => off();
  }, [vaultFolderPath, isPro]);

  const applyWatchConfig = async (next: AutoCleanWatchConfig) => {
    setWatchError('');
    if (next.enabled && !isPro) {
      onOpenLicense(t('license.contextWatch'));
      return;
    }
    const res = await window.genvault?.setAutoCleanConfig(next);
    if (!res) return;
    setWatchCfg(res.config);
    setWatchActive(res.active);
    setWatchOverlapWarn(res.warningVaultOverlap);
    if (!res.ok && res.errorMessage) {
      setWatchError(res.errorMessage);
    }
  };

  const targetIds =
    targetMode === 'selected'
      ? selectedIds
      : targetMode === 'alerts'
        ? alertAssets.map((a) => a.id)
        : visibleAssets.map((a) => a.id);

  const pickOutputFolder = async () => {
    const dir = await window.genvault?.pickFolder();
    if (dir) setOutputDir(dir);
  };

  const handleRun = async () => {
    setErrorMsg('');
    if (!outputDir) {
      setErrorMsg('Please select an output folder first.');
      return;
    }
    if (targetIds.length === 0) return;
    if (!isPro && targetIds.length > 1) {
      onOpenLicense(t('license.contextSanitize', { n: targetIds.length }));
      return;
    }
    setRunning(true);
    try {
      const kws = kwInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await window.genvault?.sanitize(targetIds, {
        outputDir,
        stripMetadata,
        stripStealth,
        sanitizeJsonPaths,
        customKeywords: kws,
        preserveSubfolders,
        filenameSuffix: suffix,
        renamePattern: isPro ? renamePattern : 'suffix',
      });
      if (res) setResults(res);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  const handleSaveKeywords = async () => {
    if (!isPro) {
      onOpenLicense(t('license.contextKeywords'));
      return;
    }
    const list = kwInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    await onSaveKeywords(list);
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 bg-[#0b0e14]">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold text-slate-100 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              {t('sanitizer.title')}
            </h1>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed">{t('sanitizer.subtitle')}</p>
          </div>
          {stats && (
            <div className="flex gap-2 shrink-0">
              <div className="px-3 py-2 rounded-lg bg-rose-950/40 border border-rose-500/30 text-center">
                <div className="text-lg font-bold font-mono text-rose-300">
                  {stats.privacyAlertCount}
                </div>
                <div className="text-[10px] text-rose-200/70">{t('sanitizer.alertsLabel')}</div>
              </div>
              <div className="px-3 py-2 rounded-lg bg-amber-950/40 border border-amber-500/30 text-center">
                <div className="text-lg font-bold font-mono text-amber-300">
                  {stats.stealthCount}
                </div>
                <div className="text-[10px] text-amber-200/70">Stealth PNG</div>
              </div>
            </div>
          )}
        </div>

        {/* Configuration Card */}
        <div className="bg-[#101520] border border-white/[0.08] rounded-xl p-5 space-y-5">
          {/* Target Scope */}
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-2">
              {t('sanitizer.targets')}
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'selected' as const, label: t('sanitizer.useSelected', { n: selectedIds.length }) },
                { id: 'alerts' as const, label: t('sanitizer.useAlerts', { n: alertAssets.length }) },
                { id: 'all' as const, label: t('sanitizer.useAll', { n: visibleAssets.length }) },
              ].map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => setTargetMode(opt.id)}
                  className={`px-3 py-2 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    targetMode === opt.id
                      ? 'bg-indigo-600/25 border-indigo-400/60 text-indigo-200'
                      : 'bg-[#151c2c] border-white/[0.07] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Output Folder */}
          <div>
            <label className="text-xs font-semibold text-slate-300 block mb-2">
              {t('sanitizer.outDir')}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder="C:\Users\...\Export_Clean"
                className="flex-1 bg-[#0b0e14] border border-white/[0.1] rounded-lg px-3 py-2 text-xs font-mono text-slate-200 focus:outline-none focus:border-indigo-500"
              />
              <button
                onClick={pickOutputFolder}
                className="px-3.5 py-2 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <FolderOutput className="w-3.5 h-3.5" />
                {t('sanitizer.pickOutDir')}
              </button>
            </div>
          </div>

          {/* Checkboxes */}
          <div className="space-y-2.5 text-xs text-slate-200">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={stripMetadata}
                onChange={(e) => setStripMetadata(e.target.checked)}
                className="accent-emerald-500 w-3.5 h-3.5"
              />
              {t('sanitizer.optStripMeta')}
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={stripStealth}
                onChange={(e) => setStripStealth(e.target.checked)}
                className="accent-emerald-500 w-3.5 h-3.5"
              />
              {t('sanitizer.optStripStealth')}
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={sanitizeJsonPaths}
                onChange={(e) => setSanitizeJsonPaths(e.target.checked)}
                className="accent-emerald-500 w-3.5 h-3.5"
              />
              {t('sanitizer.optJsonPaths')}
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={preserveSubfolders}
                onChange={(e) => setPreserveSubfolders(e.target.checked)}
                className="accent-emerald-500 w-3.5 h-3.5"
              />
              {t('sanitizer.optSubfolders')}
            </label>
          </div>

          {/* Naming Pattern + Suffix + Custom NG Keywords */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-[11px] font-medium text-slate-400 flex items-center gap-1 mb-1">
                {!isPro && <Lock className="w-3 h-3 text-amber-400" />}
                {t('sanitizer.renamePattern')}
              </label>
              <select
                value={renamePattern}
                onChange={(e) => {
                  const next = e.target.value as 'suffix' | 'date_model_seed' | 'generator_seed';
                  if (next !== 'suffix' && !isPro) {
                    onOpenLicense(t('license.contextRename'));
                    return;
                  }
                  setRenamePattern(next);
                }}
                className="w-full bg-[#0b0e14] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="suffix">{t('sanitizer.renameSuffix')}</option>
                <option value="date_model_seed">{t('sanitizer.renameDateModelSeed')}</option>
                <option value="generator_seed">{t('sanitizer.renameGenSeed')}</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] font-medium text-slate-400 block mb-1">
                {t('sanitizer.suffix')}
              </label>
              <input
                type="text"
                value={suffix}
                onChange={(e) => setSuffix(e.target.value)}
                className="w-full bg-[#0b0e14] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200"
              />
            </div>
            <div>
              <label className="text-[11px] font-medium text-slate-400 flex items-center gap-1 mb-1">
                {!isPro && <Lock className="w-3 h-3 text-amber-400" />}
                {t('sanitizer.customKeywords')}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={kwInput}
                  onChange={(e) => setKwInput(e.target.value)}
                  placeholder="TaroYamada, ClientProjectX"
                  className="flex-1 min-w-0 bg-[#0b0e14] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200"
                />
                <button
                  onClick={handleSaveKeywords}
                  className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-200 cursor-pointer shrink-0"
                >
                  {t('sanitizer.saveRescan')}
                </button>
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
              {errorMsg}
            </div>
          )}

          {/* Action */}
          <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
            <div className="text-xs text-slate-400">
              {!isPro && targetIds.length > 1 ? (
                <span className="text-amber-300 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" /> {t('sanitizer.freeSingleOnly')}
                </span>
              ) : (
                <span>{t('sanitizer.readyCount', { n: targetIds.length })}</span>
              )}
            </div>
            <button
              onClick={handleRun}
              disabled={running || targetIds.length === 0}
              className="px-5 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-semibold text-xs flex items-center gap-2 transition cursor-pointer shadow-lg shadow-emerald-950/50"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {running ? t('sanitizer.running') : t('sanitizer.runExport')}
            </button>
          </div>
        </div>

        {/* Watch & Auto-Clean Drop Folder [Pro] Card */}
        <div className="bg-[#101520] border border-white/[0.08] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Radio
                  className={`w-4 h-4 ${watchActive ? 'text-emerald-400 animate-pulse' : 'text-indigo-300'}`}
                />
                <h2 className="text-sm font-bold text-slate-100 flex items-center gap-1.5">
                  {!isPro && <Lock className="w-3.5 h-3.5 text-amber-400" />}
                  {t('sanitizer.watchTitle')}
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                    watchActive
                      ? 'bg-emerald-500/20 border border-emerald-400/45 text-emerald-300'
                      : 'bg-white/[0.06] text-slate-400'
                  }`}
                >
                  {watchActive ? t('sanitizer.watchActive') : t('sanitizer.watchStopped')}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">{t('sanitizer.watchSubtitle')}</p>
            </div>

            <button
              onClick={() =>
                applyWatchConfig({
                  ...watchCfg,
                  enabled: !watchActive,
                  renamePattern: isPro ? renamePattern : 'suffix',
                  filenameSuffix: suffix,
                  stripStealth,
                  sanitizeJsonPaths,
                })
              }
              className={`px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer shrink-0 ${
                watchActive
                  ? 'bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/45 text-rose-200'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white shadow'
              }`}
            >
              {watchActive ? t('sanitizer.watchStopped') : t('sanitizer.watchEnable')}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-medium text-slate-400 block mb-1">
                {t('sanitizer.watchSource')}
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={watchCfg.sourceDir}
                  onChange={(e) => setWatchCfg((c) => ({ ...c, sourceDir: e.target.value }))}
                  placeholder="D:\AI_Drop_In"
                  className="flex-1 min-w-0 bg-[#0b0e14] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const dir = await window.genvault?.pickFolder();
                    if (dir) setWatchCfg((c) => ({ ...c, sourceDir: dir }));
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] text-xs text-slate-200 cursor-pointer shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div>
              <label className="text-[11px] font-medium text-slate-400 block mb-1">
                {t('sanitizer.watchOutput')}
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={watchCfg.outputDir}
                  onChange={(e) => setWatchCfg((c) => ({ ...c, outputDir: e.target.value }))}
                  placeholder="D:\AI_Drop_Clean"
                  className="flex-1 min-w-0 bg-[#0b0e14] border border-white/[0.1] rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-200"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const dir = await window.genvault?.pickFolder();
                    if (dir) setWatchCfg((c) => ({ ...c, outputDir: dir }));
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] text-xs text-slate-200 cursor-pointer shrink-0"
                >
                  <FolderOutput className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          {watchOverlapWarn && (
            <div className="p-2.5 rounded-lg bg-amber-500/12 border border-amber-400/40 text-xs text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span>{t('sanitizer.watchWarnVaultOverlap')}</span>
            </div>
          )}

          {watchError && (
            <div className="p-2.5 rounded-lg bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{watchError}</span>
            </div>
          )}

          {watchEvents.length > 0 ? (
            <div className="rounded-lg bg-[#090c12] border border-white/[0.07] p-3 space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                {t('sanitizer.watchRecentLog')}
              </div>
              <div className="max-h-36 overflow-y-auto space-y-1 font-mono text-[11px]">
                {watchEvents.map((ev, i) => (
                  <div key={`${ev.timestamp}-${i}`} className="flex items-center justify-between gap-2">
                    <span className="truncate text-slate-200">
                      {ev.sourceFile || ev.message}
                    </span>
                    <span
                      className={
                        ev.kind === 'cleaned'
                          ? 'text-emerald-300 shrink-0'
                          : 'text-rose-300 shrink-0'
                      }
                    >
                      {ev.kind === 'cleaned' ? '✓ VERIFIED CLEAN' : ev.message || 'ERROR'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            watchActive && (
              <div className="text-[11px] text-emerald-300/80 font-mono">
                {t('sanitizer.watchNoEvents')}
              </div>
            )
          )}

          <div className="space-y-0.5 text-[11px] text-slate-400 pt-1 border-t border-white/[0.06]">
            <div>{t('sanitizer.watchNoteActiveOnly')}</div>
            <div>{t('sanitizer.watchNoteNoOcr')}</div>
          </div>
        </div>

        {/* Export Results Table */}
        {results.length > 0 && (
          <div className="bg-[#101520] border border-white/[0.08] rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-200">
                Verification Report ({results.filter((r) => r.verifiedClean).length}/{results.length} Clean)
              </span>
              {outputDir && (
                <button
                  onClick={() => window.genvault?.openPath(outputDir)}
                  className="px-2.5 py-1 rounded-md bg-white/[0.07] hover:bg-white/[0.14] text-xs text-emerald-200 font-medium flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  {t('sanitizer.openOutputDir')}
                </button>
              )}
            </div>
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-black/30 text-slate-500 text-left">
                  <tr>
                    <th className="px-4 py-2">File</th>
                    <th className="px-4 py-2">Stripped / Redacted</th>
                    <th className="px-4 py-2">{t('sanitizer.bytesSaved')}</th>
                    <th className="px-4 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] font-mono">
                  {results.map((r, i) => (
                    <tr key={i}>
                      <td className="px-4 py-2 text-slate-200 truncate max-w-[240px]" title={r.outputPath}>
                        {r.outputPath.split(/[\\/]/).pop() || r.sourcePath.split(/[\\/]/).pop()}
                      </td>
                      <td className="px-4 py-2 text-slate-400">
                        {r.strippedChunks.join(', ') || '—'}
                        {r.redactedFindings.length > 0 && ` (${r.redactedFindings.length} secrets)`}
                      </td>
                      <td className="px-4 py-2 text-cyan-300">
                        {r.bytesBefore >= r.bytesAfter
                          ? `-${((r.bytesBefore - r.bytesAfter) / 1024).toFixed(1)} KB`
                          : '0 KB'}
                      </td>
                      <td className="px-4 py-2">
                        {r.verifiedClean ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                            <CheckCircle2 className="w-3 h-3" /> {t('sanitizer.verifiedClean')}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-bold">
                            <XCircle className="w-3 h-3" /> {r.error || t('sanitizer.failed')}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
