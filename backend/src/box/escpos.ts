// Tickets pour imprimantes thermiques (ESC/POS, 58 ou 80 mm), envoyés sur le port 9100 de l'imprimante réseau.
// Texte sans accents (beaucoup d'imprimantes bon marché n'ont pas la page de codes française), une ligne par plat.

const ESC = 0x1b;
const GS = 0x1d;

export type TicketOrder = {
  code: string;
  createdAt: Date;
  fulfillment: string; // DELIVERY ou PICKUP
  tableNumber: number | null;
  kioskNumber: number | null;
  kioskDeviceName?: string | null; // borne qui a passé la commande (Borne 2 · Entrée)
  customerName: string;
  note: string | null;
  prepMinutes: number | null;
  items: { name: string; variantName: string | null; addons: unknown; quantity: number }[];
};

export type PrinterWidth = 32 | 48; // caractères par ligne : 58 mm ou 80 mm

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
    .replace(/[^\x20-\x7e\n]/g, "");
}

// Coupe un texte en lignes de `width` caractères au plus, sur les espaces.
export function wrap(text: string, width: number, indent = ""): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of ascii(text).split(/\s+/).filter(Boolean)) {
    const candidate = line ? `${line} ${word}` : word;
    if (candidate.length <= width - (out.length ? indent.length : 0)) line = candidate;
    else {
      if (line) out.push(line);
      line = word.slice(0, width - indent.length);
    }
  }
  if (line) out.push(line);
  return out.map((l, i) => (i ? indent + l : l));
}

const addonNames = (addons: unknown): string[] =>
  Array.isArray(addons) ? addons.map((a) => (a && typeof a === "object" && typeof (a as { name?: unknown }).name === "string" ? (a as { name: string }).name : "")).filter(Boolean) : [];

// Libellé du ticket : table, borne, à emporter ou livraison.
export function ticketTitle(o: Pick<TicketOrder, "fulfillment" | "tableNumber" | "kioskNumber">): string {
  if (o.tableNumber != null) return `TABLE ${o.tableNumber}`;
  if (o.kioskNumber != null) return `BORNE No ${o.kioskNumber}`;
  return o.fulfillment === "DELIVERY" ? "LIVRAISON" : "A EMPORTER";
}

// Ticket cuisine : gros titre, heure, plats en gras avec quantités, variantes et suppléments en dessous, note.
export function kitchenTicket(o: TicketOrder, width: PrinterWidth = 32): Uint8Array {
  const bytes: number[] = [];
  const text = (s: string) => bytes.push(...Buffer.from(ascii(s), "ascii"));
  const line = (s = "") => text(`${s}\n`);
  const cmd = (...b: number[]) => bytes.push(...b);

  cmd(ESC, 0x40); // initialisation
  cmd(ESC, 0x61, 1); // centré
  cmd(GS, 0x21, 0x11); // double hauteur et largeur
  line(ticketTitle(o));
  cmd(GS, 0x21, 0x00);
  if (o.kioskNumber != null && o.kioskDeviceName) line(ascii(o.kioskDeviceName).slice(0, width));
  line(`${o.code}  ${o.createdAt.toISOString().slice(11, 16)}`);
  if (o.prepMinutes) line(`Pret dans ${o.prepMinutes} min`);
  cmd(ESC, 0x61, 0); // à gauche
  line("-".repeat(width));
  for (const item of o.items) {
    cmd(ESC, 0x45, 1); // gras
    for (const l of wrap(`${item.quantity} x ${item.name}`, width, "    ")) line(l);
    cmd(ESC, 0x45, 0);
    if (item.variantName) for (const l of wrap(`- ${item.variantName}`, width, "      ")) line(`    ${l}`.slice(0, width));
    for (const a of addonNames(item.addons)) for (const l of wrap(`+ ${a}`, width - 4, "  ")) line(`    ${l}`);
  }
  line("-".repeat(width));
  if (o.note) {
    cmd(ESC, 0x45, 1);
    line("NOTE :");
    cmd(ESC, 0x45, 0);
    for (const l of wrap(o.note, width)) line(l);
  }
  line(ascii(o.customerName).slice(0, width));
  line();
  line();
  cmd(GS, 0x56, 0x42, 0x03); // avance et coupe
  return Uint8Array.from(bytes);
}
