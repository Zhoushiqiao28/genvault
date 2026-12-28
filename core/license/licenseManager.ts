import crypto from 'node:crypto';
import type { LicenseStatus } from '../types.js';
import { GENVAULT_LICENSE_PUBLIC_KEY } from './publicKey.js';

/** 0 = Unlimited files in Free Edition (monetized via bulk Pro automation) */
export const FREE_MAX_FILES = 0;

export interface LicensePayload {
  id: string;
  plan: 'pro';
  licensee: string;
  issuedAt: string;
}

export function verifyLicenseKey(
  rawKey: string | undefined,
  publicKeyPem: string = GENVAULT_LICENSE_PUBLIC_KEY,
): LicenseStatus {
  const free: LicenseStatus = {
    isPro: false,
    plan: 'free',
    maxFreeFiles: FREE_MAX_FILES,
  };

  if (!rawKey) return free;
  const trimmed = rawKey.trim();
  if (!trimmed.startsWith('GVPRO-')) return free;

  const body = trimmed.slice('GVPRO-'.length);
  const dot = body.indexOf('.');
  if (dot <= 0) return free;

  const payloadB64 = body.slice(0, dot);
  const sigB64 = body.slice(dot + 1);
  if (!payloadB64 || !sigB64) return free;

  try {
    const payloadBuf = Buffer.from(payloadB64, 'base64url');
    const sigBuf = Buffer.from(sigB64, 'base64url');

    if (
      sigBuf.length !== 64 ||
      payloadBuf.toString('base64url') !== payloadB64 ||
      sigBuf.toString('base64url') !== sigB64
    ) {
      return free;
    }

    const valid = crypto.verify(null, payloadBuf, publicKeyPem, sigBuf);
    if (!valid) return free;

    const payload = JSON.parse(payloadBuf.toString('utf8')) as LicensePayload;
    if (payload.plan !== 'pro' || !payload.id) return free;

    return {
      isPro: true,
      plan: 'pro',
      provider: 'offline_ed25519',
      licenseId: payload.id,
      licensee: payload.licensee || 'GenVault Pro User',
      issuedAt: payload.issuedAt,
      maxFreeFiles: FREE_MAX_FILES,
    };
  } catch {
    return free;
  }
}

export function signLicenseKey(
  payload: LicensePayload,
  privateKeyPem: string,
): string {
  const payloadBuf = Buffer.from(JSON.stringify(payload), 'utf8');
  const sigBuf = crypto.sign(null, payloadBuf, privateKeyPem);
  return `GVPRO-${payloadBuf.toString('base64url')}.${sigBuf.toString('base64url')}`;
}
