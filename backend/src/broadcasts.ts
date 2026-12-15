// Envois groupés WhatsApp, par groupe (page « Envois groupés » de l'admin) : un modèle approuvé par Meta, envoyé par Bird depuis
// le numéro Zedeka à une liste figée au moment de la préparation.
//
// Règle d'or (fiche marque) : rien ne part sans le « OK » écrit de Rachade. Un envoi reste en brouillon tant que le
// directeur ne l'a pas validé (bouton « Valider et envoyer », il tape OK). Le cron de chaque minute envoie ensuite par
// petits paquets, sans dépasser la limite quotidienne de WhatsApp (250 personnes par 24 h au départ, BIRD_DAILY_LIMIT).
// Les numéros qui ont écrit STOP ou touché « Ne plus recevoir » sont sautés (table WhatsappOptOut).
import type { PrismaClient } from "@prisma/client";
import { normalizePhone } from "./customer.js";

// Chaque groupe reçoit son propre message (demande de Rachade, 14 déc. 2026 : « le même marketing ne s'applique pas
// à tous ») : un envoi = un groupe et un modèle.
export const AUDIENCES = ["CUSTOMERS", "WHATSAPP", "RESTAURANTS", "MERCHANTS", "DRIVERS_FREELANCE", "DRIVERS_STAFF", "PROSPECTS", "LIST"] as const;
export type Audience = (typeof AUDIENCES)[number];
export const AUDIENCE_LABELS: Record<Audience, string> = {
  WHATSAPP: "Personnes qui ont écrit au WhatsApp Zedeka",
  CUSTOMERS: "Clients de l'appli",
  RESTAURANTS: "Restaurants (actifs)",
  MERCHANTS: "Boutiques (actives)",
  DRIVERS_FREELANCE: "Livreurs indépendants (actifs)",
  DRIVERS_STAFF: "Livreurs salariés (actifs)",
  PROSPECTS: "Prospects (numéros mobiles)",
  LIST: "Liste collée à la main",
};

export const MAX_RECIPIENTS = 5000;
// Paquet envoyé par minute (le cron tourne chaque minute) : 25 messages, soit 1 500 par heure au plus.
export const BATCH_PER_MINUTE = 25;
// Limite de WhatsApp pour les messages que l'entreprise envoie en premier : 250 personnes par 24 h (palier « tier_250 »
// relevé dans Bird le 14 déc. 2026). Elle monte avec la qualité du numéro ; réglable par BIRD_DAILY_LIMIT.
export const DEFAULT_DAILY_LIMIT = 250;

// Prix d'un message envoyé au Togo, relevés dans Bird le 14 déc. 2026 (en euros, convertis en FCFA à 655,957).
// Marketing 0,0236 € ; utilitaire et service 0,0083 €. Estimation seulement : Meta décide de la catégorie facturée.
const EUR_TO_FCFA = 655.957;
const RATE_EUR: Record<string, number> = { marketing: 0.0236, utility: 0.0083, service: 0.0083 };
export function costPerMessage(category: string | null | undefined): number {
  return Math.round((RATE_EUR[category ?? "marketing"] ?? RATE_EUR.marketing) * EUR_TO_FCFA * 100) / 100;
}
export function estimateCost(category: string | null | undefined, count: number): number {
  return Math.ceil(costPerMessage(category) * count);
}

// Variables d'un modèle : texte fixe pour tout le monde, ou nom du destinataire (avec un texte de secours).
export type ParamSpec = { kind: "fixed" | "name"; value: string };
export type Params = Record<string, ParamSpec>;

export function parseParams(raw: string | null | undefined): Params {
  try {
    const v = JSON.parse(raw ?? "{}");
    return v && typeof v === "object" ? (v as Params) : {};
  } catch {
    return {};
  }
}

// Prénom ou nom court pour le message : premier mot du nom, sinon le texte de secours.
function shortName(name: string | null | undefined): string {
  const n = (name ?? "").trim().replace(/\s+/g, " ");
  if (!n) return "";
  return n.length <= 30 ? n : n.split(" ")[0].slice(0, 30);
}

export function renderParams(params: Params, recipient: { name?: string | null }): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, spec] of Object.entries(params)) {
    out[key] = spec.kind === "name" ? shortName(recipient.name) || spec.value : spec.value;
  }
  return out;
}

export function renderText(text: string, values: Record<string, string>): string {
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, key: string) => values[key] ?? m);
}

export function variablesOf(text: string): string[] {
  return [...new Set([...text.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]))];
}

// Mots qui retirent un numéro des envois groupés.
const STOP_WORDS = /^(stop|arr[eê]t(er)?|d[ée]sinscri(re|ption)|ne plus recevoir|stop promo(tions)?)\b/i;
export function isOptOut(text: string): boolean {
  return STOP_WORDS.test(text.trim());
}

export type Recipient = { phone: string; name: string | null };

// Liste collée : un numéro par ligne, suivi éventuellement d'un nom (« 90 12 34 56, Ama » ou « 90123456 Ama »).
export function parseList(raw: string): { recipients: Recipient[]; invalid: string[] } {
  const recipients: Recipient[] = [];
  const invalid: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const l = line.trim();
    if (!l) continue;
    // Partie numéro (chiffres, +, espaces, points, tirets, parenthèses), puis le nom après un séparateur.
    // Deux expressions simples, sans retour arrière coûteux sur une longue ligne.
    const head = l.match(/^[+\d][\d\s().-]*/)?.[0] ?? "";
    const phone = head ? normalizePhone(head) : null;
    if (!phone) {
      invalid.push(l.slice(0, 60));
      continue;
    }
    const name = l.slice(head.length).replace(/^[,;:\t -]+/, "").trim();
    recipients.push({ phone, name: name || null });
  }
  return { recipients, invalid };
}

function dedupe(list: Recipient[]): Recipient[] {
  const seen = new Map<string, Recipient>();
  for (const r of list) {
    const phone = normalizePhone(r.phone);
    if (!phone) continue;
    const prev = seen.get(phone);
    if (!prev) seen.set(phone, { phone, name: r.name?.trim() || null });
    else if (!prev.name && r.name) prev.name = r.name.trim();
  }
  return [...seen.values()];
}

// Destinataires d'une cible, numéros du Togo seulement, sans doublon.
export async function buildAudience(prisma: PrismaClient, audience: Audience, list = ""): Promise<{ recipients: Recipient[]; invalid: string[] }> {
  let rows: Recipient[] = [];
  let invalid: string[] = [];
  switch (audience) {
    case "WHATSAPP":
      rows = (await prisma.whatsappBotSession.findMany({ select: { phone: true } })).map((r) => ({ phone: r.phone, name: null }));
      break;
    case "CUSTOMERS":
      rows = await prisma.customer.findMany({ where: { deletedAt: null, phone: { startsWith: "+228" } }, select: { phone: true, name: true } });
      break;
    case "RESTAURANTS":
      rows = await prisma.restaurant.findMany({ where: { active: true, deletedAt: null }, select: { phone: true, name: true } });
      break;
    case "MERCHANTS":
      rows = (await prisma.merchant.findMany({ where: { active: true }, select: { phone: true, shopName: true } })).map((m) => ({ phone: m.phone, name: m.shopName }));
      break;
    case "DRIVERS_FREELANCE":
    case "DRIVERS_STAFF":
      rows = await prisma.driver.findMany({
        where: { active: true, deletedAt: null, status: "APPROVED", employment: audience === "DRIVERS_STAFF" ? "STAFF" : "FREELANCE" },
        select: { phone: true, name: true },
      });
      break;
    case "PROSPECTS":
      rows = (await prisma.prospectVisit.findMany({ where: { phone: { not: null }, landline: false }, select: { phone: true, name: true } })).map((p) => ({ phone: p.phone!, name: p.name }));
      break;
    case "LIST":
      ({ recipients: rows, invalid } = parseList(list));
      break;
  }
  return { recipients: dedupe(rows).slice(0, MAX_RECIPIENTS), invalid };
}

export type BroadcastSend = (to: string, slug: string, language: string, parameters: Record<string, string>) => Promise<void>;

export type BroadcastRunner = {
  send: BroadcastSend | null;
  mode: "off" | "test" | "on";
  testNumbers: string[];
  dailyLimit: number;
};

const digits = (p: string) => p.replace(/\D/g, "");
export const isTestNumber = (phone: string, tests: string[]) => tests.some((t) => digits(t) && digits(t) === digits(phone));

// Messages déjà partis dans les dernières 24 h (tous envois groupés confondus).
export function sentLast24h(prisma: PrismaClient, now: Date): Promise<number> {
  return prisma.whatsappBroadcastRecipient.count({ where: { status: "SENT", sentAt: { gte: new Date(now.getTime() - 24 * 3600 * 1000) } } });
}

// Destinataire pris (SENDING) depuis plus de STUCK_SENDING_MS : l'exécution s'est arrêtée pendant l'envoi, le message
// est peut-être parti. Noté UNKNOWN, jamais renvoyé (pas de doublon chez le client), et compté comme fait pour que
// l'envoi se termine (audit du 15 décembre 2026).
export const STUCK_SENDING_MS = 10 * 60_000;
export async function markStuckRecipients(prisma: PrismaClient, broadcastId: string, now = new Date()) {
  const data = { status: "UNKNOWN", error: "Envoi interrompu : message peut-être parti, pas renvoyé" };
  const [old, stuck] = await Promise.all([
    // Pris avant que l'heure de prise soit notée.
    prisma.whatsappBroadcastRecipient.updateMany({ where: { broadcastId, status: "SENDING", sentAt: null }, data }),
    prisma.whatsappBroadcastRecipient.updateMany({ where: { broadcastId, status: "SENDING", sentAt: { lt: new Date(now.getTime() - STUCK_SENDING_MS) } }, data }),
  ]);
  return old.count + stuck.count;
}

// Cron (chaque minute) : envois validés dont l'heure est venue, par paquets, dans la limite des 24 h.
export async function runBroadcasts(prisma: PrismaClient, runner: BroadcastRunner, now = new Date()): Promise<number> {
  if (!runner.send || runner.mode === "off") return 0;
  const due = await prisma.whatsappBroadcast.findMany({
    where: { status: { in: ["APPROVED", "SENDING"] }, OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }] },
    orderBy: { approvedAt: "asc" },
    take: 5,
  });
  if (!due.length) return 0;
  let budget = Math.min(BATCH_PER_MINUTE, Math.max(0, runner.dailyLimit - (await sentLast24h(prisma, now))));
  let sent = 0;
  for (const b of due) {
    if (b.status === "APPROVED") await prisma.whatsappBroadcast.update({ where: { id: b.id }, data: { status: "SENDING" } });
    const params = parseParams(b.params);
    const batch = budget > 0 ? await prisma.whatsappBroadcastRecipient.findMany({ where: { broadcastId: b.id, status: "PENDING" }, take: budget }) : [];
    const stopped = new Set(
      batch.length ? (await prisma.whatsappOptOut.findMany({ where: { phone: { in: batch.map((r) => r.phone) } }, select: { phone: true } })).map((o) => o.phone) : [],
    );
    for (const r of batch) {
      // Une seule exécution prend ce destinataire, même si deux passages du cron se chevauchent.
      // sentAt marque ici l'heure de la prise (remplacée à l'envoi) : un SENDING trop vieux est repéré plus bas.
      const claimed = await prisma.whatsappBroadcastRecipient.updateMany({ where: { id: r.id, status: "PENDING" }, data: { status: "SENDING", sentAt: new Date() } });
      if (!claimed.count) continue;
      if (stopped.has(r.phone)) {
        await prisma.whatsappBroadcastRecipient.update({ where: { id: r.id }, data: { status: "SKIPPED", error: "A demandé à ne plus recevoir (STOP)" } });
        continue;
      }
      if (runner.mode === "test" && !isTestNumber(r.phone, runner.testNumbers)) {
        await prisma.whatsappBroadcastRecipient.update({ where: { id: r.id }, data: { status: "SKIPPED", error: "Robot en mode test : numéro hors de la liste d'essai" } });
        continue;
      }
      budget--;
      try {
        await runner.send(r.phone, b.templateSlug, b.language, renderParams(params, r));
        await prisma.whatsappBroadcastRecipient.update({ where: { id: r.id }, data: { status: "SENT", sentAt: new Date(), error: null } });
        sent++;
      } catch (e) {
        await prisma.whatsappBroadcastRecipient.update({ where: { id: r.id }, data: { status: "FAILED", error: (e instanceof Error ? e.message : String(e)).slice(0, 300) } });
      }
    }
    await markStuckRecipients(prisma, b.id, now);
    const left = await prisma.whatsappBroadcastRecipient.count({ where: { broadcastId: b.id, status: { in: ["PENDING", "SENDING"] } } });
    if (!left) await prisma.whatsappBroadcast.update({ where: { id: b.id }, data: { status: "SENT", finishedAt: new Date() } });
    if (budget <= 0) break;
  }
  return sent;
}

// Modèles WhatsApp approuvés, lus dans Bird (GET /v1/whatsapp/templates puis le texte de la version en ligne).
export type TemplateInfo = { slug: string; name: string; category: string; language: string; text: string; variables: string[]; buttons: string[] };
export type TemplateSource = () => Promise<TemplateInfo[]>;

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function birdTemplates(opts: { apiKey: string; region?: string; fetcher?: typeof fetch }): TemplateSource {
  const region = opts.region || (opts.apiKey.startsWith("bk_eu1_") ? "eu1" : "us1");
  const base = `https://${region}.platform.bird.com/v1/whatsapp/templates`;
  const doFetch = opts.fetcher ?? fetch;
  const get = async (url: string): Promise<Raw> => {
    const res = await doFetch(url, { headers: { Authorization: `Bearer ${opts.apiKey}` } });
    if (!res.ok) throw new Error(`Bird ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
    return obj(await res.json());
  };
  return async () => {
    const list = await get(`${base}?scope=workspace&status=active&limit=100`);
    const out: TemplateInfo[] = [];
    for (const t of Array.isArray(list.data) ? list.data.map(obj) : []) {
      const langs = Array.isArray(t.available_languages) ? (t.available_languages as string[]) : [];
      const version = str(t.live_version_id);
      if (!version || !langs.length) continue;
      const language = langs.includes(str(t.default_language)) ? str(t.default_language) : langs.includes("fr") ? "fr" : langs[0];
      const content = await get(`${base}/${encodeURIComponent(str(t.slug))}/versions/${encodeURIComponent(version)}/languages/${encodeURIComponent(language)}`).catch(() => null);
      if (!content) continue;
      const components = Array.isArray(content.components) ? content.components.map(obj) : [];
      const text = components
        .filter((c) => str(c.type) === "header" || str(c.type) === "body" || str(c.type) === "footer")
        .map((c) => str(c.text))
        .filter(Boolean)
        .join("\n\n");
      const buttons = components.flatMap((c) => (Array.isArray(c.buttons) ? c.buttons.map((b) => str(obj(b).text)).filter(Boolean) : []));
      out.push({ slug: str(t.slug), name: str(t.name) || str(t.slug), category: str(content.category) || str(t.category), language, text, variables: variablesOf(text), buttons });
    }
    return out;
  };
}
