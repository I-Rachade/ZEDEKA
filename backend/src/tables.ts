import { randomBytes } from "node:crypto";
import { Router, type Request, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { availability, openingHoursInput, parseHours, isOpenAt, nextOpening, describeOpening, closedNow, type Availability } from "./openingHours.js";
import { closedUntilFor } from "./partner.js";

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
  prisma.restaurantTable.findMany({ where: { restaurantId }, orderBy: { number: "asc" }, select: { id: true, number: true, token: true, zoneId: true, waiterId: true } });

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

// --- Ouverture d'une zone (28 décembre 2026) ---
// FOLLOW : la zone suit le restaurant (ouvert, fermé, horaires). Avec des horaires propres, ils remplacent ceux du
// restaurant (ex. bar ouvert jusqu'à 2 h) ; la fermeture manuelle du restaurant la ferme quand même.
// CLOSED : hors service, même restaurant ouvert. OPEN : ouverte, même restaurant fermé.
// openUntil : le mode choisi dure jusqu'à cette heure, puis la zone suit de nouveau le restaurant.
// Une table sans zone suit le restaurant. Zone fermée : ni commande ni appel depuis ses tables.

export const OPEN_MODES = ["FOLLOW", "CLOSED", "OPEN"] as const;
export const ZONE_FOCUS = ["MENU", "SERVICE"] as const;
export const BELL_SIZES = ["SMALL", "MEDIUM", "LARGE"] as const;

type RestaurantOpening = { active: boolean; temporarilyClosed: boolean; closedUntil?: Date | null; openingHours: unknown };
export type ZoneOpening = { name?: string; openMode: string; openUntil: Date | null; openingHours: unknown };

export function zoneMode(zone: Pick<ZoneOpening, "openMode" | "openUntil">, at = new Date()): (typeof OPEN_MODES)[number] {
  if (zone.openMode === "FOLLOW" || (zone.openUntil && zone.openUntil <= at)) return "FOLLOW";
  return zone.openMode === "CLOSED" ? "CLOSED" : zone.openMode === "OPEN" ? "OPEN" : "FOLLOW";
}

export function zoneAvailability(restaurant: RestaurantOpening, zone: ZoneOpening | null | undefined, at = new Date()): Availability {
  if (!zone) return availability(restaurant, at);
  if (!restaurant.active) return { open: false, reason: "Ce restaurant ne prend pas de commandes pour le moment." };
  const mode = zoneMode(zone, at);
  const where = zone.name ? `La zone « ${zone.name} »` : "Cette zone";
  if (mode === "CLOSED") return { open: false, reason: `${where} est hors service pour le moment.` };
  if (mode === "OPEN") return { open: true, reason: null };
  const own = parseHours(zone.openingHours);
  if (!own.length) return availability(restaurant, at);
  if (closedNow(restaurant, at)) return { open: false, reason: "Le restaurant est momentanément fermé." };
  if (!isOpenAt(own, at)) {
    const next = nextOpening(own, at);
    return { open: false, reason: next ? `${where} est fermée à cette heure-ci. Ouverture ${describeOpening(next, at)}.` : `${where} est fermée à cette heure-ci.` };
  }
  return { open: true, reason: null };
}

// Serveur d'une table : le sien, sinon celui de sa zone ; null : toute l'équipe est prévenue.
export const waiterOf = (table: { waiterId: string | null; zone?: { waiterId: string | null } | null }) => table.waiterId ?? table.zone?.waiterId ?? null;

export const MAX_SERVICES = 24;
// Icône d'un service : un emoji, ou une image envoyée par /images (photo rangée par Zedeka, jamais un site extérieur).
const ICON_IMAGE = /^https?:\/\/[^/\s]{1,200}\/api\/media\/menu-images\/[A-Za-z0-9_-]{1,64}\/[0-9a-f-]{36}\.(jpg|png|webp)$/;
const serviceIcon = z
  .string()
  .trim()
  .max(400)
  .refine((v) => v.length <= 16 || ICON_IMAGE.test(v), "Icône non reconnue");
const serviceInput = z.object({
  name: z.string().trim().min(1, "Donnez un nom au service").max(40, "Nom trop long (40 caractères au plus)"),
  hint: z.string().trim().max(60, "Phrase trop longue (60 caractères au plus)").nullish().transform((v) => v || null),
  icon: serviceIcon.nullish().transform((v) => v || null),
});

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
      select: {
        id: true,
        name: true,
        waiterId: true,
        focus: true,
        bellSize: true,
        openMode: true,
        openUntil: true,
        openingHours: true,
        items: { select: { menuItemId: true, hidden: true, extra: true } },
        services: { orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }], select: { id: true, name: true, hint: true, icon: true } },
      },
    }),
    // La carte du restaurant, pour régler chaque plat dans la zone.
    prisma.menuItem.findMany({
      where: { restaurantId },
      orderBy: [{ sortOrder: "asc" }],
      select: { id: true, name: true, category: true, price: true, available: true, onSiteOnly: true, variants: { select: { name: true, price: true }, orderBy: { sortOrder: "asc" } } },
    }),
  ]);
  // Équipe du restaurant, pour attribuer un serveur à une zone ou à une table (serveurs et serveuses d'abord).
  const staff = await prisma.restaurantStaff.findMany({ where: { restaurantId, active: true }, orderBy: [{ name: "asc" }], select: { id: true, name: true, role: true } });
  staff.sort((a, b) => Number(b.role === "WAITER") - Number(a.role === "WAITER"));
  const restaurant = await prisma.restaurant.findUnique({ where: { id: restaurantId }, select: { active: true, temporarilyClosed: true, closedUntil: true, openingHours: true } });
  const now = new Date();
  return {
    zones: zones.map((zn) => ({
      ...zn,
      openingHours: parseHours(zn.openingHours),
      // Mode encore en cours (une durée passée remet FOLLOW) et ouverture réelle, pour l'écran des tables.
      openMode: zoneMode(zn, now),
      openUntil: zoneMode(zn, now) === "FOLLOW" ? null : zn.openUntil,
      availability: restaurant ? zoneAvailability(restaurant, zn, now) : { open: false, reason: null },
    })),
    menu,
    staff,
  };
}

async function staffOf(prisma: PrismaClient, restaurantId: string, id: string | null | undefined) {
  if (!id) return null;
  return prisma.restaurantStaff.findFirst({ where: { id, restaurantId }, select: { id: true } });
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
    const parsed = z
      .object({
        name: zoneName.optional(),
        ...tableRange,
        // Serveur de la zone (null : toute l'équipe), mise en avant, taille du bouton.
        waiterId: z.string().min(1).nullable().optional(),
        focus: z.enum(ZONE_FOCUS).optional(),
        bellSize: z.enum(BELL_SIZES).optional(),
        // Ouverture : mode et durée (« indefinite » : jusqu'à nouvel ordre), horaires propres (vide : ceux du restaurant).
        openMode: z.enum(OPEN_MODES).optional(),
        openFor: z.enum(["30m", "1h", "tomorrow", "indefinite"]).default("indefinite"),
        openingHours: openingHoursInput.optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Zone invalide" });
      return;
    }
    const zone = await prisma.tableZone.findFirst({ where: { id: req.params.zoneId, restaurantId: id } });
    if (!zone) {
      res.status(404).json({ error: "Zone introuvable" });
      return;
    }
    const d = parsed.data;
    if (d.waiterId && !(await staffOf(prisma, id, d.waiterId))) {
      res.status(404).json({ error: "Serveur introuvable" });
      return;
    }
    const data = {
      ...(d.name ? { name: d.name } : {}),
      ...(d.waiterId !== undefined ? { waiterId: d.waiterId } : {}),
      ...(d.focus ? { focus: d.focus } : {}),
      ...(d.bellSize ? { bellSize: d.bellSize } : {}),
      ...(d.openMode ? { openMode: d.openMode, openUntil: d.openMode === "FOLLOW" ? null : closedUntilFor(d.openFor) } : {}),
      ...(d.openingHours ? { openingHours: d.openingHours } : {}),
    };
    if (Object.keys(data).length) await prisma.tableZone.update({ where: { id: zone.id }, data });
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
    await prisma.zoneService.deleteMany({ where: { zoneId: zone.id } });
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

  // --- Services d'une zone (ex. Glaçons, Transat) : proposés aux clients de ses tables. ---
  const zoneOf = async (req: Request, res: Response) => {
    const id = await resolve(req, res);
    if (!id) return null;
    const zone = await prisma.tableZone.findFirst({ where: { id: String(req.params.zoneId), restaurantId: id }, select: { id: true } });
    if (!zone) res.status(404).json({ error: "Zone introuvable" });
    return zone ? { id, zoneId: zone.id } : null;
  };

  router.post("/zones/:zoneId/services", async (req, res) => {
    const z0 = await zoneOf(req, res);
    if (!z0) return;
    const parsed = serviceInput.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Service invalide" });
      return;
    }
    const count = await prisma.zoneService.count({ where: { zoneId: z0.zoneId } });
    if (count >= MAX_SERVICES) {
      res.status(400).json({ error: `${MAX_SERVICES} services au maximum par zone` });
      return;
    }
    await prisma.zoneService.create({ data: { ...parsed.data, zoneId: z0.zoneId, sortOrder: count } });
    res.status(201).json(await listZones(prisma, z0.id));
  });

  router.patch("/zones/:zoneId/services/:serviceId", async (req, res) => {
    const z0 = await zoneOf(req, res);
    if (!z0) return;
    const parsed = serviceInput.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Service invalide" });
      return;
    }
    const { count } = await prisma.zoneService.updateMany({ where: { id: req.params.serviceId, zoneId: z0.zoneId }, data: parsed.data });
    if (!count) {
      res.status(404).json({ error: "Service introuvable" });
      return;
    }
    res.json(await listZones(prisma, z0.id));
  });

  router.delete("/zones/:zoneId/services/:serviceId", async (req, res) => {
    const z0 = await zoneOf(req, res);
    if (!z0) return;
    const { count } = await prisma.zoneService.deleteMany({ where: { id: req.params.serviceId, zoneId: z0.zoneId } });
    if (!count) {
      res.status(404).json({ error: "Service introuvable" });
      return;
    }
    res.json(await listZones(prisma, z0.id));
  });

  // Ordre des services : la liste des identifiants, du premier au dernier.
  router.put("/zones/:zoneId/services/order", async (req, res) => {
    const z0 = await zoneOf(req, res);
    if (!z0) return;
    const parsed = z.object({ ids: z.array(z.string().min(1)).max(MAX_SERVICES) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Ordre invalide" });
      return;
    }
    for (const [i, sid] of parsed.data.ids.entries()) await prisma.zoneService.updateMany({ where: { id: sid, zoneId: z0.zoneId }, data: { sortOrder: i } });
    res.json(await listZones(prisma, z0.id));
  });

  // Zone d'une table (null : sans zone) et serveur de la table (null : celui de la zone).
  router.patch("/:tableId", async (req, res) => {
    const id = await resolve(req, res);
    if (!id) return;
    const parsed = z.object({ zoneId: z.string().min(1).nullable().optional(), waiterId: z.string().min(1).nullable().optional() }).safeParse(req.body);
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
    if (parsed.data.waiterId && !(await staffOf(prisma, id, parsed.data.waiterId))) {
      res.status(404).json({ error: "Serveur introuvable" });
      return;
    }
    await prisma.restaurantTable.update({
      where: { id: table.id },
      data: { ...(parsed.data.zoneId !== undefined ? { zoneId: zone?.id ?? null } : {}), ...(parsed.data.waiterId !== undefined ? { waiterId: parsed.data.waiterId } : {}) },
    });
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
