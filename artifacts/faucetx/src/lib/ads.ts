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
  error?: boolean;
}

const ADSGRAM_SDK_URL = 'https://sad.adsgram.ai/js/sad.min.js';
const ADSGRAM_SDK_TIMEOUT_MS = 15_000;

export type AdProvider = 'adsgram' | 'monetag';
export type RewardedAdStatus = 'completed' | 'failed' | 'unavailable';

let adsgramController: AdController | null = null;
let adsgramControllerBlockId = '';
let adsgramSdkLoad: Promise<void> | null = null;
let adsgramBlockId = '';
let adsgramEnabled = false;
let monetagZoneId = '';
let monetagEnabled = false;
let monetagDailyTaskEnabled = false;
let monetagSdkUrl = '';

export function loadAdsgramSdk(timeoutMs = ADSGRAM_SDK_TIMEOUT_MS): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Adsgram is only available in a browser.'));
  }
  if (window.Adsgram && window.customElements.get('adsgram-task')) {
    return Promise.resolve();
  }
  if (adsgramSdkLoad) return adsgramSdkLoad;

  adsgramSdkLoad = new Promise<void>((resolve, reject) => {
    let script = document.getElementById('adsgram-sdk') as HTMLScriptElement | null;
    if (script?.dataset.loadError === 'true') {
      script.remove();
      script = null;
    }

    let settled = false;
    const cleanup = () => {
      window.clearTimeout(timeout);
      script?.removeEventListener('load', onLoad);
      script?.removeEventListener('error', onError);
    };
    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      if (script) {
        script.dataset.loadError = 'true';
        script.remove();
      }
      cleanup();
      reject(error);
    };
    const waitForSdkDefinition = () => {
      void window.customElements.whenDefined('adsgram-task').then(() => {
        if (window.Adsgram) succeed();
        else fail(new Error('Adsgram SDK loaded without its API.'));
      });
    };
    const onLoad = () => {
      if (script) script.dataset.loadComplete = 'true';
      waitForSdkDefinition();
    };
    const onError = () => fail(new Error('Adsgram SDK could not be loaded.'));
    const timeout = window.setTimeout(
      () => fail(new Error('Adsgram SDK took too long to load.')),
      timeoutMs,
    );

    if (!script) {
      script = document.createElement('script');
      script.id = 'adsgram-sdk';
      script.src = ADSGRAM_SDK_URL;
      script.async = true;
    }
    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });
    if (script.dataset.loadComplete === 'true') {
      waitForSdkDefinition();
    } else if (!script.isConnected) {
      document.head.appendChild(script);
    }
  }).catch((error: unknown) => {
    adsgramSdkLoad = null;
    throw error;
  });

  return adsgramSdkLoad;
}

function ensureAdsgramSdk() {
  if (!adsgramEnabled || !adsgramBlockId || typeof window === 'undefined') return;
  void loadAdsgramSdk().then(initializeAdsgramController).catch((error: unknown) => {
    debug(error instanceof Error ? error.message : 'Adsgram SDK failed to load');
  });
}

function initializeAdsgramController() {
  if (!adsgramEnabled || !adsgramBlockId || !window.Adsgram) return;
  if (adsgramController && adsgramControllerBlockId === adsgramBlockId) return;
  try {
    adsgramController = window.Adsgram.init({ blockId: adsgramBlockId });
    adsgramControllerBlockId = adsgramBlockId;
  } catch (error) {
    adsgramController = null;
    adsgramControllerBlockId = '';
    debug(`Adsgram initialization failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function debug(message: string) {
  if (import.meta.env.DEV) console.debug(`[Ads] ${message}`);
}

export function configureAds(settings: {
  adsgram_enabled?: boolean | null;
  adsgram_block_id?: string | null;
  monetag_enabled?: boolean | null;
  daily_monetag_task_enabled?: boolean | null;
  monetag_zone_id?: string | null;
  monetag_sdk_url?: string | null;
}) {
  const nextAdsgramEnabled = settings.adsgram_enabled === undefined
    ? adsgramEnabled
    : settings.adsgram_enabled === true;
  const nextAdsgramBlockId = settings.adsgram_block_id === undefined
    ? adsgramBlockId
    : settings.adsgram_block_id || '';
  if (nextAdsgramEnabled !== adsgramEnabled || nextAdsgramBlockId !== adsgramBlockId) {
    adsgramController = null;
    adsgramControllerBlockId = '';
  }
  adsgramEnabled = nextAdsgramEnabled;
  adsgramBlockId = nextAdsgramBlockId;
  monetagEnabled = settings.monetag_enabled === undefined ? monetagEnabled : settings.monetag_enabled === true;
  monetagDailyTaskEnabled = settings.daily_monetag_task_enabled === undefined
    ? monetagDailyTaskEnabled
    : settings.daily_monetag_task_enabled === true;
  monetagZoneId = settings.monetag_zone_id === undefined ? monetagZoneId : settings.monetag_zone_id || '';
  monetagSdkUrl = settings.monetag_sdk_url === undefined
    ? monetagSdkUrl
    : settings.monetag_sdk_url?.trim() || '';

  if (typeof window !== 'undefined') {
    if (adsgramEnabled && adsgramBlockId) {
      ensureAdsgramSdk();
    }
  }

  // Inject Monetag SDK with the required data-zone and data-sdk attributes.
  // If the zone ID changed, remove the old script so a fresh one is injected.
  if (
    typeof window !== 'undefined' &&
    (monetagEnabled || monetagDailyTaskEnabled) &&
    monetagZoneId &&
    monetagSdkUrl
  ) {
    const sdkId = 'monetag-sdk';
    const existing = document.getElementById(sdkId);
    const currentZone = existing?.getAttribute('data-zone');
    const currentSrc = existing?.getAttribute('src');
    const sdkSrc = monetagSdkUrl.startsWith('//')
      ? `https:${monetagSdkUrl}`
      : monetagSdkUrl;

    if (existing && (
      currentZone !== monetagZoneId
      || currentSrc !== sdkSrc
      || (existing as HTMLScriptElement).dataset.loadError === 'true'
    )) {
      existing.remove();
    }

    if (!document.getElementById(sdkId)) {
      const script = document.createElement('script');
      script.id = sdkId;
      script.src = sdkSrc;
      script.setAttribute('data-zone', monetagZoneId);
      script.setAttribute('data-sdk', `show_${monetagZoneId}`);
      script.async = true;
      script.addEventListener('error', () => {
        script.dataset.loadError = 'true';
        debug('Monetag SDK failed to load');
      }, { once: true });
      document.head.appendChild(script);
    }
  } else if (typeof document !== 'undefined') {
    document.getElementById('monetag-sdk')?.remove();
  }
}

export function isAdsgramReady(): boolean {
  return adsgramEnabled && adsgramController !== null;
}

export async function waitForAdsgramReady(timeoutMs = 10000): Promise<boolean> {
  if (!adsgramEnabled || !adsgramBlockId || typeof window === 'undefined') return false;
  try {
    await loadAdsgramSdk(timeoutMs);
    if (!adsgramController) initializeAdsgramController();
    return adsgramController !== null;
  } catch (error) {
    debug(error instanceof Error ? error.message : 'Adsgram SDK failed to load');
    return false;
  }
}

export function isMonetagReady(): boolean {
  if (!monetagEnabled || !monetagZoneId || typeof window === 'undefined') return false;
  const fnName = `show_${monetagZoneId}`;
  return typeof (window as unknown as Record<string, unknown>)[fnName] === 'function';
}

function isMonetagDailyTaskReady(): boolean {
  if (!monetagDailyTaskEnabled || !monetagZoneId || typeof window === 'undefined') return false;
  const fnName = `show_${monetagZoneId}`;
  return typeof (window as unknown as Record<string, unknown>)[fnName] === 'function';
}

export async function waitForMonetagReady(timeoutMs = 15000): Promise<boolean> {
  if (!monetagEnabled || !monetagZoneId || !monetagSdkUrl || typeof window === 'undefined') return false;
  const fnName = `show_${monetagZoneId}`;
  let waited = 0;
  while (waited < timeoutMs) {
    if (typeof (window as unknown as Record<string, unknown>)[fnName] === 'function') return true;
    const script = document.getElementById('monetag-sdk');
    if (!script || script.dataset.loadError === 'true') return false;
    await new Promise((resolve) => setTimeout(resolve, 200));
    waited += 200;
  }
  return isMonetagReady();
}

export async function showAdsgramAd(): Promise<boolean> {
  if (!adsgramEnabled) {
    debug('Adsgram disabled -> skipping');
    return false;
  }

  if (!await waitForAdsgramReady(15_000) || !adsgramController) {
    debug('Adsgram SDK or controller was unavailable after waiting');
    return false;
  }

  try {
    const result = await adsgramController.show();
    const completed = result.done === true && result.error !== true;
    if (!completed) debug(`Adsgram ad did not complete (state: ${result.state})`);
    return completed;
  } catch {
    debug('Adsgram ad request failed');
    return false;
  }
}

export async function showMonetagAd(ymid?: string): Promise<boolean> {
  if (!monetagEnabled || !monetagZoneId || typeof window === 'undefined') return false;

  const fnName = `show_${monetagZoneId}`;

  let waited = 0;
  while (typeof (window as unknown as Record<string, unknown>)[fnName] !== 'function' && waited < 8000) {
    await new Promise((r) => setTimeout(r, 200));
    waited += 200;
  }

  const showFn = (window as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>)[fnName];
  if (typeof showFn !== 'function') return false;

  try {
    const result = await showFn(ymid ? { type: 'end', ymid } : undefined);
    return result !== false;
  } catch {
    return false;
  }
}

export async function showMonetagRewardedInterstitial(ymid: string): Promise<{
  status: RewardedAdStatus;
  eventId?: string;
}> {
  if (!await waitForMonetagReady()) {
    return { status: 'unavailable' };
  }

  const fnName = `show_${monetagZoneId}`;
  const showFn = (window as unknown as Record<string, (options: { ymid: string; requestVar: string }) => Promise<unknown>>)[fnName];
  if (typeof showFn !== 'function') return { status: 'unavailable' };

  try {
    const result = await showFn({ ymid, requestVar: 'mining_boost' });
    if (!result || typeof result !== 'object') {
      return { status: 'failed' };
    }
    const event = result as Record<string, unknown>;
    if (
      (typeof event.ymid === 'string' && event.ymid !== ymid)
      || (event.reward_event_type !== undefined && event.reward_event_type !== 'valued')
    ) {
      return { status: 'failed' };
    }

    // Mining Boost uses Monetag's rewarded-interstitial completion callback.
    return { status: 'completed', eventId: ymid };
  } catch {
    return { status: 'failed' };
  }
}

export function showMonetagDailyTaskPopup(ymid: string): Promise<unknown> {
  if (!isMonetagDailyTaskReady()) {
    throw new Error('Monetag Rewarded Popup is not ready.');
  }

  const fnName = `show_${monetagZoneId}`;
  const showFn = (window as unknown as Record<
    string,
    (options: { type: 'pop'; ymid: string; requestVar: string }) => Promise<unknown>
  >)[fnName];
  if (typeof showFn !== 'function') {
    throw new Error('Monetag Rewarded Popup is unavailable.');
  }

  return Promise.resolve(
    showFn({ type: 'pop', ymid, requestVar: 'visit_sponsored_task' }),
  );
}

export function createAdEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
