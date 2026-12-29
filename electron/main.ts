import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  net,
  protocol,
  shell,
} from 'electron';
import chokidar, { type FSWatcher } from 'chokidar';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { compareMetadata } from '../core/diff/diffEngine.js';
import { VaultIndexer } from '../core/indexer/vaultIndexer.js';
import { GENVAULT_CONFIG } from '../core/license/config.js';
import {
  activatePolarKey,
  deactivatePolarKey,
  evaluateStoredPolarLicense,
  getAnonymousMachineId,
  makeFreeLicenseStatus,
} from '../core/license/polarLicense.js';
import { verifyLicenseKey } from '../core/license/licenseManager.js';
import { detectFormat } from '../core/parsers/index.js';
import {
  sanitizeFileToDir,
  stripJpegBuffer,
  stripPngBuffer,
  stripWebpBuffer,
} from '../core/sanitizer/index.js';
import {
  isSupportedWatchFile,
  sanitizeWithBusyRetry,
  validateWatchFolders,
} from '../core/sanitizer/watchGuard.js';
import type {
  AutoCleanWatchConfig,
  AutoCleanWatchEvent,
  BurstSensitivity,
  LicenseStatus,
  SanitizeOptions,
  SanitizeResult,
  SearchFilter,
} from '../core/types.js';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'gv-file',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
  {
    scheme: 'gv-thumb',
    privileges: { standard: true, secure: true, supportFetchAPI: true },
  },
]);

let mainWindow: BrowserWindow | null = null;
let indexer: VaultIndexer;
let watcher: FSWatcher | null = null;
let autoCleanWatcher: FSWatcher | null = null;
let autoCleanHealthTimer: NodeJS.Timeout | null = null;
let licenseStatus: LicenseStatus = verifyLicenseKey(undefined);

const DEFAULT_AUTO_CLEAN_WATCH: AutoCleanWatchConfig = {
  enabled: false,
  sourceDir: '',
  outputDir: '',
  renamePattern: 'suffix',
  filenameSuffix: '_clean',
  stripStealth: true,
  sanitizeJsonPaths: true,
};

function emitAutoCleanEvent(evt: AutoCleanWatchEvent) {
  mainWindow?.webContents.send('autoClean:event', evt);
}

async function stopAutoCleanWatcher(persistDisabled = false, reasonMessage?: string) {
  if (autoCleanHealthTimer) {
    clearInterval(autoCleanHealthTimer);
    autoCleanHealthTimer = null;
  }
  if (autoCleanWatcher) {
    const w = autoCleanWatcher;
    autoCleanWatcher = null;
    await w.close().catch(() => {});
  }
  if (persistDisabled) {
    const cur = indexer.getUserState().autoCleanWatch ?? DEFAULT_AUTO_CLEAN_WATCH;
    if (cur.enabled) {
      await indexer.updateUserState({ autoCleanWatch: { ...cur, enabled: false } });
    }
  }
  if (reasonMessage) {
    emitAutoCleanEvent({
      timestamp: Date.now(),
      kind: 'stopped',
      sourceFile: '',
      message: reasonMessage,
    });
  }
}

async function startAutoCleanWatcher(cfg: AutoCleanWatchConfig): Promise<{
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
  warningVaultOverlap: boolean;
}> {
  await stopAutoCleanWatcher(false);
  if (!cfg.enabled || !licenseStatus.isPro) {
    return { ok: true, warningVaultOverlap: false };
  }

  const validation = await validateWatchFolders(
    cfg.sourceDir,
    cfg.outputDir,
    indexer.getRootFolder(),
  );
  if (!validation.ok) {
    return {
      ok: false,
      errorCode: validation.errorCode,
      errorMessage:
        validation.errorCode === 'SAME_OR_NESTED'
          ? 'Source and output folders cannot be the same or nested inside each other.'
          : 'Please select both source and output folders.',
      warningVaultOverlap: false,
    };
  }

  // Verify source folder exists before attaching watcher
  try {
    const st = await fs.stat(cfg.sourceDir);
    if (!st.isDirectory()) throw new Error('NOT_A_DIRECTORY');
  } catch {
    return {
      ok: false,
      errorCode: 'SOURCE_UNAVAILABLE',
      errorMessage: 'Watched source folder does not exist or is disconnected.',
      warningVaultOverlap: validation.warningVaultOverlap,
    };
  }

  await fs.mkdir(cfg.outputDir, { recursive: true });

  const w = chokidar.watch(cfg.sourceDir, {
    depth: 0,
    ignored: /(^|[\/\\])\../,
    persistent: true,
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 500, pollInterval: 100 },
  });

  w.on('add', async (filePath) => {
    if (!licenseStatus.isPro || !isSupportedWatchFile(filePath)) return;
    try {
      const result = await sanitizeWithBusyRetry(filePath, {
        outputDir: cfg.outputDir,
        stripMetadata: true,
        stripStealth: cfg.stripStealth,
        sanitizeJsonPaths: cfg.sanitizeJsonPaths,
        customKeywords: indexer.getUserState().customKeywords ?? [],
        preserveSubfolders: false,
        filenameSuffix: cfg.filenameSuffix,
        renamePattern: cfg.renamePattern,
      });
      emitAutoCleanEvent({
        timestamp: Date.now(),
        kind: result.verifiedClean ? 'cleaned' : 'error',
        sourceFile: path.basename(filePath),
        outputPath: result.outputPath,
        bytesBefore: result.bytesBefore,
        bytesAfter: result.bytesAfter,
        verifiedClean: result.verifiedClean,
        message: result.error,
      });
    } catch (err) {
      emitAutoCleanEvent({
        timestamp: Date.now(),
        kind: 'error',
        sourceFile: path.basename(filePath),
        message: err instanceof Error ? err.message : String(err),
      });
    }
  });

  w.on('error', (err) => {
    const msg = err instanceof Error ? err.message : String(err);
    stopAutoCleanWatcher(true, `Watcher stopped due to folder error: ${msg}`).catch(() => {});
  });

  // Periodic health check so deleted folder / unplugged USB drive stops cleanly
  autoCleanHealthTimer = setInterval(async () => {
    try {
      const st = await fs.stat(cfg.sourceDir);
      if (!st.isDirectory()) throw new Error('Removed');
    } catch {
      await stopAutoCleanWatcher(
        true,
        'Watched folder was removed or disconnected — Auto-Clean Watch stopped safely.',
      );
    }
  }, 5000);

  autoCleanWatcher = w;
  return { ok: true, warningVaultOverlap: validation.warningVaultOverlap };
}

function getUserDataPaths() {
  const userData = app.getPath('userData');
  return {
    cacheFile: path.join(userData, 'genvault-cache.json'),
    thumbDir: path.join(userData, 'thumbs'),
  };
}

function startWatchingFolder(folderPath: string) {
  if (watcher) {
    watcher.close().catch(() => {});
    watcher = null;
  }
  watcher = chokidar.watch(folderPath, {
    ignored: /(^|[\/\\])\../,
    persistent: true,
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 400, pollInterval: 100 },
  });

  watcher.on('add', async (filePath) => {
    if (!detectFormat(filePath)) return;
    const rec = await indexer.indexSingleFile(filePath, true, true);
    if (rec) {
      indexer.recomputeBurstGroups();
      mainWindow?.webContents.send('vault:updated', {
        type: 'add',
        asset: rec,
        stats: indexer.getStats(),
        burstGroups: indexer.getBurstGroups(),
      });
    }
  });

  watcher.on('unlink', (filePath) => {
    const id = indexer.removeAsset(filePath);
    if (id) {
      mainWindow?.webContents.send('vault:updated', {
        type: 'remove',
        id,
        stats: indexer.getStats(),
        burstGroups: indexer.getBurstGroups(),
      });
    }
  });
}

function createWindow() {
  const iconPath = process.env.VITE_DEV_SERVER_URL
    ? path.join(__dirname, '../public/icon.png')
    : path.join(__dirname, '../dist/icon.png');
  mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0b0e14',
    title: 'GenVault — Local AI Asset Vault',
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: !process.env.GENVAULT_QA_OUT_DIR,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  // Automated QA screenshot & runtime verification hook (only when explicitly enabled via env)
  if (process.env.GENVAULT_QA_OUT_DIR && mainWindow) {
    const qaOutDir = process.env.GENVAULT_QA_OUT_DIR;
    const qaProKey = process.env.GENVAULT_QA_PRO_KEY || '';
    const win = mainWindow;
    const consoleErrors: string[] = [];

    win.webContents.on('console-message', (details) => {
      if (details.level === 'error') consoleErrors.push(details.message);
    });
    win.webContents.once('did-finish-load', async () => {
      try {
        await fs.mkdir(qaOutDir, { recursive: true });
        const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
        const snap = async (fileName: string) => {
          await win.webContents.executeJavaScript(
            'new Promise(r => { const t = setTimeout(() => r(true), 250); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); r(true); })); })',
          );
          await sleep(180);
          const frame = await win.webContents.capturePage();
          await fs.writeFile(path.join(qaOutDir, fileName), frame.toPNG());
        };
        await sleep(900);

        const qaLang = process.env.GENVAULT_QA_LANG === 'en' ? 'en' : 'ja';
        await indexer.updateUserState({ language: qaLang });

        // 1. Activate Pro key if provided, otherwise reload to apply QA language
        if (qaProKey) {
          await win.webContents.executeJavaScript(`window.genvault.activateLicense(${JSON.stringify(qaProKey)})`);
        }
        await new Promise<void>((resolve) => {
          win.webContents.once('did-finish-load', () => resolve());
          win.webContents.reload();
        });
        await sleep(900);

        // 2. Click "Load Demo Vault"
        await win.webContents.executeJavaScript(`
          (() => {
            const btns = Array.from(document.querySelectorAll('button'));
            const demo = btns.find(b => b.textContent.includes('デモデータを試す') || b.textContent.includes('Load Demo Vault'));
            if (demo) demo.click();
          })()
        `);
        await sleep(1800);

        // Select Starlight Library Stealth PNG so Inspector showcases rich artwork + Stealth PNG alert
        await win.webContents.executeJavaScript(`
          (() => {
            const cards = Array.from(document.querySelectorAll('[data-asset-card="true"]'));
            const featured = cards.find(c => c.textContent.includes('starlight_library_stealth') || c.textContent.includes('cyber_rooftop'));
            if (featured) featured.click();
          })()
        `);
        await sleep(350);

        // Capture Screen 1: Library (Stacked Default View) + Inspector
        await snap(`screen_1_library_${qaLang}.png`);

        // 3. Switch to Duplicates & Bursts Group View
        await win.webContents.executeJavaScript(`
          (() => {
            const btns = Array.from(document.querySelectorAll('button'));
            const dupBtn = btns.find(b => b.textContent.includes('重複・連番整理') || b.textContent.includes('Duplicates'));
            if (dupBtn) dupBtn.click();
          })()
        `);
        await sleep(500);

        // Capture Screen 2: Horizontal Duplicate & Burst Group Rows View
        await snap(`screen_2_duplicates_${qaLang}.png`);

        // 4. Switch back to Library & open Quick Lightbox (Space) on portrait cyber elf
        await win.webContents.executeJavaScript(`
          (async () => {
            const btns = Array.from(document.querySelectorAll('button'));
            const stackedBtn = btns.find(b => b.textContent.includes('スタック統合') || b.textContent.includes('Stacked'));
            if (stackedBtn) stackedBtn.click();
            await new Promise(r => setTimeout(r, 300));
            const cards = Array.from(document.querySelectorAll('[data-asset-card="true"]'));
            const target = cards.find(c => c.textContent.includes('portrait_cyber_elf') || c.textContent.includes('emerald_shrine')) || cards[0];
            if (target) {
              target.click();
              await new Promise(r => setTimeout(r, 200));
              window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space' }));
            }
          })()
        `);
        await sleep(500);

        // Capture Screen 3: Quick Lightbox Loupe
        await snap(`screen_3_lightbox_${qaLang}.png`);

        // Close Lightbox & open A/B Compare Diff between cyber_rooftop_0001 and variantB_golden
        await win.webContents.executeJavaScript(`
          (async () => {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
            await new Promise(r => setTimeout(r, 250));
            const flatBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('フラット一覧') || b.textContent.includes('Flat'));
            if (flatBtn) flatBtn.click();
            await new Promise(r => setTimeout(r, 300));
            const cards = Array.from(document.querySelectorAll('[data-asset-card="true"]'));
            const aCard = cards.find(c => c.textContent.includes('cyber_rooftop_0001'));
            const bCard = cards.find(c => c.textContent.includes('variantB_golden'));
            if (aCard) aCard.click();
            await new Promise(r => setTimeout(r, 200));
            const setA = Array.from(document.querySelectorAll('aside button')).find(b => b.textContent.includes('比較 A') || b.textContent.includes('Set as A'));
            if (setA) setA.click();
            await new Promise(r => setTimeout(r, 200));
            if (bCard) bCard.click();
            await new Promise(r => setTimeout(r, 200));
            const setB = Array.from(document.querySelectorAll('aside button')).find(b => b.textContent.includes('比較 B') || b.textContent.includes('Set as B'));
            if (setB) setB.click();
          })()
        `);
        await sleep(600);

        // Capture Screen 4: A/B Sync Zoom + Filmstrip + Parameter & ComfyUI Node Diff
        await snap(`screen_4_compare_diff_${qaLang}.png`);

        // 5. Open Privacy & Sanitizer Workbench
        await win.webContents.executeJavaScript(`
          (() => {
            const btns = Array.from(document.querySelectorAll('header nav button'));
            const sanBtn = btns.find(b => b.textContent.includes('プライバシー') || b.textContent.includes('Sanitizer')) || btns[2];
            if (sanBtn) sanBtn.click();
          })()
        `);
        await sleep(500);

        // Capture Screen 5: Privacy Audit & Lossless Sanitizer
        await snap(`screen_5_sanitizer_${qaLang}.png`);

        const report = {
          ok: consoleErrors.length === 0,
          consoleErrors,
          indexedCount: indexer.getAllAssets().length,
          burstGroups: indexer.getBurstGroups().length,
          burstReasons: indexer.getBurstGroups().map((g) => ({
            groupNumber: g.groupNumber,
            reason: g.reason,
            count: g.count,
            similarityPct: g.similarityPct,
          })),
          reclaimableBytes: indexer.getStats().reclaimableBytes,
          privacyAlerts: indexer.getStats().privacyAlertCount,
          stealthCount: indexer.getStats().stealthCount,
        };
        await fs.writeFile(path.join(qaOutDir, 'qa_report.json'), JSON.stringify(report, null, 2));
        console.log('[QA] Verification complete:', JSON.stringify(report));
        app.exit(report.ok ? 0 : 1);
      } catch (err) {
        console.error('[QA] Error:', err);
        app.exit(1);
      }
    });
  }
}

function registerProtocols() {
  const { thumbDir } = getUserDataPaths();

  protocol.handle('gv-thumb', (request) => {
    const fileName = path.basename(decodeURIComponent(request.url.replace(/^gv-thumb:\/\//i, '')));
    const fullPath = path.join(thumbDir, fileName);
    return net.fetch(pathToFileURL(fullPath).toString());
  });

  protocol.handle('gv-file', (request) => {
    const u = new URL(request.url);
    const id = u.searchParams.get('id') || u.hostname;
    const asset = indexer.getAssetById(id);
    if (!asset) {
      return new Response('Not Found', { status: 404 });
    }
    return net.fetch(pathToFileURL(asset.filePath).toString());
  });
}

function registerIpc() {
  ipcMain.handle('app:init', async () => {
    const userState = await indexer.loadCache();
    if (userState.licenseKey && userState.licenseKey.trim().startsWith('GVPRO-')) {
      licenseStatus = verifyLicenseKey(userState.licenseKey);
    } else if (userState.polarLicense) {
      const evaluated = await evaluateStoredPolarLicense(userState.polarLicense);
      licenseStatus = evaluated.status;
      if (evaluated.revoked) {
        await indexer.updateUserState({ polarLicense: undefined });
      } else if (evaluated.updatedStored) {
        await indexer.updateUserState({ polarLicense: evaluated.updatedStored });
      }
    } else {
      licenseStatus = makeFreeLicenseStatus();
    }

    const storedWatch = userState.autoCleanWatch ?? DEFAULT_AUTO_CLEAN_WATCH;
    if (storedWatch.enabled && licenseStatus.isPro) {
      const started = await startAutoCleanWatcher(storedWatch);
      if (!started.ok) {
        await indexer.updateUserState({
          autoCleanWatch: { ...storedWatch, enabled: false },
        });
      }
    } else if (storedWatch.enabled && !licenseStatus.isPro) {
      await stopAutoCleanWatcher(true);
    }

    return {
      version: app.getVersion(),
      license: licenseStatus,
      language: userState.language ?? 'ja',
      customKeywords: userState.customKeywords ?? [],
      lastFolder: userState.lastFolder ?? '',
      recentFolders: userState.recentFolders ?? [],
      lastOutputDir: userState.lastOutputDir ?? '',
      burstSensitivity: userState.burstSensitivity ?? 'balanced',
      autoCleanWatch: indexer.getUserState().autoCleanWatch ?? DEFAULT_AUTO_CLEAN_WATCH,
      checkoutUrl: GENVAULT_CONFIG.polarCheckoutUrl,
    };
  });

  ipcMain.handle('dialog:pickFolder', async () => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  ipcMain.handle('vault:openFolder', async (_evt, folderPath: string) => {
    const result = await indexer.indexFolder(
      folderPath,
      licenseStatus.isPro,
      (done, total) => {
        mainWindow?.webContents.send('vault:progress', { done, total });
      },
      { generateThumbs: true, checkStealthPng: true },
    );
    startWatchingFolder(folderPath);
    return {
      folderPath,
      ...result,
      recentFolders: indexer.getUserState().recentFolders ?? [],
      license: licenseStatus,
    };
  });

  ipcMain.handle('vault:openDemoFolder', async () => {
    // Locate bundled or workspace demo-library folder
    const candidates = [
      path.join(process.resourcesPath, 'demo-library'),
      path.join(app.getAppPath(), 'demo-library'),
      path.join(process.cwd(), 'demo-library'),
      path.join(path.dirname(app.getPath('exe')), 'demo-library'),
    ];
    let demoDir = '';
    for (const c of candidates) {
      try {
        const st = await fs.stat(c);
        if (st.isDirectory()) {
          demoDir = c;
          break;
        }
      } catch {
        // continue
      }
    }
    if (!demoDir) {
      throw new Error('Demo library folder not found. Run `npm run generate:fixtures` first.');
    }
    const result = await indexer.indexFolder(
      demoDir,
      licenseStatus.isPro,
      (done, total) => {
        mainWindow?.webContents.send('vault:progress', { done, total });
      },
      { generateThumbs: true, checkStealthPng: true },
    );
    startWatchingFolder(demoDir);
    return {
      folderPath: demoDir,
      ...result,
      recentFolders: indexer.getUserState().recentFolders ?? [],
      license: licenseStatus,
    };
  });

  ipcMain.handle('vault:search', (_evt, filter: SearchFilter) => {
    return indexer.searchAssets(filter);
  });

  ipcMain.handle(
    'vault:triage',
    async (
      _evt,
      id: string,
      patch: { rating?: number; picked?: boolean; rejected?: boolean; userTags?: string[] },
    ) => {
      const updated = await indexer.setAssetTriage(id, patch);
      return { asset: updated, stats: indexer.getStats() };
    },
  );

  ipcMain.handle('vault:trashAssets', async (_evt, ids: string[]) => {
    const trashed: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];
    for (const id of ids) {
      const rec = indexer.getAssetById(id);
      if (!rec) continue;
      try {
        await shell.trashItem(rec.filePath);
        indexer.removeAsset(rec.filePath);
        trashed.push(id);
      } catch (err) {
        failed.push({ id, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return {
      trashed,
      failed,
      stats: indexer.getStats(),
      burstGroups: indexer.getBurstGroups(),
    };
  });

  ipcMain.handle('vault:compare', async (_evt, idA: string, idB: string) => {
    const [metaA, metaB] = await Promise.all([
      indexer.getFullAssetMetadata(idA),
      indexer.getFullAssetMetadata(idB),
    ]);
    if (!metaA || !metaB) return null;
    return compareMetadata(metaA, metaB);
  });

  ipcMain.handle('vault:getRawWorkflow', async (_evt, id: string) => {
    const full = await indexer.getFullAssetMetadata(id);
    if (!full) return '';
    return full.rawWorkflowJson || full.rawPromptJson || full.rawParameters || '';
  });

  ipcMain.handle('vault:resolveDropPath', async (_evt, droppedPath: string) => {
    if (!droppedPath) return null;
    try {
      const st = await fs.stat(droppedPath);
      if (st.isDirectory()) {
        return { folderPath: droppedPath };
      }
      if (st.isFile() && detectFormat(droppedPath)) {
        return { folderPath: path.dirname(droppedPath), filePath: droppedPath };
      }
      return null;
    } catch {
      return null;
    }
  });

  ipcMain.handle('vault:exportCatalog', async (_evt, ids: string[], format: 'csv' | 'json') => {
    if (!licenseStatus.isPro) {
      throw new Error('PRO_REQUIRED_EXPORT_CATALOG');
    }
    if (!mainWindow) return { ok: false, canceled: true };
    const defaultName = format === 'csv' ? 'genvault-catalog.csv' : 'genvault-catalog.json';
    const saveRes = await dialog.showSaveDialog(mainWindow, {
      defaultPath: defaultName,
      filters:
        format === 'csv'
          ? [{ name: 'CSV Spreadsheet', extensions: ['csv'] }]
          : [{ name: 'JSON Catalog', extensions: ['json'] }],
    });
    if (saveRes.canceled || !saveRes.filePath) {
      return { ok: false, canceled: true };
    }

    const targets = ids
      .map((id) => indexer.getAssetById(id))
      .filter((a): a is NonNullable<typeof a> => Boolean(a));

    const rows = targets.map((a) => ({
      fileName: a.fileName,
      relativeDir: a.relativeDir,
      format: a.format,
      generator: a.metadata.generator,
      width: a.metadata.width,
      height: a.metadata.height,
      models: a.metadata.models.join(' | '),
      loras: a.metadata.loras
        .map((l) => (l.modelStrength !== undefined ? `${l.name}:${l.modelStrength}` : l.name))
        .join(' | '),
      positivePrompt: a.metadata.positivePrompt,
      negativePrompt: a.metadata.negativePrompt,
      sampler: a.metadata.sampler ?? '',
      scheduler: a.metadata.scheduler ?? '',
      steps: a.metadata.steps ?? '',
      cfgScale: a.metadata.cfgScale ?? '',
      seed: a.metadata.seed ?? '',
      rating: a.rating,
      picked: a.picked,
      privacyAlertCount: a.metadata.privacyFindings.length,
      hasStealthMetadata: a.metadata.hasStealthMetadata,
      sizeBytes: a.sizeBytes,
    }));

    if (format === 'json') {
      await fs.writeFile(saveRes.filePath, JSON.stringify(rows, null, 2), 'utf8');
    } else {
      const headers = Object.keys(
        rows[0] ?? {
          fileName: '',
          relativeDir: '',
          format: '',
          generator: '',
          width: '',
          height: '',
          models: '',
          loras: '',
          positivePrompt: '',
          negativePrompt: '',
          sampler: '',
          scheduler: '',
          steps: '',
          cfgScale: '',
          seed: '',
          rating: '',
          picked: '',
          privacyAlertCount: '',
          hasStealthMetadata: '',
          sizeBytes: '',
        },
      );
      const csvEscape = (v: unknown) => {
        const s = String(v ?? '');
        if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
        return s;
      };
      const lines = [headers.join(',')];
      for (const r of rows) {
        lines.push(headers.map((h) => csvEscape((r as Record<string, unknown>)[h])).join(','));
      }
      // Prefix UTF-8 BOM so Excel on Japanese Windows opens prompts without mojibake
      await fs.writeFile(saveRes.filePath, '\uFEFF' + lines.join('\r\n'), 'utf8');
    }

    return { ok: true, count: rows.length, filePath: saveRes.filePath };
  });

  ipcMain.handle(
    'vault:sanitize',
    async (_evt, ids: string[], options: Omit<SanitizeOptions, 'baseDir'>) => {
      if (!licenseStatus.isPro && ids.length > 1) {
        throw new Error('PRO_REQUIRED_BATCH_SANITIZE');
      }
      if (options.outputDir) {
        await indexer.updateUserState({ lastOutputDir: options.outputDir });
      }
      const results: SanitizeResult[] = [];
      const baseDir = indexer.getRootFolder();
      for (const id of ids) {
        const rec = indexer.getAssetById(id);
        if (!rec) continue;
        try {
          const r = await sanitizeFileToDir(rec.filePath, {
            ...options,
            baseDir,
            customKeywords: licenseStatus.isPro ? options.customKeywords : [],
            renamePattern: licenseStatus.isPro ? options.renamePattern ?? 'suffix' : 'suffix',
          });
          results.push(r);
        } catch (err) {
          results.push({
            sourcePath: rec.filePath,
            outputPath: '',
            format: rec.format,
            bytesBefore: rec.sizeBytes,
            bytesAfter: 0,
            strippedChunks: [],
            stealthRemoved: false,
            redactedFindings: [],
            verifiedClean: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      return results;
    },
  );

  ipcMain.handle('autoClean:getConfig', async () => {
    const cfg = indexer.getUserState().autoCleanWatch ?? DEFAULT_AUTO_CLEAN_WATCH;
    const validation =
      cfg.sourceDir && cfg.outputDir
        ? await validateWatchFolders(cfg.sourceDir, cfg.outputDir, indexer.getRootFolder())
        : { ok: true, warningVaultOverlap: false };
    return {
      config: cfg,
      active: Boolean(autoCleanWatcher),
      warningVaultOverlap: validation.warningVaultOverlap,
    };
  });

  ipcMain.handle('autoClean:setConfig', async (_evt, nextCfg: AutoCleanWatchConfig) => {
    if (nextCfg.enabled && !licenseStatus.isPro) {
      return {
        ok: false,
        config: { ...nextCfg, enabled: false },
        active: false,
        warningVaultOverlap: false,
        errorCode: 'PRO_REQUIRED',
        errorMessage: 'Watch & Auto-Clean Folder requires GenVault Pro.',
      };
    }

    if (!nextCfg.enabled) {
      await stopAutoCleanWatcher(false);
      await indexer.updateUserState({ autoCleanWatch: { ...nextCfg, enabled: false } });
      const v =
        nextCfg.sourceDir && nextCfg.outputDir
          ? await validateWatchFolders(nextCfg.sourceDir, nextCfg.outputDir, indexer.getRootFolder())
          : { ok: true, warningVaultOverlap: false };
      return {
        ok: true,
        config: { ...nextCfg, enabled: false },
        active: false,
        warningVaultOverlap: v.warningVaultOverlap,
      };
    }

    const res = await startAutoCleanWatcher(nextCfg);
    if (!res.ok) {
      const disabled = { ...nextCfg, enabled: false };
      await indexer.updateUserState({ autoCleanWatch: disabled });
      return {
        ok: false,
        config: disabled,
        active: false,
        warningVaultOverlap: res.warningVaultOverlap,
        errorCode: res.errorCode,
        errorMessage: res.errorMessage,
      };
    }

    await indexer.updateUserState({ autoCleanWatch: nextCfg });
    return {
      ok: true,
      config: nextCfg,
      active: Boolean(autoCleanWatcher),
      warningVaultOverlap: res.warningVaultOverlap,
    };
  });

  ipcMain.handle('vault:revealInExplorer', (_evt, filePath: string) => {
    shell.showItemInFolder(filePath);
  });

  ipcMain.handle('vault:openPath', async (_evt, dirPath: string) => {
    if (!dirPath) return '';
    return shell.openPath(dirPath);
  });

  ipcMain.handle('vault:copyCleanImage', async (_evt, id: string) => {
    const rec = indexer.getAssetById(id);
    if (!rec) return { ok: false, error: 'ASSET_NOT_FOUND' };
    if (rec.format !== 'png' && rec.format !== 'webp' && rec.format !== 'jpeg') {
      return { ok: false, error: 'UNSUPPORTED_FORMAT' };
    }
    try {
      const rawBuf = await fs.readFile(rec.filePath);
      let cleanBuf: Buffer;
      let stealthRemoved = false;
      let strippedChunks: string[] = [];

      if (rec.format === 'png') {
        const res = await stripPngBuffer(rawBuf, true);
        cleanBuf = res.output;
        stealthRemoved = res.stealthRemoved;
        strippedChunks = res.strippedChunks;
      } else if (rec.format === 'webp') {
        const res = stripWebpBuffer(rawBuf);
        cleanBuf = res.output;
        strippedChunks = res.strippedChunks;
      } else {
        const res = stripJpegBuffer(rawBuf);
        cleanBuf = res.output;
        strippedChunks = res.strippedChunks;
      }

      // Always re-encode clean buffer to PNG for nativeImage so WebP decodes reliably on Windows
      const pngForClipboard = await sharp(cleanBuf).png({ compressionLevel: 6 }).toBuffer();
      const img = nativeImage.createFromBuffer(pngForClipboard);
      if (img.isEmpty()) {
        return { ok: false, error: 'CLIPBOARD_DECODE_FAILED' };
      }
      clipboard.writeImage(img);
      return { ok: true, stealthRemoved, strippedChunks };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('vault:setBurstSensitivity', async (_evt, sensitivity: BurstSensitivity) => {
    await indexer.updateUserState({ burstSensitivity: sensitivity });
    const burstGroups = indexer.recomputeBurstGroups(sensitivity);
    return {
      assets: indexer.getAllAssets(),
      stats: indexer.getStats(),
      burstGroups,
    };
  });

  ipcMain.handle('vault:autoCleanAllGroups', async () => {
    if (!licenseStatus.isPro) {
      throw new Error('PRO_REQUIRED_AUTO_CLEAN');
    }
    const groups = indexer.getBurstGroups();
    const toTrash = new Map<string, number>();
    for (const g of groups) {
      for (const id of g.assetIds) {
        if (id === g.representativeId) continue;
        const rec = indexer.getAssetById(id);
        if (!rec || rec.picked) continue;
        toTrash.set(id, rec.sizeBytes);
      }
    }

    const trashed: string[] = [];
    const failed: Array<{ id: string; error: string }> = [];
    let reclaimedBytes = 0;

    for (const [id, sizeBytes] of toTrash.entries()) {
      const rec = indexer.getAssetById(id);
      if (!rec) continue;
      try {
        await shell.trashItem(rec.filePath);
        indexer.removeAsset(rec.filePath);
        trashed.push(id);
        reclaimedBytes += sizeBytes;
      } catch (err) {
        failed.push({ id, error: err instanceof Error ? err.message : String(err) });
      }
    }

    return {
      trashed,
      failed,
      reclaimedBytes,
      stats: indexer.getStats(),
      burstGroups: indexer.getBurstGroups(),
    };
  });

  ipcMain.handle('vault:openExternal', (_evt, url: string) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      shell.openExternal(url);
    }
  });

  ipcMain.on('vault:startDrag', (evt, id: string) => {
    const rec = indexer.getAssetById(id);
    if (!rec) return;
    const { thumbDir } = getUserDataPaths();
    const icon = path.join(thumbDir, `${id}.webp`);
    evt.sender.startDrag({
      file: rec.filePath,
      icon,
    });
  });

  ipcMain.handle('settings:setLanguage', async (_evt, lang: 'ja' | 'en') => {
    await indexer.updateUserState({ language: lang });
    return lang;
  });

  ipcMain.handle('settings:setCustomKeywords', async (_evt, keywords: string[]) => {
    if (!licenseStatus.isPro) {
      throw new Error('PRO_REQUIRED_CUSTOM_KEYWORDS');
    }
    const clean = keywords.map((k) => k.trim()).filter(Boolean);
    await indexer.updateUserState({ customKeywords: clean });
    // Re-index current folder if loaded
    if (indexer.getRootFolder()) {
      const res = await indexer.indexFolder(indexer.getRootFolder(), licenseStatus.isPro, undefined, {
        generateThumbs: true,
        checkStealthPng: true,
      });
      return { keywords: clean, ...res };
    }
    return { keywords: clean };
  });

  ipcMain.handle('license:activate', async (_evt, key: string) => {
    const trimmed = key.trim();
    if (trimmed.startsWith('GVPRO-')) {
      const status = verifyLicenseKey(trimmed);
      if (!status.isPro) {
        return { ok: false, status, errorCode: 'INVALID_KEY', errorMessage: 'Invalid offline key' };
      }
      licenseStatus = status;
      await indexer.updateUserState({ licenseKey: trimmed, polarLicense: undefined });
      return { ok: true, status };
    }

    const machineId = getAnonymousMachineId();
    const res = await activatePolarKey(trimmed, machineId);
    if (!res.ok || !res.stored) {
      return {
        ok: false,
        status: licenseStatus,
        errorCode: res.errorCode ?? 'INVALID_KEY',
        errorMessage: res.errorMessage,
      };
    }

    licenseStatus = res.status;
    await indexer.updateUserState({ polarLicense: res.stored, licenseKey: undefined });
    return { ok: true, status: res.status };
  });

  ipcMain.handle('license:deactivate', async () => {
    const userState = indexer.getUserState();
    if (userState.polarLicense) {
      await deactivatePolarKey(
        userState.polarLicense.key,
        userState.polarLicense.activationId,
        userState.polarLicense.organizationId,
      ).catch(() => {});
    }
    licenseStatus = makeFreeLicenseStatus();
    await stopAutoCleanWatcher(true);
    await indexer.updateUserState({ licenseKey: undefined, polarLicense: undefined });
    return licenseStatus;
  });
}

app.whenReady().then(() => {
  const { cacheFile, thumbDir } = getUserDataPaths();
  indexer = new VaultIndexer(cacheFile, thumbDir);
  registerProtocols();
  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (watcher) watcher.close().catch(() => {});
  stopAutoCleanWatcher(false).catch(() => {});
  if (process.platform !== 'darwin') app.quit();
});
