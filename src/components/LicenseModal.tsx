import React, { useState } from 'react';
import {
  CheckCircle2,
  Crown,
  ExternalLink,
  KeyRound,
  Laptop,
  ShieldCheck,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import type { LicenseStatus } from '../../core/types.js';

interface LicenseModalProps {
  open: boolean;
  license: LicenseStatus;
  checkoutUrl: string;
  contextMessage?: string;
  t: (k: string, v?: Record<string, string | number>) => string;
  onClose: () => void;
  onActivate: (
    key: string,
  ) => Promise<{ ok: boolean; errorCode?: string; errorMessage?: string }>;
  onDeactivate: () => Promise<void>;
}

export const LicenseModal: React.FC<LicenseModalProps> = ({
  open,
  license,
  checkoutUrl,
  contextMessage,
  t,
  onClose,
  onActivate,
  onDeactivate,
}) => {
  const [keyInput, setKeyInput] = useState('');
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const mapErrorText = (code?: string, fallback?: string) => {
    if (code === 'LIMIT_REACHED') return t('license.errLimit');
    if (code === 'NETWORK_ERROR') return t('license.errNetwork');
    if (code === 'EXPIRED_OR_REVOKED') return t('license.errRevoked');
    if (code === 'WRONG_PRODUCT') return t('license.errWrongProduct');
    if (code === 'NOT_CONFIGURED') return t('license.errNotConfigured');
    return fallback ? `${t('license.invalid')} (${fallback})` : t('license.invalid');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyInput.trim()) return;
    setBusy(true);
    setStatusMsg(null);
    const res = await onActivate(keyInput.trim());
    setBusy(false);
    if (res.ok) {
      setStatusMsg({ type: 'ok', text: t('license.success') });
      setKeyInput('');
    } else {
      setStatusMsg({ type: 'err', text: mapErrorText(res.errorCode, res.errorMessage) });
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#111622] border border-white/[0.12] rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between bg-gradient-to-r from-indigo-950/60 to-amber-950/30">
          <div className="flex items-center gap-2.5">
            <Crown className="w-5 h-5 text-amber-400" />
            <h2 className="text-sm font-bold text-slate-100">{t('license.title')}</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg hover:bg-white/10 text-slate-400 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {!license.isPro && contextMessage && (
            <div className="rounded-xl bg-amber-500/12 border border-amber-400/40 px-3.5 py-2.5 text-xs text-amber-100 flex items-start gap-2.5 leading-relaxed">
              <Sparkles className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <span>{contextMessage}</span>
            </div>
          )}

          <p className="text-xs text-slate-300 leading-relaxed">{t('license.desc2Device')}</p>

          {/* Feature Checklist (Unlimited browsing & single A/B diff are Free; Pro unlocks bulk automation) */}
          <div className="bg-[#0b0e14] border border-white/[0.07] rounded-xl p-4 grid grid-cols-1 gap-2 text-xs">
            {[
              t('license.featAutoClean'),
              t('license.featBatchSanitize'),
              t('license.featAutoWatch'),
              t('license.featCatalogExport'),
              t('license.featCustomKeywords'),
              t('license.featTwoDevices'),
            ].map((item) => (
              <div key={item} className="flex items-center gap-2 text-slate-200">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{item}</span>
              </div>
            ))}
          </div>

          {license.isPro ? (
            <div className="rounded-xl bg-emerald-950/35 border border-emerald-500/35 p-4 flex items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 shrink-0" /> GenVault Pro Active
                  {license.offlineGrace && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 text-[10px] font-medium flex items-center gap-1">
                      <WifiOff className="w-2.5 h-2.5" /> Offline Grace
                    </span>
                  )}
                </div>
                <div className="text-[11px] font-mono text-slate-300 truncate">
                  {license.licensee} · {license.licenseId}
                </div>
                {license.provider === 'polar' && (
                  <div className="text-[10px] font-mono text-emerald-200/80 flex items-center gap-1">
                    <Laptop className="w-3 h-3" />
                    {t('license.deviceSlots', {
                      used: license.activationUsage ?? 1,
                      limit: license.activationLimit ?? 2,
                    })}
                  </div>
                )}
              </div>
              <button
                onClick={onDeactivate}
                className="px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-rose-500/25 text-xs text-slate-300 hover:text-rose-200 transition cursor-pointer shrink-0"
              >
                {t('license.deactivateThisPc')}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => window.genvault?.openExternal(checkoutUrl)}
                className="w-full py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-lg flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <Crown className="w-3.5 h-3.5 text-amber-300" />
                {t('license.buyPro')}
                <ExternalLink className="w-3.5 h-3.5 opacity-80" />
              </button>

              <div className="flex items-center gap-2 text-[10px] text-slate-500 uppercase tracking-wider">
                <div className="flex-1 h-px bg-white/[0.08]" />
                <span>{t('license.haveKey')}</span>
                <div className="flex-1 h-px bg-white/[0.08]" />
              </div>

              <form onSubmit={handleSubmit} className="space-y-3">
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={keyInput}
                    onChange={(e) => setKeyInput(e.target.value)}
                    placeholder={t('license.placeholder2Device')}
                    className="w-full bg-[#0b0e14] border border-white/[0.12] rounded-lg pl-9 pr-3 py-2 text-xs font-mono text-slate-100 focus:outline-none focus:border-amber-400"
                  />
                </div>
                {statusMsg && (
                  <p
                    className={`text-xs leading-relaxed ${
                      statusMsg.type === 'ok' ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    {statusMsg.text}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-500 hover:brightness-110 disabled:opacity-50 text-slate-950 font-bold text-xs shadow-lg transition cursor-pointer"
                >
                  {busy ? '...' : t('license.activate')}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
