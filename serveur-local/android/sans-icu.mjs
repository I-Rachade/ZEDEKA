// Node.js pour Android (nodejs-mobile) est compilé sans ICU : pas d'objet Intl, pas de classes Unicode \p{…} dans les
// expressions régulières (erreur de syntaxe au chargement), et normalize("NFD") ne décompose pas les accents.
// Ce module adapte le programme du serveur à la construction (construire-android.mjs) :
//   - TextDecoder « fatal » (Next.js) remplacé, voir sans-icu.cjs ;
//   - remplace chaque \p{…} des fichiers JavaScript du serveur par des plages de caractères équivalentes
//     (latin, accents, scripts courants, emoji) ;
//   - écrit app/sans-icu.cjs, chargé avant box.mjs (ServeurLocalService), qui rend à normalize() la décomposition
//     des lettres accentuées (table tirée du Node.js complet qui construit le paquet).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const LETTRES =
  "A-Za-z\\u00AA\\u00B5\\u00BA\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02C1\\u02C6-\\u02D1\\u0370-\\u0373\\u0376-\\u03FF\\u0400-\\u0481\\u048A-\\u052F" +
  "\\u0531-\\u0587\\u05D0-\\u05EA\\u0620-\\u064A\\u0671-\\u06D3\\u0904-\\u0939\\u0980-\\u09FF\\u0B80-\\u0D7F\\u0E01-\\u0E30\\u1100-\\u11FF" +
  "\\u1E00-\\u1FBC\\u3040-\\u30FF\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uAC00-\\uD7AF\\uF900-\\uFAFF";
const MARQUES = "\\u0300-\\u036F\\u0483-\\u0489\\u0591-\\u05BD\\u064B-\\u065F\\u093A-\\u094F\\u1AB0-\\u1AFF\\u1DC0-\\u1DFF\\u20D0-\\u20FF\\uFE20-\\uFE2F";
const CHIFFRES = "0-9\\u00B2\\u00B3\\u00B9\\u00BC-\\u00BE\\u0660-\\u0669\\u06F0-\\u06F9\\u0966-\\u096F";
const PICTO =
  "\\u00A9\\u00AE\\u203C\\u2049\\u2122\\u2139\\u2194-\\u2199\\u21A9\\u21AA\\u231A-\\u23FF\\u24C2\\u25AA-\\u27BF\\u2934\\u2935\\u2B05-\\u2B55" +
  "\\u3030\\u303D\\u3297\\u3299\\u{1F000}-\\u{1FAFF}";
const RI = "\\u{1F1E6}-\\u{1F1FF}";
const CLASSES = {
  L: LETTRES, Alpha: LETTRES, ID_Start: LETTRES, Letter: LETTRES,
  Lu: "A-Z\\u00C0-\\u00D6\\u00D8-\\u00DE\\u0391-\\u03A9\\u0410-\\u042F",
  Ll: "a-z\\u00B5\\u00DF-\\u00F6\\u00F8-\\u00FF\\u03B1-\\u03C9\\u0430-\\u044F",
  ID_Continue: `${LETTRES}0-9_${MARQUES}\\u200C\\u200D`,
  M: MARQUES, Mn: MARQUES, Mark: MARQUES,
  N: CHIFFRES, Nd: "0-9\\u0660-\\u0669\\u06F0-\\u06F9\\u0966-\\u096F",
  Emoji: `#*0-9${PICTO}`, Extended_Pictographic: PICTO, Emoji_Presentation: PICTO,
  Emoji_Component: `#*0-9\\u200D\\u20E3\\uFE0F${RI}\\u{1F3FB}-\\u{1F3FF}\\u{E0020}-\\u{E007F}`,
  Emoji_Modifier: "\\u{1F3FB}-\\u{1F3FF}", EMod: "\\u{1F3FB}-\\u{1F3FF}",
  Regional_Indicator: RI, RI, RGI_Emoji: PICTO,
  Zs: " \\u00A0\\u1680\\u2000-\\u200A\\u202F\\u205F\\u3000",
  Default_Ignorable_Code_Point:
    "\\u00AD\\u034F\\u061C\\u115F\\u1160\\u17B4\\u17B5\\u180B-\\u180F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u206F\\u3164\\uFE00-\\uFE0F\\uFEFF\\uFFA0\\uFFF0-\\uFFF8",
  Diacritic: "\\^`\\u00A8\\u00AF\\u00B4\\u00B7\\u00B8\\u02B0-\\u034E\\u0350-\\u0357\\u035D-\\u0362",
  Math: "+<=>|~\\u00AC\\u00B1\\u00D7\\u00F7\\u2190-\\u21FF\\u2200-\\u22FF",
  Symbol: "$+<=>|~\\u00A2-\\u00A9\\u00AC\\u00AE-\\u00B1\\u00B4\\u00D7\\u00F7\\u2010-\\u2027\\u20A0-\\u20CF\\u2100-\\u23FF\\u25A0-\\u27BF",
  "scx=Han": "\\u2E80-\\u2FDF\\u3005\\u3007\\u3021-\\u3029\\u3400-\\u4DBF\\u4E00-\\u9FFF\\uF900-\\uFAFF\\u{20000}-\\u{2FA1F}",
  "scx=Hira": "\\u3040-\\u309F", "scx=Kana": "\\u30A0-\\u30FF\\u31F0-\\u31FF\\uFF66-\\uFF9F",
  "scx=Hangul": "\\u1100-\\u11FF\\u3130-\\u318F\\uAC00-\\uD7AF", "scx=Arabic": "\\u0600-\\u06FF\\u0750-\\u077F",
  "scx=Hebrew": "\\u0590-\\u05FF", "scx=Devanagari": "\\u0900-\\u097F", "scx=Bengali": "\\u0980-\\u09FF",
  "scx=Tamil": "\\u0B80-\\u0BFF", "scx=Telugu": "\\u0C00-\\u0C7F", "scx=Kannada": "\\u0C80-\\u0CFF",
  "scx=Malayalam": "\\u0D00-\\u0D7F", "scx=Thai": "\\u0E00-\\u0E7F",
};

// Le \p{…} est-il dans une classe [ … ] ? On remonte le texte jusqu'au début de l'expression : « [ » ouvert ou non.
// bs = 1 dans une expression écrite /…/, 2 dans une chaîne passée à new RegExp("…").
function dansClasse(text, at, bs) {
  for (let i = at - 1, n = 0; i >= 0 && n < 2000; i--, n++) {
    const c = text[i];
    let k = 0;
    while (i - 1 - k >= 0 && text[i - 1 - k] === "\\") k++;
    const echappe = Math.floor(k / bs) % 2 === 1;
    if (c === "\n") return false;
    if (echappe) { i -= k; continue; }
    if (c === "]") return false;
    if (c === "[") return true;
    if (bs === 1 && c === "/") return false;
    if (bs === 2 && (c === '"' || c === "'" || c === "`")) return false;
    i -= k;
  }
  return false;
}

export function remplacerClassesUnicode(text, fichier) {
  return text.replace(/(\\{1,2})([pP])\{([A-Za-z_=]+)\}/g, (m, slashes, p, nom, at) => {
    const bs = slashes.length;
    const plages = CLASSES[nom];
    if (!plages) throw new Error(`${fichier} : classe Unicode inconnue ${m}`);
    const texte = bs === 2 ? plages.replaceAll("\\", "\\\\") : plages;
    const dedans = dansClasse(text, at, bs);
    if (p === "P") {
      if (dedans) throw new Error(`${fichier} : ${m} dans une classe, non pris en charge`);
      return `[^${texte}]`;
    }
    return dedans ? texte : `[${texte}]`;
  });
}

export function adapterDossier(dir, exclus = []) {
  let changes = 0;
  const walk = (d) => {
    for (const entry of readdirSync(d, { withFileTypes: true })) {
      const name = entry.name;
      const p = join(d, name);
      if (exclus.some((e) => p.startsWith(e))) continue;
      if (entry.isDirectory()) walk(p);
      else if (entry.isFile() && /\.(c|m)?js$/.test(name)) {
        const text = readFileSync(p, "utf8");
        if (!/\\[pP]\{/.test(text)) continue;
        const out = remplacerClassesUnicode(text, p);
        if (out !== text) { writeFileSync(p, out); changes++; }
      }
    }
  };
  walk(dir);
  return changes;
}

// Table de décomposition (NFD) des lettres accentuées, tirée du Node.js complet qui construit le paquet.
export function ecrirePolyfill(fichier) {
  const table = {};
  const plages = [[0xc0, 0x24f], [0x1e00, 0x1eff], [0x370, 0x3ff], [0x400, 0x4ff]];
  for (const [a, b] of plages) for (let c = a; c <= b; c++) {
    const s = String.fromCharCode(c);
    const d = s.normalize("NFD");
    if (d !== s) table[s] = d;
  }
  writeFileSync(
    fichier,
    `// Écrit par serveur-local/android/sans-icu.mjs. Node.js pour Android n'a pas ICU : normalize("NFD"/"NFKD") ne
// décompose pas les accents (« é » → « e » + accent). Rend ce comportement aux lettres accentuées courantes.
"use strict";
if ("\\u00e9".normalize("NFD") === "\\u00e9") {
  const NFD = ${JSON.stringify(table)};
  const NFC = {};
  for (const k of Object.keys(NFD)) if (!(NFD[k] in NFC)) NFC[NFD[k]] = k;
  const natif = String.prototype.normalize;
  const decompose = (s) => s.replace(/[\\u00C0-\\u024F\\u0370-\\u04FF\\u1E00-\\u1EFF]/g, (c) => NFD[c] || c);
  const recompose = (s) => s.replace(/[\\s\\S][\\u0300-\\u036F]+/g, (m) => NFC[m] || m);
  Object.defineProperty(String.prototype, "normalize", {
    configurable: true,
    writable: true,
    value: function normalize(form) {
      const s = String(this);
      const f = form === undefined ? "NFC" : String(form);
      if (f === "NFD" || f === "NFKD") return decompose(s);
      if (f === "NFC" || f === "NFKC") return recompose(decompose(s));
      return natif.call(s, form);
    },
  });
}

// TextDecoder("utf-8", { fatal: true }) refuse de se créer sans ICU (ERR_NO_ICU) ; Next.js s'en sert pour chaque
// page. Remplacé par un décodeur qui vérifie lui-même l'UTF-8 (buffer.isUtf8) quand le texte arrive en entier.
(function () {
  const Natif = globalThis.TextDecoder;
  try {
    new Natif("utf-8", { fatal: true });
    return;
  } catch {}
  const { isUtf8 } = require("buffer");
  class TextDecoder extends Natif {
    constructor(label, options) {
      super(label, { ...(options || {}), fatal: false });
      this._zedekaFatal = !!(options && options.fatal);
    }
    get fatal() { return this._zedekaFatal; }
    decode(input, options) {
      if (this._zedekaFatal && input != null && !(options && options.stream) && this.encoding === "utf-8" && typeof isUtf8 === "function") {
        const bytes = ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input);
        if (!isUtf8(bytes)) {
          const e = new TypeError("The encoded data was not valid for encoding utf-8");
          e.code = "ERR_ENCODING_INVALID_ENCODED_DATA";
          throw e;
        }
      }
      return super.decode(input, options);
    }
  }
  globalThis.TextDecoder = TextDecoder;
  require("util").TextDecoder = TextDecoder;
})();
`,
  );
  return Object.keys(table).length;
}
