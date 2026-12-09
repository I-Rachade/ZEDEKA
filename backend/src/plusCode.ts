// Plus codes de Google (Open Location Code), par ex. « 4635+X2, Lomé » ou « 6FV34635+X2 » : Google les met dans
// l'adresse des lieux sans rue, très courants à Lomé. On les lit sans rien appeler.
// Algorithme public : https://github.com/google/open-location-code (spécification).

import type { LatLng } from "./mapsLink.js";

const ALPHABET = "23456789CFGHJMPQRVWX";
// Centre de Lomé : sert à compléter les codes courts (« 4635+X2 » = 4 premiers caractères omis).
const LOME = { latitude: 6.1375, longitude: 1.2123 };
const PAIR_RES = [20, 1, 0.05, 0.0025, 0.000125];

const CODE = /(?:^|[^0-9A-Z])([23456789CFGHJMPQRVWX]{2,8}0*\+[23456789CFGHJMPQRVWX]{0,7})(?![0-9A-Z])/i;

// Premier plus code trouvé dans un texte (adresse, nom du lieu, lien décodé).
export function findPlusCode(text: string): string | null {
  const m = text.slice(0, 500).toUpperCase().match(CODE);
  if (!m) return null;
  const code = m[1];
  const sep = code.indexOf("+");
  // Code complet : 8 caractères avant « + » ; code court : 4 ou 6 caractères (nombre pair), suivi d'au moins 2.
  if (sep === 8 || ((sep === 4 || sep === 6) && code.length - sep - 1 >= 2)) return code;
  return null;
}

function decodeFull(code: string): LatLng & { latRes: number; lngRes: number } {
  // Au plus 15 caractères utiles (8 + 7) ; le « 0 » de remplissage termine le code.
  let digits = code.replace("+", "").slice(0, 15);
  const pad = digits.indexOf("0");
  if (pad >= 0) digits = digits.slice(0, pad);
  let lat = -90;
  let lng = -180;
  let latRes = 20;
  let lngRes = 20;
  for (let i = 0; i < Math.min(digits.length, 10); i += 2) {
    latRes = PAIR_RES[i / 2];
    lngRes = PAIR_RES[i / 2];
    lat += ALPHABET.indexOf(digits[i]) * latRes;
    if (i + 1 < digits.length) lng += ALPHABET.indexOf(digits[i + 1]) * lngRes;
  }
  const end = Math.min(digits.length, 15);
  for (let i = 10; i < end; i++) {
    latRes /= 5;
    lngRes /= 4;
    const v = ALPHABET.indexOf(digits[i]);
    lat += Math.floor(v / 4) * latRes;
    lng += (v % 4) * lngRes;
  }
  return { latitude: lat + latRes / 2, longitude: lng + lngRes / 2, latRes, lngRes };
}

// Premiers caractères du code d'un point (pour compléter un code court).
function prefixOf(p: LatLng, length: number): string {
  let lat = p.latitude + 90;
  let lng = p.longitude + 180;
  let out = "";
  for (let i = 0; i < length / 2; i++) {
    const res = PAIR_RES[i];
    const a = Math.floor(lat / res);
    const b = Math.floor(lng / res);
    out += ALPHABET[a] + ALPHABET[b];
    lat -= a * res;
    lng -= b * res;
  }
  return out;
}

export function decodePlusCode(input: string, reference: LatLng = LOME): LatLng | null {
  const code = findPlusCode(input);
  if (!code) return null;
  const sep = code.indexOf("+");
  let full = code;
  let point: LatLng;
  if (sep < 8) {
    const missing = 8 - sep;
    full = prefixOf(reference, missing) + code;
    const area = decodeFull(full);
    // Le code court désigne la case la plus proche du point de référence.
    const res = Math.pow(20, 2 - missing / 2);
    let { latitude, longitude } = area;
    if (reference.latitude + res / 2 < latitude && latitude - res >= -90) latitude -= res;
    else if (reference.latitude - res / 2 > latitude && latitude + res <= 90) latitude += res;
    if (reference.longitude + res / 2 < longitude) longitude -= res;
    else if (reference.longitude - res / 2 > longitude) longitude += res;
    point = { latitude, longitude };
  } else {
    const area = decodeFull(full);
    point = { latitude: area.latitude, longitude: area.longitude };
  }
  const round = (n: number) => Math.round(n * 1e7) / 1e7;
  return { latitude: round(point.latitude), longitude: round(point.longitude) };
}
