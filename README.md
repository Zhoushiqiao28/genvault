# GenVault

**Local-First AI Asset Vault & Lossless Privacy Sanitizer** for ComfyUI, Stable Diffusion (A1111/Forge), FLUX, NovelAI (Stealth PNG), SwarmUI, and AI Video (Wan2.1 / VideoHelperSuite MP4).

- **Live Web Sandbox (100% Client-Side, Zero Uploads):** [https://genvault.itatail.com](https://genvault.itatail.com)
- **Windows Desktop Downloads (Free Unlimited Edition):** [GitHub Releases](https://github.com/Zhoushiqiao28/genvault/releases/latest)

## Key Features
- **Zero-Duplication In-Place Library:** Index & watch 50,000+ local AI outputs directly in place without copying gigabytes of files.
- **Unlimited Free Browsing & Detection:** Library size has zero cap in Free Edition — browse, search prompts/models/LoRAs, detect duplicates & seed bursts, and clean single files free forever.
- **3-Tier Duplicate & Burst Organizer:** SHA-256 exact match, RGB-guarded 64-bit dHash visual similarity, and boilerplate-stripped seed bursts.
- **Lossless Metadata & Stealth PNG Sanitizer:** Bit-exact stripping for PNG (including NovelAI Alpha/RGB LSB Stealth PNG), WebP, JPEG, MP4 (`udta`/`meta` zeroed `free` box), and ComfyUI `.json` path/API-key redaction — with mandatory post-export re-parse verification (`VERIFIED CLEAN`).
- **A/B Sync-Zoom & ComfyUI Node Diff:** Up to 800% synchronized zoom, swipe curtain, tournament filmstrip, and automatic prompt / LoRA / node-by-node diffs.
- **Optional Pro Lifetime ($10 one-time, zero subscriptions):** Unlocks 1-click Auto-Clean across all duplicate groups, batch folder sanitization, A/B Swipe + Auto Node Diff, and custom privacy redaction keywords (up to 2 PCs via Polar.sh).

## Local Development

```bash
# Desktop (Electron + React + Vite)
npm install
npm test
npm run dev

# Web Sandbox (Cloudflare Pages target in web/)
cd web
npm install
npm run build
```
