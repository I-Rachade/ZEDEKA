import { randomBytes } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

// Tables numérotées d'un restaurant. Le QR code de chaque table pointe vers /t/<token> : le gérant l'imprime et le pose
// sur la table ; le client commande sur place, la commande arrive dans l'espace restaurant avec le numéro de la table.

export const MAX_TABLES = 200;

// 12 caractères aléatoires (72 bits) : impossible de deviner le lien d'une autre table ou d'un autre restaurant.
export const newTableToken = () => randomBytes(9).toString("base64url");

export const isTableToken = (t: unknown): t is string => typeof t === "string" && /^[A-Za-z0-9_-]{12}$/.test(t);

// Ajoute `count` tables à la suite des numéros existants (1, 2, 3… puis 4, 5…).
export async function addTables(prisma: PrismaClient, restaurantId: string, count: number) {
  const existing = await prisma.restaurantTable.findMany({ where: { restaurantId }, select: { number: true } });
  if (existing.length + count > MAX_TABLES) return null;
  const start = existing.reduce((m, t) => Math.max(m, t.number), 0) + 1;
  for (let i = 0; i < count; i++) {
    await prisma.restaurantTable.create({ data: { restaurantId, number: start + i, token: newTableToken() } });
  }
  return listTables(prisma, restaurantId);
}

export const listTables = (prisma: PrismaClient, restaurantId: string) =>
  prisma.restaurantTable.findMany({ where: { restaurantId }, orderBy: { number: "asc" }, select: { id: true, number: true, token: true, zoneId: true } });

// Libellé de l'adresse d'une commande sur place, avec la zone de la table s'il y en a une (cuisine et serveurs).
export const tableAddress = (number: number, restaurantName: string, zoneName?: string | null) =>
  `Sur place, table ${number}${zoneName ? ` (${zoneName})` : ""} chez ${restaurantName}`;

// --- Zones de tables ---
// Les tables se regroupent en zones (ex. tables 1 à 5 « Entrée », 6 à 10 « Rooftop »). Dans une zone, un plat peut
// être retiré de la carte (hidden) ou coûter un autre prix : extra (FCFA) s'ajoute au prix du plat et de chacune de
// ses variantes, négatif pour une baisse. Une table sans zone garde la carte et les prix normaux.

export const MAX_ZONES = 20;
export type ZoneRule = { hidden: boolean; extra: number };

// Règles des plats d'une zone, par plat. Zone vide (null) : aucune règle.
export async function zoneRules(prisma: PrismaClient, zoneId: string | null | undefined): Promise<Map<string, ZoneRule>> {
  if (!zoneId) return new Map();
  const rows = await prisma.tableZoneItem.findMany({ where: { zoneId }, select: { menuItemId: true, hidden: true, extra: true } });
  return new Map(rows.map((r) => [r.menuItemId, { hidden: r.hidden, extra: r.extra }]));
}

// Carte vue depuis une table de la zone : plats retirés enlevés, prix du plat et de ses variantes décalés (jamais
// sous 0). Sans règle, le plat reste tel quel.
export function applyZone<T extends { id: string; price: number; variants?: { price: number }[] }>(items: T[], rules: Map<string, ZoneRule>): T[] {
  if (!rules.size) return items;
  return items
    .filter((m) => !rules.get(m.id)?.hidden)
    .map((m) => {
      const extra = rules.get(m.id)?.extra ?? 0;
      if (!extra) return m;
      const shift = (p: number) => Math.max(0, p + extra);
      return { ...m, price: shift(m.price), ...(m.variants ? { variants: m.variants.map((v) => ({ ...v, price: shift(v.price) })) } : {}) };
    });
}

const zoneName = z.string().trim().min(1, "Donnez un nom à la zone").max(40, "Nom de zone trop long (40 caractères au plus)");
// Tables de la zone, par numéros : de « from » à « to » (ex. 6 à 10).
const tableRange = { from: z.number().int().min(1).max(10000).optional(), to: z.number().int().min(1).max(10000).optional() };
const zoneRuleInput = z.object({
  items: z
    .array(z.object({ menuItemId: z.string().min(1), hidden: z.boolean().default(false), extra: z.number().int().min(-1_000_000).max(1_000_000).default(0) }))
    .max(2000),
});

async function listZones(prisma: PrismaClient, restaurantId: string) {
  const [zones, menu] = await Promise.all([
    prisma.tableZone.findMany({
      where: { restaurantId },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: { id: true, name: true, items: { select: { menuItemId: true, hidden: true, extra: true } } },
    }),
    // La carte du restaurant, pour régler chaque plat dans la zone.
    prisma.menuItem.findMany({
      where: { restaurantId },
      orderBy: [{ sortOrder: "asc" }],
      select: { id: true, name: true, category: true, price: true, available: true, onSiteOnly: true, variants: { select: { name: true, price: true }, orderBy: { sortOrder: "asc" } } },
    }),
  ]);
  return { zones, menu };
}

// Range les tables numérotées de from à to dans la zone (les autres tables ne bougent pas).
async function assignRange(prisma: PrismaClient, restaurantId: string, zoneId: string, range: { from?: number; to?: number }) {
  if (range.from === undefined) return;
  const to = range.to ?? range.from;
  await prisma.restaurantTable.updateMany({ where: { restaurantId, number: { gte: Math.min(range.from, to), lte: Math.max(range.from, to) } }, data: { zoneId } });
}

// Routes des tables, partagées par l'espace restaurant (/tables, restaurant connecté) et l'admin
// (/restaurants/:id/tables). `restaurantOf` donne le restaurant visé, ou null s'il n'existe pas.
export function tablesRouter(prisma: PrismaClient, restaurantOf: (req: Request, res: Response) => Promise<string | null> | string | null) {
  const router = Router({ mergeParams: true });
  const resolve = async (req: Request, res: Response) => {
    const id = await restaurantOf(req, res);
    if (!id) res.status(404).json({ error: "Restaurant introuvable" });
    return id;
  };

  router.get("/", async (req, res) => {
    const id = await resolve(req, res);
    if (id) res.json(await listTables(prisma, id));
  });

  router.post("/", async (req, res) => {
    const id = await resolve(req, res);
    if (!id) return;
    const parsed = z.object({ count: z.number().int().min(1).max(50) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Indiquez un nombre de tables entre 1 et 50" });
      return;
    }
    const tables = await addTables(prisma, id, parsed.data.count);
    if (!tables) {
      res.status(400).json({ error: `${MAX_TABLES} tables au maximum` });
      return;
    }
    res.status(201).json(tables);
  });

  // Zones de tables et carte du restaurant (règles des plats par zone).
  router.get("/zones", async (req, res) => {
    const id = await resolve(req, res);
    if (id) res.json(await listZones(prisma, id));
  });

  // Nouvelle zone, avec ses tables si from/to sont donnés (ex. « Rooftop », tables 6 à 10).
  router.post("/zones", async (req, res) => {
    const id = await resolve(req, res);
    if (!id) return;
    const parsed = z.object({ name: zoneName, ...tableRange }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Zone invalide" });
      return;
    }
    const count = await prisma.tableZone.count({ where: { restaurantId: id } });
    if (count >= MAX_ZONES) {
      res.status(400).json({ error: `${MAX_ZONES} zones au maximum` });
      return;
    }
    const zone = await prisma.tableZone.create({ data: { restaurantId: id, name: parsed.data.name, sortOrder: count } });
    await assignRange(prisma, id, zone.id, parsed.data);
    res.status(201).json(await listZones(prisma, id));
  });

  // Renommer une zone, ou y ranger des tables de from à to.
  router.patch("/zones/:zoneId", async (req, res) => {
    const id = await resolve(req, res);
    if (!id) return;
    const parsed = z.object({ name: zoneName.optional(), ...tableRange }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Zone invalide" });
      return;
    }
    const zone = await prisma.tableZone.findFirst({ where: { id: req.params.zoneId, restaurantId: id } });
    if (!zone) {
      res.status(404).json({ error: "Zone introuvable" });
      return;
    }
    if (parsed.data.name) await prisma.tableZone.update({ where: { id: zone.id }, data: { name: parsed.data.name } });
    await assignRange(prisma, id, zone.id, parsed.data);
    res.json(await listZones(prisma, id));
  });

  // Supprimer une zone : ses tables restent, sans zone (carte et prix normaux).
  router.delete("/zones/:zoneId", async (req, res) => {
    const id = await resolve(req, res);
    if (!id) return;
    const zone = await prisma.tableZone.findFirst({ where: { id: req.params.zoneId, restaurantId: id } });
    if (!zone) {
      res.status(404).json({ error: "Zone introuvable" });
      return;
    }
    await prisma.restaurantTable.updateMany({ where: { zoneId: zone.id }, data: { zoneId: null } });
    await prisma.tableZoneItem.deleteMany({ where: { zoneId: zone.id } });
    await prisma.tableZone.delete({ where: { id: zone.id } });
    res.json(await listZones(prisma, id));
  });

  // Règles des plats de la zone, remplacées en entier : plat retiré, écart de prix. Un plat sans règle (proposé,
  // prix normal) n'est pas gardé.
  router.put("/zones/:zoneId/items", async (req, res) => {
    const id = await resolve(req, res);
    if (!id) return;
    const parsed = zoneRuleInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Règles de la zone invalides" });
      return;
    }
    const zone = await prisma.tableZone.findFirst({ where: { id: req.params.zoneId, restaurantId: id } });
    if (!zone) {
      res.status(404).json({ error: "Zone introuvable" });
      return;
    }
    const own = new Set((await prisma.menuItem.findMany({ where: { restaurantId: id }, select: { id: true } })).map((m) => m.id));
    const rules = new Map(parsed.data.items.filter((r) => own.has(r.menuItemId) && (r.hidden || r.extra !== 0)).map((r) => [r.menuItemId, r]));
    await prisma.tableZoneItem.deleteMany({ where: { zoneId: zone.id } });
    for (const r of rules.values()) {
      await prisma.tableZoneItem.create({ data: { zoneId: zone.id, menuItemId: r.menuItemId, hidden: r.hidden, extra: r.hidden ? 0 : r.extra } });
    }
    res.json(await listZones(prisma, id));
  });

  // Zone d'une table (null : sans zone).
  router.patch("/:tableId", async (req, res) => {
    const id = await resolve(req, res);
    if (!id) return;
    const parsed = z.object({ zoneId: z.string().min(1).nullable() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Zone invalide" });
      return;
    }
    const table = await prisma.restaurantTable.findFirst({ where: { id: req.params.tableId, restaurantId: id } });
    const zone = parsed.data.zoneId ? await prisma.tableZone.findFirst({ where: { id: parsed.data.zoneId, restaurantId: id } }) : null;
    if (!table || (parsed.data.zoneId && !zone)) {
      res.status(404).json({ error: table ? "Zone introuvable" : "Table introuvable" });
      return;
    }
    await prisma.restaurantTable.update({ where: { id: table.id }, data: { zoneId: zone?.id ?? null } });
    res.json(await listTables(prisma, id));
  });

  // Nouveau QR code pour une table (ancien code perdu ou recopié) : l'ancien lien ne marche plus.
  router.post("/:tableId/renew", async (req, res) => {
    const id = await resolve(req, res);
    if (!id) return;
    const table = await prisma.restaurantTable.findFirst({ where: { id: req.params.tableId, restaurantId: id } });
    if (!table) {
      res.status(404).json({ error: "Table introuvable" });
      return;
    }
    await prisma.restaurantTable.update({ where: { id: table.id }, data: { token: newTableToken() } });
    res.json(await listTables(prisma, id));
  });

  router.delete("/:tableId", async (req, res) => {
    const id = await resolve(req, res);
    if (!id) return;
    const { count } = await prisma.restaurantTable.deleteMany({ where: { id: req.params.tableId, restaurantId: id } });
    if (!count) {
      res.status(404).json({ error: "Table introuvable" });
      return;
    }
    res.json(await listTables(prisma, id));
  });

  return router;
}
