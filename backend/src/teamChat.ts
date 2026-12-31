import { type Response, Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Notifier } from "./notify.js";
import type { FileStore } from "./storage.js";
import type { Staff } from "./team.js";
import { firstError } from "./util.js";

// Appli d'équipe, étapes 4 et 4 bis (31 décembre 2026, plan validé par Rachade) : conversation de l'équipe.
// - Fil « Équipe » (channel « team ») : toute l'équipe, bureau et livreurs salariés. Les statuts choisis à la main ou
//   corrigés par la répartition y arrivent en messages automatiques (src/teamPresence.ts).
// - Fil d'une course (« order:<code> ») : ouvert depuis le tableau « Qui fait quoi ».
// - Message privé (« dm:<sujet>~<sujet> », sujets triés) : lu et écrit seulement par ces deux personnes.
// - Texte, réponse rapide, photo (2 Mo), message vocal (60 s, 1,5 Mo) et position partagée. Les fichiers vont dans le
//   stockage R2 et ne se lisent qu'avec l'accès au fil.
// - Notification à chaque message (sauf les messages automatiques) : aux deux personnes d'un message privé, à toute
//   l'équipe pour les autres fils, sauf l'auteur.
// Qui y a accès : tous les rôles de l'admin et les livreurs SALARIÉS. Les indépendants (appli Livreur) non.

export const TEAM_CHANNEL = "team";
const ORDER_CHANNEL = /^order:[A-Za-z0-9-]{3,32}$/;
const SUBJECT = /^(driver|staff):[A-Za-z0-9_-]{1,64}$/;
export const MAX_BODY = 500;
const PAGE = 100;
export const PHOTO_MAX_BYTES = 2_000_000;
export const VOICE_MAX_BYTES = 1_500_000;
export const VOICE_MAX_MS = 60_000;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const VOICE_TYPES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/aac"];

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
export type ChatDeps = { files: FileStore; notifier: Notifier | null };

// Fil privé de deux personnes : toujours le même nom, quel que soit celui qui écrit.
export const dmChannel = (a: string, b: string) => `dm:${[a, b].sort().join("~")}`;
const dmMembers = (channel: string): [string, string] | null => {
  if (!channel.startsWith("dm:")) return null;
  const parts = channel.slice(3).split("~");
  return parts.length === 2 && parts.every((p) => SUBJECT.test(p)) && parts[0] < parts[1] ? [parts[0], parts[1]] : null;
};

const input = z
  .object({
    channel: z.string().trim().min(1).max(160),
    kind: z.enum(["TEXT", "QUICK", "PHOTO", "VOICE", "LOCATION"]).default("TEXT"),
    body: z.string().trim().max(MAX_BODY, `${MAX_BODY} caractères au plus`).default(""),
    // Compatibilité étape 4 : quick: true vaut kind QUICK.
    quick: z.boolean().optional(),
    // Photo ou son en base64, avec son type.
    data: z.string().max(Math.ceil((PHOTO_MAX_BYTES * 4) / 3) + 8, "Fichier trop lourd").optional(),
    contentType: z.string().max(60).optional(),
    durationMs: z.number().int().min(1).max(VOICE_MAX_MS, "Message vocal de 60 secondes au plus").optional(),
    latitude: z.number().min(-90).max(90).optional(),
    longitude: z.number().min(-180).max(180).optional(),
  })
  .superRefine((v, ctx) => {
    const kind = v.quick ? "QUICK" : v.kind;
    if ((kind === "TEXT" || kind === "QUICK") && !v.body) ctx.addIssue({ code: "custom", message: "Message vide" });
    if ((kind === "PHOTO" || kind === "VOICE") && (!v.data || !v.contentType)) ctx.addIssue({ code: "custom", message: "Fichier manquant" });
    if (kind === "LOCATION" && (v.latitude == null || v.longitude == null)) ctx.addIssue({ code: "custom", message: "Position manquante" });
  });

// Message automatique dans le fil de l'équipe (statut choisi ou corrigé). Fausse base sans la table : rien.
export async function postBot(prisma: PrismaClient, body: string, channel = TEAM_CHANNEL, now = new Date()) {
  const table = (prisma as Partial<PrismaClient>).teamMessage;
  if (!table) return;
  await table.create({ data: { channel, author: "bot", authorName: "Zedeka", kind: "BOT", body: body.slice(0, MAX_BODY), createdAt: now } }).catch(() => {});
}

// Membres de l'équipe joignables : bureau actif et livreurs salariés approuvés. Nom affiché par sujet.
async function teamDirectory(prisma: PrismaClient) {
  const [staff, drivers] = await Promise.all([
    prisma.teamMember.findMany({ where: { active: true }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } }),
    prisma.driver.findMany({ where: { employment: "STAFF", status: "APPROVED", active: true, deletedAt: null }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  return [
    ...staff.map((m) => ({ subject: `staff:${m.id}`, name: m.name, kind: "STAFF" as const })),
    ...drivers.map((d) => ({ subject: `driver:${d.id}`, name: d.name, kind: "DRIVER" as const })),
  ];
}

// Le fil existe-t-il, et cette personne peut-elle le lire ?
async function channelOk(prisma: PrismaClient, channel: string, me: Author): Promise<boolean> {
  if (channel === TEAM_CHANNEL) return true;
  if (ORDER_CHANNEL.test(channel)) return (await prisma.order.count({ where: { code: channel.slice("order:".length) } })) > 0;
  const pair = dmMembers(channel);
  if (!pair || !pair.includes(me.subject)) return false;
  const other = pair[0] === me.subject ? pair[1] : pair[0];
  // « staff:admin » (directeur au mot de passe) n'est pas dans l'annuaire : joignable quand même.
  if (other === "staff:admin") return true;
  return (await teamDirectory(prisma)).some((m) => m.subject === other);
}

const VIEW = { id: true, author: true, authorName: true, kind: true, body: true, fileType: true, durationMs: true, latitude: true, longitude: true, createdAt: true } as const;
type Row = { id: string; author: string; authorName: string; kind: string; body: string; fileType: string | null; durationMs: number | null; latitude: number | null; longitude: number | null; createdAt: Date };
const view = (m: Row) => ({ ...m, hasFile: m.kind === "PHOTO" || m.kind === "VOICE" });

// Messages d'un fil, du plus ancien au plus récent : les 100 derniers, ou ceux après `after` (relecture).
export async function readMessages(prisma: PrismaClient, channel: string, after: Date | null) {
  const rows = await prisma.teamMessage.findMany({ where: { channel, ...(after ? { createdAt: { gt: after } } : {}) }, orderBy: { createdAt: "desc" }, take: PAGE, select: VIEW });
  return rows.reverse().map(view);
}

// Fils ouverts : l'équipe, mes messages privés, puis les courses dont on a parlé ces dernières 24 h.
export async function listChannels(prisma: PrismaClient, me: Author, now = new Date()) {
  const since = new Date(now.getTime() - 24 * 3_600_000);
  const [team, recent, dms, directory] = await Promise.all([
    prisma.teamMessage.findFirst({ where: { channel: TEAM_CHANNEL }, orderBy: { createdAt: "desc" }, select: { authorName: true, body: true, kind: true, createdAt: true } }),
    prisma.teamMessage.groupBy({ by: ["channel"], where: { channel: { startsWith: "order:" }, createdAt: { gte: since } }, _max: { createdAt: true }, _count: { _all: true } }),
    prisma.teamMessage.groupBy({ by: ["channel"], where: { channel: { startsWith: "dm:", contains: me.subject } }, _max: { createdAt: true }, _count: { _all: true } }),
    teamDirectory(prisma),
  ]);
  const names = new Map(directory.map((m) => [m.subject, m.name]));
  const byLast = <T extends { _max: { createdAt: Date | null } }>(a: T, b: T) => (b._max.createdAt?.getTime() ?? 0) - (a._max.createdAt?.getTime() ?? 0);
  const privates = dms
    .filter((r) => dmMembers(r.channel)?.includes(me.subject))
    .sort(byLast)
    .slice(0, 30)
    .map((r) => {
      const pair = dmMembers(r.channel)!;
      const other = pair[0] === me.subject ? pair[1] : pair[0];
      return { channel: r.channel, title: names.get(other) ?? (other === "staff:admin" ? "Direction" : "Ancien membre"), private: true, count: r._count._all, lastAt: r._max.createdAt };
    });
  const orders = recent
    .sort(byLast)
    .slice(0, 20)
    .map((r) => ({ channel: r.channel, title: `Course ${r.channel.slice("order:".length)}`, count: r._count._all, lastAt: r._max.createdAt }));
  return [{ channel: TEAM_CHANNEL, title: "Équipe", last: team ?? null }, ...privates, ...orders];
}

class ChatError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Qui reçoit la notification d'un message (sauf l'auteur).
async function recipients(prisma: PrismaClient, channel: string, author: string): Promise<string[]> {
  const pair = dmMembers(channel);
  if (pair) return pair.filter((s) => s !== author);
  return (await teamDirectory(prisma)).map((m) => m.subject).filter((s) => s !== author);
}

const preview = (kind: string, body: string) => (kind === "PHOTO" ? "📷 Photo" : kind === "VOICE" ? "🎤 Message vocal" : kind === "LOCATION" ? "📍 Position partagée" : body);

async function notify(prisma: PrismaClient, notifier: Notifier | null, channel: string, author: Author, kind: string, body: string) {
  if (!notifier) return;
  const to = await recipients(prisma, channel, author.subject);
  const where = dmMembers(channel) ? "" : channel === TEAM_CHANNEL ? " · Équipe" : ` · Course ${channel.slice("order:".length)}`;
  const payload = (url: string) => ({ title: `${author.name}${where}`, body: preview(kind, body).slice(0, 140), url, tag: `team-chat:${channel}` });
  await Promise.all(
    to.map((s) => {
      const [role, id] = s.split(":");
      return role === "driver"
        ? notifier.push("driver", id, payload(`/livreur/messages?fil=${encodeURIComponent(channel)}`)).catch(() => 0)
        : notifier.push("admin", id, payload(`/admin/messages-equipe?fil=${encodeURIComponent(channel)}`)).catch(() => 0);
    }),
  );
}

export async function sendMessage(prisma: PrismaClient, deps: ChatDeps, author: Author, body: unknown, now = new Date()) {
  const parsed = input.safeParse(body);
  if (!parsed.success) throw new ChatError(400, firstError(parsed.error));
  const v = parsed.data;
  const kind = v.quick ? "QUICK" : v.kind;
  if (!(await channelOk(prisma, v.channel, author))) throw new ChatError(404, "Fil introuvable");
  let fileKey: string | null = null;
  let fileType: string | null = null;
  if (kind === "PHOTO" || kind === "VOICE") {
    const type = v.contentType!.split(";")[0].trim().toLowerCase();
    const allowed = kind === "PHOTO" ? PHOTO_TYPES : VOICE_TYPES;
    if (!allowed.includes(type)) throw new ChatError(400, kind === "PHOTO" ? "Photo JPEG, PNG ou WebP" : "Format de son non pris en charge");
    const bytes = Uint8Array.from(Buffer.from(v.data!, "base64"));
    const max = kind === "PHOTO" ? PHOTO_MAX_BYTES : VOICE_MAX_BYTES;
    if (!bytes.length || bytes.length > max) throw new ChatError(400, kind === "PHOTO" ? "Photo de 2 Mo au plus" : "Message vocal trop long");
    fileKey = `team-chat/${now.getTime()}-${crypto.randomUUID()}`;
    fileType = type;
    await deps.files.put(fileKey, bytes, type);
  }
  const created = await prisma.teamMessage.create({
    data: {
      channel: v.channel,
      author: author.subject,
      authorName: author.name,
      kind,
      body: v.body,
      fileKey,
      fileType,
      durationMs: kind === "VOICE" ? (v.durationMs ?? null) : null,
      latitude: kind === "LOCATION" ? v.latitude! : null,
      longitude: kind === "LOCATION" ? v.longitude! : null,
      createdAt: now,
    },
    select: VIEW,
  });
  await notify(prisma, deps.notifier, v.channel, author, kind, v.body).catch(() => {});
  return view(created);
}

const parseAfter = (raw: unknown): Date | null => {
  if (typeof raw !== "string" || !raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
};

// Routes communes à l'admin et à l'appli des salariés. `who` donne l'auteur, ou null (indépendant : refusé).
function mount(router: Router, prisma: PrismaClient, deps: ChatDeps, who: (res: Response) => Promise<Author | null>) {
  const deny = (res: Response) => void res.status(403).json({ error: "Réservé à l'équipe" });
  router.get("/equipe/channels", async (_req, res) => {
    const me = await who(res);
    if (!me) return deny(res);
    res.json({ channels: await listChannels(prisma, me) });
  });
  // Personnes à qui écrire en privé (soi exclu).
  router.get("/equipe/contacts", async (_req, res) => {
    const me = await who(res);
    if (!me) return deny(res);
    const list = (await teamDirectory(prisma)).filter((m) => m.subject !== me.subject).map((m) => ({ ...m, channel: dmChannel(me.subject, m.subject) }));
    res.json({ contacts: list });
  });
  router.get("/equipe/messages", async (req, res) => {
    const me = await who(res);
    if (!me) return deny(res);
    const channel = typeof req.query.channel === "string" ? req.query.channel : TEAM_CHANNEL;
    if (!(await channelOk(prisma, channel, me))) return void res.status(404).json({ error: "Fil introuvable" });
    res.json({ me: me.subject, quick: QUICK_REPLIES, messages: await readMessages(prisma, channel, parseAfter(req.query.after)) });
  });
  router.get("/equipe/messages/:id/file", async (req, res) => {
    const me = await who(res);
    if (!me) return deny(res);
    const m = await prisma.teamMessage.findUnique({ where: { id: String(req.params.id) }, select: { channel: true, fileKey: true, fileType: true } });
    if (!m?.fileKey || !(await channelOk(prisma, m.channel, me))) return void res.status(404).json({ error: "Fichier introuvable" });
    const file = await deps.files.get(m.fileKey);
    if (!file) return void res.status(404).json({ error: "Fichier introuvable" });
    // Type repris de la liste acceptée à l'envoi (jamais du HTML), sans deviner le contenu (nosniff).
    const type = [...PHOTO_TYPES, ...VOICE_TYPES].includes(m.fileType ?? "") ? m.fileType! : "application/octet-stream";
    res.set({ "Content-Type": type, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Disposition": "inline" });
    res.end(Buffer.from(file.body instanceof Uint8Array ? file.body : new Uint8Array(file.body)));
  });
  router.post("/equipe/messages", async (req, res) => {
    const me = await who(res);
    if (!me) return deny(res);
    try {
      res.json({ message: await sendMessage(prisma, deps, me, req.body) });
    } catch (e) {
      if (e instanceof ChatError) return void res.status(e.status).json({ error: e.message });
      throw e;
    }
  });
}

export function teamChatAdminRoutes(router: Router, prisma: PrismaClient, deps: ChatDeps) {
  mount(router, prisma, deps, async (res) => {
    const s = res.locals.staff as Staff;
    return { subject: `staff:${s.id ?? "admin"}`, name: s.name };
  });
}

export function teamChatDriverRoutes(router: Router, prisma: PrismaClient, deps: ChatDeps) {
  mount(router, prisma, deps, async (res) => {
    const id = res.locals.driverId as string;
    const d = await prisma.driver.findUnique({ where: { id }, select: { name: true, employment: true } });
    return d?.employment === "STAFF" ? { subject: `driver:${id}`, name: d.name } : null;
  });
}
