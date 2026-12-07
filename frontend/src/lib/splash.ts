// Écrans de démarrage de l'appli installée sur iPhone (« Sur l'écran d'accueil »).
// iOS n'utilise pas la couleur de fond du manifeste : sans image de démarrage, il affiche une page blanche tant
// que la première page n'est pas arrivée. Il faut une image par taille d'écran, choisie par une requête média.
// w × h : taille de l'écran en points CSS, dpr : densité de pixels.
export const SPLASH_SCREENS = [
  { w: 440, h: 956, dpr: 3 }, // iPhone 16 Pro Max, 17 Pro Max
  { w: 430, h: 932, dpr: 3 }, // iPhone 14 Pro Max, 15 Plus, 15 Pro Max, 16 Plus
  { w: 428, h: 926, dpr: 3 }, // iPhone 12 Pro Max, 13 Pro Max, 14 Plus
  { w: 420, h: 912, dpr: 3 }, // iPhone Air
  { w: 414, h: 896, dpr: 3 }, // iPhone XS Max, 11 Pro Max
  { w: 414, h: 896, dpr: 2 }, // iPhone XR, 11
  { w: 414, h: 736, dpr: 3 }, // iPhone 6s Plus, 7 Plus, 8 Plus
  { w: 402, h: 874, dpr: 3 }, // iPhone 16 Pro, 17, 17 Pro
  { w: 393, h: 852, dpr: 3 }, // iPhone 14 Pro, 15, 15 Pro, 16
  { w: 390, h: 844, dpr: 3 }, // iPhone 12, 13, 14, 16e
  { w: 375, h: 812, dpr: 3 }, // iPhone X, XS, 11 Pro, 12 mini, 13 mini
  { w: 375, h: 667, dpr: 2 }, // iPhone SE (2e et 3e), 6s, 7, 8
  { w: 320, h: 568, dpr: 2 }, // iPhone SE (1re)
];

export const splashName = (s: { w: number; h: number; dpr: number }) => `${s.w * s.dpr}x${s.h * s.dpr}`;

export const splashLinks = () =>
  SPLASH_SCREENS.map((s) => ({
    url: `/pwa-splash/${splashName(s)}`,
    media: `(device-width: ${s.w}px) and (device-height: ${s.h}px) and (-webkit-device-pixel-ratio: ${s.dpr}) and (orientation: portrait)`,
  }));
