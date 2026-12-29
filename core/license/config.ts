/**
 * Central distribution, monetization & licensing configuration for GenVault.
 * Browser-safe (zero Node imports) — shared by both Desktop Electron & Web App.
 *
 * When your Polar.sh product, GitHub Releases, Microsoft Store listing, or
 * Google AdSense unit is ready, paste the public IDs/URLs here and rebuild.
 */
export const GENVAULT_CONFIG = {
  appVersion: '1.5.0',
  webAppUrl: 'https://genvault.itatail.com',
  blogUrl: 'https://itatail.com',
  githubRepoUrl: 'https://github.com/Zhoushiqiao28/genvault',
  githubReleasesUrl: 'https://github.com/Zhoushiqiao28/genvault/releases/latest',
  /** Optional: Fill once approved on Microsoft Store for zero-SmartScreen MSIX download */
  microsoftStoreUrl: '',

  /** Pro Lifetime Pricing ($9 one-time / ~¥1,350 depending on FX & tax) */
  proPriceUsd: 9,
  proPriceJpy: 1350,

  /**
   * Polar.sh Merchant of Record & Device-Limited License Key API (Public IDs — safe in client)
   * Leave empty while running in Free Launch / Waitlist mode; fill both to enable live checkout & activation.
   */
  polarOrganizationId: '2e40a95b-034b-4030-886a-1be122076bf8',
  polarBenefitId: '04c66d8e-5789-48ba-b138-7f532eeb9686',
  polarCheckoutUrl: 'https://buy.polar.sh/polar_cl_DnVMAWz8ROfLPAbjn1X9dbu3NHB9JJoQ8PLLt3KbyOs',

  /** Web Sandbox generous per-batch limit (unlimited sessions, up to 10 files per drop) */
  webMaxFilesPerBatch: 10,

  /** Optional Google AdSense settings for genvault.itatail.com (hidden cleanly when empty) */
  adsenseClientId: '', // e.g. 'ca-pub-xxxxxxxxxxxxxxxx'
  adsenseSlotBelowSandbox: '',
  adsenseSlotBelowGuide: '',

  /** Offline resilience & periodic revocation checks */
  offlineGraceDays: 14,
  revalidateIntervalHours: 24,
} as const;
