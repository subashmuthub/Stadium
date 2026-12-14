/**
 * Device detection and quality preset configuration.
 * Supports URL overrides: ?mobile, ?desktop, ?hq
 */
export function detectDeviceAndPreset() {
  const params = new URLSearchParams(window.location.search);
  const forceMobile = params.has('mobile');
  const forceDesktop = params.has('desktop');
  const forceHq = params.has('hq');

  const ua = navigator.userAgent || '';
  const isIPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || isIPadOS;
  const isAndroid = /Android/i.test(ua);
  const hasCoarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const smallViewport = Math.min(window.innerWidth, window.innerHeight) <= 820;

  let isPhone = forceMobile || (!forceDesktop && (isIOS || isAndroid || (hasCoarsePointer && smallViewport)));
  if (forceDesktop) isPhone = false;

  // Never mark iPhones as low-end (iOS hides navigator.deviceMemory).
  // Only mark weak Android phones (<= 3 GB RAM or <= 4 CPU cores) as low-end.
  const mem = navigator.deviceMemory;
  const cores = navigator.hardwareConcurrency;
  const isLowEndAndroid =
    isPhone &&
    !isIOS &&
    isAndroid &&
    ((typeof mem === 'number' && mem <= 3) || (typeof cores === 'number' && cores <= 4));

  const dpr = window.devicePixelRatio || 1;

  if (forceHq && !isPhone) {
    return {
      mode: 'hq',
      isPhone: false,
      isLowEnd: false,
      isIOS,
      hoverEnabled: true,
      glassBlur: true,
      pixelRatio: Math.min(Math.max(dpr, 2.0), 2.5),
      minPixelRatio: 1.25,
      antialias: true,
      shadowMapSize: 4096,
      softShadows: true,
      skyUrl: 'assets/sky/sky_2k.hdr',
      skyLabel: '2K',
      maxLiveScreens: 14,
      screenSwapIdleMs: 1000,
      ambientOcclusion: true,
      clearcoatSeats: true,
      treeCount: 2800,
    };
  }

  if (isPhone) {
    if (isLowEndAndroid) {
      return {
        mode: 'phone-low',
        isPhone: true,
        isLowEnd: true,
        isIOS: false,
        hoverEnabled: false,
        glassBlur: false,
        pixelRatio: Math.min(Math.max(dpr, 1.5), 2.0),
        minPixelRatio: 1.5,
        antialias: true,
        shadowMapSize: 2048,
        softShadows: false,
        skyUrl: 'assets/sky/sky_1k.hdr',
        skyLabel: '1K',
        maxLiveScreens: 2,
        screenSwapIdleMs: 2000,
        ambientOcclusion: false,
        clearcoatSeats: false,
        treeCount: 1600,
      };
    }

    return {
      mode: 'phone',
      isPhone: true,
      isLowEnd: false,
      isIOS,
      hoverEnabled: false,
      glassBlur: false,
      pixelRatio: 2.0,
      minPixelRatio: 1.5,
      antialias: true,
      shadowMapSize: 2048,
      softShadows: false,
      skyUrl: 'assets/sky/sky_2k.hdr',
      skyLabel: '2K',
      maxLiveScreens: 3,
      screenSwapIdleMs: 2000,
      ambientOcclusion: false,
      clearcoatSeats: false,
      treeCount: 2200,
    };
  }

  return {
    mode: 'laptop',
    isPhone: false,
    isLowEnd: false,
    isIOS: false,
    hoverEnabled: true,
    glassBlur: true,
    pixelRatio: Math.min(Math.max(dpr, 1.5), 2.0),
    minPixelRatio: 1.0,
    antialias: true,
    shadowMapSize: 2048,
    softShadows: true,
    skyUrl: 'assets/sky/sky_2k.hdr',
    skyLabel: '2K',
    maxLiveScreens: 6,
    screenSwapIdleMs: 1000,
    ambientOcclusion: false,
    clearcoatSeats: false,
    treeCount: 2600,
  };
}

