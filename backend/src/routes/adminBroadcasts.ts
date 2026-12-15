import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  AUDIENCE_LABELS,
  AUDIENCES,
  buildAudience,
  costPerMessage,
  DEFAULT_DAILY_LIMIT,
  estimateCost,
  isTestNumber,
  parseParams,
  renderParams,
  renderText,
  sentLast24h,
  type BroadcastRunner,
  type TemplateSource,
} from "../broadcasts.js";
import { normalizePhone } from "../customer.js";
import type { Staff } from "../team.js";
import { firstError } from "../util.js";

// Envois groupés WhatsApp (src/broadcasts.ts). L'équipe prépare (groupe, modèle, variables, heure) ; seul le directeur
// valide, en tapant OK. Un essai part seulement vers les numéros d'essai de l'équipe (BIRD_BOT_TEST_NUMBERS).

export type BroadcastConfig = BroadcastRunner & { templates: TemplateSource | null };

const paramSpec = z.object({ kind: z.enum(["fixed", "name"]), value: z.string().trim().min(1, "Chaque variable doit avoir un texte (de secours pour le nom)").max(200) });
const draftInput = z.object({
  name: z.string().trim().min(2, "Donnez un nom à l'envoi").max(100),
  templateSlug: z.string().trim().min(1, "Choisissez un modèle").max(200),
  language: z.string().trim().min(2).max(10).default("fr"),
  category: z.string().trim().max(30).nullish(),
  preview: z.string().max(4000).nullish(),
  params: z.record(z.string(), paramSpec).default({}),
  audience: z.enum(AUDIENCES),
  list: z.string().max(200_000).optional(),
  scheduledAt: z.string().datetime({ offset: true }).nullish(),
});

const staffName = (s: Staff) => s.name || "admin";

export function adminBroadcastsRouter(prisma: PrismaClient, config: BroadcastConfig | null) {
  const router = Router();
  const dailyLimit = config?.dailyLimit ?? DEFAULT_DAILY_LIMIT;

  router.get("/broadcasts", async (_req, res) => {
    const now = new Date();
    const [items, counts, sent24h, optOuts] = await Promise.all([
      prisma.whatsappBroadcast.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
      prisma.whatsappBroadcastRecipient.groupBy({ by: ["broadcastId", "status"], _count: { _all: true } }),
      sentLast24h(prisma, now),
      prisma.whatsappOptOut.count(),
    ]);
    const byId = new Map<string, Record<string, number>>();
    for (const c of counts) byId.set(c.broadcastId, { ...(byId.get(c.broadcastId) ?? {}), [c.status]: c._count._all });
    res.json({
      config: {
        ready: Boolean(config?.send) && config?.mode !== "off",
        templates: Boolean(config?.templates),
        mode: config?.mode ?? "off",
        hasTestNumbers: (config?.testNumbers.length ?? 0) > 0,
        dailyLimit,
        sentLast24h: sent24h,
        optOuts,
      },
      audiences: AUDIENCES.map((id) => ({ id, label: AUDIENCE_LABELS[id] })),
      items: items.map((b) => {
        const c = byId.get(b.id) ?? {};
        const total = Object.values(c).reduce((a, n) => a + n, 0);
        return { ...b, params: parseParams(b.params), audienceLabel: AUDIENCE_LABELS[b.audience as keyof typeof AUDIENCE_LABELS] ?? b.audience, total, counts: c, cost: estimateCost(b.category, total) };
      }),
    });
  });

  router.get("/broadcasts/templates", async (_req, res) => {
    if (!config?.templates) {
      res.status(503).json({ error: "Bird n'est pas branché (clé BIRD_API_KEY absente)" });
      return;
    }
    try {
      const list = await config.templates();
      res.json(list.map((t) => ({ ...t, costPerMessage: costPerMessage(t.category) })));
    } catch (e) {
      res.status(502).json({ error: `Modèles illisibles chez Bird : ${e instanceof Error ? e.message : String(e)}` });
    }
  });

  // Combien de personnes dans ce groupe, avant de préparer l'envoi.
  router.post("/broadcasts/audience", async (req, res) => {
    const parsed = z.object({ audience: z.enum(AUDIENCES), list: z.string().max(200_000).optional() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const { recipients, invalid } = await buildAudience(prisma, parsed.data.audience, parsed.data.list);
    const stopped = recipients.length ? await prisma.whatsappOptOut.count({ where: { phone: { in: recipients.map((r) => r.phone) } } }) : 0;
    res.json({ count: recipients.length, optedOut: stopped, invalid: invalid.slice(0, 20), invalidCount: invalid.length, sample: recipients.slice(0, 5) });
  });

  // Brouillon : la liste des destinataires est figée ici (STOP retirés), rien n'est envoyé.
  router.post("/broadcasts", async (req, res) => {
    const parsed = draftInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: firstError(parsed.error) });
      return;
    }
    const d = parsed.data;
    const { recipients } = await buildAudience(prisma, d.audience, d.list);
    const stopped = new Set(
      recipients.length ? (await prisma.whatsappOptOut.findMany({ where: { phone: { in: recipients.map((r) => r.phone) } }, select: { phone: true } })).map((o) => o.phone) : [],
    );
    const kept = recipients.filter((r) => !stopped.has(r.phone));
    if (!kept.length) {
      res.status(400).json({ error: "Personne à qui envoyer dans ce groupe" });
      return;
    }
    const created = await prisma.whatsappBroadcast.create({
      data: {
        name: d.name,
        templateSlug: d.templateSlug,
        language: d.language,
        category: d.category ?? null,
        preview: d.preview ?? null,
        params: JSON.stringify(d.params),
        audience: d.audience,
        scheduledAt: d.scheduledAt ? new Date(d.scheduledAt) : null,
        createdBy: staffName(res.locals.staff as Staff),
      },
    });
    // D1 limite la taille d'une requête : la liste part par paquets.
    for (let i = 0; i < kept.length; i += 50) {
      await prisma.whatsappBroadcastRecipient.createMany({ data: kept.slice(i, i + 50).map((r) => ({ broadcastId: created.id, phone: r.phone, name: r.name })) });
    }
    res.status(201).json({ id: created.id, total: kept.length, skippedStop: stopped.size, cost: estimateCost(d.category, kept.length) });
  });

  router.get("/broadcasts/optouts", async (_req, res) => {
    res.json(await prisma.whatsappOptOut.findMany({ orderBy: { createdAt: "desc" }, take: 500 }));
  });

  router.post("/broadcasts/optouts", async (req, res) => {
    const phone = normalizePhone(typeof req.body?.phone === "string" ? req.body.phone : "");
    if (!phone) {
      res.status(400).json({ error: "Numéro du Togo invalide" });
      return;
    }
    await prisma.whatsappOptOut.upsert({ where: { phone }, update: {}, create: { phone, reason: `Ajouté par ${staffName(res.locals.staff as Staff)}`, source: "MANUAL" } });
    res.json({ ok: true });
  });

  // Retirer un numéro de la liste : directeur seul, et jamais un STOP écrit par la personne (audit du 15 décembre 2026).
  router.delete("/broadcasts/optouts/:phone", async (req, res) => {
    const staff = res.locals.staff as Staff | undefined;
    if (staff && staff.role !== "DIRECTOR") {
      res.status(403).json({ error: "Seul le directeur retire un numéro de la liste" });
      return;
    }
    const phone = String(req.params.phone);
    const row = await prisma.whatsappOptOut.findUnique({ where: { phone } });
    if (row?.source === "INBOUND") {
      res.status(409).json({ error: "Cette personne a demandé STOP elle-même : son numéro reste dans la liste" });
      return;
    }
    await prisma.whatsappOptOut.deleteMany({ where: { phone, source: { not: "INBOUND" } } });
    res.json({ ok: true });
  });

  router.get("/broadcasts/:id", async (req, res) => {
    const b = await prisma.whatsappBroadcast.findUnique({ where: { id: String(req.params.id) } });
    if (!b) {
      res.status(404).json({ error: "Envoi introuvable" });
      return;
    }
    const [recipients, counts] = await Promise.all([
      prisma.whatsappBroadcastRecipient.findMany({ where: { broadcastId: b.id }, orderBy: [{ status: "asc" }, { phone: "asc" }], take: 500 }),
      prisma.whatsappBroadcastRecipient.groupBy({ by: ["status"], where: { broadcastId: b.id }, _count: { _all: true } }),
    ]);
    const c = Object.fromEntries(counts.map((x) => [x.status, x._count._all]));
    const total = Object.values(c).reduce((a, n) => a + n, 0);
    const params = parseParams(b.params);
    const first = recipients[0] ?? { name: null };
    res.json({
      ...b,
      params,
      audienceLabel: AUDIENCE_LABELS[b.audience as keyof typeof AUDIENCE_LABELS] ?? b.audience,
      total,
      counts: c,
      cost: estimateCost(b.category, total),
      example: b.preview ? renderText(b.preview, renderParams(params, first)) : null,
      recipients,
    });
  });

  router.delete("/broadcasts/:id", async (req, res) => {
    const b = await prisma.whatsappBroadcast.findUnique({ where: { id: String(req.params.id) }, select: { status: true } });
    if (!b) {
      res.status(404).json({ error: "Envoi introuvable" });
      return;
    }
    if (b.status !== "DRAFT" && b.status !== "CANCELED") {
      res.status(409).json({ error: "Seul un brouillon ou un envoi annulé se supprime" });
      return;
    }
    await prisma.whatsappBroadcast.delete({ where: { id: String(req.params.id) } });
    res.json({ ok: true });
  });

  // Essai : un seul message, seulement vers un numéro d'essai de l'équipe.
  router.post("/broadcasts/:id/test", async (req, res) => {
    const b = await prisma.whatsappBroadcast.findUnique({ where: { id: String(req.params.id) } });
    if (!b) {
      res.status(404).json({ error: "Envoi introuvable" });
      return;
    }
    if (!config?.send) {
      res.status(503).json({ error: "Bird n'est pas branché (clé ou numéro d'envoi absent)" });
      return;
    }
    const phone = normalizePhone(typeof req.body?.phone === "string" ? req.body.phone : "");
    if (!phone || !isTestNumber(phone, config.testNumbers)) {
      res.status(400).json({ error: "L'essai part seulement vers un numéro d'essai de l'équipe (réglage BIRD_BOT_TEST_NUMBERS)" });
      return;
    }
    try {
      // Fonction sortie de « config » : l'analyse Semgrep lisait « config.send » comme la réponse HTTP (res.send).
      const sendTemplate = config.send;
      await sendTemplate(phone, b.templateSlug, b.language, renderParams(parseParams(b.params), { name: null }));
      res.json({ ok: true });
    } catch (e) {
      // Raison de Bird dans les journaux ; à l'écran, un message fixe.
      console.error("envois groupés : essai", e);
      res.status(502).json({ error: "Bird a refusé l'essai (modèle pas encore approuvé par Meta, ou numéro injoignable)" });
    }
  });

  // Validation par le directeur : il tape OK. L'envoi part à l'heure prévue (ou tout de suite), par le cron.
  router.post("/broadcasts/:id/approve", async (req, res) => {
    const staff = res.locals.staff as Staff;
    if (staff.role !== "DIRECTOR") {
      res.status(403).json({ error: "Seul le directeur valide un envoi groupé" });
      return;
    }
    if (String(req.body?.confirm ?? "").trim().toUpperCase() !== "OK") {
      res.status(400).json({ error: "Tapez OK pour valider l'envoi" });
      return;
    }
    if (!config?.send || config.mode === "off") {
      res.status(503).json({ error: "Bird n'est pas prêt à envoyer (clé, numéro ou robot coupé)" });
      return;
    }
    const scheduled = typeof req.body?.scheduledAt === "string" && !Number.isNaN(Date.parse(req.body.scheduledAt)) ? new Date(req.body.scheduledAt) : undefined;
    const done = await prisma.whatsappBroadcast.updateMany({
      where: { id: String(req.params.id), status: "DRAFT" },
      data: { status: "APPROVED", approvedBy: staffName(staff), approvedAt: new Date(), ...(scheduled ? { scheduledAt: scheduled } : {}) },
    });
    if (!done.count) {
      res.status(409).json({ error: "Cet envoi n'est plus un brouillon" });
      return;
    }
    res.json({ ok: true });
  });

  // Arrêt : ce qui n'est pas encore parti ne partira pas.
  router.post("/broadcasts/:id/cancel", async (req, res) => {
    const id = String(req.params.id);
    const done = await prisma.whatsappBroadcast.updateMany({ where: { id, status: { in: ["APPROVED", "SENDING"] } }, data: { status: "CANCELED", finishedAt: new Date() } });
    if (!done.count) {
      res.status(409).json({ error: "Cet envoi n'est pas en cours" });
      return;
    }
    await prisma.whatsappBroadcastRecipient.updateMany({ where: { broadcastId: id, status: "PENDING" }, data: { status: "SKIPPED", error: `Envoi annulé par ${staffName(res.locals.staff as Staff)}` } });
    res.json({ ok: true });
  });

  return router;
}
