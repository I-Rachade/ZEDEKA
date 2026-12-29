import { createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { LivePublisher } from "../live.js";
import { limitFor, type Limiter } from "../rateLimit.js";
import { effectOf } from "../sync/effects.js";
import { mergeOrderRow } from "../sync/merge.js";
import { chunks, normalizeRow, selectByIds, upsertStatement, type Row } from "../sync/rows.js";
import { applyRank, CLOUD_ONLY_FIELDS, DELTA_FIELDS, modelOf, modelsFor, ownerWhere, type OwnerKind, type SyncedModel } from "../sync/scope.js";

// Synchronisation des serveurs locaux (restaurant, boutique ou marchand) avec le cloud (serveur-local/README.md, « Synchronisation »).
// Routes du cloud appelées par le serveur local (jeton du serveur dans Authorization) :
//   POST /api/sync/pair             code d'une heure donné par l'équipe → jeton du serveur local
//   GET  /api/sync/snapshot/start   début du premier téléchargement : curseur du journal à reprendre ensuite
//   GET  /api/sync/snapshot         lignes d'une table du propriétaire, par pages
//   GET  /api/sync/pull?since=      changements du cloud depuis le curseur (journal SyncLog)
//   POST /api/sync/push             changements du serveur local (son journal box_outbox)
// Et pour l'équipe : liste des serveurs locaux, nouveau code d'appairage, retrait (adminLocalServersRouter).

export const PAIRING_TTL_MS = 60 * 60 * 1000;
export const PULL_LIMIT = 500;
export const SNAPSHOT_PAGE = 500;
export const PUSH_LIMIT = 100;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const hashBoxToken = (token: string) => createHash("sha256").update(token).digest("hex");

export function pairingCode(): string {
  const bytes = randomBytes(8);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

type Box = { id: string; ownerId: string; kind: OwnerKind };

// Colonnes de chaque table (PRAGMA table_info), gardées pour la vie du processus.
const columnCache = new WeakMap<PrismaClient, Map<string, Set<string>>>();
async function columnsOf(prisma: PrismaClient, model: string): Promise<Set<string>> {
  let cache = columnCache.get(prisma);
  if (!cache) columnCache.set(prisma, (cache = new Map()));
  const known = cache.get(model);
  if (known) return known;
  const rows = await prisma.$queryRawUnsafe<{ name: string }[]>(`PRAGMA table_info("${model}")`);
  const set = new Set(rows.map((r) => r.name));
  cache.set(model, set);
  return set;
}

async function rowsByIds(prisma: PrismaClient, model: string, ids: string[]): Promise<Map<string, Row>> {
  const out = new Map<string, Row>();
  for (const part of chunks(ids, 90)) {
    const rows = await prisma.$queryRawUnsafe<Row[]>(selectByIds(model, part.length), ...part);
    for (const r of rows) out.set(String(r.id), normalizeRow(r));
  }
  return out;
}

// Propriétaire d'une ligne (déjà en base ou reçue) : colonne, ou ligne parente lue dans la base du cloud.
async function ownerOf(prisma: PrismaClient, m: SyncedModel, row: Row): Promise<string | null> {
  if (!m.owner) return null;
  if ("column" in m.owner) return row[m.owner.column] == null ? null : String(row[m.owner.column]);
  if ("child" in m.owner) {
    const found = await prisma.$queryRawUnsafe<{ id: string }[]>(`SELECT "id" FROM "${m.owner.child}" WHERE "${m.owner.childFk}" = ?`, row.id);
    return found[0]?.id ?? null;
  }
  const parentId = row[m.owner.fk];
  if (parentId == null) return null;
  const found = await prisma.$queryRawUnsafe<{ owner: string | null }[]>(`SELECT "${m.owner.parentColumn}" AS "owner" FROM "${m.owner.parent}" WHERE "id" = ?`, parentId);
  return found[0]?.owner ?? null;
}

async function authBox(prisma: PrismaClient, req: Request, res: Response): Promise<Box | null> {
  const header = req.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const box = token && token.length <= 100 ? await prisma.boxDevice.findUnique({ where: { tokenHash: hashBoxToken(token) }, select: { id: true, restaurantId: true, merchantId: true, revokedAt: true } }) : null;
  const ownerId = box?.restaurantId ?? box?.merchantId;
  if (!box || box.revokedAt || !ownerId) {
    res.status(401).json({ error: "Serveur local inconnu ou retiré", revoked: !!box?.revokedAt });
    return null;
  }
  return { id: box.id, ownerId, kind: box.restaurantId ? "restaurant" : "merchant" };
}

const pairBody = z.object({
  code: z.string().trim().toUpperCase().length(8),
  name: z.string().trim().min(1).max(60).optional(),
  version: z.string().max(20).optional(),
  schemaVersion: z.string().max(80).optional(),
});

const changeSchema = z.object({
  id: z.string().min(1).max(120),
  model: z.string().min(1).max(40),
  rowId: z.string().min(1).max(60),
  op: z.enum(["UPSERT", "DELETE"]),
  at: z.string().datetime(),
  data: z.record(z.string(), z.unknown()).optional(),
});
const pushBody = z.object({
  sentAt: z.string().datetime(),
  pending: z.number().int().min(0).max(10_000_000).optional(),
  version: z.string().max(20).optional(),
  schemaVersion: z.string().max(80).optional(),
  changes: z.array(changeSchema).max(PUSH_LIMIT),
});
type PushChange = z.infer<typeof changeSchema>;

export function localServerRouter(prisma: PrismaClient, opts: { publish?: LivePublisher; now?: () => Date; limiter?: Limiter } = {}) {
  const router = Router();
  const now = opts.now ?? (() => new Date());
  // Plafond par adresse : un serveur local fait environ 25 requêtes par minute, plus les pages d'un rechargement complet.
  const syncLimit = limitFor(["GET", "POST"], opts.limiter);
  router.use("/sync", function syncRateLimit(req, res, next) {
    syncLimit(req, res, next);
  });

  router.post("/sync/pair", async (req, res) => {
    const parsed = pairBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Code d'appairage invalide" });
      return;
    }
    const box = await prisma.boxDevice.findUnique({ where: { pairingCode: parsed.data.code }, include: { restaurant: { select: { id: true, name: true, slug: true } }, merchant: { select: { id: true, shopName: true } } } });
    if (!box || box.revokedAt || !box.pairingExpiresAt || box.pairingExpiresAt.getTime() < now().getTime()) {
      res.status(404).json({ error: "Code inconnu ou expiré : demandez un nouveau code à l'équipe Zedeka" });
      return;
    }
    const token = randomBytes(32).toString("base64url");
    await prisma.boxDevice.update({
      where: { id: box.id },
      data: {
        tokenHash: hashBoxToken(token),
        pairingCode: null,
        pairingExpiresAt: null,
        pairedAt: now(),
        lastSeenAt: now(),
        ...(parsed.data.name ? { name: parsed.data.name } : {}),
        version: parsed.data.version ?? null,
        schemaVersion: parsed.data.schemaVersion ?? null,
      },
    });
    const owner = box.restaurant
      ? { kind: "restaurant", id: box.restaurant.id, name: box.restaurant.name, slug: box.restaurant.slug }
      : { kind: "merchant", id: box.merchant?.id ?? "", name: box.merchant?.shopName ?? "", slug: null };
    res.json({ boxId: box.id, token, owner, cloudNow: now().toISOString() });
  });

  router.get("/sync/snapshot/start", async (req, res) => {
    const box = await authBox(prisma, req, res);
    if (!box) return;
    const max = await prisma.$queryRawUnsafe<{ seq: number | null }[]>(`SELECT MAX("seq") AS "seq" FROM "SyncLog"`);
    res.json({ cursor: Number(max[0]?.seq ?? 0), models: modelsFor(box.kind).map((m) => m.model), cloudNow: now().toISOString() });
  });

  router.get("/sync/snapshot", async (req, res) => {
    const box = await authBox(prisma, req, res);
    if (!box) return;
    const m = modelOf(String(req.query.model ?? ""));
    if (!m) {
      res.status(400).json({ error: "Table inconnue" });
      return;
    }
    const after = String(req.query.after ?? "");
    if (m.kind !== box.kind) {
      res.status(400).json({ error: "Table d'un autre type de commerce" });
      return;
    }
    const where = ownerWhere(m);
    const params: unknown[] = where ? [box.ownerId] : [];
    const sql = `SELECT * FROM "${m.model}" WHERE ${where ?? "1 = 1"} AND "id" > ? ORDER BY "id" LIMIT ${SNAPSHOT_PAGE}`;
    const rows = (await prisma.$queryRawUnsafe<Row[]>(sql, ...params, after)).map(normalizeRow);
    res.json({ rows, next: rows.length === SNAPSHOT_PAGE ? String(rows.at(-1)?.id) : null });
  });

  router.get("/sync/pull", async (req, res) => {
    const box = await authBox(prisma, req, res);
    if (!box) return;
    const since = Math.max(0, Number(req.query.since ?? 0) || 0);
    // Journal élagué au-delà de 30 jours : un serveur local resté éteint plus longtemps recharge tout.
    if (since > 0) {
      const min = await prisma.$queryRawUnsafe<{ seq: number | null }[]>(`SELECT MIN("seq") AS "seq" FROM "SyncLog"`);
      const first = Number(min[0]?.seq ?? 0);
      if (first > since + 1) {
        res.json({ resnapshot: true, changes: [], cursor: since, more: false, cloudNow: now().toISOString() });
        return;
      }
    }
    type Entry = { seq: number; model: string; rowId: string; op: string };
    const mine = await prisma.$queryRawUnsafe<Entry[]>(
      `SELECT "seq", "model", "rowId", "op" FROM "SyncLog" WHERE "ownerId" = ? AND "seq" > ? ORDER BY "seq" LIMIT ${PULL_LIMIT}`,
      box.ownerId,
      since,
    );
    // Tables communes (zones) : seulement pour les serveurs de restaurant.
    const commonModels = modelsFor(box.kind).filter((m) => !m.owner).map((m) => `'${m.model}'`);
    const common = commonModels.length
      ? await prisma.$queryRawUnsafe<Entry[]>(
          `SELECT "seq", "model", "rowId", "op" FROM "SyncLog" WHERE "ownerId" IS NULL AND "model" IN (${commonModels.join(", ")}) AND "seq" > ? ORDER BY "seq" LIMIT ${PULL_LIMIT}`,
          since,
        )
      : [];
    // Une liste coupée à la limite fixe le dernier numéro sûr : au-delà, l'autre liste pourrait sauter des lignes.
    const cut = Math.min(...[mine, common].filter((l) => l.length === PULL_LIMIT).map((l) => Number(l.at(-1)!.seq)), Infinity);
    const entries = [...mine, ...common].map((e) => ({ ...e, seq: Number(e.seq) })).filter((e) => e.seq <= cut).sort((a, b) => a.seq - b.seq);
    const last = new Map<string, Entry>();
    for (const e of entries) last.set(`${e.model}\u0000${e.rowId}`, e);
    const byModel = new Map<string, string[]>();
    for (const e of last.values()) if (e.op === "UPSERT") byModel.set(e.model, [...(byModel.get(e.model) ?? []), e.rowId]);
    const rows = new Map<string, Map<string, Row>>();
    for (const [model, ids] of byModel) if (modelOf(model)) rows.set(model, await rowsByIds(prisma, model, ids));
    const changes = [...last.values()]
      .filter((e) => modelOf(e.model))
      .sort((a, b) => applyRank(a.model) - applyRank(b.model) || a.seq - b.seq)
      .map((e) => {
        const data = e.op === "UPSERT" ? rows.get(e.model)?.get(e.rowId) : undefined;
        return data ? { model: e.model, rowId: e.rowId, op: "UPSERT" as const, data } : { model: e.model, rowId: e.rowId, op: "DELETE" as const };
      });
    const cursor = entries.length ? entries.at(-1)!.seq : since;
    await prisma.boxDevice.update({ where: { id: box.id }, data: { lastPullAt: now(), lastSeenAt: now() } });
    res.json({ changes, cursor, more: cut !== Infinity, cloudNow: now().toISOString() });
  });

  router.post("/sync/push", async (req, res) => {
    const box = await authBox(prisma, req, res);
    if (!box) return;
    const parsed = pushBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Lot invalide" });
      return;
    }
    const { changes, sentAt } = parsed.data;
    // Décalage de l'horloge du serveur local : ses heures sont ramenées à celle du cloud avant de comparer.
    const skew = new Date(sentAt).getTime() - now().getTime();
    const seen = new Set<string>();
    for (const part of chunks(changes.map((c) => c.id), 90)) {
      const rows = await prisma.syncReceipt.findMany({ where: { changeId: { in: part } }, select: { changeId: true } });
      for (const r of rows) seen.add(r.changeId);
    }
    const accepted: string[] = [];
    // Refus : la ligne du cloud est renvoyée, le serveur local la reprend telle quelle (null : elle n'existe pas).
    const rejected: { id: string; reason: string; model: string; rowId: string; row: Row | null }[] = [];
    const reject = async (change: PushChange, reason: string) => {
      const row = modelOf(change.model) ? ((await rowsByIds(prisma, change.model, [change.rowId]).catch(() => null))?.get(change.rowId) ?? null) : null;
      rejected.push({ id: change.id, reason, model: change.model, rowId: change.rowId, row });
    };
    let touched = false;
    for (const change of changes) {
      if (seen.has(change.id)) {
        accepted.push(change.id);
        continue;
      }
      try {
        const reason = await applyPushed(prisma, box, change, skew);
        if (reason) await reject(change, reason);
        else {
          accepted.push(change.id);
          touched = true;
        }
        await prisma.syncReceipt.create({ data: { changeId: change.id, boxId: box.id } }).catch(() => {});
      } catch (e) {
        // Erreur de la base (ligne parente absente…) : refusée, le serveur local reprendra la version du cloud.
        await reject(change, e instanceof Error ? e.message.slice(0, 200) : "Erreur");
      }
    }
    await prisma.boxDevice.update({
      where: { id: box.id },
      data: {
        lastPushAt: now(),
        lastSeenAt: now(),
        clockSkewMs: Math.max(-2_000_000_000, Math.min(2_000_000_000, Math.round(skew))),
        ...(parsed.data.pending !== undefined ? { pending: parsed.data.pending } : {}),
        ...(parsed.data.version ? { version: parsed.data.version } : {}),
        ...(parsed.data.schemaVersion ? { schemaVersion: parsed.data.schemaVersion } : {}),
      },
    });
    if (touched) opts.publish?.([`${box.kind}:${box.ownerId}`]);
    res.json({ accepted, rejected, cloudNow: now().toISOString() });
  });

  return router;
}

// Applique un changement reçu d'un serveur local. Renvoie la raison d'un refus, ou null si appliqué.
async function applyPushed(prisma: PrismaClient, box: Box, change: PushChange, skew: number): Promise<string | null> {
  const m = modelOf(change.model);
  if (!m) return "Table non synchronisée";
  if (m.policy === "CLOUD") return "Réglé par l'équipe Zedeka";
  const existing = (await rowsByIds(prisma, m.model, [change.rowId])).get(change.rowId) ?? null;
  if (m.kind !== box.kind) return "Table d'un autre type de commerce";
  if (existing && (await ownerOf(prisma, m, existing)) !== box.ownerId) return "Ligne d'un autre commerce";
  // Heure du changement, à l'horloge du cloud, comparée au dernier changement de la même ligne côté cloud.
  const at = new Date(change.at).getTime() - skew;
  const cloudAt = async () => {
    const r = await prisma.$queryRawUnsafe<{ at: string | null }[]>(`SELECT MAX("at") AS "at" FROM "SyncLog" WHERE "model" = ? AND "rowId" = ?`, m.model, change.rowId);
    return r[0]?.at ? new Date(r[0].at).getTime() : 0;
  };
  const lww = m.policy === "SHARED" || m.model === "OrderItem";

  if (change.op === "DELETE") {
    if (!existing) return null;
    if (m.model === "Restaurant" || m.model === "Order" || m.model === "Merchant" || m.model === "PosSale") return "Suppression refusée";
    if (lww && (await cloudAt()) > at) return "Modifié plus récemment sur le cloud";
    await prisma.$executeRawUnsafe(`DELETE FROM "${m.model}" WHERE "id" = ?`, change.rowId);
    return null;
  }

  const row = normalizeRow(change.data ?? {});
  if (row.id !== change.rowId) return "Ligne incomplète";
  if ((await ownerOf(prisma, m, row)) !== box.ownerId) return "Ligne d'un autre commerce";
  const columns = await columnsOf(prisma, m.model);
  const keep: readonly string[] = [...(CLOUD_ONLY_FIELDS[m.model] ?? []), ...(DELTA_FIELDS[m.model] ?? [])];
  let toWrite = row;
  if (m.model === "Restaurant" && !existing) return "Restaurant inconnu du cloud";
  if (m.model === "Merchant" && !existing) return "Marchand inconnu du cloud";
  // Le stock de l'entrepôt Zedeka n'est compté que par l'équipe : un serveur local ne note que la boutique.
  if (m.model === "StockMovement" && row.place !== "SHOP") return "Mouvement de l'entrepôt : réservé à l'équipe Zedeka";
  if (!existing && CLOUD_ONLY_FIELDS[m.model]) {
    toWrite = { ...row };
    for (const f of CLOUD_ONLY_FIELDS[m.model]) delete toWrite[f];
  }
  if (existing && lww && (await cloudAt()) > at) return "Modifié plus récemment sur le cloud";
  if (existing && m.model === "Order") {
    const merged = mergeOrderRow(existing, row, at >= (await cloudAt()));
    toWrite = merged.row;
    if (merged.lateCancel) console.warn("Annulation arrivée après la remise, commande %s : à vérifier par le gérant", change.rowId);
  }
  if (m.model === "PosSale") toWrite = await freeSaleNumber(prisma, toWrite);
  const { sql, params } = upsertStatement(m.model, toWrite, columns, keep);
  await prisma.$executeRawUnsafe(sql, ...params);
  const effect = existing ? null : effectOf(m.model, toWrite);
  if (effect) await prisma.$executeRawUnsafe(effect.sql, ...effect.params);
  return null;
}

// Ticket de caisse fait hors ligne avec un numéro déjà pris en ligne (vente faite sur le téléphone pendant la
// coupure) : il prend le numéro suivant de la boutique. Le serveur local reçoit le nouveau numéro au prochain tour.
async function freeSaleNumber(prisma: PrismaClient, row: Row): Promise<Row> {
  const taken = await prisma.$queryRawUnsafe<{ id: string }[]>(
    `SELECT "id" FROM "PosSale" WHERE "merchantId" = ? AND "number" = ? AND "id" <> ? LIMIT 1`,
    row.merchantId,
    row.number,
    row.id,
  );
  if (!taken.length) return row;
  const max = await prisma.$queryRawUnsafe<{ n: number | null }[]>(`SELECT MAX("number") AS "n" FROM "PosSale" WHERE "merchantId" = ?`, row.merchantId);
  return { ...row, number: Number(max[0]?.n ?? 0) + 1 };
}

// Équipe Zedeka : serveurs locaux des restaurants, boutiques et marchands (page Serveurs locaux de l'admin).
export function adminLocalServersRouter(prisma: PrismaClient, opts: { now?: () => Date } = {}) {
  const router = Router();
  const now = opts.now ?? (() => new Date());

  router.get("/local-servers", async (_req, res) => {
    const boxes = await prisma.boxDevice.findMany({
      orderBy: { createdAt: "desc" },
      take: 500,
      select: {
        id: true,
        name: true,
        createdAt: true,
        pairedAt: true,
        pairingCode: true,
        pairingExpiresAt: true,
        lastSeenAt: true,
        lastPushAt: true,
        lastPullAt: true,
        pending: true,
        version: true,
        schemaVersion: true,
        clockSkewMs: true,
        revokedAt: true,
        restaurant: { select: { id: true, name: true, slug: true, kind: true } },
        merchant: { select: { id: true, shopName: true } },
      },
    });
    const t = now().getTime();
    res.json(boxes.map((b) => ({ ...b, pairingCode: b.pairingExpiresAt && b.pairingExpiresAt.getTime() > t ? b.pairingCode : null })));
  });

  // Nouveau serveur local : code d'une heure à taper sur la page « Serveur local » du PC ou de la caisse.
  router.post("/local-servers", async (req, res) => {
    const parsed = z
      .object({ restaurantId: z.string().min(1).max(60).optional(), merchantId: z.string().min(1).max(60).optional(), name: z.string().trim().min(1).max(60).optional() })
      .refine((b) => !!b.restaurantId !== !!b.merchantId)
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Choisissez un restaurant, une boutique ou un marchand" });
      return;
    }
    const found = parsed.data.restaurantId
      ? await prisma.restaurant.findUnique({ where: { id: parsed.data.restaurantId }, select: { id: true } })
      : await prisma.merchant.findUnique({ where: { id: parsed.data.merchantId }, select: { id: true } });
    if (!found) {
      res.status(404).json({ error: "Commerce introuvable" });
      return;
    }
    const owner = parsed.data.restaurantId ? { restaurantId: found.id } : { merchantId: found.id };
    const expiresAt = new Date(now().getTime() + PAIRING_TTL_MS);
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = pairingCode();
      const created = await prisma.boxDevice
        .create({ data: { ...owner, name: parsed.data.name ?? "Serveur local", pairingCode: code, pairingExpiresAt: expiresAt }, select: { id: true } })
        .catch(() => null);
      if (created) {
        res.status(201).json({ id: created.id, code, expiresAt: expiresAt.toISOString() });
        return;
      }
    }
    res.status(500).json({ error: "Code non créé, réessayez" });
  });

  // Retrait (serveur perdu, volé, remplacé) : ses envois sont refusés tout de suite.
  router.post("/local-servers/:id/revoke", async (req, res) => {
    const box = await prisma.boxDevice.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!box) {
      res.status(404).json({ error: "Serveur local introuvable" });
      return;
    }
    await prisma.boxDevice.update({ where: { id: box.id }, data: { revokedAt: now(), pairingCode: null, pairingExpiresAt: null } });
    res.json({ ok: true });
  });

  return router;
}

// Élagage quotidien : journal et reçus de plus de 30 jours (le dernier changement reste, pour repérer un trou).
export async function pruneSyncLog(prisma: PrismaClient, at = new Date()) {
  const limit = new Date(at.getTime() - 30 * 24 * 3600 * 1000);
  await prisma.$executeRawUnsafe(`DELETE FROM "SyncLog" WHERE "at" < ? AND "seq" < (SELECT MAX("seq") FROM "SyncLog")`, limit.toISOString());
  await prisma.syncReceipt.deleteMany({ where: { receivedAt: { lt: limit } } });
}
