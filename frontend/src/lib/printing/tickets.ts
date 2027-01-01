import { money, Receipt, type PaperWidth } from "./escpos";

// Les tickets imprimés par les applis Restaurant, Marchand et Borne. Heures en heure de Lomé (UTC).

type Item = { name: string; variantName?: string | null; addons?: { name: string; price?: number }[] | null; quantity: number; unitPrice?: number };

export type TicketOrder = {
  code: string;
  createdAt: string | Date;
  fulfillment: string;
  tableNumber?: number | null;
  kioskNumber?: number | null;
  kioskDeviceName?: string | null; // borne qui a pris la commande (Borne 2 · Entrée)
  customerName?: string | null;
  note?: string | null;
  prepMinutes?: number | null;
  items: Item[];
};

const hhmm = (d: string | Date) => new Date(d).toISOString().slice(11, 16);
const ddmm = (d: string | Date) => {
  const iso = new Date(d).toISOString();
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)} ${iso.slice(11, 16)}`;
};

export function ticketTitle(o: Pick<TicketOrder, "fulfillment" | "tableNumber" | "kioskNumber">): string {
  if (o.tableNumber != null) return `TABLE ${o.tableNumber}`;
  if (o.kioskNumber != null) return `BORNE No ${o.kioskNumber}`;
  return o.fulfillment === "DELIVERY" ? "LIVRAISON" : "A EMPORTER";
}

// Ticket cuisine : gros titre, plats en gras avec quantités, variantes et suppléments, note. Sans prix.
export function kitchenTicket(o: TicketOrder, width: PaperWidth): Uint8Array {
  const r = new Receipt(width).center().bigText(ticketTitle(o)).line(`${o.code}  ${hhmm(o.createdAt)}`);
  if (o.kioskNumber != null && o.kioskDeviceName) r.line(o.kioskDeviceName);
  if (o.prepMinutes) r.line(`Pret dans ${o.prepMinutes} min`);
  r.left().sep();
  for (const i of o.items) {
    r.bold(true).text(`${i.quantity} x ${i.name}`, "    ").bold(false);
    if (i.variantName) r.sub(`- ${i.variantName}`);
    for (const a of i.addons ?? []) r.sub(`+ ${a.name}`);
  }
  r.sep();
  if (o.note) r.bold(true).line("NOTE :").bold(false).text(o.note);
  if (o.customerName) r.text(o.customerName);
  return r.cut().build();
}

// Bon de commande (restaurant) : comme le bon de l'écran, avec les prix.
// Mentions légales du commerce (raison sociale, NIF, RCCM) : imprimées sous son nom quand le gérant les a saisies.
export type LegalMentions = { legalName?: string | null; nif?: string | null; rccm?: string | null };
export const legalLines = (m: LegalMentions | null | undefined) =>
  [m?.legalName?.trim() || null, m?.nif?.trim() ? `NIF : ${m.nif.trim()}` : null, m?.rccm?.trim() ? `RCCM : ${m.rccm.trim()}` : null].filter((l): l is string => !!l);

export function orderSlip(o: TicketOrder & { restaurantName?: string | null; legal?: LegalMentions | null; subtotal: number; discount?: number; total?: number }, width: PaperWidth): Uint8Array {
  const r = new Receipt(width).center();
  if (o.restaurantName) r.bold(true).text(o.restaurantName).bold(false);
  for (const l of legalLines(o.legal)) r.line(l);
  r.bigText(ticketTitle(o)).line(`Bon ${o.code}`).line(ddmm(o.createdAt)).left().sep();
  for (const i of o.items) {
    r.row(`${i.quantity} x ${i.name}`, money((i.unitPrice ?? 0) * i.quantity));
    if (i.variantName) r.sub(i.variantName, 2);
    for (const a of i.addons ?? []) r.sub(`+ ${a.name}`, 2);
  }
  r.sep().row("Sous-total", money(o.subtotal));
  if (o.discount) r.row("Remise", `-${money(o.discount)}`);
  if (o.total != null && o.total !== o.subtotal) r.bold(true).row("Total", money(o.total)).bold(false);
  if (o.note) r.line().text(`Note : ${o.note}`);
  if (o.customerName) r.text(`Client : ${o.customerName}`);
  return r.center().line().line("Zedeka - livraison et repas a Lome").cut().build();
}

// Reçu de la caisse marchand.
export type PosTicket = {
  shopName?: string | null;
  number: number;
  createdAt: string;
  lines: { name: string; quantity: number; price: number }[];
  discount: number;
  total: number;
  methodLabel: string;
  received?: number | null;
  reference?: string | null;
  change?: number | null;
};

export function posReceipt(s: PosTicket, width: PaperWidth, openDrawer = false): Uint8Array {
  const r = new Receipt(width);
  if (openDrawer) r.drawer();
  r.center();
  if (s.shopName) r.bold(true).text(s.shopName).bold(false);
  r.line(`Ticket No ${s.number}`).line(ddmm(s.createdAt)).left().sep();
  for (const l of s.lines) r.row(`${l.quantity} x ${l.name}`, money(l.quantity * l.price));
  r.sep();
  if (s.discount > 0) r.row("Remise", `-${money(s.discount)}`);
  r.bold(true).row("TOTAL", money(s.total)).bold(false);
  r.row(s.methodLabel, s.received != null ? money(s.received) : (s.reference ?? ""));
  if (s.change) r.row("Monnaie rendue", money(s.change));
  return r.center().line().line("Merci pour votre achat !").cut().build();
}

// Ticket de la borne : le numéro d'appel en très gros, la commande et le montant à payer au comptoir.
export type KioskTicket = {
  restaurantName: string;
  number: number | null;
  mode: "SUR_PLACE" | "A_EMPORTER";
  lines: { label: string; quantity: number; amount: number }[];
  total: number;
  at: Date;
  device?: string | null; // borne qui a imprimé le bon (Borne 2 · Entrée)
  promo?: { code: string; discount: number } | null;
  code?: string | null; // code de la commande (ZD-…)
  payFirst?: boolean; // restaurant réglé « en cuisine après paiement »
};

export function kioskTicket(k: KioskTicket, width: PaperWidth): Uint8Array {
  const r = new Receipt(width).center().bold(true).text(k.restaurantName).bold(false).line("Commande a la borne").sep().line("Votre numero");
  r.big(true).line(k.number != null ? String(k.number) : "-").big(false);
  r.bold(true).line(k.mode === "SUR_PLACE" ? "SUR PLACE" : "A EMPORTER").bold(false).left().sep();
  for (const l of k.lines) r.row(`${l.quantity} x ${l.label}`, money(l.amount));
  r.sep();
  if (k.promo && k.promo.discount > 0) {
    r.row("Sous-total", money(k.total + k.promo.discount));
    r.row(`Promo ${k.promo.code}`, `-${money(k.promo.discount)}`);
  }
  r.bold(true).row("A PAYER AU COMPTOIR", money(k.total)).bold(false).center();
  if (k.device) r.sep().bold(true).line(k.device.toUpperCase()).bold(false);
  r.line(`${ddmm(k.at)}${k.code ? ` - Cmd ${k.code}` : ""}`);
  if (k.payFirst) r.line().bold(true).text("Payez d'abord au comptoir :").bold(false).line().text("la preparation commence apres paiement.");
  return r.line().text("On appelle votre numero quand c'est pret.").cut().build();
}

// Page de test du réglage des imprimantes.
export function testPage(name: string, link: string, width: PaperWidth): Uint8Array {
  return new Receipt(width)
    .center()
    .bigText("ZEDEKA")
    .line("Page de test")
    .left()
    .sep()
    .row("Imprimante", name)
    .row("Liaison", link)
    .row("Papier", width === 48 ? "80 mm" : "58 mm")
    .row("Heure (Lome)", hhmm(new Date()))
    .sep()
    .text("Les accents sont enleves : c'est normal.")
    .row("1 x Exemple de plat", money(2500))
    .center()
    .line()
    .text("Si vous lisez ceci, tout marche.")
    .cut()
    .build();
}
