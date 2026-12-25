// Partenaires par API (par exemple Asigame Live, décision de Rachade le 8 déc. 2026). Deux sens :
// - API 1 (partenaire → Zedeka) : le partenaire envoie ses commandes à livrer. Zedeka a priorityWindowSec pour qu'un
//   de ses livreurs la prenne ; sinon la commande est rendue au partenaire (statut « released »), qui la propose à ses
//   propres livreurs. Les statuts sont renvoyés au partenaire (webhookUrl), signés avec son secret.
// - API 2 (Zedeka → partenaire) : une course Zedeka toujours sans livreur après offerAfterSec est proposée au
//   partenaire (offerUrl). Un de ses livreurs (qui a coché « Recevoir aussi les commandes Zedeka ») l'accepte et
//   envoie position et statuts ; Zedeka les montre sur le suivi de son client. Zedeka garde le support client.
// Le partage de la part prélevée sur la livraison (sharePercent, 50/50) est noté sur le partenaire ; il concerne
// l'API 2 et n'est pas calculé ici. Relevé mensuel de l'API 1 : partnerStatement (audit du 15 décembre 2026).
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Order, PartnerOrder, PrismaClient } from "@prisma/client";
import { cashDue } from "./driver.js";
import type { Notifier } from "./notify.js";
import { OPEN } from "./orderFlow.js";

export type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number }>;

export const KEY_PREFIX = "zdk_";
export const SIGNATURE_HEADER = "X-Zedeka-Signature";
export const TIMESTAMP_HEADER = "X-Zedeka-Timestamp";
// Commandes du partenaire suivies pour l'envoi des statuts : au-delà, plus de relance.
const SYNC_WINDOW_MS = 48 * 3600_000;
const CALL_TIMEOUT_MS = 8_000;

// Jeton du partenaire (« clé API ») : 192 bits aléatoires créés par Zedeka, jamais choisis par une personne. Un
// SHA-256 suffit pour le ranger (pas de mot de passe à protéger contre une recherche exhaustive).
export function newPartnerToken(): { token: string; hash: string; prefix: string } {
  const token = KEY_PREFIX + randomBytes(24).toString("base64url");
  return { token, hash: hashPartnerToken(token), prefix: token.slice(0, 10) };
}

export const hashPartnerToken = (token: string) => createHash("sha256").update(`zedeka-partner:${token}`).digest("hex");
export const newWebhookSecret = () => "whsec_" + randomBytes(24).toString("base64url");

// Signature d'un appel de Zedeka : HMAC-SHA256 de « horodatage.corps » avec le secret du partenaire.
export function signBody(secret: string, timestamp: string, body: string): string {
  return "sha256=" + createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export type PartnerStatus = "pending" | "accepted" | "picked_up" | "delivered" | "cancelled" | "released";

// Statut d'une commande du partenaire, tel qu'il le voit.
export function partnerStatus(o: Pick<Order, "status" | "driverId">, releasedAt: Date | null): PartnerStatus {
  if (releasedAt) return "released";
  if (o.status === "CANCELLED") return "cancelled";
  if (o.status === "DELIVERED") return "delivered";
  if (o.status === "PICKED_UP") return "picked_up";
  if (o.driverId) return "accepted";
  return "pending";
}

// Fin du délai de priorité de Zedeka sur une commande du partenaire.
export const acceptBy = (createdAt: Date, windowSec: number) => new Date(createdAt.getTime() + windowSec * 1000);

// Ce que le partenaire reçoit sur une de ses commandes (API 1) : jamais le numéro complet du livreur Zedeka,
// seulement son prénom ; la position n'est donnée que pendant la course.
export function partnerView(
  o: Pick<Order, "code" | "status" | "driverId" | "createdAt" | "pickedUpAt" | "deliveredAt" | "cancelledAt" | "cancellationReason" | "deliveryFee" | "extraFee" | "total" | "codAmount" | "payer">,
  link: Pick<PartnerOrder, "ref" | "releasedAt">,
  extra: { windowSec: number; driverName?: string | null; position?: { latitude: number; longitude: number; at: Date } | null },
) {
  const status = partnerStatus(o, link.releasedAt);
  return {
    ref: link.ref,
    code: o.code,
    status,
    acceptBy: acceptBy(o.createdAt, extra.windowSec).toISOString(),
    courier: extra.driverName ? { firstName: extra.driverName.split(" ")[0] } : null,
    position: (status === "accepted" || status === "picked_up") && extra.position ? { latitude: extra.position.latitude, longitude: extra.position.longitude, at: extra.position.at.toISOString() } : null,
    fee: o.deliveryFee + o.extraFee,
    cashToCollect: o.total,
    codAmount: o.codAmount,
    payer: o.payer === "RECIPIENT" ? "CUSTOMER" : "MERCHANT",
    pickedUpAt: o.pickedUpAt?.toISOString() ?? null,
    deliveredAt: o.deliveredAt?.toISOString() ?? null,
    cancelledAt: o.cancelledAt?.toISOString() ?? null,
    reason: o.cancellationReason ?? null,
  };
}

async function post(fetcher: Fetcher, url: string, secret: string, payload: unknown, now: Date) {
  const body = JSON.stringify(payload);
  const timestamp = String(Math.floor(now.getTime() / 1000));
  return fetcher(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", [TIMESTAMP_HEADER]: timestamp, [SIGNATURE_HEADER]: signBody(secret, timestamp, body) },
    body,
  });
}

// fetch avec un délai : un partenaire lent ne doit pas bloquer le cron.
export const httpFetcher: Fetcher = async (url, init) => {
  // redirect: « manual » : une redirection n'est pas suivie (le message signé ne part qu'à l'adresse enregistrée).
  const res = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
  return { ok: res.ok, status: res.status };
};

export const RELEASE_REASON = "Rendue au partenaire : aucun livreur Zedeka dans le délai";

// API 1 : commandes du partenaire qu'aucun livreur Zedeka n'a prises dans le délai, rendues au partenaire.
export async function releaseExpiredPartnerOrders(prisma: PrismaClient, notifier: Notifier, now = new Date()) {
  const links = await prisma.partnerOrder.findMany({
    where: { direction: "INBOUND", releasedAt: null, order: { driverId: null, status: { in: ["PENDING", "CONFIRMED", "PREPARING", "READY"] } } },
    select: { id: true, order: { select: { id: true, code: true, createdAt: true } }, partner: { select: { name: true, priorityWindowSec: true } } },
    take: 200,
  });
  let released = 0;
  for (const { id, order: o, partner } of links) {
    if (acceptBy(o.createdAt, partner.priorityWindowSec) > now) continue;
    // Garde sur driverId : un livreur Zedeka qui accepte au même instant garde la course.
    const { count } = await prisma.order.updateMany({
      where: { id: o.id, driverId: null, status: { in: ["PENDING", "CONFIRMED", "PREPARING", "READY"] } },
      data: { status: "CANCELLED", cancelledAt: now, cancellationReason: RELEASE_REASON },
    });
    if (!count) continue;
    await prisma.partnerOrder.update({ where: { id }, data: { releasedAt: now } });
    // Proposition en cours à un livreur Zedeka : retirée, la course n'est plus à nous.
    await prisma.driverAssignment.updateMany({ where: { orderId: o.id, status: "SENT" }, data: { status: "WITHDRAWN" } });
    released++;
    void notifier.staff("ORDERS", { title: `Colis ${o.code} rendu à ${partner.name}`, body: "Aucun livreur Zedeka ne l'a pris dans le délai", url: `/admin/commandes/${o.id}`, tag: `order-${o.id}` });
  }
  return released;
}

// API 1 : envoie au partenaire chaque changement de statut de ses commandes (une fois par statut, relancé à la
// minute suivante si son serveur ne répond pas).
export async function pushPartnerStatuses(prisma: PrismaClient, fetcher: Fetcher, now = new Date()) {
  const links = await prisma.partnerOrder.findMany({
    where: { direction: "INBOUND", createdAt: { gte: new Date(now.getTime() - SYNC_WINDOW_MS) }, partner: { webhookUrl: { not: null }, active: true } },
    include: { partner: true, order: { include: { driver: { select: { name: true } } } } },
    take: 500,
  });
  let sent = 0;
  for (const link of links) {
    const { partner: p, order: o } = link;
    const status = partnerStatus(o, link.releasedAt);
    if (status === link.syncedStatus) continue;
    const payload = { event: "delivery.status", sentAt: now.toISOString(), delivery: partnerView(o, link, { windowSec: p.priorityWindowSec, driverName: o.driver?.name }) };
    const res = await post(fetcher, p.webhookUrl!, p.webhookSecret, payload, now).catch(() => null);
    if (!res?.ok) continue;
    await prisma.partnerOrder.update({ where: { id: link.id }, data: { syncedStatus: status } });
    sent++;
  }
  return sent;
}

// API 2 : courses Zedeka sans livreur depuis offerAfterSec, proposées au partenaire (une fois par course).
// Rien de personnel dans la proposition : les numéros ne sont donnés qu'au livreur qui accepte.
export async function offerToPartners(prisma: PrismaClient, fetcher: Fetcher, now = new Date()) {
  const partners = await prisma.apiPartner.findMany({ where: { active: true, offerUrl: { not: null } }, orderBy: { createdAt: "asc" } });
  if (!partners.length) return 0;
  const minWait = Math.min(...partners.map((p) => p.offerAfterSec));
  const orders = await prisma.order.findMany({
    where: {
      // Ni commande d'un partenaire, ni course déjà proposée.
      partnerLink: { is: null },
      driverId: null,
      fulfillment: "DELIVERY",
      status: { in: OPEN },
      createdAt: { lte: new Date(now.getTime() - minWait * 1000) },
      latitude: { not: null },
      AND: [{ OR: [{ type: "PARCEL", storeSale: false }, { status: "READY" }] }],
    },
    include: { restaurant: { select: { name: true, address: true, latitude: true, longitude: true } } },
    take: 50,
  });
  let offered = 0;
  for (const o of orders) {
    const p = partners.find((x) => o.createdAt.getTime() <= now.getTime() - x.offerAfterSec * 1000);
    if (!p) continue;
    const pickup = o.type === "FOOD" && o.restaurant ? { address: o.restaurant.address, latitude: o.restaurant.latitude, longitude: o.restaurant.longitude } : { address: o.pickupAddress, latitude: o.pickupLatitude, longitude: o.pickupLongitude };
    const payload = {
      event: "job.offer",
      sentAt: now.toISOString(),
      job: {
        code: o.code,
        type: o.type === "FOOD" ? "meal" : "parcel",
        pickup,
        dropoff: { address: o.address, latitude: o.latitude, longitude: o.longitude },
        distanceKm: o.distanceKm,
        fee: o.deliveryFee + o.extraFee,
        cashToCollect: cashDue(o),
        note: o.note,
      },
    };
    // Lien créé avant l'envoi (orderId unique : une course n'est proposée qu'une fois, même si deux crons se
    // croisent), pour que le livreur puisse accepter dès réception. Envoi raté : lien retiré, nouvel essai à la minute.
    const link = await prisma.partnerOrder.create({ data: { orderId: o.id, partnerId: p.id, direction: "OFFER" } }).catch(() => null);
    if (!link) continue;
    const res = await post(fetcher, p.offerUrl!, p.webhookSecret, payload, now).catch(() => null);
    if (!res?.ok) {
      await prisma.partnerOrder.deleteMany({ where: { id: link.id, takenAt: null } });
      continue;
    }
    offered++;
  }
  return offered;
}

// Tâches de la minute (src/worker.ts).
export async function runPartnerApi(prisma: PrismaClient, notifier: Notifier, fetcher: Fetcher = httpFetcher, now = new Date()) {
  await releaseExpiredPartnerOrders(prisma, notifier, now);
  await pushPartnerStatuses(prisma, fetcher, now);
  await offerToPartners(prisma, fetcher, now);
}

// ----- Relevé mensuel d'un partenaire, API 1 (audit du 15 décembre 2026) -----
// Commandes du partenaire livrées par Zedeka dans le mois : l'argent des articles encaissé par nos livreurs (ou payé
// en ligne à Zedeka) est dû au partenaire ; les livraisons payées par le marchand (payer SENDER) lui sont facturées.
// Solde positif : Zedeka doit verser au partenaire ; négatif : le partenaire doit à Zedeka. Aucun versement
// automatique : la direction règle à la main.
export type StatementOrder = Pick<Order, "code" | "deliveredAt" | "codAmount" | "cashCollected" | "total" | "deliveryFee" | "extraFee" | "discount" | "payer" | "paymentMethod" | "paymentStatus">;

export function statementLine(o: StatementOrder & { ref?: string | null }) {
  const delivery = Math.max(0, o.deliveryFee + o.extraFee - o.discount);
  const recipientPays = o.payer === "RECIPIENT";
  // Espèces reçues par le livreur (montant déclaré, sinon le total) ; payé en ligne : le total, reçu par Zedeka.
  const collected = o.paymentMethod === "CASH" ? (o.cashCollected ?? o.total) : o.paymentStatus === "PAID" ? o.total : 0;
  // Part des articles : ce qui a été encaissé moins la livraison payée par le destinataire.
  const codOwed = Math.max(0, Math.min(o.codAmount ?? 0, collected - (recipientPays ? delivery : 0)));
  const feesBilled = recipientPays ? 0 : delivery;
  return { code: o.code, ref: o.ref ?? null, deliveredAt: o.deliveredAt, codAmount: o.codAmount ?? 0, collected, codOwed, feesBilled, net: codOwed - feesBilled };
}

export function statementTotals(lines: ReturnType<typeof statementLine>[]) {
  const sum = (k: "codAmount" | "collected" | "codOwed" | "feesBilled" | "net") => lines.reduce((s, l) => s + l[k], 0);
  return { orders: lines.length, codAmount: sum("codAmount"), collected: sum("collected"), codOwed: sum("codOwed"), feesBilled: sum("feesBilled"), net: sum("net") };
}

// month : « AAAA-MM » (mois calendaire, heure de Lomé = UTC).
export async function partnerStatement(prisma: PrismaClient, partnerId: string, month: string) {
  const partner = await prisma.apiPartner.findUnique({ where: { id: partnerId }, select: { id: true, name: true, sharePercent: true } });
  if (!partner) return null;
  const [y, m] = month.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));
  const links = await prisma.partnerOrder.findMany({
    where: { partnerId, direction: "INBOUND", order: { status: "DELIVERED", deliveredAt: { gte: start, lt: end } } },
    select: {
      ref: true,
      order: { select: { code: true, deliveredAt: true, codAmount: true, cashCollected: true, total: true, deliveryFee: true, extraFee: true, discount: true, payer: true, paymentMethod: true, paymentStatus: true } },
    },
    orderBy: { createdAt: "asc" },
    take: 5000,
  });
  const lines = links.map((l) => statementLine({ ...l.order, ref: l.ref }));
  return { partner, month, lines, totals: statementTotals(lines) };
}

// ----- Devis de livraison à l'avance (POST /devis) -----
// Le partenaire demande le prix avant que son client valide le panier. Zedeka répond par un devis signé, valable
// QUOTE_TTL_MS : une livraison créée avec ce devis (quoteId) garde le prix annoncé, même si la grille change entre-temps.
// Le devis n'est pas rangé en base : il porte ses données, signées avec la clé des jetons (ADMIN_SECRET).
export const QUOTE_TTL_MS = 15 * 60_000;
export const QUOTE_PREFIX = "dq_";
// Écart toléré entre les points du devis et ceux de la livraison : environ 50 m.
export const QUOTE_POINT_TOLERANCE = 0.0005;

type Point = { latitude: number; longitude: number };
export type Quote = { partnerId: string; fee: number; extraFee: number; km: number | null; zoneId: string; pickup: Point; dropoff: Point; weightKg: number; expiresAt: number };

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

export function signQuote(secret: string, q: Quote): string {
  const body = Buffer.from(
    JSON.stringify({
      p: q.partnerId,
      f: q.fee,
      x: q.extraFee,
      k: q.km,
      z: q.zoneId,
      a: [round5(q.pickup.latitude), round5(q.pickup.longitude), round5(q.dropoff.latitude), round5(q.dropoff.longitude)],
      w: q.weightKg,
      e: q.expiresAt,
    }),
  ).toString("base64url");
  const sig = createHmac("sha256", `zedeka-quote:${secret}`).update(body).digest("base64url");
  return `${QUOTE_PREFIX}${body}.${sig}`;
}

export type QuoteCheck = { ok: true; quote: Quote } | { ok: false; error: string };

// Vérifie un devis pour une livraison : signature, partenaire, délai, mêmes points (à 50 m près), poids pas plus lourd.
export function checkQuote(secret: string, id: string, partnerId: string, pickup: Point, dropoff: Point, weightKg: number, now = Date.now()): QuoteCheck {
  const invalid = { ok: false as const, error: "Devis invalide" };
  if (!secret || !id.startsWith(QUOTE_PREFIX)) return invalid;
  const [body, sig] = id.slice(QUOTE_PREFIX.length).split(".");
  if (!body || !sig) return invalid;
  const expected = createHmac("sha256", `zedeka-quote:${secret}`).update(body).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return invalid;
  let c: { p: string; f: number; x: number; k: number | null; z: string; a: number[]; w: number; e: number };
  try {
    c = JSON.parse(Buffer.from(body, "base64url").toString());
  } catch {
    return invalid;
  }
  if (c.p !== partnerId) return invalid;
  if (now > c.e) return { ok: false, error: "Devis expiré : demandez un nouveau devis" };
  const near = (x: number, y: number) => Math.abs(x - y) <= QUOTE_POINT_TOLERANCE;
  if (!near(pickup.latitude, c.a[0]) || !near(pickup.longitude, c.a[1]) || !near(dropoff.latitude, c.a[2]) || !near(dropoff.longitude, c.a[3])) {
    return { ok: false, error: "Les adresses ne correspondent pas au devis : demandez un nouveau devis" };
  }
  if (weightKg > c.w) return { ok: false, error: "Colis plus lourd que dans le devis : demandez un nouveau devis" };
  return {
    ok: true,
    quote: { partnerId: c.p, fee: c.f, extraFee: c.x, km: c.k, zoneId: c.z, pickup: { latitude: c.a[0], longitude: c.a[1] }, dropoff: { latitude: c.a[2], longitude: c.a[3] }, weightKg: c.w, expiresAt: c.e },
  };
}
