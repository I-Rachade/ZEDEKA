import { randomBytes } from "node:crypto";
import { Router, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { firstError } from "./util.js";

// Tablette d'avis : posée à la sortie du restaurant, ouverte sur /avis/<token>. Le client note le goût, la rapidité,
// l'accueil et la propreté (1 à 5), avec un commentaire et un prénom facultatifs. Les avis ne sont montrés qu'au
// restaurant (page « Avis clients ») et à Zedeka, jamais aux autres clients.

export const FEEDBACK_QUESTIONS = ["taste", "speed", "welcome", "cleanliness"] as const;
export type FeedbackKey = (typeof FEEDBACK_QUESTIONS)[number];

// Préfixe « a » et 16 caractères aléatoires (96 bits) : distinct d'un lien de borne ou d'un QR code de table.
export const newFeedbackToken = () => `a${randomBytes(12).toString("base64url")}`;
export const isFeedbackToken = (t: unknown): t is string => typeof t === "string" && /^a[A-Za-z0-9_-]{16}$/.test(t);

const score = z.number().int().min(1, "Note de 1 à 5").max(5, "Note de 1 à 5");
const feedbackInput = z.object({
  taste: score,
  speed: score,
  welcome: score,
  cleanliness: score,
  comment: z.string().trim().max(500).optional(),
  name: z.string().trim().max(60).optional(),
});

type Row = Record<FeedbackKey, number>;

// Moyennes (une décimale) et nombre d'avis.
export function summarize(rows: Row[]) {
  const avg = (k: FeedbackKey) => (rows.length ? Math.round((rows.reduce((s, r) => s + r[k], 0) / rows.length) * 10) / 10 : null);
  const each = Object.fromEntries(FEEDBACK_QUESTIONS.map((k) => [k, avg(k)])) as Record<FeedbackKey, number | null>;
  const overall = rows.length ? Math.round((rows.reduce((s, r) => s + (r.taste + r.speed + r.welcome + r.cleanliness) / 4, 0) / rows.length) * 10) / 10 : null;
  return { count: rows.length, overall, ...each };
}

// Routes publiques de la tablette.
export function feedbackPublicRouter(prisma: PrismaClient) {
  const router = Router();
  const find = (token: string) =>
    isFeedbackToken(token) ? prisma.restaurant.findUnique({ where: { feedbackToken: token }, select: { id: true, name: true, logoUrl: true, active: true, feedbackEnabled: true } }) : null;

  router.get("/avis/:token", async (req, res) => {
    const r = await find(req.params.token);
    if (!r || !r.active || !r.feedbackEnabled) {
      res.status(404).json({ error: "Tablette d'avis introuvable" });
      return;
    }
    res.json({ restaurant: { name: r.name, logoUrl: r.logoUrl } });
  });

  router.post("/avis/:token", async (req, res) => {
    const r = await find(req.params.token);
    if (!r || !r.active || !r.feedbackEnabled) {
      res.status(404).json({ error: "Tablette d'avis introuvable" });
      return;
    }
    const parsed = feedbackInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const { comment, name, ...scores } = parsed.data;
    await prisma.restaurantFeedback.create({ data: { restaurantId: r.id, ...scores, comment: comment || null, name: name || null } });
    res.status(201).json({ ok: true });
  });

  return router;
}

// Espace restaurant (gérant et manageuse) : lien de la tablette, moyennes sur 7 et 30 jours, derniers commentaires.
export function feedbackPanelRouter(prisma: PrismaClient, me: (res: Response) => string) {
  const router = Router();
  const link = async (id: string) => ({ token: (await prisma.restaurant.findUnique({ where: { id }, select: { feedbackToken: true } }))?.feedbackToken ?? null });

  router.get("/", async (_req, res) => {
    const restaurantId = me(res);
    const now = Date.now();
    const since30 = new Date(now - 30 * 86_400_000);
    const since7 = new Date(now - 7 * 86_400_000);
    const select = { taste: true, speed: true, welcome: true, cleanliness: true, createdAt: true } as const;
    const [rows, latest, token] = await Promise.all([
      prisma.restaurantFeedback.findMany({ where: { restaurantId, createdAt: { gte: since30 } }, select }),
      prisma.restaurantFeedback.findMany({ where: { restaurantId }, orderBy: { createdAt: "desc" }, take: 50 }),
      link(restaurantId),
    ]);
    res.json({ ...token, last30: summarize(rows), last7: summarize(rows.filter((r) => r.createdAt >= since7)), latest });
  });

  router.post("/link", async (_req, res) => {
    const id = me(res);
    await prisma.restaurant.update({ where: { id }, data: { feedbackToken: newFeedbackToken() } });
    res.status(201).json(await link(id));
  });

  router.delete("/link", async (_req, res) => {
    const id = me(res);
    await prisma.restaurant.update({ where: { id }, data: { feedbackToken: null } });
    res.json(await link(id));
  });

  return router;
}

export { feedbackInput };
