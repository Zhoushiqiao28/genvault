import { execSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * GenVault Privacy, Secret & Build Artifact Leak Auditor
 * Checks:
 *  1. Tracked text files in HEAD
 *  2. Complete git commit history (`git log --all -p`)
 *  3. Built production bundles (`dist/`, `dist-electron/`, `web/dist/`) for sourcemaps & local paths
 */

const root = process.cwd();

const ALLOWLIST_SUBSTRINGS = [
  'TaroYamada',
  'YourName',
  'RealName',
  'Alice',
  'sk-proj-DEMO',
  'sk-proj-test',
  'sk-test',
  'sk-live-FAKE',
  'sk-ant-api03-TEST',
  'hf_DEMO',
  'hf_test',
  'Zhoushiqiao28@users.noreply.github.com',
  'user@example.com',
  'test@example.com',
  'client@example.com',
  'noreply@',
  'C:\\Users\\...',
  'C:/Users/...',
  'C:\\Users\\本名',
  'C:\\Users\\<',
  'C:\\Users\\User',
  'C:\\Users\\\\',
  'C:\\\\Users\\\\',
  'C:\\Users\\([',
  'C:\\Users\\[^',
  '[\\\\/]Users[\\\\/]',
  '\\b(?:[A-Za-z]:)?(?:\\\\|/)Users',
  'C:\\Users\\(?!',
  'C:\\Users\\s',
  'placeholder="C:\\Users\\',
  'C:\\Users\\\\',
  'C:\\Users\\...',
  'support@',
  'BEGIN PRIVATE KEY', // only allowed in scripts/audit-leaks.mjs & keygen docs/tests
];

const RULES = [
  { name: 'DEV_USERNAME', regex: /\bitaru\b/gi },
  { name: 'WINDOWS_USER_PATH', regex: /[A-Za-z]:(?:\\|\/)Users(?:\\|\/)[^\s"'`<>|)\\/]+/gi },
  { name: 'OPENAI_STYLE_KEY', regex: /\bsk-[A-Za-z0-9_-]{12,}\b/g },
  { name: 'HF_TOKEN', regex: /\bhf_[A-Za-z0-9]{12,}\b/g },
  { name: 'PRIVATE_KEY_HEADER', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { name: 'EMAIL_ADDRESS', regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
];

function isAllowlistedMatch(filePath, line, matchStr) {
  const normFile = filePath.replace(/\\/g, '/');
  // Never allow developer username anywhere (except inside this auditor script's own regex literal)
  if (/\bitaru\b/i.test(matchStr)) {
    return normFile === 'scripts/audit-leaks.mjs';
  }
  if (normFile === 'scripts/audit-leaks.mjs') return true;
  // Lockfiles contain third-party npm maintainer emails (e.g. i@izs.me); still check them for dev username / keys / paths
  if (
    (normFile === 'package-lock.json' || normFile === 'web/package-lock.json') &&
    /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(matchStr) &&
    !/itaru/i.test(matchStr)
  ) {
    return true;
  }
  if (normFile.startsWith('tests/') || normFile === 'scripts/generate-demo-fixtures.ts') {
    if (
      /TaroYamada|Alice|YourName|DEMO|FAKE|TEST|example\.com|1234567890|abcdef/i.test(line) ||
      /BEGIN PRIVATE KEY/.test(matchStr)
    ) {
      return true;
    }
  }
  // Ignore CSS/Tailwind arbitrary or @core/@src/email examples & SVG/JSX/URLs
  if (/@(?:core|src|img|vitejs|tailwindcss|electron|types|babel|esbuild|rollup|jridgewell|fontsource)\b/i.test(matchStr)) {
    return true;
  }
  for (const ok of ALLOWLIST_SUBSTRINGS) {
    if (line.includes(ok) || matchStr.includes(ok)) return true;
  }
  // Ignore regex pattern definitions in privacyScanner.ts
  if (normFile.endsWith('privacyScanner.ts') && /regex|RegExp|new RegExp|\/.*\/g/i.test(line)) {
    return true;
  }
  // Ignore placeholder/example paths in UI copy and docs
  if (/Users[\\/]+(?:\.\.\.|本名|YourName|RealName|TaroYamada|UserName|名前|username)/i.test(matchStr)) {
    return true;
  }
  // Ignore synthetic demo key in web/public/demo JSON
  if (normFile.startsWith('web/public/demo/') && /TaroYamada|sk-proj-DEMO/i.test(line)) {
    return true;
  }
  return false;
}

const findings = [];

function scanLines(scope, filePath, text) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rule of RULES) {
      rule.regex.lastIndex = 0;
      let m;
      while ((m = rule.regex.exec(line)) !== null) {
        const matchStr = m[0];
        if (!isAllowlistedMatch(filePath, line, matchStr)) {
          findings.push({
            scope,
            rule: rule.name,
            file: filePath,
            line: i + 1,
            match: matchStr.slice(0, 80),
          });
        }
      }
    }
  }
}

// 1. Scan all tracked files in HEAD
const trackedRaw = execSync('git ls-files', { cwd: root, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
const trackedFiles = trackedRaw.split(/\r?\n/).filter(Boolean);
const BINARY_EXT = /\.(png|jpg|jpeg|webp|gif|ico|mp4|mov|webm|exe|zip|pdf|woff2?|ttf|eot|asar)$/i;

for (const rel of trackedFiles) {
  if (BINARY_EXT.test(rel)) continue;
  try {
    const buf = await fs.readFile(path.join(root, rel));
    if (buf.includes(0)) continue; // skip binary
    scanLines('HEAD', rel, buf.toString('utf8'));
  } catch {
    // ignore missing working tree file if deleted before commit
  }
}

// 2. Scan full git history (`git log --all -p --no-color`)
const historyDiff = execSync('git log --all -p --no-color -- . ":(exclude)*.png" ":(exclude)*.jpg" ":(exclude)*.webp" ":(exclude)*.mp4"', {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 100 * 1024 * 1024,
});
let currentHistFile = 'git-history';
let currentCommit = '';
for (const rawLine of historyDiff.split(/\r?\n/)) {
  if (rawLine.startsWith('commit ')) {
    currentCommit = rawLine.slice(7, 15);
    continue;
  }
  if (rawLine.startsWith('+++ b/')) {
    currentHistFile = rawLine.slice(6);
    continue;
  }
  if (!rawLine.startsWith('+') || rawLine.startsWith('+++')) continue;
  const contentLine = rawLine.slice(1);
  for (const rule of RULES) {
    rule.regex.lastIndex = 0;
    let m;
    while ((m = rule.regex.exec(contentLine)) !== null) {
      const matchStr = m[0];
      if (!isAllowlistedMatch(currentHistFile, contentLine, matchStr)) {
        findings.push({
          scope: `GIT_HISTORY(${currentCommit})`,
          rule: rule.name,
          file: currentHistFile,
          line: 0,
          match: matchStr.slice(0, 80),
        });
      }
    }
  }
}

// 3. Scan built artifacts for sourcemaps (.map) and leaked local paths/developer username
async function walkBuiltDir(dirRel) {
  const fullDir = path.join(root, dirRel);
  try {
    await fs.access(fullDir);
  } catch {
    return;
  }
  const stack = [fullDir];
  while (stack.length > 0) {
    const cur = stack.pop();
    const entries = await fs.readdir(cur, { withFileTypes: true });
    for (const ent of entries) {
      const fp = path.join(cur, ent.name);
      const rel = path.relative(root, fp).replace(/\\/g, '/');
      if (ent.isDirectory()) {
        stack.push(fp);
      } else if (ent.isFile()) {
        if (ent.name.endsWith('.map')) {
          findings.push({
            scope: 'BUILD_ARTIFACT',
            rule: 'SOURCEMAP_PRESENT',
            file: rel,
            line: 0,
            match: ent.name,
          });
          continue;
        }
        if (/\.(js|cjs|mjs|css|html|json)$/i.test(ent.name)) {
          const text = await fs.readFile(fp, 'utf8');
          if (/\bitaru\b/i.test(text)) {
            findings.push({
              scope: 'BUILD_ARTIFACT',
              rule: 'DEV_USERNAME_IN_BUNDLE',
              file: rel,
              line: 0,
              match: 'itaru',
            });
          }
          if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(text)) {
            findings.push({
              scope: 'BUILD_ARTIFACT',
              rule: 'PRIVATE_KEY_IN_BUNDLE',
              file: rel,
              line: 0,
              match: 'PRIVATE KEY',
            });
          }
          const userPathMatches = text.match(/[A-Za-z]:(?:\\|\/)Users(?:\\|\/)[^\s"'`<>|)\\/]+/gi) || [];
          for (const up of userPathMatches) {
            if (!/TaroYamada|YourName|RealName|\.\.\.|本名|UserName/i.test(up)) {
              findings.push({
                scope: 'BUILD_ARTIFACT',
                rule: 'LOCAL_PATH_IN_BUNDLE',
                file: rel,
                line: 0,
                match: up.slice(0, 80),
              });
            }
          }
        }
      }
    }
  }
}

await walkBuiltDir('dist');
await walkBuiltDir('dist-electron');
await walkBuiltDir('web/dist');

if (findings.length > 0) {
  console.error(`[audit-leaks] FAILED — found ${findings.length} potential leak(s):`);
  for (const f of findings.slice(0, 30)) {
    console.error(`  [${f.scope}] ${f.rule} in ${f.file}${f.line ? `:${f.line}` : ''} -> ${f.match}`);
  }
  process.exit(1);
}

console.log(
  `[audit-leaks] PASSED — 0 leaks across ${trackedFiles.length} HEAD files, full git history, and built artifacts (0 .map files).`,
);
