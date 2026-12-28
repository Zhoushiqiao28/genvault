import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import type { LicenseStatus } from '../types.js';
import { GENVAULT_CONFIG } from './config.js';
import { FREE_MAX_FILES } from './licenseManager.js';

export interface StoredPolarLicense {
  key: string;
  activationId: string;
  organizationId: string;
  licensee?: string;
  licenseId?: string;
  activationUsage?: number;
  activationLimit?: number;
  activatedAt: string;
  lastValidatedAt: number;
}

export type PolarErrorCode =
  | 'LIMIT_REACHED'
  | 'INVALID_KEY'
  | 'WRONG_PRODUCT'
  | 'EXPIRED_OR_REVOKED'
  | 'NOT_CONFIGURED'
  | 'NETWORK_ERROR';

export interface PolarActivateResult {
  ok: boolean;
  status: LicenseStatus;
  stored?: StoredPolarLicense;
  errorCode?: PolarErrorCode;
  errorMessage?: string;
}

export interface PolarValidateOutcome {
  outcome: 'valid' | 'revoked' | 'network_error';
  status?: LicenseStatus;
  updatedStored?: StoredPolarLicense;
  message?: string;
}

const POLAR_BASE = 'https://api.polar.sh/v1/customer-portal/license-keys';

export function makeFreeLicenseStatus(): LicenseStatus {
  return {
    isPro: false,
    plan: 'free',
    maxFreeFiles: FREE_MAX_FILES,
  };
}

/**
 * Generates a privacy-preserving anonymous machine fingerprint (SHA-256 hash).
 * Uses Windows MachineGuid when available, falling back to OS identity.
 */
export function getAnonymousMachineId(): string {
  let rawSeed = '';
  if (process.platform === 'win32') {
    try {
      const out = execFileSync(
        'reg',
        ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'],
        { encoding: 'utf8', timeout: 2000, windowsHide: true },
      );
      const m = out.match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
      if (m?.[1]) rawSeed = m[1].trim();
    } catch {
      // Fall through to OS seed
    }
  }
  if (!rawSeed) {
    let user = 'user';
    try {
      user = os.userInfo().username;
    } catch {
      // ignore
    }
    rawSeed = `${os.hostname()}|${user}|${os.platform()}|${os.arch()}`;
  }
  const hash = crypto.createHash('sha256').update(`genvault:${rawSeed}`).digest('hex');
  return `gv-${hash.slice(0, 16)}`;
}

function extractPolarErrorText(json: any, fallback: string): string {
  if (!json) return fallback;
  if (typeof json.detail === 'string' && json.detail.trim()) return json.detail.trim();
  if (Array.isArray(json.detail) && json.detail.length > 0) {
    return json.detail
      .map((d: any) => (typeof d?.msg === 'string' ? d.msg : JSON.stringify(d)))
      .join('; ');
  }
  if (typeof json.error_description === 'string') return json.error_description;
  if (typeof json.error === 'string') return json.error;
  return fallback;
}

async function postJson(
  url: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<{ status: number; ok: boolean; json: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    let json: any = {};
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = { detail: text };
      }
    }
    return { status: res.status, ok: res.ok, json };
  } finally {
    clearTimeout(timer);
  }
}

function checkBenefitScope(
  licenseKeyObj: any,
  benefitId: string = GENVAULT_CONFIG.polarBenefitId,
): boolean {
  if (!benefitId) return true;
  return String(licenseKeyObj?.benefit_id || '') === benefitId;
}

function isLicenseObjectActive(lk: any, nowMs: number = Date.now()): boolean {
  const statusText = String(lk?.status || 'granted').toLowerCase();
  if (statusText === 'revoked' || statusText === 'disabled' || statusText === 'expired') {
    return false;
  }
  if (lk?.expires_at) {
    const exp = Date.parse(String(lk.expires_at));
    if (!Number.isNaN(exp) && exp < nowMs) return false;
  }
  return true;
}

export async function activatePolarKey(
  rawKey: string,
  machineId: string,
  options?: {
    fetchImpl?: typeof fetch;
    organizationId?: string;
    benefitId?: string;
  },
): Promise<PolarActivateResult> {
  const key = rawKey.trim();
  const fetchImpl = options?.fetchImpl ?? fetch;
  const organizationId = (options?.organizationId ?? GENVAULT_CONFIG.polarOrganizationId).trim();
  const benefitId = (options?.benefitId ?? GENVAULT_CONFIG.polarBenefitId).trim();

  if (!key) {
    return {
      ok: false,
      status: makeFreeLicenseStatus(),
      errorCode: 'INVALID_KEY',
      errorMessage: 'Empty key',
    };
  }

  if (!organizationId) {
    return {
      ok: false,
      status: makeFreeLicenseStatus(),
      errorCode: 'NOT_CONFIGURED',
      errorMessage: 'Polar organization_id is not configured yet.',
    };
  }

  try {
    const { ok, status, json } = await postJson(
      `${POLAR_BASE}/activate`,
      {
        key,
        organization_id: organizationId,
        label: `GenVault-${machineId}`,
        meta: { app: 'GenVault', platform: process.platform },
      },
      8000,
      fetchImpl,
    );

    if (!ok || !json?.id) {
      const errText = extractPolarErrorText(json, `HTTP ${status}`);
      let errorCode: PolarErrorCode = 'INVALID_KEY';
      if (/activation limit|limit.*reached|maximum.*activation/i.test(errText)) {
        errorCode = 'LIMIT_REACHED';
      } else if (/revoked|disabled|expired/i.test(errText)) {
        errorCode = 'EXPIRED_OR_REVOKED';
      } else if (status >= 500) {
        errorCode = 'NETWORK_ERROR';
      }
      return {
        ok: false,
        status: makeFreeLicenseStatus(),
        errorCode,
        errorMessage: errText,
      };
    }

    const lk = json.license_key ?? {};
    const activationId = String(json.id);

    if (!checkBenefitScope(lk, benefitId)) {
      await deactivatePolarKey(key, activationId, organizationId, fetchImpl).catch(() => {});
      return {
        ok: false,
        status: makeFreeLicenseStatus(),
        errorCode: 'WRONG_PRODUCT',
        errorMessage: 'License key belongs to a different product.',
      };
    }

    if (!isLicenseObjectActive(lk)) {
      await deactivatePolarKey(key, activationId, organizationId, fetchImpl).catch(() => {});
      return {
        ok: false,
        status: makeFreeLicenseStatus(),
        errorCode: 'EXPIRED_OR_REVOKED',
        errorMessage: `License status: ${String(lk.status ?? 'revoked')}`,
      };
    }

    const now = Date.now();
    const activationsArr = Array.isArray(lk.activations) ? lk.activations : undefined;
    const activationUsage = Number(
      activationsArr ? activationsArr.length : lk.activation_usage ?? lk.usage ?? 1,
    );
    const activationLimit = Number(lk.limit_activations ?? 2);
    const displayKey = String(lk.display_key || key.slice(0, 8));

    const stored: StoredPolarLicense = {
      key,
      activationId,
      organizationId,
      licensee: String(lk.customer?.name || lk.customer?.email || 'GenVault Pro User'),
      licenseId: lk.id ? `POLAR-${String(lk.id).slice(0, 8)}` : `POLAR-${displayKey}`,
      activationUsage: Math.max(1, activationUsage),
      activationLimit: activationLimit > 0 ? activationLimit : 2,
      activatedAt: new Date(now).toISOString().slice(0, 10),
      lastValidatedAt: now,
    };

    const licStatus: LicenseStatus = {
      isPro: true,
      plan: 'pro',
      provider: 'polar',
      licensee: stored.licensee,
      licenseId: stored.licenseId,
      instanceId: stored.activationId,
      issuedAt: stored.activatedAt,
      activationUsage: stored.activationUsage,
      activationLimit: stored.activationLimit,
      lastValidatedAt: stored.lastValidatedAt,
      offlineGrace: false,
      maxFreeFiles: FREE_MAX_FILES,
    };

    return { ok: true, status: licStatus, stored };
  } catch (err) {
    return {
      ok: false,
      status: makeFreeLicenseStatus(),
      errorCode: 'NETWORK_ERROR',
      errorMessage: err instanceof Error ? err.message : 'Network unreachable',
    };
  }
}

export async function validatePolarKey(
  stored: StoredPolarLicense,
  options?: {
    fetchImpl?: typeof fetch;
    organizationId?: string;
    benefitId?: string;
  },
): Promise<PolarValidateOutcome> {
  const fetchImpl = options?.fetchImpl ?? fetch;
  const organizationId = (
    options?.organizationId ??
    stored.organizationId ??
    GENVAULT_CONFIG.polarOrganizationId
  ).trim();
  const benefitId = (options?.benefitId ?? GENVAULT_CONFIG.polarBenefitId).trim();

  if (!organizationId) {
    return { outcome: 'network_error', message: 'Missing organization_id' };
  }

  try {
    const body: Record<string, unknown> = {
      key: stored.key,
      organization_id: organizationId,
      activation_id: stored.activationId,
    };
    if (benefitId) body.benefit_id = benefitId;

    const { ok, status, json } = await postJson(
      `${POLAR_BASE}/validate`,
      body,
      6000,
      fetchImpl,
    );

    if (status >= 500 || status === 429) {
      return { outcome: 'network_error', message: `Transient HTTP ${status}` };
    }

    if (!ok) {
      return {
        outcome: 'revoked',
        message: extractPolarErrorText(json, `License invalid (HTTP ${status})`),
      };
    }

    if (!checkBenefitScope(json, benefitId) || !isLicenseObjectActive(json)) {
      return {
        outcome: 'revoked',
        message: `License status: ${String(json?.status ?? 'revoked')}`,
      };
    }

    const now = Date.now();
    const activationsArr = Array.isArray(json.activations) ? json.activations : undefined;
    const updatedStored: StoredPolarLicense = {
      ...stored,
      organizationId,
      activationUsage: Number(
        activationsArr
          ? activationsArr.length
          : json.activation_usage ?? stored.activationUsage ?? 1,
      ),
      activationLimit: Number(json.limit_activations ?? stored.activationLimit ?? 2),
      lastValidatedAt: now,
    };

    const licStatus: LicenseStatus = {
      isPro: true,
      plan: 'pro',
      provider: 'polar',
      licensee: updatedStored.licensee,
      licenseId: updatedStored.licenseId,
      instanceId: updatedStored.activationId,
      issuedAt: updatedStored.activatedAt,
      activationUsage: updatedStored.activationUsage,
      activationLimit: updatedStored.activationLimit,
      lastValidatedAt: now,
      offlineGrace: false,
      maxFreeFiles: FREE_MAX_FILES,
    };

    return { outcome: 'valid', status: licStatus, updatedStored };
  } catch {
    return { outcome: 'network_error' };
  }
}

export async function deactivatePolarKey(
  licenseKey: string,
  activationId: string,
  organizationId: string = GENVAULT_CONFIG.polarOrganizationId,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; message?: string }> {
  if (!organizationId.trim()) {
    return { ok: false, message: 'Organization ID not configured' };
  }
  try {
    const { ok, status, json } = await postJson(
      `${POLAR_BASE}/deactivate`,
      {
        key: licenseKey,
        organization_id: organizationId.trim(),
        activation_id: activationId,
      },
      6000,
      fetchImpl,
    );
    return {
      ok: ok || status === 204,
      message: ok ? undefined : extractPolarErrorText(json, `HTTP ${status}`),
    };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Network error' };
  }
}

/**
 * Evaluates a cached Polar activation on startup:
 * - Within 24h of last check: instant offline Pro approval
 * - Older than 24h: silently calls /validate; revokes immediately if refunded/disabled
 * - If offline during revalidation: grants 14-day offline grace window before reverting to Free
 */
export async function evaluateStoredPolarLicense(
  stored: StoredPolarLicense,
  options?: {
    nowMs?: number;
    fetchImpl?: typeof fetch;
    organizationId?: string;
    benefitId?: string;
  },
): Promise<{
  status: LicenseStatus;
  updatedStored?: StoredPolarLicense;
  revoked: boolean;
}> {
  const now = options?.nowMs ?? Date.now();
  const ageMs = now - stored.lastValidatedAt;
  const revalidateMs = GENVAULT_CONFIG.revalidateIntervalHours * 3600 * 1000;
  const graceMs = GENVAULT_CONFIG.offlineGraceDays * 24 * 3600 * 1000;

  if (ageMs >= 0 && ageMs < revalidateMs) {
    return {
      status: {
        isPro: true,
        plan: 'pro',
        provider: 'polar',
        licensee: stored.licensee,
        licenseId: stored.licenseId,
        instanceId: stored.activationId,
        issuedAt: stored.activatedAt,
        activationUsage: stored.activationUsage,
        activationLimit: stored.activationLimit,
        lastValidatedAt: stored.lastValidatedAt,
        offlineGrace: false,
        maxFreeFiles: FREE_MAX_FILES,
      },
      revoked: false,
    };
  }

  const check = await validatePolarKey(stored, options);
  if (check.outcome === 'valid' && check.status && check.updatedStored) {
    return {
      status: check.status,
      updatedStored: check.updatedStored,
      revoked: false,
    };
  }

  if (check.outcome === 'revoked') {
    return {
      status: makeFreeLicenseStatus(),
      revoked: true,
    };
  }

  // Network unreachable: honor 14-day offline grace window
  if (ageMs <= graceMs) {
    return {
      status: {
        isPro: true,
        plan: 'pro',
        provider: 'polar',
        licensee: stored.licensee,
        licenseId: stored.licenseId,
        instanceId: stored.activationId,
        issuedAt: stored.activatedAt,
        activationUsage: stored.activationUsage,
        activationLimit: stored.activationLimit,
        lastValidatedAt: stored.lastValidatedAt,
        offlineGrace: true,
        maxFreeFiles: FREE_MAX_FILES,
      },
      revoked: false,
    };
  }

  return {
    status: makeFreeLicenseStatus(),
    revoked: false,
  };
}
