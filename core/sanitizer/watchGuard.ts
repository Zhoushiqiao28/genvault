import fs from 'node:fs/promises';
import path from 'node:path';
import type { SanitizeOptions, SanitizeResult } from '../types.js';
import { sanitizeFileToDir } from './index.js';

const WATCH_ALLOWED_EXTS = new Set(['.png', '.webp', '.jpg', '.jpeg', '.mp4', '.json']);
const TEMP_IGNORED_EXTS = new Set(['.tmp', '.part', '.crdownload', '.download', '.partial', '.bak']);

export interface WatchFolderValidation {
  ok: boolean;
  errorCode?: 'MISSING_SOURCE' | 'MISSING_OUTPUT' | 'SAME_OR_NESTED';
  warningVaultOverlap: boolean;
}

/**
 * Strictly checks whether a filename should trigger Auto-Clean Watch.
 * Allows only supported AI asset formats and rejects dotfiles & browser/OS temp files.
 */
export function isSupportedWatchFile(filePath: string): boolean {
  const base = path.basename(filePath);
  if (!base || base.startsWith('.')) return false;
  const lower = base.toLowerCase();
  const ext = path.extname(lower);
  if (!ext || TEMP_IGNORED_EXTS.has(ext)) return false;
  return WATCH_ALLOWED_EXTS.has(ext);
}

/**
 * Resolves symlinks when the path exists, falls back to path.resolve otherwise,
 * and normalizes casing on Windows for safe boundary checks.
 */
export async function normalizeBoundaryPath(dirPath: string): Promise<string> {
  const trimmed = dirPath.trim();
  const resolved = path.resolve(trimmed);
  let real = resolved;
  try {
    real = await fs.realpath(resolved);
  } catch {
    real = resolved;
  }
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

/**
 * Pure boundary check using path.relative() — immune to sibling prefix bugs
 * like `C:\output` vs `C:\output_clean` (where naive startsWith() fails!).
 */
export function isSameOrInsideNormalized(parentNorm: string, childNorm: string): boolean {
  const rel = path.relative(parentNorm, childNorm);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * Validates sourceDir & outputDir for Watch & Auto-Clean.
 * Rejects identical or mutually nested paths in EITHER direction (source->output or output->source),
 * while allowing distinct sibling paths like `C:\output` and `C:\output_clean`.
 * Also flags `warningVaultOverlap` if outputDir lies inside the currently open Vault folder.
 */
export async function validateWatchFolders(
  sourceDir: string,
  outputDir: string,
  vaultRootDir?: string,
): Promise<WatchFolderValidation> {
  if (!sourceDir || !sourceDir.trim()) {
    return { ok: false, errorCode: 'MISSING_SOURCE', warningVaultOverlap: false };
  }
  if (!outputDir || !outputDir.trim()) {
    return { ok: false, errorCode: 'MISSING_OUTPUT', warningVaultOverlap: false };
  }

  const srcNorm = await normalizeBoundaryPath(sourceDir);
  const outNorm = await normalizeBoundaryPath(outputDir);

  if (isSameOrInsideNormalized(srcNorm, outNorm) || isSameOrInsideNormalized(outNorm, srcNorm)) {
    return { ok: false, errorCode: 'SAME_OR_NESTED', warningVaultOverlap: false };
  }

  let warningVaultOverlap = false;
  if (vaultRootDir && vaultRootDir.trim()) {
    const vaultNorm = await normalizeBoundaryPath(vaultRootDir);
    if (isSameOrInsideNormalized(vaultNorm, outNorm)) {
      warningVaultOverlap = true;
    }
  }

  return { ok: true, warningVaultOverlap };
}

/**
 * Sanitizes a newly dropped file with short retries on Windows EBUSY / EPERM / EACCES
 * (common when ComfyUI, browser downloads, or Explorer are still releasing write handles).
 */
export async function sanitizeWithBusyRetry(
  sourcePath: string,
  options: SanitizeOptions,
  delaysMs: number[] = [150, 350, 700],
): Promise<SanitizeResult> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
    try {
      return await sanitizeFileToDir(sourcePath, options);
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      const retryable = code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
      if (!retryable || attempt === delaysMs.length) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delaysMs[attempt]));
    }
  }
  throw lastErr;
}
