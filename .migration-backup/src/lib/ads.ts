declare global {
  interface Window {
    Adsgram?: {
      init: (config: { blockId: string }) => AdController;
    };
  }
}

interface AdController {
  show: () => Promise<ShowPromiseResult>;
}

interface ShowPromiseResult {
  done: boolean;
  description: string;
  state: 'load' | 'render' | 'playing' | 'destroy';
  error: boolean;
}

export type AdProvider = 'adsgram' | 'monetag';

let adsgramController: AdController | null = null;
let adsgramBlockId = '';
let monetagZoneId = '';

export function configureAds(settings: {
  adsgram_enabled: boolean;
  adsgram_block_id: string;
  monetag_enabled: boolean;
  monetag_zone_id: string;
  monetag_sdk_url: string;
}) {
  adsgramBlockId = settings.adsgram_block_id || '';
  monetagZoneId = settings.monetag_zone_id || '';

  if (settings.adsgram_enabled && adsgramBlockId && typeof window !== 'undefined' && window.Adsgram) {
    adsgramController = window.Adsgram.init({ blockId: adsgramBlockId });
  }
}

export function isAdsgramReady(): boolean {
  return adsgramController !== null;
}

export function isMonetagReady(): boolean {
  if (!monetagZoneId || typeof window === 'undefined') return false;
  const fnName = `show_${monetagZoneId}`;
  return typeof (window as unknown as Record<string, unknown>)[fnName] === 'function';
}

export async function showAdsgramAd(): Promise<boolean> {
  if (!adsgramController) {
    if (adsgramBlockId && typeof window !== 'undefined' && window.Adsgram) {
      adsgramController = window.Adsgram.init({ blockId: adsgramBlockId });
    } else {
      return false;
    }
  }

  try {
    const result = await adsgramController.show();
    return result.done && !result.error;
  } catch {
    return false;
  }
}

export async function showMonetagAd(ymid?: string): Promise<boolean> {
  if (!monetagZoneId || typeof window === 'undefined') return false;

  const fnName = `show_${monetagZoneId}`;

  let waited = 0;
  while (typeof (window as unknown as Record<string, unknown>)[fnName] !== 'function' && waited < 8000) {
    await new Promise((r) => setTimeout(r, 200));
    waited += 200;
  }

  const showFn = (window as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)[fnName];
  if (typeof showFn !== 'function') return false;

  try {
    await showFn(ymid ? { type: 'end', ymid } : undefined);
    return true;
  } catch {
    return false;
  }
}
