import type { GenVaultApi } from '../../electron/preload.js';

declare global {
  interface Window {
    genvault?: GenVaultApi;
  }
}

export {};
