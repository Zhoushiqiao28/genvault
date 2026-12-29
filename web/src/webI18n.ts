export type WebLang = 'ja' | 'en';

export const WEB_DICT: Record<WebLang, Record<string, string>> = {
  ja: {
    'page.title': 'GenVault — ローカル生成AI メタデータ・ステルスPNG診断 / A/Bノード差分 / 無劣化洗浄',
    'nav.sandbox': 'Web無料診断',
    'nav.diff': 'A/Bノード差分',
    'nav.desktop': 'Desktop版',
    'nav.guide': '技術ガイド',
    'nav.pricing': '料金',
    'nav.download': 'Windows無料版DL',
    'hero.badge': '100%ブラウザ内処理 · サーバー送信ゼロ · 回数無制限で無料',
    'hero.title1': 'あなたのAI画像、',
    'hero.title2': '本名パスやステルスPNGが漏れていませんか？',
    'hero.subtitle':
      'ComfyUI / Stable Diffusion / FLUX / NovelAI / Fooocus / InvokeAI / Wan2.1 対応。ドロップまたは Ctrl+V で貼るだけで、個人情報パス・EXIF GPS・ステルスPNG検出と無劣化消去・A/Bノード差分比較を1秒で実行します（画像は外部へ1バイトも送信されません）。',
    'sandbox.dropTitle': 'PNG / WebP / JPEG / MP4 / ComfyUI JSON をドロップ（または Ctrl+V で貼付）',
    'sandbox.dropSub': '1回最大3枚まで・何度でも無料リピートOK · すべてブラウザメモリ内だけでローカル処理',
    'sandbox.pickFiles': 'ファイルを選ぶ',
    'sandbox.loadDemo': 'サンプル4件で再表示',
    'sandbox.loadingDemo': 'サンプル読込中...',
    'sandbox.demoBanner':
      'サンプル4件を自動プレビュー中 — あなたの画像・動画をドロップ（または Ctrl+V）すると即座に診断できます。',
    'sandbox.overflowTitle': 'Web版は1回 {max} 枚まで（何度でも無料）。先頭 {max} 枚を解析しました。',
    'sandbox.overflowDesc':
      '残りの {extra} 枚を含めて数万枚のフォルダを丸ごと爆速整理・重複検出・一括洗浄するなら、GenVault Desktop（閲覧・検索・A/B差分は枚数無制限で無料）をご利用ください。',
    'sandbox.tabInspect': '機密診断 & 無劣化洗浄',
    'sandbox.tabDiff': 'A/B 同期ズーム & ノード差分',
    'sandbox.cleanDownload': '無劣化洗浄してダウンロード',
    'sandbox.cleanCopy': '洗浄してクリップボードコピー',
    'sandbox.copiedToast': 'クリーン画像をコピーしました（X / Discord にそのまま Ctrl+V 可能）',
    'sandbox.copiedWorkflowToast': 'ワークフローJSONをコピーしました',
    'sandbox.downloadedRedactedToast': '匿名化済みワークフローJSONを保存しました',
    'sandbox.verifiedClean': '再解析チェック済 · 漏洩 0件 VERIFIED CLEAN',
    'sandbox.eliminatedLabel': '完全消去済み',
    'sandbox.privacyClean': '個人情報パス・EXIF GPS・APIキー・ステルスPNGは検出されませんでした',
    'sandbox.privacyFound': '{n} 件の機密・ステルス情報を検出しました',
    'sandbox.copyWorkflow': 'JSONコピー',
    'sandbox.downloadRedactedJson': '匿名化JSON保存',
    'sandbox.setA': '比較 A',
    'sandbox.setB': '比較 B',
    'sandbox.diffNeedTwo': '画像を2枚ドロップするか「サンプル4件で再表示」を押すと、A/Bノード差分が表示されます。',
    'sandbox.modeSide': '左右並列',
    'sandbox.modeSwipe': 'スワイプ比較',
    'desktop.eyebrow': 'UNLIMITED FREE DESKTOP VAULT · 50,000+ READY',
    'desktop.title': '数万枚のローカル生成物は、GenVault Desktop で枚数無制限に管理。',
    'desktop.subtitle':
      '課金前にあなたの本番フォルダ（5万枚・10万枚でもOK）でLSH高速重複検出・単発A/Bノード差分・爆速検索をそのまま体験できます。一括自動化で時間を買いたい時だけ $10 買い切りで解放。',
    'desktop.downloadFree': 'GenVault Desktop 無料版をダウンロード (Windows)',
    'desktop.downloadStore': 'Microsoft Store で入手（公式署名・警告なし）',
    'desktop.smartScreenNote':
      '※ 個人開発のポータブル .exe（未署名）のため初回起動時に Windows SmartScreen 警告が出る場合があります。「詳細情報」→「実行」で起動できます（100%オフライン動作・通信ゼロ）。',
    'desktop.compareTitle': 'Web無料版 と Desktop版 の違い',
    'guide.eyebrow': 'PRIVACY & METADATA GUIDE',
    'guide.title': '生成AI画像・動画のメタデータ漏洩と安全な公開ガイド',
    'guide.subtitle':
      'SNS・BOOTH・ポートフォリオに公開する前に知っておきたい、ComfyUI・NovelAI・EXIF GPS・動画生成の隠れたメタデータ構造と対策を解説しています。',
    'pricing.title': '閲覧・検索・A/B差分は枚数無制限で無料。一括時短だけ $10 買い切り。',
    'pricing.subtitle':
      'まずはWeb版とDesktop無料版で、あなた自身の数万枚フォルダがどれだけ快適に動くか試してから判断できます（サブスク一切なし）。',
    'pricing.freeName': 'Free Edition（枚数無制限）',
    'pricing.freePrice': '¥0',
    'pricing.freeSub': 'ファイル数上限なし · A/Bノード差分も無料 · 登録不要',
    'pricing.proName': 'Pro Lifetime',
    'pricing.proPrice': '$10',
    'pricing.proSub': '買い切り（約¥1,500）· 最大2台PC対応 · 月額課金ゼロ',
    'pricing.buyPro': 'Pro版を購入（$10 買い切り · Polar）',
    'pricing.polarNote':
      '※ Polar.sh による安全な決済・ライセンス発行（最大2台PC認証・14日間オフライン猶予）。PC買い替え時はアプリ内からいつでも解除・移行できます。',
    'footer.privacy': 'プライバシーポリシー',
    'footer.terms': '利用規約',
  },
  en: {
    'page.title': 'GenVault — Free AI Image Privacy & Stealth PNG Checker, A/B Node Diff & Vault',
    'nav.sandbox': 'Live Checker',
    'nav.diff': 'A/B Node Diff',
    'nav.desktop': 'Desktop App',
    'nav.guide': 'Tech Guide',
    'nav.pricing': 'Pricing',
    'nav.download': 'Download Free (Win)',
    'hero.badge': '100% Client-Side · Zero Server Uploads · Unlimited Free Sessions',
    'hero.title1': 'Is your AI art leaking ',
    'hero.title2': 'C:\\Users paths & Stealth PNG data?',
    'hero.subtitle':
      'Built for ComfyUI, Stable Diffusion, FLUX, NovelAI, Fooocus, InvokeAI & Wan2.1. Drop files or press Ctrl+V anywhere to detect local paths, EXIF GPS & Stealth PNGs, strip metadata losslessly, and diff ComfyUI nodes A/B — 100% inside your browser.',
    'sandbox.dropTitle': 'Drop PNG / WebP / JPEG / MP4 / ComfyUI JSON (or press Ctrl+V)',
    'sandbox.dropSub': 'Up to 3 files per drop · Unlimited free repeats · 100% local in browser memory',
    'sandbox.pickFiles': 'Choose Files',
    'sandbox.loadDemo': 'Reload 4 Live Samples',
    'sandbox.loadingDemo': 'Loading samples...',
    'sandbox.demoBanner':
      'Previewing 4 live samples — drop your own files or press Ctrl+V anywhere to switch instantly.',
    'sandbox.overflowTitle': 'Web Sandbox processes up to {max} files per drop (unlimited repeats). Loaded the first {max}.',
    'sandbox.overflowDesc':
      'Want to manage the other {extra} file(s) and 50,000+ local outputs with 1-click cleanup? Download GenVault Desktop — unlimited browsing & A/B diff are free forever.',
    'sandbox.tabInspect': 'Privacy Audit & Lossless Clean',
    'sandbox.tabDiff': 'A/B Sync-Zoom & Node Diff',
    'sandbox.cleanDownload': 'Export Verified-Clean Copy',
    'sandbox.cleanCopy': 'Clean & Copy to Clipboard',
    'sandbox.copiedToast': 'Copied clean PNG to clipboard — ready to Ctrl+V into X / Discord!',
    'sandbox.copiedWorkflowToast': 'Copied workflow JSON to clipboard',
    'sandbox.downloadedRedactedToast': 'Saved redacted workflow JSON',
    'sandbox.verifiedClean': 'RE-PARSED · 0 LEAKS · VERIFIED CLEAN',
    'sandbox.eliminatedLabel': 'Eliminated',
    'sandbox.privacyClean': 'No local paths, EXIF GPS, API keys, or Stealth PNG metadata detected',
    'sandbox.privacyFound': '{n} privacy / stealth finding(s) detected',
    'sandbox.copyWorkflow': 'Copy JSON',
    'sandbox.downloadRedactedJson': 'Save Redacted JSON',
    'sandbox.setA': 'Set A',
    'sandbox.setB': 'Set B',
    'sandbox.diffNeedTwo': 'Drop 2 images or click "Reload 4 Live Samples" to inspect A/B prompt, LoRA & ComfyUI node diffs.',
    'sandbox.modeSide': 'Side-by-Side',
    'sandbox.modeSwipe': 'Swipe Curtain',
    'desktop.eyebrow': 'UNLIMITED FREE DESKTOP VAULT · 50,000+ READY',
    'desktop.title': 'Test on 50,000+ local AI outputs free with GenVault Desktop.',
    'desktop.subtitle':
      'Zero file-count cap in Free Edition: blazing-fast 7-slice LSH duplicate detection, single A/B ComfyUI node diff, and single-file cleaning on your real folders forever. Upgrade for $10 one-time only when you want 1-click bulk automation.',
    'desktop.downloadFree': 'Download GenVault Desktop Free (Windows 64-bit)',
    'desktop.downloadStore': 'Get on Microsoft Store (Signed · No SmartScreen)',
    'desktop.smartScreenNote':
      'Note: Portable .exe is currently unsigned (solo dev), so Windows SmartScreen may prompt on first run ("More info" → "Run anyway"). Runs 100% locally offline.',
    'desktop.compareTitle': 'Web Sandbox vs GenVault Desktop',
    'guide.eyebrow': 'PRIVACY & METADATA GUIDE',
    'guide.title': 'How Local AI Images & Videos Leak Metadata (and How to Clean Them Losslessly)',
    'guide.subtitle':
      'A practical breakdown of ComfyUI workflow chunks, NovelAI Stealth PNG pixel LSBs, EXIF GPS coordinates, and MP4 container boxes before publishing to X, Reddit, or portfolios.',
    'pricing.title': 'Unlimited Browsing & A/B Diff Free. $10 One-Time for Bulk Speed.',
    'pricing.subtitle':
      'Verify speed on your own 50,000-file folder for free before paying a cent. Zero subscriptions.',
    'pricing.freeName': 'Free Edition (Unlimited Files)',
    'pricing.freePrice': '$0',
    'pricing.freeSub': 'No file limit · Free A/B node diff · No account required',
    'pricing.proName': 'Pro Lifetime',
    'pricing.proPrice': '$10',
    'pricing.proSub': 'One-time (~¥1,500) · Up to 2 PCs · Zero subscriptions',
    'pricing.buyPro': 'Buy Pro Lifetime ($10 · Polar)',
    'pricing.polarNote':
      'Powered by Polar.sh (up to 2 PC activations + 14-day offline grace). Deactivate inside the app anytime to move to a new PC.',
    'footer.privacy': 'Privacy Policy',
    'footer.terms': 'Terms of Use',
  },
};

export function createWebT(lang: WebLang) {
  return (key: string, vars?: Record<string, string | number>): string => {
    let text = WEB_DICT[lang][key] ?? WEB_DICT.en[key] ?? key;
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        text = text.replaceAll(`{${k}}`, String(v));
      }
    }
    return text;
  };
}
