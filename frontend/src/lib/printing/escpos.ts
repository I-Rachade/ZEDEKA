// Tickets pour imprimantes thermiques ESC/POS (58 mm : 32 caractères, 80 mm : 48 caractères).
// Texte sans accents : beaucoup d'imprimantes bon marché n'ont pas la page de codes française. Même règle que le
// ticket cuisine du serveur local (backend/src/box/escpos.ts).

const ESC = 0x1b;
const GS = 0x1d;

export type PaperWidth = 32 | 48;

// Enlève les accents et tout ce qui n'est pas imprimable en ASCII.
export function ascii(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’‘]/g, "'")
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/«\s*/g, '"')
    .replace(/\s*»/g, '"')
    .replace(/[“”]/g, '"')
    .replace(/[−–—]/g, "-")
    .replace(/×/g, "x")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7e\n]/g, "");
}

// Coupe un texte en lignes de `width` caractères au plus, sur les espaces (les mots trop longs sont coupés).
export function wrap(text: string, width: number, indent = ""): string[] {
  const out: string[] = [];
  let line = "";
  const room = () => width - (out.length ? indent.length : 0);
  for (let word of ascii(text).split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length <= room()) {
      line = candidate;
      continue;
    }
    if (line) out.push(line);
    while (word.length > room()) {
      out.push(word.slice(0, room()));
      word = word.slice(room());
    }
    line = word;
  }
  if (line) out.push(line);
  return out.map((l, i) => (i ? indent + l : l));
}

// Texte à gauche, montant à droite, sur une ou plusieurs lignes.
export function columns(left: string, right: string, width: number): string[] {
  const r = ascii(right);
  const lines = wrap(left, Math.max(8, width - r.length - 1), "  ");
  if (!lines.length) lines.push("");
  const last = lines[lines.length - 1];
  lines[lines.length - 1] = last + " ".repeat(Math.max(1, width - last.length - r.length)) + r;
  return lines;
}

// Montant sans espace insécable : « 12 500 F ».
export const money = (n: number) => `${Math.round(n).toLocaleString("fr-FR").replace(/[\u00a0\u202f]/g, " ")} F`;

// Construit un ticket, commande par commande.
export class Receipt {
  private bytes: number[] = [];
  readonly width: PaperWidth;
  constructor(width: PaperWidth) {
    this.width = width;
    this.cmd(ESC, 0x40); // initialisation
  }
  private cmd(...b: number[]) {
    this.bytes.push(...b);
    return this;
  }
  private raw(s: string) {
    for (const ch of ascii(s)) this.bytes.push(ch.charCodeAt(0));
    return this;
  }
  center() {
    return this.cmd(ESC, 0x61, 1);
  }
  left() {
    return this.cmd(ESC, 0x61, 0);
  }
  bold(on: boolean) {
    return this.cmd(ESC, 0x45, on ? 1 : 0);
  }
  // Double hauteur et largeur (titres, numéros d'appel) : la moitié des caractères par ligne.
  big(on: boolean) {
    return this.cmd(GS, 0x21, on ? 0x11 : 0x00);
  }
  line(s = "") {
    return this.raw(`${s}\n`);
  }
  text(s: string, indent = "") {
    for (const l of wrap(s, this.width, indent)) this.line(l);
    return this;
  }
  // Texte décalé de `n` espaces (variantes, suppléments sous un plat).
  sub(s: string, n = 4) {
    for (const l of wrap(s, this.width - n, "  ")) this.line(" ".repeat(n) + l);
    return this;
  }
  bigText(s: string) {
    this.big(true);
    for (const l of wrap(s, this.width / 2)) this.line(l);
    return this.big(false);
  }
  row(left: string, right: string) {
    for (const l of columns(left, right, this.width)) this.line(l);
    return this;
  }
  sep(ch = "-") {
    return this.line(ch.repeat(this.width));
  }
  feed(n = 1) {
    for (let i = 0; i < n; i++) this.line();
    return this;
  }
  // Avance le papier et coupe (les imprimantes sans massicot ignorent la coupe).
  cut() {
    this.feed(2);
    return this.cmd(GS, 0x56, 0x42, 0x03);
  }
  // Ouvre le tiroir-caisse branché sur l'imprimante (prise RJ11 « DK »).
  drawer() {
    return this.cmd(ESC, 0x70, 0, 25, 250);
  }
  build(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Aperçu à l'écran : relit les octets d'un ticket (seules les commandes de Receipt) et rend ses lignes.
export type PreviewLine = { text: string; center: boolean; bold: boolean; big: boolean } | { cut: true };
export function previewLines(bytes: Uint8Array): PreviewLine[] {
  const out: PreviewLine[] = [];
  let center = false;
  let bold = false;
  let big = false;
  let text = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === ESC) {
      const c = bytes[i + 1];
      if (c === 0x40) {
        center = bold = big = false;
        i += 1;
      } else if (c === 0x61) {
        center = bytes[i + 2] === 1;
        i += 2;
      } else if (c === 0x45) {
        bold = bytes[i + 2] === 1;
        i += 2;
      } else i += c === 0x70 ? 4 : 1;
    } else if (b === GS) {
      const c = bytes[i + 1];
      if (c === 0x21) {
        big = bytes[i + 2] !== 0;
        i += 2;
      } else if (c === 0x56) {
        out.push({ cut: true });
        i += 3;
      } else i += 1;
    } else if (b === 0x0a) {
      out.push({ text, center, bold, big });
      text = "";
    } else text += String.fromCharCode(b);
  }
  if (text) out.push({ text, center, bold, big });
  return out;
}
