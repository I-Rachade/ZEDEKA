import { type Response, Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Staff } from "./team.js";
import { firstError } from "./util.js";

// Appli d'équipe, étape 4 (31 décembre 2026, plan validé par Rachade) : conversation de l'équipe.
// - Fil « Équipe » (channel « team ») : toute l'équipe, bureau et livreurs salariés. Les statuts choisis à la main ou
//   corrigés par la répartition y arrivent en messages automatiques (src/teamPresence.ts).
// - Fil d'une course (channel « order:<code> ») : ouvert depuis le tableau « Qui fait quoi », pour parler d'une
//   livraison précise (client injoignable, relais, retard).
// Qui y a accès : tous les rôles de l'admin et les livreurs SALARIÉS. Les indépendants (appli Livreur) non.
// Jamais de numéro ni d'adresse de client écrits par le système ; ce que l'équipe écrit reste à sa charge.
// Relecture toutes les 5 s par l'écran ouvert (pas de notification pour l'instant).

export const TEAM_CHANNEL = "team";
const ORDER_CHANNEL = /^order:[A-Za-z0-9-]{3,32}$/;
export const MAX_BODY = 500;
const PAGE = 100;

// Réponses rapides proposées sous la zone de texte (un toucher, au volant).
export const QUICK_REPLIES = [
  "J'arrive",
  "Je suis au point de retrait",
  "Client injoignable, qui peut aider ?",
  "Bouchon, environ 10 min de retard",
  "Besoin d'un relais",
  "C'est noté",
] as const;

export type Author = { subject: string; name: string };

const input = z.object({
  channel: z.string().trim().min(1).max(40),
  body: z.string().trim().min(1, "Message vide").max(MAX_BODY, `${MAX_BODY} caractères au plus`),
  quick: z.boolean().optional(),
});

// Message automatique dans le fil de l'équipe (statut choisi ou corrigé). Fausse base sans la table : rien.
export async function postBot(prisma: PrismaClient, body: string, channel = TEAM_CHANNEL, now = new Date()) {
  const table = (prisma as Partial<PrismaClient>).teamMessage;
  if (!table) return;
  await table.create({ data: { channel, author: "bot", authorName: "Zedeka", kind: "BOT", body: body.slice(0, MAX_BODY), createdAt: now } }).catch(() => {});
}

async function channelOk(prisma: PrismaClient, channel: string): Promise<boolean> {
  if (channel === TEAM_CHANNEL) return true;
  if (!ORDER_CHANNEL.test(channel)) return false;
  return (await prisma.order.count({ where: { code: channel.slice("order:".length) } })) > 0;
}

// Messages d'un fil, du plus ancien au plus récent : les 100 derniers, ou ceux après `after` (relecture).
export async function readMessages(prisma: PrismaClient, channel: string, after: Date | null) {
  const rows = await prisma.teamMessage.findMany({
    where: { channel, ...(after ? { createdAt: { gt: after } } : {}) },
    orderBy: { createdAt: "desc" },
    take: PAGE,
    select: { id: true, author: true, authorName: true, kind: true, body: true, createdAt: true },
  });
  return rows.reverse();
}

// Fils ouverts : l'équipe, puis les courses dont on a parlé ces dernières 24 h (le plus récent d'abord).
export async function listChannels(prisma: PrismaClient, now = new Date()) {
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const [team, recent] = await Promise.all([
    prisma.teamMessage.findFirst({ where: { channel: TEAM_CHANNEL }, orderBy: { createdAt: "desc" }, select: { authorName: true, body: true, createdAt: true } }),
    prisma.teamMessage.groupBy({ by: ["channel"], where: { channel: { startsWith: "order:" }, createdAt: { gte: since } }, _max: { createdAt: true }, _count: { _all: true } }),
  ]);
  const orders = recent
    .sort((a, b) => (b._max.createdAt?.getTime() ?? 0) - (a._max.createdAt?.getTime() ?? 0))
    .slice(0, 20)
    .map((r) => ({ channel: r.channel, title: `Course ${r.channel.slice("order:".length)}`, count: r._count._all, lastAt: r._max.createdAt }));
  return [{ channel: TEAM_CHANNEL, title: "Équipe", last: team ?? null }, ...orders];
}

class ChatError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function sendMessage(prisma: PrismaClient, author: Author, body: unknown, now = new Date()) {
  const parsed = input.safeParse(body);
  if (!parsed.success) throw new ChatError(400, firstError(parsed.error));
  const { channel, quick } = parsed.data;
  if (!(await channelOk(prisma, channel))) throw new ChatError(404, "Fil introuvable");
  return prisma.teamMessage.create({
    data: { channel, author: author.subject, authorName: author.name, kind: quick ? "QUICK" : "TEXT", body: parsed.data.body, createdAt: now },
    select: { id: true, author: true, authorName: true, kind: true, body: true, createdAt: true },
  });
}

const parseAfter = (raw: unknown): Date | null => {
  if (typeof raw !== "string" || !raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
};

// Routes communes à l'admin et à l'appli des salariés. `who` donne l'auteur ; `allowed` refuse les indépendants.
function mount(router: Router, prisma: PrismaClient, who: (res: Response) => Promise<Author | null>) {
  router.get("/equipe/channels", async (_req, res) => {
    if (!(await who(res))) return void res.status(403).json({ error: "Réservé à l'équipe" });
    res.json({ channels: await listChannels(prisma) });
  });
  router.get("/equipe/messages", async (req, res) => {
    const me = await who(res);
    if (!me) return void res.status(403).json({ error: "Réservé à l'équipe" });
    const channel = typeof req.query.channel === "string" ? req.query.channel : TEAM_CHANNEL;
    if (!(await channelOk(prisma, channel))) return void res.status(404).json({ error: "Fil introuvable" });
    res.json({ me: me.subject, quick: QUICK_REPLIES, messages: await readMessages(prisma, channel, parseAfter(req.query.after)) });
  });
  router.post("/equipe/messages", async (req, res) => {
    const me = await who(res);
    if (!me) return void res.status(403).json({ error: "Réservé à l'équipe" });
    try {
      res.json({ message: await sendMessage(prisma, me, req.body) });
    } catch (e) {
      if (e instanceof ChatError) return void res.status(e.status).json({ error: e.message });
      throw e;
    }
  });
}

export function teamChatAdminRoutes(router: Router, prisma: PrismaClient) {
  mount(router, prisma, async (res) => {
    const s = res.locals.staff as Staff;
    return { subject: `staff:${s.id ?? "admin"}`, name: s.name };
  });
}

export function teamChatDriverRoutes(router: Router, prisma: PrismaClient) {
  mount(router, prisma, async (res) => {
    const id = res.locals.driverId as string;
    const d = await prisma.driver.findUnique({ where: { id }, select: { name: true, employment: true } });
    return d?.employment === "STAFF" ? { subject: `driver:${id}`, name: d.name } : null;
  });
}
