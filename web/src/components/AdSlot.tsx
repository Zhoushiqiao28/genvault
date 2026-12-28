import React, { useEffect, useRef } from 'react';
import { GENVAULT_CONFIG } from '@core/license/config.js';

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

interface AdSlotProps {
  slotId: string;
  label?: string;
}

let scriptInjected = false;

/**
 * Unobtrusive responsive Google AdSense container.
 * Renders nothing when adsenseClientId or slotId is empty so there is
 * zero layout shift or blank placeholder before AdSense approval.
 */
export const AdSlot: React.FC<AdSlotProps> = ({ slotId, label = 'Sponsored' }) => {
  const pushed = useRef(false);
  const clientId = GENVAULT_CONFIG.adsenseClientId.trim();
  const cleanSlot = slotId.trim();

  useEffect(() => {
    if (!clientId || !cleanSlot) return;

    if (!scriptInjected && typeof document !== 'undefined') {
      const existing = document.querySelector('script[data-gv-adsense="true"]');
      if (!existing) {
        const s = document.createElement('script');
        s.async = true;
        s.crossOrigin = 'anonymous';
        s.dataset.gvAdsense = 'true';
        s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(clientId)}`;
        document.head.appendChild(s);
      }
      scriptInjected = true;
    }

    if (!pushed.current) {
      pushed.current = true;
      try {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      } catch {
        // Ignore gracefully when ad blockers are active
      }
    }
  }, [clientId, cleanSlot]);

  if (!clientId || !cleanSlot) return null;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4">
      <div className="rounded-xl border border-white/[0.06] bg-[#0c101a]/70 p-3 text-center">
        <div className="text-[10px] font-mono uppercase tracking-widest text-slate-500 mb-2">
          {label}
        </div>
        <ins
          className="adsbygoogle block"
          style={{ display: 'block', minHeight: '90px' }}
          data-ad-client={clientId}
          data-ad-slot={cleanSlot}
          data-ad-format="auto"
          data-full-width-responsive="true"
        />
      </div>
    </div>
  );
};
