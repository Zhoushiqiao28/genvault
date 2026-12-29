import type { PrivacyFinding } from '../types.js';

function basenameAny(p: string): string {
  const cleaned = p.replace(/[\\/]+$/, '');
  const idx = Math.max(cleaned.lastIndexOf('\\'), cleaned.lastIndexOf('/'));
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

const WIN_USER_PATH_RE = /[A-Za-z]:\\Users\\[^\\/:*?"<>|\r\n\t]+(?:\\[^\\/:*?"<>|\r\n\t"',}\]]*)*/g;
const WIN_ABS_PATH_RE = /[A-Za-z]:\\(?:[^\\/:*?"<>|\r\n\t"',}\]]+\\){2,}[^\\/:*?"<>|\r\n\t"',}\]]*/g;
const UNIX_USER_PATH_RE = /\/(?:Users|home)\/[^/\s"'<>}\]]+(?:\/[^\s"'<>}\]]*)*/g;
const API_KEY_RE =
  /\b(?:sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{20,}|hf_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|ghp_[A-Za-z0-9]{36}|gho_[A-Za-z0-9]{36}|xox[baprs]-[0-9A-Za-z-]{10,})\b/g;
const LOCAL_IP_RE =
  /\b(?:192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g;
const EMAIL_RE = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g;

function normalizePathText(raw: string): string {
  // Handle JSON-escaped Windows paths like C:\\Users\\Alice\\Desktop
  return raw.replace(/\\\\/g, '\\');
}

export function scanPrivacyText(
  text: string | undefined,
  field: string,
  customKeywords: string[] = [],
): PrivacyFinding[] {
  if (!text) return [];
  const findings: PrivacyFinding[] = [];
  const seen = new Set<string>();
  const normalized = normalizePathText(text);

  const push = (
    type: PrivacyFinding['type'],
    match: string,
    severity: PrivacyFinding['severity'],
  ) => {
    const key = `${type}:${field}:${match}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ type, match, field, severity });
  };

  for (const m of normalized.matchAll(WIN_USER_PATH_RE)) {
    push('windows_path', m[0], 'high');
  }
  for (const m of normalized.matchAll(WIN_ABS_PATH_RE)) {
    // Avoid duplicating a user path already flagged as high
    if (!seen.has(`windows_path:${field}:${m[0]}`)) {
      push('windows_path', m[0], 'medium');
    }
  }
  for (const m of normalized.matchAll(UNIX_USER_PATH_RE)) {
    push('unix_path', m[0], 'high');
  }
  for (const m of normalized.matchAll(API_KEY_RE)) {
    push('api_key', m[0], 'high');
  }
  for (const m of normalized.matchAll(LOCAL_IP_RE)) {
    push('local_ip', m[0], 'medium');
  }
  for (const m of normalized.matchAll(EMAIL_RE)) {
    push('email', m[0], 'high');
  }

  const lower = normalized.toLowerCase();
  for (const kw of customKeywords) {
    const trimmed = kw.trim();
    if (!trimmed) continue;
    if (lower.includes(trimmed.toLowerCase())) {
      push('custom_keyword', trimmed, 'high');
    }
  }

  return findings;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function redactStringValue(
  value: string,
  customKeywords: string[] = [],
): { redacted: string; findings: PrivacyFinding[] } {
  const findings = scanPrivacyText(value, 'json_value', customKeywords);
  if (findings.length === 0) {
    return { redacted: value, findings: [] };
  }

  let out = value;

  // Replace Windows paths keeping only basename so ComfyUI workflows remain readable/usable
  out = out.replace(WIN_USER_PATH_RE, (m) => {
    const base = basenameAny(m);
    return base ? `<REDACTED_PATH>/${base}` : '<REDACTED_PATH>';
  });
  out = out.replace(WIN_ABS_PATH_RE, (m) => {
    const base = basenameAny(m);
    return base ? `<REDACTED_PATH>/${base}` : '<REDACTED_PATH>';
  });
  out = out.replace(UNIX_USER_PATH_RE, (m) => {
    const base = basenameAny(m);
    return base ? `<REDACTED_PATH>/${base}` : '<REDACTED_PATH>';
  });
  out = out.replace(API_KEY_RE, '<REDACTED_API_KEY>');
  out = out.replace(EMAIL_RE, '<REDACTED_EMAIL>');
  out = out.replace(LOCAL_IP_RE, '<REDACTED_LOCAL_IP>');

  for (const kw of customKeywords) {
    const trimmed = kw.trim();
    if (!trimmed) continue;
    const re = new RegExp(escapeRegExp(trimmed), 'gi');
    out = out.replace(re, '<REDACTED>');
  }

  return { redacted: out, findings };
}

export interface FindingSnippet {
  before: string;
  match: string;
  after: string;
}

/**
 * Extracts a short surrounding context snippet from raw metadata text so users can see
 * *where* inside the embedded chunk/JSON a leaked path or API key actually lives.
 */
export function extractFindingSnippet(
  rawText: string | undefined,
  needle: string,
  radius = 48,
): FindingSnippet | null {
  if (!rawText || !needle) return null;
  const normalized = normalizePathText(rawText);
  const idx = normalized.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return null;

  const start = Math.max(0, idx - radius);
  const end = Math.min(normalized.length, idx + needle.length + radius);
  const before = (start > 0 ? '…' : '') + normalized.slice(start, idx).replace(/\s+/g, ' ');
  const match = normalized.slice(idx, idx + needle.length);
  const after = normalized.slice(idx + needle.length, end).replace(/\s+/g, ' ') + (end < normalized.length ? '…' : '');
  return { before, match, after };
}

export function sanitizeJsonObject(
  input: unknown,
  customKeywords: string[] = [],
  currentPath = '$',
): { sanitized: unknown; findings: PrivacyFinding[] } {
  const allFindings: PrivacyFinding[] = [];

  const walk = (node: unknown, fieldPath: string): unknown => {
    if (typeof node === 'string') {
      const { redacted, findings } = redactStringValue(node, customKeywords);
      for (const f of findings) {
        allFindings.push({ ...f, field: fieldPath });
      }
      return redacted;
    }
    if (Array.isArray(node)) {
      return node.map((item, i) => walk(item, `${fieldPath}[${i}]`));
    }
    if (node !== null && typeof node === 'object') {
      const result: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        result[k] = walk(v, `${fieldPath}.${k}`);
      }
      return result;
    }
    return node;
  };

  const sanitized = walk(input, currentPath);
  return { sanitized, findings: allFindings };
}
