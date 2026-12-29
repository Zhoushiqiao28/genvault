import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronsLeftRight,
  ClipboardCopy,
  Columns2,
  Copy,
  Download,
  EyeOff,
  FileJson,
  GitCompareArrows,
  Globe,
  Image as ImageIcon,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
  X,
} from 'lucide-react';
import { compareMetadata } from '@core/diff/diffEngine.js';
import { GENVAULT_CONFIG } from '@core/license/config.js';
import { extractFindingSnippet, sanitizeJsonObject } from '@core/parsers/privacyScanner.js';
import type { MediaFormat, PrivacyFinding } from '@core/types.js';
import { AdSlot } from './components/AdSlot.js';
import {
  analyzeBrowserFile,
  copyCleanImageInBrowser,
  sanitizeBrowserFile,
  type WebAnalyzedFile,
  type WebSanitizeResult,
} from './browserEngine.js';
import {
  buildDefaultRedactedPrompt,
  renderRecipeCardPng,
  type RecipePromptMode,
} from './recipeCard.js';
import { createWebT, type WebLang } from './webI18n.js';
import { buildStoreZip, MAX_ZIP_TOTAL_BYTES } from './zipWriter.js';

const SPRING_SNAPPY = { type: 'spring' as const, stiffness: 520, damping: 38, mass: 0.7 };
const SPRING_MODAL = { type: 'spring' as const, stiffness: 420, damping: 34 };

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function describeFinding(
  pf: PrivacyFinding,
  format: MediaFormat,
  lang: WebLang,
): { title: string; location: string; why: string } {
  const chunkLoc =
    pf.field === 'pixel_lsb'
      ? lang === 'ja'
        ? '画像ピクセルの不可視ビット (Alpha / RGB LSB)'
        : 'Invisible pixel bits (Alpha / RGB LSB)'
      : pf.field.startsWith('EXIF:')
        ? lang === 'ja'
          ? `画像ヘッダ内の EXIF データ (${pf.field})`
          : `Embedded EXIF header (${pf.field})`
        : format === 'json'
          ? lang === 'ja'
            ? 'ワークフローJSONファイル内のテキスト'
            : 'Inside ComfyUI workflow JSON text'
          : lang === 'ja'
            ? `${format.toUpperCase()}画像ファイルの裏側メタデータ (${pf.field} チャンク)`
            : `Hidden text chunk inside ${format.toUpperCase()} file (${pf.field})`;

  if (lang === 'ja') {
    switch (pf.type) {
      case 'windows_path':
        return {
          title: 'WindowsのPCユーザー名・フォルダパスが露出',
          location: chunkLoc,
          why: '見た目は普通の画像でも裏側にPC本名（例: TaroYamada）や作業フォルダ構成が残っており、SNS/BOOTH公開時に第三者から読み取られます。',
        };
      case 'unix_path':
        return {
          title: 'Mac / Linuxのユーザー名パスが露出',
          location: chunkLoc,
          why: 'ホームディレクトリ名（ユーザー名）やローカル作業パスが画像・JSONの裏側にそのまま残っています。',
        };
      case 'stealth_metadata':
        return {
          title: 'ステルスPNG（ピクセル埋め込み隠しデータ）を検出',
          location: chunkLoc,
          why: '通常のEXIF削除やSNS変換では消えない特殊な隠し領域にプロンプト・設定が埋め込まれています。',
        };
      case 'api_key':
        return {
          title: '外部サービスのAPIキー（秘密鍵）が露出',
          location: chunkLoc,
          why: 'このまま共有すると第三者にAPIを不正利用され、高額請求やアカウント停止に繋がる恐れがあります。',
        };
      case 'local_ip':
        return {
          title: '自宅・社内のローカルIPアドレスが露出',
          location: chunkLoc,
          why: '自宅ネットワーク構成やローカルサーバーの接続先IPがそのまま記録されています。',
        };
      case 'email':
        return {
          title: 'メールアドレスが露出',
          location: chunkLoc,
          why: '個人のメールアドレスがメタデータ内に含まれています。',
        };
      case 'exif_gps':
        return {
          title: 'EXIF GPS位置情報（撮影場所の緯度・経度）が露出',
          location: chunkLoc,
          why: '撮影した自宅や現在地が地図上で特定される危険があります。',
        };
      case 'device_info':
        return {
          title: '撮影端末・カメラ機種名が露出',
          location: chunkLoc,
          why: '使用しているスマートフォンやカメラの機種情報が残っています。',
        };
      case 'custom_keyword':
        return {
          title: 'あなたが指定したNGワードを検出',
          location: chunkLoc,
          why: '本名や非公開案件名など、公開前に消したい指定ワードが内部データに含まれています。',
        };
    }
  }

  switch (pf.type) {
    case 'windows_path':
      return {
        title: 'Windows Username & Local Folder Path Exposed',
        location: chunkLoc,
        why: 'Even though the image looks normal, your PC username and folder paths are buried inside the file and readable by anyone after upload.',
      };
    case 'unix_path':
      return {
        title: 'Mac / Linux Home Username Path Exposed',
        location: chunkLoc,
        why: 'Your local username and directory structure are stored inside the file metadata.',
      };
    case 'stealth_metadata':
      return {
        title: 'Stealth PNG (Pixel-Embedded Hidden Metadata)',
        location: chunkLoc,
        why: 'Standard EXIF removers miss this! Hidden prompts are encoded into pixel Alpha/RGB least-significant bits.',
      };
    case 'api_key':
      return {
        title: 'Secret API Key / Access Token Exposed',
        location: chunkLoc,
        why: 'Sharing this file lets anyone steal your API key and incur unauthorized charges.',
      };
    case 'local_ip':
      return {
        title: 'Private Local Network IP Address Exposed',
        location: chunkLoc,
        why: 'Your internal LAN IP / local server address is recorded inside the workflow.',
      };
    case 'email':
      return {
        title: 'Email Address Exposed',
        location: chunkLoc,
        why: 'A personal email address was found inside the embedded metadata.',
      };
    case 'exif_gps':
      return {
        title: 'EXIF GPS Location Coordinates Exposed',
        location: chunkLoc,
        why: 'Exact shooting coordinates are embedded and can reveal your home or current location.',
      };
    case 'device_info':
      return {
        title: 'Camera / Device Model Metadata Exposed',
        location: chunkLoc,
        why: 'Your phone or camera hardware model name is stored in the EXIF header.',
      };
    case 'custom_keyword':
      return {
        title: 'Custom Redaction Keyword Matched',
        location: chunkLoc,
        why: 'One of your watched private keywords was detected inside this file.',
      };
  }
}

function getDemoInfo(name: string, lang: WebLang): { shortLabel: string; explain: string } | null {
  if (name === 'cyber_rooftop_0001.png') {
    return lang === 'ja'
      ? {
          shortLabel: '01 本名パス漏洩PNG',
          explain:
            '見た目は普通のPNG画像ですが、裏側の ComfyUI 設定に「C:\\Users\\TaroYamada\\...」というPC本名パスが隠れています。右の赤枠と下の洗浄ボタンを体験してみてください。',
        }
      : {
          shortLabel: '01 Path Leak PNG',
          explain:
            'Looks like a normal PNG, yet hides a Windows username path (C:\\Users\\TaroYamada\\...) inside its ComfyUI metadata chunks. Inspect the highlights on the right, then click Clean.',
        };
  }
  if (name === 'starlight_library_stealth.png') {
    return lang === 'ja'
      ? {
          shortLabel: '02 ステルスPNG',
          explain:
            'NovelAI等の「ステルスPNG」サンプルです。通常のテキスト欄が空でも、ピクセルの不可視ビットにプロンプトが隠れており、Izopixが自動検出＆無劣化スクラブします。',
        }
      : {
          shortLabel: '02 Stealth PNG',
          explain:
            'A NovelAI-style Stealth PNG sample. Even without standard text chunks, hidden metadata lives inside pixel LSB bits — Izopix detects and scrubs it automatically.',
        };
  }
  if (name === 'production_pipeline_dirty.json') {
    return lang === 'ja'
      ? {
          shortLabel: '03 APIキー＆IP JSON',
          explain:
            'ComfyUIワークフローJSONのサンプルです。本名パス・OpenAI APIキー（sk-proj-...）・自宅IP（192.168.1.42）の3つを検出し、JSON構造を壊さずに伏せ字化します。',
        }
      : {
          shortLabel: '03 API Key JSON',
          explain:
            'A ComfyUI workflow JSON leaking a local username path, an API key (sk-proj-...), and a LAN IP (192.168.1.42). Izopix redacts only the secrets while keeping valid JSON.',
        };
  }
  if (name === 'cyber_rooftop_variantB_golden.png') {
    return lang === 'ja'
      ? {
          shortLabel: '04 A/B比較デモ',
          explain:
            '01の設定違いバージョンです。上の「A/B 同期ズーム & ノード差分」タブを押すと、プロンプト重み・LoRA強度・Stepsの違い14件が自動で色分け表示されます。',
        }
      : {
          shortLabel: '04 A/B Diff Sample',
          explain:
            'A tweaked variant of 01. Switch to "A/B Sync-Zoom & Node Diff" above to inspect 14 highlighted prompt, LoRA strength, and KSampler node changes automatically.',
        };
  }
  return null;
}

export const App: React.FC = () => {
  const [lang, setLang] = useState<WebLang>(() => {
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search).get('lang');
      if (q === 'en' || q === 'ja') return q;
    }
    return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('ja')
      ? 'ja'
      : 'en';
  });
  const t = useMemo(() => createWebT(lang), [lang]);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = t('page.title');
    try {
      const u = new URL(window.location.href);
      if (lang === 'en') u.searchParams.set('lang', 'en');
      else u.searchParams.delete('lang');
      window.history.replaceState({}, '', u.pathname + u.search + u.hash);
    } catch {
      // ignore history errors
    }
  }, [lang, t]);

  const [files, setFiles] = useState<WebAnalyzedFile[]>([]);
  const [isDemoSession, setIsDemoSession] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [compareAId, setCompareAId] = useState<string | null>(null);
  const [compareBId, setCompareBId] = useState<string | null>(null);
  const [sandboxTab, setSandboxTab] = useState<'inspect' | 'diff'>('inspect');
  const [diffMode, setDiffMode] = useState<'side' | 'swipe'>('side');
  const [swipePos, setSwipePos] = useState(50);
  const [swiping, setSwiping] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [loadingDemo, setLoadingDemo] = useState(false);
  const [cleanResult, setCleanResult] = useState<WebSanitizeResult | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedNeg, setCopiedNeg] = useState(false);
  const [overflowExtraCount, setOverflowExtraCount] = useState(0);
  const [customKwInput, setCustomKwInput] = useState('');
  const [batchBusy, setBatchBusy] = useState(false);
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);

  // Safe Recipe Card Studio modal state
  const [recipeOpen, setRecipeOpen] = useState(false);
  const [recipePromptMode, setRecipePromptMode] = useState<RecipePromptMode>('show');
  const [recipePromptText, setRecipePromptText] = useState('');
  const [recipeShowModels, setRecipeShowModels] = useState(true);
  const [recipePreviewUrl, setRecipePreviewUrl] = useState<string | null>(null);
  const [recipeBlob, setRecipeBlob] = useState<Blob | null>(null);
  const [recipeBusy, setRecipeBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const swipeViewportRef = useRef<HTMLDivElement>(null);

  const parsedCustomKeywords = useMemo(
    () =>
      customKwInput
        .split(/[,、\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
    [customKwInput],
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  }, []);

  const updateSwipeFromClientX = useCallback((clientX: number) => {
    const el = swipeViewportRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSwipePos(Math.max(2, Math.min(98, pct)));
  }, []);

  const ingestFileList = useCallback(
    async (
      rawFiles: Array<{ name: string; bytes: Uint8Array }>,
      options?: { replaceExisting?: boolean; markDemo?: boolean; keywords?: string[] },
    ) => {
      const kws = options?.keywords ?? parsedCustomKeywords;
      const analyzed: WebAnalyzedFile[] = [];
      for (const rf of rawFiles) {
        const item = await analyzeBrowserFile(rf.name, rf.bytes, kws);
        analyzed.push(item);
      }
      if (analyzed.length === 0) return;

      setFiles((prev) => (options?.replaceExisting ? analyzed : [...analyzed, ...prev]));
      setIsDemoSession(Boolean(options?.markDemo));
      setActiveId(analyzed[0].id);
      setCleanResult(null);

      const imgs = analyzed.filter(
        (a) => a.objectUrl && (a.format === 'png' || a.format === 'webp' || a.format === 'jpeg'),
      );
      const demoA = imgs.find((a) => a.name === 'cyber_rooftop_0001.png');
      const demoB = imgs.find((a) => a.name === 'cyber_rooftop_variantB_golden.png');
      if (demoA && demoB) {
        setCompareAId(demoA.id);
        setCompareBId(demoB.id);
      } else if (imgs.length >= 2) {
        setCompareAId(imgs[0].id);
        setCompareBId(imgs[1].id);
      } else if (imgs.length === 1) {
        setCompareAId((cur) => (options?.replaceExisting ? imgs[0].id : cur ?? imgs[0].id));
        setCompareBId((cur) => (options?.replaceExisting ? null : cur ? cur : imgs[0].id));
      }
    },
    [parsedCustomKeywords],
  );

  const handleBrowserFiles = useCallback(
    async (fileList: FileList | File[] | null) => {
      if (!fileList || fileList.length === 0) return;
      const all = Array.from(fileList);
      const maxBatch = GENVAULT_CONFIG.webMaxFilesPerBatch;
      const accepted = all.slice(0, maxBatch);
      setOverflowExtraCount(all.length > maxBatch ? all.length - maxBatch : 0);

      const items: Array<{ name: string; bytes: Uint8Array }> = [];
      for (const f of accepted) {
        const ab = await f.arrayBuffer();
        items.push({ name: f.name, bytes: new Uint8Array(ab) });
      }
      await ingestFileList(items, { replaceExisting: isDemoSession, markDemo: false });
    },
    [ingestFileList, isDemoSession],
  );

  const handleLoadDemo = useCallback(async () => {
    setLoadingDemo(true);
    setOverflowExtraCount(0);
    try {
      const demoNames = [
        'cyber_rooftop_0001.png',
        'starlight_library_stealth.png',
        'production_pipeline_dirty.json',
        'cyber_rooftop_variantB_golden.png',
      ];
      const loaded: Array<{ name: string; bytes: Uint8Array }> = [];
      for (const name of demoNames) {
        const res = await fetch(`/demo/${name}`);
        if (!res.ok) continue;
        loaded.push({ name, bytes: new Uint8Array(await res.arrayBuffer()) });
      }
      await ingestFileList(loaded, { replaceExisting: true, markDemo: true });
    } finally {
      setLoadingDemo(false);
    }
  }, [ingestFileList]);

  const handleRescanCustomKeywords = async () => {
    if (files.length === 0) return;
    const raw = files.map((f) => ({ name: f.name, bytes: f.bytes }));
    await ingestFileList(raw, {
      replaceExisting: true,
      markDemo: isDemoSession,
      keywords: parsedCustomKeywords,
    });
  };

  // 0-Second Aha: auto-load 4 real sample files once on initial mount
  const didAutoLoad = useRef(false);
  useEffect(() => {
    if (didAutoLoad.current) return;
    didAutoLoad.current = true;
    handleLoadDemo();
  }, [handleLoadDemo]);

  // Global Ctrl+V clipboard paste support
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const pastedFiles = e.clipboardData?.files;
      if (pastedFiles && pastedFiles.length > 0) {
        e.preventDefault();
        handleBrowserFiles(pastedFiles);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleBrowserFiles]);

  const activeFile = useMemo(
    () => files.find((f) => f.id === activeId) ?? files[0] ?? null,
    [files, activeId],
  );
  const fileA = useMemo(() => files.find((f) => f.id === compareAId) ?? null, [files, compareAId]);
  const fileB = useMemo(() => files.find((f) => f.id === compareBId) ?? null, [files, compareBId]);
  const diffReport = useMemo(
    () => (fileA && fileB ? compareMetadata(fileA.metadata, fileB.metadata) : null),
    [fileA, fileB],
  );

  const handleSanitizeDownload = async () => {
    if (!activeFile) return;
    const res = await sanitizeBrowserFile(activeFile, parsedCustomKeywords);
    setCleanResult(res);
    const copy = new Uint8Array(res.cleanBytes.byteLength);
    copy.set(res.cleanBytes);
    const url = URL.createObjectURL(new Blob([copy], { type: res.mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = res.outName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleBatchCleanAll = async () => {
    if (files.length === 0 || batchBusy) return;
    setBatchBusy(true);
    try {
      let lastRes: WebSanitizeResult | null = null;
      const sanitizedList: WebSanitizeResult[] = [];
      let totalBytes = 0;

      for (const f of files) {
        const res = await sanitizeBrowserFile(f, parsedCustomKeywords);
        if (f.id === activeFile?.id) lastRes = res;
        sanitizedList.push(res);
        totalBytes += res.cleanBytes.byteLength;
      }

      if (lastRes) setCleanResult(lastRes);

      if (totalBytes <= MAX_ZIP_TOTAL_BYTES) {
        const zip = buildStoreZip(
          sanitizedList.map((r) => ({ name: r.outName, data: r.cleanBytes })),
        );
        const zipCopy = new Uint8Array(zip.bytes.byteLength);
        zipCopy.set(zip.bytes);
        const url = URL.createObjectURL(new Blob([zipCopy], { type: 'application/zip' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = `izopix_clean_${sanitizedList.length}_files.zip`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2500);
        const cleanCount = sanitizedList.filter((r) => r.verifiedClean).length;
        showToast(t('sandbox.batchCleanDone', { clean: cleanCount, n: sanitizedList.length }));
      } else {
        for (const res of sanitizedList) {
          const copy = new Uint8Array(res.cleanBytes.byteLength);
          copy.set(res.cleanBytes);
          const url = URL.createObjectURL(new Blob([copy], { type: res.mime }));
          const a = document.createElement('a');
          a.href = url;
          a.download = res.outName;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 2000);
          await new Promise((r) => setTimeout(r, 140));
        }
        showToast(t('sandbox.batchZipFallback', { n: sanitizedList.length }));
      }
    } finally {
      setBatchBusy(false);
    }
  };

  const openRecipeStudio = () => {
    if (!activeFile || !activeFile.objectUrl) return;
    setRecipePromptMode('show');
    setRecipePromptText(
      buildDefaultRedactedPrompt(activeFile.metadata.positivePrompt || '', parsedCustomKeywords),
    );
    setRecipeShowModels(true);
    setRecipeOpen(true);
  };

  useEffect(() => {
    if (!recipeOpen || !activeFile || !activeFile.objectUrl) return;
    let cancelled = false;
    let createdUrl: string | null = null;
    const timer = setTimeout(async () => {
      setRecipeBusy(true);
      try {
        const blob = await renderRecipeCardPng({
          imageUrl: activeFile.objectUrl!,
          fileName: activeFile.name,
          metadata: activeFile.metadata,
          promptMode: recipePromptMode,
          promptText: recipePromptText,
          showModels: recipeShowModels,
          lang,
        });
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setRecipeBlob(blob);
        setRecipePreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return createdUrl;
        });
      } finally {
        if (!cancelled) setRecipeBusy(false);
      }
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [recipeOpen, activeFile, recipePromptMode, recipePromptText, recipeShowModels, lang]);

  const handleDownloadRecipeCard = () => {
    if (!recipeBlob || !activeFile) return;
    const dot = activeFile.name.lastIndexOf('.');
    const stem = dot > 0 ? activeFile.name.slice(0, dot) : activeFile.name;
    const url = URL.createObjectURL(recipeBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${stem}_izopix_recipe.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1800);
  };

  const handleCopyRecipeCard = async () => {
    if (!recipeBlob) return;
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        throw new Error('UNSUPPORTED');
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': recipeBlob })]);
      showToast(t('sandbox.recipeCopiedToast'));
    } catch {
      showToast(
        lang === 'ja'
          ? 'このブラウザ環境ではクリップボードコピー非対応のため「PNGとして保存」をご利用ください。'
          : 'Clipboard image copy unavailable here — please use "Save PNG Card" instead.',
      );
    }
  };

  const handleSanitizeCopy = async () => {
    if (!activeFile) return;
    const res = await sanitizeBrowserFile(activeFile, parsedCustomKeywords);
    setCleanResult(res);
    try {
      const ok = await copyCleanImageInBrowser(res.cleanBytes, res.mime);
      if (ok) showToast(t('sandbox.copiedToast'));
    } catch {
      showToast('Clipboard permission unavailable in this browser context.');
    }
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#09090b] text-zinc-100 flex flex-col">
        {/* Sticky Minimal Header */}
        <header className="sticky top-0 z-40 border-b border-white/[0.08] bg-[#09090b]/85 backdrop-blur-md">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
            <a href="#" className="flex items-center gap-2.5 group">
              <img src="/assets/icon.png" alt="Izopix" className="w-7 h-7 rounded-[7px]" />
              <span className="font-bold tracking-tight text-[15px] text-white">Izopix</span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400 border border-white/[0.08]">
                v1.5
              </span>
            </a>

            <nav className="hidden md:flex items-center gap-6 text-[13px] font-medium text-zinc-400">
              <a href="#sandbox" className="hover:text-zinc-100 transition-colors">
                {t('nav.sandbox')}
              </a>
              <a
                href="#sandbox"
                onClick={() => setSandboxTab('diff')}
                className="hover:text-zinc-100 transition-colors"
              >
                {t('nav.diff')}
              </a>
              <a href="#desktop" className="hover:text-zinc-100 transition-colors">
                {t('nav.desktop')}
              </a>
              <a href="#guide" className="hover:text-zinc-100 transition-colors">
                {t('nav.guide')}
              </a>
              <a href="#pricing" className="hover:text-zinc-100 transition-colors">
                {t('nav.pricing')}
              </a>
            </nav>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setLang((l) => (l === 'ja' ? 'en' : 'ja'))}
                className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-xs font-mono text-zinc-300 flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <Globe className="w-3.5 h-3.5 text-zinc-400" />
                {lang.toUpperCase()}
              </button>
              <a
                href={GENVAULT_CONFIG.githubReleasesUrl}
                target="_blank"
                rel="noreferrer"
                className="px-3.5 py-1.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold flex items-center gap-1.5 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('nav.download')}</span>
              </a>
            </div>
          </div>
        </header>

        {/* Hero + Above-the-Fold Interactive Sandbox */}
        <section id="sandbox" className="relative pt-8 pb-16 px-4 sm:px-6 bg-hairline-grid">
          <div className="max-w-6xl mx-auto space-y-6">
            {/* Editorial Left-Aligned Header Row (No centered glow blobs or generic badge pills) */}
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
              <div className="max-w-4xl space-y-2.5">
                <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.14em] text-zinc-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" />
                  <span>{t('hero.badge')}</span>
                </div>
                <h1 className="text-2xl sm:text-[32px] font-bold tracking-[-0.03em] text-zinc-50 leading-[1.24]">
                  {t('hero.title1')}
                  <br className="hidden sm:block" />
                  <span className="text-emerald-400">{t('hero.title2')}</span>
                </h1>
                <p className="text-xs sm:text-[14px] text-zinc-400 leading-relaxed max-w-2xl">
                  {t('hero.subtitle')}
                </p>
              </div>

              <div className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#111114] border border-white/[0.08] text-[11px] font-mono text-zinc-400 shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                <span className="text-zinc-200">0 BYTES UPLOADED</span>
                <span className="text-zinc-600">·</span>
                <span>OFFLINE ENGINE</span>
              </div>
            </div>

            {/* Quiet Architectural 3-Step Spec Strip */}
            <div className="rounded-xl border border-white/[0.08] bg-[#0e0e11]/95 grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-white/[0.07]">
              {[
                { step: '01', title: t('steps.1title'), desc: t('steps.1desc') },
                { step: '02', title: t('steps.2title'), desc: t('steps.2desc') },
                { step: '03', title: t('steps.3title'), desc: t('steps.3desc') },
              ].map((st) => (
                <div key={st.step} className="px-4 py-3 flex items-start gap-3">
                  <span className="text-[11px] font-mono font-semibold text-zinc-500 pt-0.5 shrink-0">
                    {st.step}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-100 leading-snug">
                      {st.title}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">{st.desc}</p>
                  </div>
                </div>
              ))}
            </div>

            {/* Interactive Browser Sandbox Workbench */}
            <div className="rounded-2xl border border-white/[0.1] bg-[#111114] shadow-[0_24px_80px_-24px_rgba(0,0,0,0.85)] overflow-hidden">
              {/* Top Mode Switch (Spring Segmented Control) + Local Telemetry */}
              <div className="px-4 sm:px-5 py-2.5 bg-[#0c0c0f] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5">
                <div className="inline-flex rounded-lg bg-[#070709] p-0.5 border border-white/[0.08]">
                  {(
                    [
                      ['inspect', ShieldCheck, t('sandbox.tabInspect')],
                      ['diff', GitCompareArrows, t('sandbox.tabDiff')],
                    ] as const
                  ).map(([id, Icon, label]) => {
                    const active = sandboxTab === id;
                    return (
                      <button
                        key={id}
                        onClick={() => setSandboxTab(id)}
                        className={`relative px-3.5 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                          active ? 'text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="sandboxTabBg"
                            transition={SPRING_SNAPPY}
                            className="absolute inset-0 rounded-md bg-zinc-100"
                          />
                        )}
                        <Icon className="w-3.5 h-3.5 relative z-10" />
                        <span className="relative z-10">{label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 text-[11px] font-mono text-zinc-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 inline-block" />
                  <span className="hidden sm:inline">0 bytes uploaded · 100% Browser Local</span>
                  <span className="sm:hidden">Local · 0B Upload</span>
                </div>
              </div>

              {/* Dropzone + File Strip + Batch Controls */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  handleBrowserFiles(e.dataTransfer.files);
                }}
                className={`px-4 sm:px-5 py-4 border-b border-white/[0.08] transition-colors space-y-3.5 ${
                  dragOver ? 'bg-emerald-500/[0.06] ring-1 ring-inset ring-emerald-400/50' : 'bg-[#0e0e11]'
                }`}
              >
                <div className="flex flex-col md:flex-row items-center justify-between gap-3">
                  <div className="flex items-center gap-3 text-center md:text-left">
                    <div
                      className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                        dragOver
                          ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                          : 'bg-white/[0.04] border-white/[0.09] text-zinc-300'
                      }`}
                    >
                      <Upload className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs sm:text-[13px] font-semibold text-zinc-100">
                        {t('sandbox.dropTitle')}
                      </div>
                      <div className="text-[11px] text-zinc-400 mt-0.5">{t('sandbox.dropSub')}</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".png,.webp,.jpg,.jpeg,.mp4,.mov,.json"
                      onChange={(e) => handleBrowserFiles(e.target.files)}
                      className="hidden"
                    />
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3.5 py-1.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      {t('sandbox.pickFiles')}
                    </button>
                    <button
                      onClick={handleLoadDemo}
                      disabled={loadingDemo}
                      className="px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.09] text-xs font-medium text-zinc-300 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${loadingDemo ? 'animate-spin' : ''}`} />
                      {loadingDemo ? t('sandbox.loadingDemo') : t('sandbox.loadDemo')}
                    </button>
                  </div>
                </div>

                {/* Soft Per-Batch Overflow Banner */}
                {overflowExtraCount > 0 && (
                  <div className="rounded-xl bg-amber-500/[0.08] border border-amber-400/35 px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-xs space-y-0.5">
                      <div className="font-semibold text-amber-200">
                        {t('sandbox.overflowTitle', { max: GENVAULT_CONFIG.webMaxFilesPerBatch })}
                      </div>
                      <div className="text-zinc-300">
                        {t('sandbox.overflowDesc', { extra: overflowExtraCount })}
                      </div>
                    </div>
                    <a
                      href={GENVAULT_CONFIG.microsoftStoreUrl || GENVAULT_CONFIG.githubReleasesUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-3.5 py-1.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 font-semibold text-xs inline-flex items-center gap-1.5 shrink-0 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {t('nav.download')}
                    </a>
                  </div>
                )}

                {/* Loaded Files Strip + Inline Custom NG Word + Batch Clean All */}
                {files.length > 0 && (
                  <div className="pt-3 border-t border-white/[0.07] space-y-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {isDemoSession && (
                        <span className="px-2 py-1 rounded-md bg-white/[0.04] border border-white/[0.09] text-zinc-400 text-[10px] font-mono font-semibold tracking-wider mr-0.5">
                          DEMO
                        </span>
                      )}
                      {files.map((f) => {
                        const isAct = activeFile?.id === f.id;
                        const alerts = f.metadata.privacyFindings.length;
                        const demoMeta = isDemoSession ? getDemoInfo(f.name, lang) : null;
                        return (
                          <div
                            key={f.id}
                            onClick={() => {
                              setActiveId(f.id);
                              setCleanResult(null);
                            }}
                            className={`relative px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 cursor-pointer transition-colors ${
                              isAct
                                ? 'border-white/25 text-white'
                                : 'bg-[#141418] border-white/[0.07] text-zinc-400 hover:text-zinc-200 hover:border-white/[0.15]'
                            }`}
                          >
                            {isAct && (
                              <motion.span
                                layoutId="activeFileChip"
                                transition={SPRING_SNAPPY}
                                className="absolute inset-0 rounded-lg bg-white/[0.1] pointer-events-none"
                              />
                            )}
                            <span className="relative z-10 font-mono text-[10px] uppercase text-zinc-500">
                              {f.format}
                            </span>
                            <span className="relative z-10 truncate max-w-[185px] font-medium">
                              {demoMeta ? demoMeta.shortLabel : f.name}
                            </span>
                            {f.metadata.hasStealthMetadata && (
                              <span className="relative z-10 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-amber-300 text-[9px] font-mono font-semibold">
                                LSB
                              </span>
                            )}
                            {alerts > 0 && (
                              <span className="relative z-10 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[9px] font-mono font-semibold">
                                {alerts}
                              </span>
                            )}
                            {f.objectUrl &&
                              (f.format === 'png' || f.format === 'webp' || f.format === 'jpeg') && (
                                <span className="relative z-10 flex gap-1 ml-0.5">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setCompareAId(f.id);
                                      setSandboxTab('diff');
                                    }}
                                    className={`px-1 rounded text-[9px] font-mono font-bold cursor-pointer transition-colors ${
                                      compareAId === f.id
                                        ? 'bg-zinc-100 text-zinc-950'
                                        : 'bg-white/[0.07] text-zinc-400 hover:text-white'
                                    }`}
                                  >
                                    A
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setCompareBId(f.id);
                                      setSandboxTab('diff');
                                    }}
                                    className={`px-1 rounded text-[9px] font-mono font-bold cursor-pointer transition-colors ${
                                      compareBId === f.id
                                        ? 'bg-emerald-400 text-zinc-950'
                                        : 'bg-white/[0.07] text-zinc-400 hover:text-white'
                                    }`}
                                  >
                                    B
                                  </button>
                                </span>
                              )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Utility Row: Custom NG Keyword Check + Free 1-Click Batch ZIP Clean */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleRescanCustomKeywords();
                        }}
                        className="flex items-center gap-1.5 flex-1 max-w-md"
                      >
                        <input
                          type="text"
                          value={customKwInput}
                          onChange={(e) => setCustomKwInput(e.target.value)}
                          placeholder={t('sandbox.customKwPlaceholder')}
                          className="flex-1 bg-[#08080a] border border-white/[0.09] focus:border-white/30 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none transition-colors"
                        />
                        <button
                          type="submit"
                          className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] text-xs font-medium text-zinc-200 cursor-pointer shrink-0 transition-colors"
                        >
                          {t('sandbox.customKwApply')}
                        </button>
                      </form>

                      {files.length >= 2 && (
                        <button
                          onClick={handleBatchCleanAll}
                          disabled={batchBusy}
                          className="px-3.5 py-1.5 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer shrink-0 transition-colors disabled:opacity-50"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {batchBusy ? '...' : t('sandbox.batchCleanAll', { n: files.length })}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Sandbox Workspace Body */}
              <div className="p-4 sm:p-6">
                <AnimatePresence mode="wait">
                  {sandboxTab === 'inspect' ? (
                    <motion.div
                      key="tab-inspect"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16, ease: 'easeOut' }}
                    >
                      {activeFile ? (
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                          {/* Left Preview + Clean CTA */}
                          <div className="lg:col-span-5 space-y-3.5">
                            <div className="rounded-xl bg-[#060608] border border-white/[0.08] aspect-square max-h-[360px] w-full flex items-center justify-center overflow-hidden relative">
                              <AnimatePresence mode="wait">
                                <motion.div
                                  key={activeFile.id}
                                  initial={{ opacity: 0, scale: 0.985 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  exit={{ opacity: 0, scale: 0.985 }}
                                  transition={{ duration: 0.16 }}
                                  className="w-full h-full flex items-center justify-center"
                                >
                                  {activeFile.objectUrl &&
                                  (activeFile.format === 'mp4' || activeFile.format === 'webm') ? (
                                    <video
                                      src={activeFile.objectUrl}
                                      controls
                                      loop
                                      muted
                                      playsInline
                                      className="max-h-full max-w-full object-contain bg-black"
                                    />
                                  ) : activeFile.objectUrl ? (
                                    <img
                                      src={activeFile.objectUrl}
                                      alt={activeFile.name}
                                      className="max-h-full max-w-full object-contain"
                                    />
                                  ) : (
                                    <div className="flex flex-col items-center gap-2 text-zinc-400">
                                      <FileJson className="w-11 h-11 opacity-70" />
                                      <span className="text-xs font-mono text-zinc-300">
                                        {activeFile.name} ({activeFile.metadata.comfyNodes?.length ?? 0}{' '}
                                        nodes)
                                      </span>
                                    </div>
                                  )}
                                </motion.div>
                              </AnimatePresence>

                              <div className="absolute top-2.5 left-2.5 flex gap-1.5">
                                <span className="px-2 py-0.5 rounded bg-zinc-950/85 border border-white/[0.12] text-zinc-100 text-[10px] font-mono font-semibold uppercase backdrop-blur-sm">
                                  {activeFile.metadata.generator}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-zinc-950/85 border border-white/[0.08] text-zinc-300 text-[10px] font-mono uppercase backdrop-blur-sm">
                                  {activeFile.format} · {fmtBytes(activeFile.sizeBytes)}
                                </span>
                              </div>

                              {activeFile.metadata.privacyFindings.length > 0 && (
                                <div className="absolute bottom-2.5 inset-x-2.5 px-2.5 py-1.5 rounded-lg bg-zinc-950/90 border border-rose-500/45 text-[11px] text-rose-200 font-medium flex items-center justify-center gap-1.5 backdrop-blur-sm">
                                  <ShieldAlert className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                                  <span>
                                    {lang === 'ja'
                                      ? `ファイル裏側に ${activeFile.metadata.privacyFindings.length} 件の非表示リスク`
                                      : `${activeFile.metadata.privacyFindings.length} hidden leak(s) in file metadata`}
                                  </span>
                                </div>
                              )}
                            </div>

                            {isDemoSession && getDemoInfo(activeFile.name, lang) && (
                              <div className="rounded-xl bg-[#16161a] border border-white/[0.07] px-3.5 py-2.5 text-xs text-zinc-400 leading-relaxed">
                                <span className="font-semibold text-zinc-100 mr-1.5">
                                  {getDemoInfo(activeFile.name, lang)!.shortLabel}:
                                </span>
                                {getDemoInfo(activeFile.name, lang)!.explain}
                              </div>
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <motion.button
                                whileTap={{ scale: 0.985 }}
                                onClick={handleSanitizeDownload}
                                className="py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                              >
                                <Download className="w-4 h-4" />
                                {t('sandbox.cleanDownload')}
                              </motion.button>
                              {activeFile.objectUrl &&
                                (activeFile.format === 'png' ||
                                  activeFile.format === 'webp' ||
                                  activeFile.format === 'jpeg') && (
                                  <motion.button
                                    whileTap={{ scale: 0.985 }}
                                    onClick={handleSanitizeCopy}
                                    className="py-2.5 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.1] text-zinc-100 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                                  >
                                    <ClipboardCopy className="w-4 h-4 text-emerald-400" />
                                    {t('sandbox.cleanCopy')}
                                  </motion.button>
                                )}
                            </div>

                            {activeFile.objectUrl &&
                              (activeFile.format === 'png' ||
                                activeFile.format === 'webp' ||
                                activeFile.format === 'jpeg') && (
                                <button
                                  onClick={openRecipeStudio}
                                  className="w-full py-2 px-3 rounded-xl bg-transparent hover:bg-white/[0.05] border border-white/[0.09] text-zinc-300 hover:text-white font-medium text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  <ImageIcon className="w-3.5 h-3.5 text-zinc-400" />
                                  {t('sandbox.recipeCardBtn')}
                                </button>
                              )}

                            <AnimatePresence>
                              {cleanResult && (
                                <motion.div
                                  initial={{ opacity: 0, y: 8, scale: 0.98 }}
                                  animate={{ opacity: 1, y: 0, scale: 1 }}
                                  exit={{ opacity: 0, y: -4 }}
                                  transition={SPRING_SNAPPY}
                                  className="rounded-xl bg-[#0d1914] border border-emerald-500/40 p-3.5 text-xs space-y-2"
                                >
                                  <div className="font-semibold text-emerald-300 flex items-center gap-1.5">
                                    <CheckCircle2 className="w-4 h-4" />
                                    {t('sandbox.verifiedClean')}
                                  </div>
                                  <div className="font-mono text-[11px] text-zinc-300">
                                    {cleanResult.outName} · {fmtBytes(cleanResult.bytesBefore)} →{' '}
                                    <span className="text-emerald-300 font-semibold">
                                      {fmtBytes(cleanResult.bytesAfter)}
                                    </span>
                                    {cleanResult.bytesAfter < cleanResult.bytesBefore && (
                                      <span className="ml-1.5 text-emerald-400">
                                        (-{fmtBytes(cleanResult.bytesBefore - cleanResult.bytesAfter)})
                                      </span>
                                    )}
                                  </div>
                                  {(activeFile.metadata.privacyFindings.length > 0 ||
                                    cleanResult.strippedChunks.length > 0) && (
                                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                                      <span className="text-[10px] font-mono text-zinc-400 uppercase">
                                        {t('sandbox.eliminatedLabel')}:
                                      </span>
                                      {Array.from(
                                        new Set(
                                          activeFile.metadata.privacyFindings.map((pf) =>
                                            pf.type.toUpperCase(),
                                          ),
                                        ),
                                      ).map((tag) => (
                                        <span
                                          key={tag}
                                          className="px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 text-[10px] font-mono line-through"
                                        >
                                          {tag}
                                        </span>
                                      ))}
                                      {Array.from(new Set(cleanResult.strippedChunks)).map((c) => (
                                        <span
                                          key={c}
                                          className="px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400 text-[10px] font-mono line-through"
                                        >
                                          {c}
                                        </span>
                                      ))}
                                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 text-[10px] font-mono font-semibold">
                                        → 0 LEAKS
                                      </span>
                                    </div>
                                  )}
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </div>

                          {/* Right Privacy Audit + Parsed AI Metadata */}
                          <div className="lg:col-span-7 space-y-4">
                            <div
                              className={`rounded-xl p-4 border ${
                                activeFile.metadata.privacyFindings.length > 0
                                  ? 'bg-[#170f12] border-rose-500/35'
                                  : 'bg-[#0e1613] border-emerald-500/30'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-2">
                                <span className="text-xs font-semibold flex items-center gap-2 text-zinc-100">
                                  {activeFile.metadata.privacyFindings.length > 0 ? (
                                    <ShieldAlert className="w-4 h-4 text-rose-400" />
                                  ) : (
                                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                                  )}
                                  {activeFile.metadata.privacyFindings.length > 0
                                    ? t('sandbox.privacyFound', {
                                        n: activeFile.metadata.privacyFindings.length,
                                      })
                                    : t('sandbox.privacyClean')}
                                </span>
                                {activeFile.metadata.hasStealthMetadata && (
                                  <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-amber-300 text-[10px] font-mono font-semibold flex items-center gap-1">
                                    <EyeOff className="w-3 h-3" /> STEALTH PNG
                                  </span>
                                )}
                              </div>

                              {activeFile.metadata.privacyFindings.length > 0 && (
                                <div className="space-y-2.5 mt-3">
                                  {activeFile.metadata.privacyFindings.map((pf, idx) => {
                                    const desc = describeFinding(pf, activeFile.format, lang);
                                    const rawSource =
                                      pf.field === 'workflow' || pf.field === 'workflow_json'
                                        ? activeFile.metadata.rawWorkflowJson ??
                                          activeFile.metadata.rawPromptJson
                                        : pf.field === 'prompt'
                                          ? activeFile.metadata.rawPromptJson ??
                                            activeFile.metadata.rawWorkflowJson
                                          : activeFile.metadata.rawParameters ??
                                            activeFile.metadata.rawWorkflowJson ??
                                            activeFile.metadata.rawPromptJson;
                                    const snippet =
                                      pf.type !== 'stealth_metadata'
                                        ? extractFindingSnippet(rawSource, pf.match, 42)
                                        : null;
                                    return (
                                      <div
                                        key={idx}
                                        className="rounded-lg bg-[#09090b]/80 border border-white/[0.08] p-3 space-y-1.5"
                                      >
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <span className="text-xs font-semibold text-rose-200 flex items-center gap-1.5">
                                            <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                                            {desc.title}
                                          </span>
                                          <span className="px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400 text-[10px] font-mono">
                                            {t('sandbox.whereHidden')}: {desc.location}
                                          </span>
                                        </div>
                                        <p className="text-[11px] text-zinc-400 leading-relaxed">
                                          {desc.why}
                                        </p>
                                        {snippet ? (
                                          <div className="rounded bg-[#060608] border border-white/[0.07] px-2.5 py-1.5 text-[11px] font-mono break-all leading-relaxed">
                                            <div className="text-[9px] font-sans text-zinc-500 mb-0.5">
                                              {t('sandbox.snippetLabel')}
                                            </div>
                                            <span className="text-zinc-500">{snippet.before}</span>
                                            <mark className="bg-rose-500/25 text-rose-200 font-semibold px-1 py-0.5 rounded border border-rose-500/45">
                                              {snippet.match}
                                            </mark>
                                            <span className="text-zinc-500">{snippet.after}</span>
                                          </div>
                                        ) : (
                                          <div className="rounded bg-[#060608] border border-rose-500/25 px-2.5 py-1.5 text-[11px] font-mono text-rose-200 break-all">
                                            {pf.match}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                  {!cleanResult && (
                                    <p className="text-[11px] text-emerald-400/90 pt-1">
                                      {t('sandbox.tryCleanHint')}
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Positive Prompt */}
                            {activeFile.metadata.positivePrompt && (
                              <div>
                                <div className="flex items-center justify-between mb-1.5">
                                  <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
                                    Positive Prompt
                                  </span>
                                  <button
                                    onClick={async () => {
                                      await navigator.clipboard.writeText(
                                        activeFile.metadata.positivePrompt,
                                      );
                                      setCopiedPrompt(true);
                                      setTimeout(() => setCopiedPrompt(false), 1500);
                                    }}
                                    className="text-xs text-zinc-400 hover:text-zinc-100 flex items-center gap-1 cursor-pointer transition-colors"
                                  >
                                    {copiedPrompt ? (
                                      <>
                                        <Check className="w-3.5 h-3.5 text-emerald-400" /> Copied
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3.5 h-3.5" /> Copy
                                      </>
                                    )}
                                  </button>
                                </div>
                                <div className="rounded-xl bg-[#08080a] border border-white/[0.08] p-3 text-xs font-mono text-zinc-200 leading-relaxed max-h-32 overflow-y-auto">
                                  {activeFile.metadata.positivePrompt}
                                </div>
                              </div>
                            )}

                            {/* Negative Prompt */}
                            {activeFile.metadata.negativePrompt && (
                              <div>
                                <div className="flex items-center justify-between mb-1.5">
                                  <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-500">
                                    Negative Prompt
                                  </span>
                                  <button
                                    onClick={async () => {
                                      await navigator.clipboard.writeText(
                                        activeFile.metadata.negativePrompt,
                                      );
                                      setCopiedNeg(true);
                                      setTimeout(() => setCopiedNeg(false), 1500);
                                    }}
                                    className="text-xs text-zinc-400 hover:text-zinc-100 flex items-center gap-1 cursor-pointer transition-colors"
                                  >
                                    {copiedNeg ? (
                                      <>
                                        <Check className="w-3.5 h-3.5 text-emerald-400" /> Copied
                                      </>
                                    ) : (
                                      <>
                                        <Copy className="w-3.5 h-3.5" /> Copy
                                      </>
                                    )}
                                  </button>
                                </div>
                                <div className="rounded-xl bg-[#08080a] border border-white/[0.08] p-3 text-xs font-mono text-zinc-400 leading-relaxed max-h-24 overflow-y-auto">
                                  {activeFile.metadata.negativePrompt}
                                </div>
                              </div>
                            )}

                            {/* ComfyUI Workflow JSON Quick Actions */}
                            {(activeFile.metadata.rawWorkflowJson ||
                              activeFile.metadata.rawPromptJson) && (
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  onClick={async () => {
                                    const raw =
                                      activeFile.metadata.rawWorkflowJson ||
                                      activeFile.metadata.rawPromptJson ||
                                      '';
                                    await navigator.clipboard.writeText(raw);
                                    showToast(t('sandbox.copiedWorkflowToast'));
                                  }}
                                  className="px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-zinc-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  <FileJson className="w-3.5 h-3.5 text-zinc-400" />
                                  {t('sandbox.copyWorkflow')}
                                </button>
                                <button
                                  onClick={() => {
                                    const raw =
                                      activeFile.metadata.rawWorkflowJson ||
                                      activeFile.metadata.rawPromptJson ||
                                      '';
                                    let outputText = raw;
                                    try {
                                      const parsedObj = JSON.parse(raw);
                                      outputText = JSON.stringify(
                                        sanitizeJsonObject(parsedObj).sanitized,
                                        null,
                                        2,
                                      );
                                    } catch {
                                      // fallback raw
                                    }
                                    const dot = activeFile.name.lastIndexOf('.');
                                    const stem =
                                      dot > 0 ? activeFile.name.slice(0, dot) : activeFile.name;
                                    const blob = new Blob([outputText], {
                                      type: 'application/json',
                                    });
                                    const url = URL.createObjectURL(blob);
                                    const a = document.createElement('a');
                                    a.href = url;
                                    a.download = `${stem}_clean_workflow.json`;
                                    a.click();
                                    setTimeout(() => URL.revokeObjectURL(url), 1500);
                                    showToast(t('sandbox.downloadedRedactedToast'));
                                  }}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-400/35 text-emerald-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  {t('sandbox.downloadRedactedJson')}
                                </button>
                              </div>
                            )}

                            {/* Models + LoRAs + Params */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              {activeFile.metadata.models.length > 0 && (
                                <div className="rounded-xl bg-[#0e0e11] border border-white/[0.07] p-3">
                                  <div className="text-[10px] font-mono uppercase text-zinc-500 font-semibold mb-1.5">
                                    Model / Checkpoint
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {activeFile.metadata.models.map((m) => (
                                      <span
                                        key={m}
                                        className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.07] text-zinc-200 text-[11px] font-mono break-all"
                                      >
                                        {m}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              )}
                              {activeFile.metadata.loras.length > 0 && (
                                <div className="rounded-xl bg-[#0e0e11] border border-white/[0.07] p-3">
                                  <div className="text-[10px] font-mono uppercase text-zinc-500 font-semibold mb-1.5">
                                    LoRAs
                                  </div>
                                  <div className="flex flex-wrap gap-1.5">
                                    {activeFile.metadata.loras.map((l) => (
                                      <span
                                        key={l.name}
                                        className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.07] text-zinc-200 text-[11px] font-mono"
                                      >
                                        {l.name}
                                        {l.modelStrength !== undefined
                                          ? ` (${l.modelStrength})`
                                          : ''}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono">
                              {[
                                ['Sampler', activeFile.metadata.sampler],
                                ['Steps', activeFile.metadata.steps],
                                ['CFG', activeFile.metadata.cfgScale],
                                ['Seed', activeFile.metadata.seed],
                              ]
                                .filter(([, v]) => v !== undefined)
                                .map(([k, v]) => (
                                  <div
                                    key={String(k)}
                                    className="rounded-lg bg-[#0e0e11] border border-white/[0.07] px-3 py-2"
                                  >
                                    <div className="text-[10px] text-zinc-500 font-sans">{k}</div>
                                    <div className="text-zinc-100 truncate">{String(v)}</div>
                                  </div>
                                ))}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="py-12 text-center">
                          <p className="text-xs text-zinc-400 mb-4">{t('sandbox.diffNeedTwo')}</p>
                          <button
                            onClick={handleLoadDemo}
                            className="px-5 py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            {t('sandbox.loadDemo')}
                          </button>
                        </div>
                      )}
                    </motion.div>
                  ) : (
                    <motion.div
                      key="tab-diff"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16, ease: 'easeOut' }}
                    >
                      {fileA && fileB && diffReport ? (
                        <div className="space-y-5">
                          <div className="flex items-center justify-between flex-wrap gap-3">
                            <div className="inline-flex rounded-lg bg-[#08080a] p-0.5 border border-white/[0.08]">
                              {(
                                [
                                  ['side', Columns2, t('sandbox.modeSide')],
                                  ['swipe', SlidersHorizontal, t('sandbox.modeSwipe')],
                                ] as const
                              ).map(([mode, Icon, label]) => {
                                const active = diffMode === mode;
                                return (
                                  <button
                                    key={mode}
                                    onClick={() => setDiffMode(mode)}
                                    className={`relative px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                                      active
                                        ? 'text-zinc-950 font-semibold'
                                        : 'text-zinc-400 hover:text-zinc-200'
                                    }`}
                                  >
                                    {active && (
                                      <motion.span
                                        layoutId="diffModeBg"
                                        transition={SPRING_SNAPPY}
                                        className="absolute inset-0 rounded-md bg-zinc-100"
                                      />
                                    )}
                                    <Icon className="w-3.5 h-3.5 relative z-10" />
                                    <span className="relative z-10">{label}</span>
                                  </button>
                                );
                              })}
                            </div>
                            <span className="px-2.5 py-1 rounded-md bg-white/[0.05] border border-white/[0.09] text-zinc-200 text-xs font-mono">
                              {diffReport.totalDifferences} differences detected
                            </span>
                          </div>

                          {/* Visual Compare Viewport */}
                          <div className="rounded-xl overflow-hidden bg-[#060608] border border-white/[0.08] h-80 sm:h-96 relative select-none">
                            {diffMode === 'side' ? (
                              <div className="grid grid-cols-2 h-full divide-x divide-white/[0.08]">
                                {[
                                  { tag: 'A', f: fileA, cls: 'bg-zinc-100 text-zinc-950' },
                                  { tag: 'B', f: fileB, cls: 'bg-emerald-400 text-zinc-950' },
                                ].map((p) => (
                                  <div
                                    key={p.tag}
                                    className="relative h-full flex items-center justify-center p-2"
                                  >
                                    <span
                                      className={`absolute top-2.5 left-2.5 px-2 py-0.5 rounded text-[10px] font-mono font-bold ${p.cls}`}
                                    >
                                      {p.tag}: {p.f.name}
                                    </span>
                                    {p.f.objectUrl && (
                                      <img
                                        src={p.f.objectUrl}
                                        alt={p.f.name}
                                        className="max-h-full max-w-full object-contain"
                                      />
                                    )}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div
                                ref={swipeViewportRef}
                                onPointerDown={(e) => {
                                  e.currentTarget.setPointerCapture(e.pointerId);
                                  setSwiping(true);
                                  updateSwipeFromClientX(e.clientX);
                                }}
                                onPointerMove={(e) => {
                                  if (!swiping) return;
                                  updateSwipeFromClientX(e.clientX);
                                }}
                                onPointerUp={() => setSwiping(false)}
                                onPointerCancel={() => setSwiping(false)}
                                className="relative h-full w-full flex items-center justify-center cursor-ew-resize touch-none"
                              >
                                {fileB.objectUrl && (
                                  <img
                                    src={fileB.objectUrl}
                                    alt={fileB.name}
                                    draggable={false}
                                    className="max-h-full max-w-full object-contain pointer-events-none"
                                  />
                                )}
                                <div
                                  className="absolute inset-0 flex items-center justify-center pointer-events-none"
                                  style={{ clipPath: `inset(0 ${100 - swipePos}% 0 0)` }}
                                >
                                  {fileA.objectUrl && (
                                    <img
                                      src={fileA.objectUrl}
                                      alt={fileA.name}
                                      draggable={false}
                                      className="max-h-full max-w-full object-contain"
                                    />
                                  )}
                                </div>

                                <span className="absolute top-3 left-3 px-2 py-0.5 rounded bg-zinc-950/85 border border-white/[0.12] text-zinc-100 text-[10px] font-mono font-semibold pointer-events-none">
                                  A · {fileA.name}
                                </span>
                                <span className="absolute top-3 right-3 px-2 py-0.5 rounded bg-zinc-950/85 border border-emerald-400/35 text-emerald-300 text-[10px] font-mono font-semibold pointer-events-none">
                                  B · {fileB.name}
                                </span>

                                {/* Hairline Curtain Divider + Tactile Grab Handle */}
                                <div
                                  className="absolute top-0 bottom-0 w-px bg-white/85 pointer-events-none shadow-[0_0_12px_rgba(0,0,0,0.9)]"
                                  style={{ left: `${swipePos}%` }}
                                >
                                  <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-8 h-8 rounded-full bg-zinc-950/90 border border-white/40 text-zinc-100 flex items-center justify-center shadow-xl">
                                    <ChevronsLeftRight className="w-4 h-4" />
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Prompt Token Diff */}
                          <div className="rounded-xl bg-[#08080a] border border-white/[0.08] p-3.5 flex flex-wrap gap-1.5 font-mono text-xs">
                            {diffReport.positiveTokens
                              .filter((tok) => tok.status !== 'unchanged')
                              .map((tok, i) => (
                                <span
                                  key={i}
                                  className={`px-2 py-0.5 rounded border ${
                                    tok.status === 'added'
                                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                                      : tok.status === 'removed'
                                        ? 'bg-rose-500/15 border-rose-500/35 text-rose-300 line-through'
                                        : 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                                  }`}
                                >
                                  {tok.status === 'added'
                                    ? `+ ${tok.token}`
                                    : tok.status === 'removed'
                                      ? `- ${tok.token}`
                                      : `~ ${tok.token} (${tok.weightA} → ${tok.weightB})`}
                                </span>
                              ))}
                          </div>

                          {/* Param + LoRA + ComfyUI Node Diff */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
                            <div className="rounded-xl bg-[#0e0e11] border border-white/[0.07] overflow-hidden">
                              <div className="px-3.5 py-2.5 border-b border-white/[0.07] font-sans font-semibold text-zinc-200">
                                Parameter Changes
                              </div>
                              <div className="divide-y divide-white/[0.05]">
                                {diffReport.paramRows
                                  .filter((r) => r.changed)
                                  .map((r) => (
                                    <div
                                      key={r.field}
                                      className="px-3.5 py-2 flex justify-between gap-2"
                                    >
                                      <span className="text-zinc-400">{r.field}</span>
                                      <span>
                                        <span className="text-rose-300">{r.valueA}</span>
                                        <span className="text-zinc-600 mx-1">→</span>
                                        <span className="text-emerald-300 font-semibold">
                                          {r.valueB}
                                        </span>
                                      </span>
                                    </div>
                                  ))}
                              </div>
                            </div>

                            <div className="rounded-xl bg-[#0e0e11] border border-white/[0.07] p-3.5 space-y-2">
                              <div className="font-sans font-semibold text-zinc-200">
                                LoRA &amp; ComfyUI Node Diffs
                              </div>
                              {diffReport.loraDiffs
                                .filter((l) => l.status !== 'unchanged')
                                .map((l) => (
                                  <div
                                    key={l.name}
                                    className="px-2.5 py-1.5 rounded bg-[#08080a] border border-white/[0.06] flex justify-between gap-2 text-amber-300"
                                  >
                                    <span className="truncate">{l.name}</span>
                                    <span className="shrink-0">
                                      {l.status === 'added'
                                        ? `+ ${l.strengthB}`
                                        : l.status === 'removed'
                                          ? `- ${l.strengthA}`
                                          : `${l.strengthA} → ${l.strengthB}`}
                                    </span>
                                  </div>
                                ))}
                              {diffReport.comfyNodeDiffs.slice(0, 3).map((nd) => (
                                <div key={nd.nodeKey} className="text-[11px] text-zinc-300">
                                  <span className="text-zinc-500">{nd.nodeKey}:</span>{' '}
                                  {nd.changes.map((c) => c.param).join(', ')}
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="py-12 text-center">
                          <p className="text-xs text-zinc-400 mb-4">{t('sandbox.diffNeedTwo')}</p>
                          <button
                            onClick={handleLoadDemo}
                            className="px-5 py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-colors"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            {t('sandbox.loadDemo')}
                          </button>
                        </div>
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>
          </div>
        </section>

        {/* Unobtrusive AdSense Slot #1 */}
        <AdSlot slotId={GENVAULT_CONFIG.adsenseSlotBelowSandbox} />

        {/* Desktop App Showcase Section */}
        <section id="desktop" className="py-20 px-4 sm:px-6 border-t border-white/[0.08] bg-[#0c0c0f]">
          <div className="max-w-6xl mx-auto space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="max-w-2xl">
                <div className="text-[11px] font-mono font-semibold tracking-[0.14em] text-emerald-400 uppercase mb-2.5">
                  {t('desktop.eyebrow')}
                </div>
                <h2 className="text-2xl sm:text-[36px] font-bold tracking-[-0.03em] text-white leading-[1.18]">
                  {t('desktop.title')}
                </h2>
                <p className="mt-3 text-sm text-zinc-400 leading-relaxed">{t('desktop.subtitle')}</p>
              </div>
              <div className="flex flex-col items-start md:items-end gap-2 shrink-0 max-w-md">
                <div className="flex flex-wrap gap-2.5">
                  {GENVAULT_CONFIG.microsoftStoreUrl && (
                    <a
                      href={GENVAULT_CONFIG.microsoftStoreUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      {t('desktop.downloadStore')}
                    </a>
                  )}
                  <a
                    href={GENVAULT_CONFIG.githubReleasesUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="px-5 py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 shrink-0 transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    {t('desktop.downloadFree')}
                  </a>
                </div>
                {!GENVAULT_CONFIG.microsoftStoreUrl && (
                  <p className="text-[11px] text-zinc-500 leading-relaxed md:text-right">
                    {t('desktop.smartScreenNote')}
                  </p>
                )}
              </div>
            </div>

            {/* Architectural Specification Strip (Replaces generic AI icon-in-box cards) */}
            <div className="rounded-2xl border border-white/[0.08] bg-[#111114] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-white/[0.07]">
              {[
                {
                  index: '01 / IN-PLACE VAULT',
                  title:
                    lang === 'ja'
                      ? '複製ゼロのインプレース管理'
                      : '100% In-Place (Zero SSD Bloat)',
                  desc:
                    lang === 'ja'
                      ? 'Eagleのように別ライブラリへ複製しないためSSD容量消費ゼロ。ComfyUIのoutputフォルダをリアルタイム監視します。'
                      : 'Never duplicates gigabytes of images into a separate library. Watches your ComfyUI/output folder live.',
                  metric: lang === 'ja' ? '追加SSD消費 0 GB' : '0 GB duplicated storage',
                },
                {
                  index: '02 / 3-MODE DEDUPE',
                  title:
                    lang === 'ja'
                      ? '3モード重複＆連番スタック掃除'
                      : '3-Mode Duplicate & Burst Cleanup',
                  desc:
                    lang === 'ja'
                      ? 'SHA-256完全一致・RGB色差ガード付きdHash・品質タグ除外Seed連番を分類。不要分は安全にWindowsゴミ箱へ。'
                      : 'Separates SHA-256 exact duplicates, RGB-guarded visual similar shots, and seed bursts with safe Recycle Bin cleanup.',
                  metric: 'SHA-256 · dHash · Seed',
                },
                {
                  index: '03 / LOSSLESS SANITIZER',
                  title:
                    lang === 'ja'
                      ? '一括無劣化洗浄＆SNS即コピー'
                      : 'Batch Lossless Sanitizer & SNS Copy',
                  desc:
                    lang === 'ja'
                      ? '原本には一切触れず、PNG/WebP/JPEG/MP4/JSONの機密＆ステルスPNGをフォルダごと無劣化洗浄。'
                      : 'Leaves originals untouched while batch-stripping metadata, Stealth PNGs, and JSON paths with post-export verification.',
                  metric: 'PNG · WebP · MP4 · JSON',
                },
              ].map((spec) => (
                <div key={spec.index} className="p-6 flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-500">
                      {spec.index}
                    </div>
                    <h3 className="text-sm font-semibold text-zinc-100">{spec.title}</h3>
                    <p className="text-xs text-zinc-400 leading-relaxed">{spec.desc}</p>
                  </div>
                  <div className="pt-3 border-t border-white/[0.06] text-[11px] font-mono text-emerald-400/90">
                    {spec.metric}
                  </div>
                </div>
              ))}
            </div>

            {/* Real Desktop Screenshots Gallery */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {[
                {
                  idx: '01',
                  src: `/assets/screen_1_library_${lang}.png`,
                  caption:
                    lang === 'ja'
                      ? 'スタック統合ライブラリ ＋ リアルタイム機密・EXIF GPS・ステルスPNG警告'
                      : 'Stacked In-Place Library + Instant Privacy, EXIF GPS & Stealth PNG Alerts',
                },
                {
                  idx: '02',
                  src: `/assets/screen_2_duplicates_${lang}.png`,
                  caption:
                    lang === 'ja'
                      ? '重複・連番グループ整理ビュー（理由・削減容量表示＋ベスト1枚残し）'
                      : 'Horizontal Duplicates & Burst Organizer (Reclaimable Space + Keep Best)',
                },
                {
                  idx: '03',
                  src: `/assets/screen_4_compare_diff_${lang}.png`,
                  caption:
                    lang === 'ja'
                      ? 'A/B同期ズーム ＋ トーナメント選別フィルムストリップ ＋ ノード差分（無料）'
                      : 'Sync-Zoom A/B + Tournament Filmstrip + Prompt, LoRA & Node Diff (Free)',
                },
                {
                  idx: '04',
                  src: `/assets/screen_5_sanitizer_${lang}.png`,
                  caption:
                    lang === 'ja'
                      ? '一括無劣化メタデータ洗浄 ＋ 自動洗浄フォルダ監視＆検証済CLEANレポート'
                      : 'Batch Lossless Privacy Sanitizer + Auto-Clean Watch Folder & Verified Report',
                },
              ].map((shot) => (
                <figure
                  key={shot.src}
                  className="rounded-xl overflow-hidden border border-white/[0.09] bg-[#060608]"
                >
                  <img
                    src={shot.src}
                    alt={shot.caption}
                    className="w-full h-auto block"
                    loading="lazy"
                  />
                  <figcaption className="px-4 py-2.5 text-xs text-zinc-400 border-t border-white/[0.07] bg-[#111114] flex items-center gap-2.5">
                    <span className="font-mono text-[10px] text-zinc-500">{shot.idx}</span>
                    <span className="text-zinc-300">{shot.caption}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        {/* Technical Field Guide & FAQ */}
        <section id="guide" className="py-20 px-4 sm:px-6 border-t border-white/[0.08] bg-[#09090b]">
          <div className="max-w-6xl mx-auto space-y-10">
            <div className="max-w-3xl">
              <div className="text-[11px] font-mono font-semibold tracking-[0.14em] text-zinc-400 uppercase mb-2.5">
                {t('guide.eyebrow')}
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-[-0.025em] text-white leading-tight">
                {t('guide.title')}
              </h2>
              <p className="mt-2.5 text-sm text-zinc-400 leading-relaxed">{t('guide.subtitle')}</p>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#0e0e11] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-white/[0.07]">
              {(lang === 'ja'
                ? [
                    {
                      tag: '01 · COMFYUI / A1111 / FLUX',
                      title: 'PNG・JSON に自動で残る「本名パス」と「APIキー」',
                      body: 'ComfyUI や Stable Diffusion WebUI で出力された PNG には、prompt / workflow チャンクとして全ノード設定が埋め込まれます。LoadImage ノードの絶対パス（C:\\Users\\本名\\Desktop\\...）や外部APIノードのトークン、ローカルIPアドレス、未公開クライアント案件のLoRA名がそのまま残り、SNSやBOOTHへアップロードすると第三者から数秒で読み取られてしまいます。Izopix はテキストチャンクを丸ごと再圧縮ゼロで除去し、JSON共有時はパスや機密文字列だけを自動匿名化します。',
                    },
                    {
                      tag: '02 · NOVELAI STEALTH PNG',
                      title: '普通のEXIF削除では消えない「ステルスPNG（LSB）」とは',
                      body: 'NovelAI や一部拡張機能が出力する PNG 画像には、通常の tEXt チャンクだけでなく、ピクセルのアルファ値やRGB値の最下位ビット（LSB）に圧縮データを隠す「ステルスPNG」が埋め込まれることがあります。標準的なメタデータ削除ツールではピクセル本体を触らないためステルス情報が丸残りします。Izopix はブラウザ版・Desktop版ともに列優先ビット展開でステルスPNGを自動検出し、視覚的な劣化を起こさずに最下位ビットを完全スクラブした上で再解析（VERIFIED CLEAN）まで自動確認します。',
                    },
                    {
                      tag: '03 · WAN2.1 MP4 & SCALE',
                      title: 'AI動画の無劣化洗浄と「数万枚フォルダ」の正しい管理術',
                      body: 'VideoHelperSuite（VHS）や Wan2.1 で出力した MP4 動画にも、ISO BMFF の udta / meta ボックス内に ComfyUI ワークフローが記録されています。通常の再エンコードを行うと画質劣化や処理時間が発生しますが、Izopix はチャンク長を保ったままゼロ埋め free ボックスへ書き換えるため、1秒未満かつ完全無劣化で洗浄できます。さらに Desktop 版ではファイルを別フォルダへ複製しないインプレース管理のため、5万枚・10万枚のフォルダでもSSD容量を圧迫せず、重複・Seed連写の整理まで完結します。',
                    },
                  ]
                : [
                    {
                      tag: '01 · COMFYUI / A1111 / FLUX',
                      title: 'Why AI PNGs & Workflows Leak Local Paths and API Keys',
                      body: 'ComfyUI and Stable Diffusion WebUI embed entire node graphs inside PNG tEXt/iTXt chunks or exported workflow JSON files. Absolute paths like C:\\Users\\RealName\\..., external API tokens, LAN IP addresses, and private LoRA filenames frequently remain attached. Izopix drops metadata chunks bit-exactly without re-encoding pixels, and redacts sensitive paths and keys when sharing ComfyUI JSON graphs.',
                    },
                    {
                      tag: '02 · NOVELAI STEALTH PNG',
                      title: 'Why Standard EXIF Cleaners Miss Stealth PNG (Pixel LSB)',
                      body: 'NovelAI and Stealth PNG extensions hide gzip-compressed generation metadata inside the least significant bits (LSBs) of pixel alpha or RGB channels. Conventional metadata strippers only remove header chunks, leaving pixel-embedded prompts intact. Both Izopix Web and Desktop decode column-major LSB bitstreams directly, scrub hidden bits without visible quality loss, and re-parse the output to confirm VERIFIED CLEAN.',
                    },
                    {
                      tag: '03 · WAN2.1 MP4 & SCALE',
                      title: 'Lossless AI Video Sanitization & Managing 50,000+ Outputs',
                      body: 'VideoHelperSuite (VHS) and Wan2.1 MP4 outputs store full ComfyUI JSON inside ISO BMFF udta/meta containers. Instead of slow, lossy FFmpeg re-encoding, Izopix overwrites metadata boxes in-place with equal-length zeroed free boxes, preserving stco/co64 offsets losslessly. For massive local folders, Izopix Desktop indexes in-place with zero SSD duplication and flags exact duplicates and seed bursts automatically.',
                    },
                  ]
              ).map((article) => (
                <article key={article.title} className="p-6 space-y-2.5 flex flex-col">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.12em] text-emerald-400/90">
                    {article.tag}
                  </span>
                  <h3 className="text-sm font-semibold text-zinc-100 leading-snug">
                    {article.title}
                  </h3>
                  <p className="text-xs text-zinc-400 leading-relaxed flex-1">{article.body}</p>
                </article>
              ))}
            </div>

            {/* FAQ */}
            <div className="rounded-2xl bg-[#0e0e11] border border-white/[0.08] p-6 grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
              {(lang === 'ja'
                ? [
                    {
                      q: 'Q. このWebページにドロップした画像はサーバーに送信されますか？',
                      a: 'いいえ、1バイトも送信されません。PNG/WebP/JPEG/MP4/JSON のバイナリ解析からステルスPNG除去・ダウンロード生成まですべてブラウザのローカルメモリ内で完結します（オフラインでも動作します）。',
                    },
                    {
                      q: 'Q. Desktop無料版は本当に枚数制限なしですか？',
                      a: 'はい。5万枚・10万枚の ComfyUI / SD 出力フォルダでも、読み込み・検索・重複/連写の検出・1グループ単位の整理・1枚ずつの洗浄はずっと無料です。まずはご自身の本番フォルダで動作を体感してください。',
                    },
                    {
                      q: 'Q. Pro版（$9 買い切り）で増える機能は何ですか？',
                      a: '「全重複グループの1クリック一括自動クリーン」「フォルダ一括無劣化洗浄＋自動リネーム（日付_モデル_Seed）」「自動洗浄フォルダ監視（Watch & Auto-Clean）」「Excel対応CSV/JSONカタログ出力」「カスタムNGワード辞書」など、大量作業の時間を一気に短縮する自動化機能がすべて解放されます。価格は今後の機能追加に応じて見直す場合があります（購入済みライセンスには影響しません）。',
                    },
                    {
                      q: 'Q. ローカルAI環境やGPU・SSD選びの記事はありますか？',
                      a: '運営ブログ itatail.com にて、技術記事や環境構築ノウハウも発信しています。ぜひあわせてご覧ください。',
                    },
                  ]
                : [
                    {
                      q: 'Q. Are images dropped in the Web Sandbox uploaded anywhere?',
                      a: 'Never — 0 bytes are uploaded. All binary parsing, Stealth PNG LSB scrubbing, A/B diffing, and clean copy generation execute 100% inside your browser memory.',
                    },
                    {
                      q: 'Q. Is Desktop Free Edition really unlimited in library size?',
                      a: 'Yes. Open 50,000+ or 100,000+ file folders for free with full search, duplicate/burst detection, single-group cleanup, and single-file lossless cleaning so you can verify real-world speed first.',
                    },
                    {
                      q: 'Q. What does the $9 one-time Pro Lifetime license unlock?',
                      a: '1-click Auto-Clean across all duplicate groups, batch folder lossless sanitization + auto-rename ({date}_{model}_{seed}), Watch & Auto-Clean drop folder, Excel-ready CSV/JSON catalog export, and custom privacy redaction keywords — valid on up to 2 PCs. Pricing may be updated as new features are added (existing lifetime licenses are never affected).',
                    },
                    {
                      q: 'Q. Where can I follow updates or read dev notes?',
                      a: 'Check GitHub Releases for changelogs and visit itatail.com for technical notes and local AI workflow tips.',
                    },
                  ]
              ).map((faq) => (
                <div key={faq.q} className="space-y-1.5">
                  <div className="font-semibold text-zinc-100">{faq.q}</div>
                  <p className="text-zinc-400 leading-relaxed">{faq.a}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Unobtrusive AdSense Slot #2 */}
        <AdSlot slotId={GENVAULT_CONFIG.adsenseSlotBelowGuide} />

        {/* Pricing Section (Calm Monochrome Studio Layout — Zero Rainbow Gradients) */}
        <section id="pricing" className="py-20 px-4 sm:px-6 border-t border-white/[0.08] bg-[#0c0c0f]">
          <div className="max-w-4xl mx-auto">
            <div className="mb-10 max-w-2xl">
              <div className="text-[11px] font-mono font-semibold tracking-[0.14em] text-zinc-400 uppercase mb-2">
                PRICING
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-[-0.025em] text-white">
                {t('pricing.title')}
              </h2>
              <p className="mt-2.5 text-sm text-zinc-400 leading-relaxed">
                {t('pricing.subtitle')}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Free Card */}
              <div className="rounded-2xl bg-[#111114] border border-white/[0.08] p-6 sm:p-7 flex flex-col justify-between">
                <div>
                  <div className="text-xs font-mono uppercase tracking-wider text-zinc-400">
                    {t('pricing.freeName')}
                  </div>
                  <div className="mt-3 text-4xl font-bold text-white font-mono tracking-tight">
                    {t('pricing.freePrice')}
                  </div>
                  <div className="text-xs text-zinc-400 mt-1.5">{t('pricing.freeSub')}</div>
                  <ul className="mt-6 pt-6 border-t border-white/[0.07] space-y-3 text-xs text-zinc-300">
                    {[
                      lang === 'ja'
                        ? 'Web版：1回10枚まで1クリックZIP一括洗浄＋レシピカード＋Ctrl+V貼付'
                        : 'Web Sandbox: Up to 10 files 1-click ZIP clean + safe Recipe Card + Ctrl+V',
                      lang === 'ja'
                        ? 'Desktop版：ファイル数無制限（5万枚でも爆速・LSH重複検出）'
                        : 'Desktop App: Unlimited library size (50,000+ ready w/ 7-slice LSH)',
                      lang === 'ja'
                        ? 'A/B同期ズーム＆スワイプ比較＋プロンプト/LoRA/ノード差分（無料）'
                        : 'A/B Sync-Zoom, Swipe Curtain & ComfyUI Node Diff (Free)',
                      lang === 'ja'
                        ? '3モード重複表示＆1グループずつの掃除＋1枚ずつの洗浄＆SNSコピー'
                        : '3-mode Duplicate views + single-group cleanup & clean-to-clipboard',
                      lang === 'ja'
                        ? 'Space拡大ルーペ・MP4再生・リアルなデモデータ同梱'
                        : 'Space Loupe, MP4 playback & curated demo library included',
                    ].map((item) => (
                      <li key={item} className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <a
                  href={GENVAULT_CONFIG.microsoftStoreUrl || GENVAULT_CONFIG.githubReleasesUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-8 w-full py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-zinc-100 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  {t('nav.download')}
                </a>
              </div>

              {/* Pro Card */}
              <div className="rounded-2xl bg-[#131317] border border-white/[0.18] p-6 sm:p-7 flex flex-col justify-between relative overflow-hidden">
                {/* Single precision 1px emerald top hairline */}
                <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-emerald-400/80 to-transparent" />

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono uppercase tracking-wider text-emerald-400 font-semibold">
                      {t('pricing.proName')}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/12 border border-emerald-400/30 text-emerald-300 text-[10px] font-mono font-semibold">
                      $9 ONE-TIME
                    </span>
                  </div>
                  <div className="mt-3 text-4xl font-bold text-white font-mono tracking-tight">
                    {t('pricing.proPrice')}
                  </div>
                  <div className="text-xs text-zinc-400 mt-1.5">{t('pricing.proSub')}</div>
                  <ul className="mt-6 pt-6 border-t border-white/[0.08] space-y-3 text-xs text-zinc-200">
                    {[
                      lang === 'ja'
                        ? '全重複・連番グループを「1クリックで一括自動クリーン」'
                        : '1-Click Auto-Clean Across All Duplicate & Burst Groups',
                      lang === 'ja'
                        ? 'フォルダ丸ごと一括無劣化洗浄 ＋ 自動リネーム ＋ 自動洗浄フォルダ監視'
                        : 'Batch Lossless Folder Sanitizer + Auto-Rename + Watch & Auto-Clean Drop Folder',
                      lang === 'ja'
                        ? 'プロンプト＆パラメータ一覧の一括 CSV / JSON 書き出し（Excel対応）'
                        : '1-Click Prompt & Metadata Catalog Export (Excel-ready CSV / JSON)',
                      lang === 'ja'
                        ? 'カスタムNGワード辞書（本名・クライアント案件名を自動マスク）'
                        : 'Custom Redaction Keyword Dictionary (real names / private LoRAs)',
                      lang === 'ja'
                        ? '最大2台PC認証（Polar.sh）＋ 14日間オフライン猶予・移行解除OK'
                        : 'Up to 2 PCs via Polar.sh + 14-day offline grace & easy transfer',
                    ].map((item) => (
                      <li key={item} className="flex items-start gap-2.5">
                        <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="mt-8 space-y-2.5">
                  <a
                    href={GENVAULT_CONFIG.polarCheckoutUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="w-full py-2.5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-bold flex items-center justify-center gap-2 transition-colors"
                  >
                    {t('pricing.buyPro')}
                    <ArrowRight className="w-4 h-4" />
                  </a>
                  <p className="text-[10px] text-zinc-500 leading-relaxed">
                    {t('pricing.polarNote')}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Footer */}
        <footer className="mt-auto border-t border-white/[0.08] py-8 px-4 sm:px-6 text-xs text-zinc-500 bg-[#09090b]">
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-zinc-300">Izopix</span>
              <span>·</span>
              <a
                href={GENVAULT_CONFIG.blogUrl}
                target="_blank"
                rel="noreferrer"
                className="hover:text-zinc-300 transition-colors"
              >
                itatail.com
              </a>
              <span>·</span>
              <button
                onClick={() => setLegalModal('privacy')}
                className="hover:text-zinc-300 cursor-pointer transition-colors"
              >
                {t('footer.privacy')}
              </button>
              <span>·</span>
              <button
                onClick={() => setLegalModal('terms')}
                className="hover:text-zinc-300 cursor-pointer transition-colors"
              >
                {t('footer.terms')}
              </button>
            </div>
            <div className="font-mono text-[11px] text-zinc-500">
              100% Local Processing · Zero Image Uploads · Windows 10/11 (64-bit)
            </div>
          </div>
        </footer>

        {/* Safe Recipe Card Studio Modal */}
        <AnimatePresence>
          {recipeOpen && activeFile && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => setRecipeOpen(false)}
              className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.97, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 6 }}
                transition={SPRING_MODAL}
                onClick={(e) => e.stopPropagation()}
                className="bg-[#111114] border border-white/[0.12] rounded-2xl max-w-3xl w-full p-4 sm:p-5 space-y-3.5 shadow-2xl max-h-[92vh] overflow-y-auto"
              >
                <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
                  <div className="flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-emerald-400" />
                    <h3 className="text-sm font-semibold text-white">{t('sandbox.recipeTitle')}</h3>
                  </div>
                  <button
                    onClick={() => setRecipeOpen(false)}
                    className="p-1 rounded-lg hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-200 cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Live Canvas Preview */}
                <div className="rounded-xl overflow-hidden bg-[#060608] border border-white/[0.09] aspect-video max-h-[42vh] mx-auto w-full flex items-center justify-center relative">
                  {recipePreviewUrl ? (
                    <img
                      src={recipePreviewUrl}
                      alt="Safe Recipe Card Preview"
                      className="w-full h-full object-contain"
                    />
                  ) : (
                    <span className="text-xs text-zinc-500">Rendering preview...</span>
                  )}
                  {recipeBusy && (
                    <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-zinc-950/85 border border-white/[0.1] text-[10px] font-mono text-zinc-300">
                      Updating...
                    </span>
                  )}
                </div>

                {/* Privacy & Editing Controls */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
                  <div className="md:col-span-5 space-y-3">
                    <div>
                      <div className="text-[11px] font-medium text-zinc-300 mb-1.5">
                        {t('sandbox.recipePromptMode')}
                      </div>
                      <div className="grid grid-cols-3 gap-1 bg-[#08080a] p-1 rounded-xl border border-white/[0.08]">
                        {(
                          [
                            ['show', t('sandbox.recipeModeShow')],
                            ['blur', t('sandbox.recipeModeBlur')],
                            ['hide', t('sandbox.recipeModeHide')],
                          ] as const
                        ).map(([mode, label]) => {
                          const active = recipePromptMode === mode;
                          return (
                            <button
                              key={mode}
                              onClick={() => setRecipePromptMode(mode)}
                              className={`relative px-2 py-1.5 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                                active
                                  ? 'text-zinc-950 font-semibold'
                                  : 'text-zinc-400 hover:text-zinc-200'
                              }`}
                            >
                              {active && (
                                <motion.span
                                  layoutId="recipeModeBg"
                                  transition={SPRING_SNAPPY}
                                  className="absolute inset-0 rounded-lg bg-zinc-100"
                                />
                              )}
                              <span className="relative z-10">{label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={recipeShowModels}
                        onChange={(e) => setRecipeShowModels(e.target.checked)}
                        className="accent-emerald-500 w-3.5 h-3.5"
                      />
                      {t('sandbox.recipeShowModels')}
                    </label>

                    <p className="text-[11px] text-zinc-400 leading-relaxed">
                      {t('sandbox.recipePrivacyNote')}
                    </p>
                  </div>

                  <div className="md:col-span-7 space-y-1.5">
                    <label className="text-[11px] font-medium text-zinc-300 block">
                      {t('sandbox.recipePromptEdit')}
                    </label>
                    <textarea
                      value={recipePromptText}
                      onChange={(e) => setRecipePromptText(e.target.value)}
                      disabled={recipePromptMode === 'hide'}
                      rows={3}
                      className="w-full bg-[#08080a] border border-white/[0.1] focus:border-white/30 disabled:opacity-45 rounded-xl px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none resize-none transition-colors"
                    />
                  </div>
                </div>

                {/* Download + Copy Actions */}
                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-white/[0.08]">
                  <button
                    onClick={handleCopyRecipeCard}
                    disabled={!recipeBlob}
                    className="px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] disabled:opacity-40 text-xs font-semibold text-zinc-100 flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <ClipboardCopy className="w-4 h-4" />
                    {t('sandbox.recipeCopyImg')}
                  </button>
                  <button
                    onClick={handleDownloadRecipeCard}
                    disabled={!recipeBlob}
                    className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-zinc-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    {t('sandbox.recipeDownloadPng')}
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Privacy Policy / Terms Modal */}
        <AnimatePresence>
          {legalModal && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={() => setLegalModal(null)}
              className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.97, y: 8 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 6 }}
                transition={SPRING_MODAL}
                onClick={(e) => e.stopPropagation()}
                className="bg-[#111114] border border-white/[0.12] rounded-2xl max-w-xl w-full p-6 space-y-4 shadow-2xl max-h-[85vh] overflow-y-auto"
              >
                <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                  <h3 className="text-sm font-semibold text-white">
                    {legalModal === 'privacy' ? t('footer.privacy') : t('footer.terms')}
                  </h3>
                  <button
                    onClick={() => setLegalModal(null)}
                    className="p-1 rounded-lg hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-200 cursor-pointer transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {legalModal === 'privacy' ? (
                  <div className="text-xs text-zinc-300 space-y-3 leading-relaxed">
                    <p>
                      {lang === 'ja'
                        ? '1. ローカル完結処理：Izopix Web（izopix.itatail.com）および Izopix Desktop に読み込んだ画像・動画・JSONファイルやプロンプトは、すべてお使いの端末（ブラウザメモリまたはローカルPC）内のみで処理され、外部サーバーへ一切送信・保存されません。'
                        : '1. 100% Local Processing: Images, videos, JSON workflows, and prompts inspected or sanitized in Izopix Web and Izopix Desktop are processed strictly on your device and are never uploaded to any server.'}
                    </p>
                    <p>
                      {lang === 'ja'
                        ? '2. 広告配信について：当サイトでは運営維持のため Google AdSense 等の第三者配信広告サービスを利用する場合があります。広告配信事業者はユーザーの興味に応じた広告を表示するため Cookie を使用することがあります。Google の広告における Cookie の利用管理は Google 広告設定より変更できます。'
                        : '2. Advertising & Cookies: This site may display third-party ads (such as Google AdSense) to sustain free hosting. Ad providers may use cookies to serve relevant ads; you can manage preferences in Google Ad Settings.'}
                    </p>
                    <p>
                      {lang === 'ja'
                        ? '3. ライセンス認証通信：Desktop Pro 版のライセンスキー認証時のみ、Polar.sh の公式ライセンスAPIへライセンスキーおよび匿名ハッシュ化された端末ラベルを送信します。画像データやフォルダ情報は送信されません。'
                        : '3. License Activation: Only when activating a Pro Desktop key does the app send the license key and an anonymized device hash to Polar.sh API. No files or prompts are ever transmitted.'}
                    </p>
                  </div>
                ) : (
                  <div className="text-xs text-zinc-300 space-y-3 leading-relaxed">
                    <p>
                      {lang === 'ja'
                        ? '1. 免責事項：Izopix はメタデータ洗浄後の再解析チェック（VERIFIED CLEAN）および原本を改変しない別ファイル出力を採用していますが、公開前の最終確認はユーザーご自身の責任にて行ってください。本ツールの利用により生じた損害について開発者は一切の責任を負いません。'
                        : '1. Disclaimer: While Izopix performs post-export verification and never overwrites original files, you are responsible for verifying files before public distribution. The software is provided "as is" without warranty.'}
                    </p>
                    <p>
                      {lang === 'ja'
                        ? '2. ライセンス条件：Izopix Pro ライセンス（買い切り）は、購入者本人が使用する最大2台のPCで利用できます。ライセンスキーの第三者への共有・再配布・転売は禁止されており、違反が確認された場合はキーを無効化する場合があります。'
                        : '2. License Terms: Each Izopix Pro lifetime key covers up to 2 PCs owned by the purchaser. Public sharing or resale of license keys is prohibited and may result in key revocation.'}
                    </p>
                  </div>
                )}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Toast */}
        <AnimatePresence>
          {toast && (
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              transition={SPRING_SNAPPY}
              className="fixed bottom-6 right-6 z-50 px-4 py-2.5 rounded-xl bg-[#111114] border border-emerald-500/40 text-zinc-100 text-xs font-medium shadow-2xl flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              {toast}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
};
