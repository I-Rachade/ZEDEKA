// Bibliothèque photos des plats.
// Photos de référence rangées dans le dossier base-photos-plats du PC de la direction (Commons, Wikidata, photos des
// cartes Zedeka, modèles repérés sur TikTok), nettoyées en HD, avec le nom du plat, une description, la source et la
// licence. Trois usages :
// 1. Synchronisation (/api/photo-library-sync, clé de synchronisation) : l'outil du PC envoie les nouvelles photos et
//    les changements, et relit les descriptions corrigées dans l'admin.
// 2. Admin (/api/admin/photo-library) : l'équipe cherche, corrige une description, autorise une photo sur la carte.
// 3. Lien d'édition des plats (/api/plats-edition/<jeton>/bibliotheque) : l'opérateur cherche un modèle et, si la photo
//    peut aller sur la carte, la choisit pour un plat. Elle est copiée dans les photos du restaurant et passe, comme
//    toute proposition, par « Appliquer » dans l'admin.
// Droits : choix de la direction (11/12/2026) : toutes les photos peuvent aller sur la carte. L'équipe peut en retirer
// une (onMenu faux) depuis l'admin ; elle ne sert alors que de modèle.

import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import express, { Router, type Request, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { FileStore } from "./storage.js";
import { firstError } from "./util.js";
import { isDirector, staffName } from "./team.js";

export const LIBRARY_PREFIX = "photo-library/";
const THUMBS = "thumbs/";
export const ORIGINS = ["commons", "wikidata", "zedeka", "tiktok", "import"] as const;
export type Origin = (typeof ORIGINS)[number];

// <origine>/<nom du fichier sans extension>
export const SLUG = /^(commons|wikidata|zedeka|tiktok|import)\/[A-Za-z0-9._-]{1,120}$/;
// Expressions simples (sans répétition imbriquée), appliquées à des textes de longueur bornée.
const isId = (s: string) => s.length === 36 && /^[0-9a-f-]{36}$/.test(s);
const isHash = (s: string) => s.length >= 8 && s.length <= 64 && /^[0-9a-f]+$/.test(s);
const MAX_LIBRARY_IMAGE_BYTES = 5 * 1024 * 1024;

const fail = (res: Response, status: number, error: string) => res.status(status).json({ error });

// Texte de recherche : minuscules, sans accents.
export const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
const searchText = (f: { name: string; description?: string | null; category?: string | null; restaurant?: string | null }) =>
  fold([f.name, f.description, f.category, f.restaurant].filter(Boolean).join(" "));

// Toute nouvelle photo peut aller sur la carte (choix de la direction) ; l'équipe peut la retirer dans l'admin.
export function defaultOnMenu(_origin: string, _licence: string | null | undefined): boolean {
  return true;
}

// Peut aller sur la carte de ce restaurant : autorisée (onMenu), ou photo de sa propre carte.
export function usableFor(item: { origin: string; onMenu: boolean; restaurant: string | null }, restaurantName: string): boolean {
  if (item.onMenu) return true;
  return item.origin === "zedeka" && !!item.restaurant && fold(item.restaurant) === fold(restaurantName);
}

// Ancienne clé de synchronisation, tirée du secret de l'admin. Valable tant que le directeur n'a pas tiré de nouvelle
// clé (audit du 15 décembre 2026) : l'outil du PC continue de marcher jusqu'au renouvellement.
export const librarySyncKey = (adminSecret: string) => (adminSecret ? createHmac("sha256", adminSecret).update("photo-library-sync").digest("base64url").slice(0, 32) : "");
// Nouvelle clé : 32 caractères au hasard, montrée une fois au directeur ; seule son empreinte est gardée.
export const newLibrarySyncKey = () => randomBytes(24).toString("base64url");
export const hashLibrarySyncKey = (key: string) => createHash("sha256").update(`zedeka-photo-sync:${key}`).digest("hex");
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
async function keyOk(prisma: PrismaClient, req: Request, adminSecret: string) {
  const given = String(req.headers["x-library-key"] ?? "");
  if (!given || given.length > 100) return false;
  const settings = await prisma.settings.findFirst({ where: { id: 1 }, select: { photoSyncKeyHash: true } }).catch(() => null);
  if (settings?.photoSyncKeyHash) return same(hashLibrarySyncKey(given), settings.photoSyncKeyHash);
  const legacy = librarySyncKey(adminSecret);
  return !!legacy && same(given, legacy);
}

const mediaBase = (origin: string) => `${origin.replace(/\/+$/, "")}/api/media/${LIBRARY_PREFIX}`;
const imageUrlOf = (origin: string, id: string) => `${mediaBase(origin)}${id}.jpg`;
const thumbUrlOf = (origin: string, id: string, hasThumb: boolean) => `${mediaBase(origin)}${id}.jpg${hasThumb ? "?size=thumb" : ""}`;

const listSelect = {
  id: true,
  slug: true,
  name: true,
  description: true,
  category: true,
  restaurant: true,
  origin: true,
  licence: true,
  credit: true,
  sourceUrl: true,
  hasImage: true,
  hasThumb: true,
  onMenu: true,
  editedAt: true,
  editedBy: true,
  updatedAt: true,
} as const;
const withUrls = (origin: string) => <T extends { id: string; hasImage: boolean; hasThumb: boolean }>(r: T) => ({
  ...r,
  imageUrl: r.hasImage ? imageUrlOf(origin, r.id) : null,
  thumbUrl: r.hasImage ? thumbUrlOf(origin, r.id, r.hasThumb) : null,
});

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

// --- 1. Synchronisation avec le dossier du PC ---
const syncItemInput = z.object({
  name: z.string().trim().min(1).max(160),
  description: text(600),
  category: text(120),
  restaurant: text(120),
  licence: text(120),
  credit: text(300),
  sourceUrl: text(500),
});

export function photoLibrarySyncRouter(prisma: PrismaClient, config: { files?: FileStore; adminSecret: string }) {
  const router = Router();
  const guard = async (req: Request, res: Response) => {
    if (await keyOk(prisma, req, config.adminSecret)) return true;
    fail(res, 401, "Clé de synchronisation incorrecte : copiez-la depuis Admin › Bibliothèque photos");
    return false;
  };
  const slugOf = (req: Request, res: Response) => {
    const slug = String(req.query.slug ?? "");
    if (SLUG.test(slug)) return slug;
    fail(res, 400, "Nom de photo non reconnu");
    return null;
  };

  // État de la bibliothèque : empreintes (pour n'envoyer que ce qui change) et descriptions corrigées dans l'admin.
  router.get("/photo-library-sync", async (req, res) => {
    if (!(await guard(req, res))) return;
    const rows = await prisma.photoLibraryItem.findMany({
      select: { slug: true, hash: true, hasImage: true, hasThumb: true, name: true, description: true, category: true, onMenu: true, editedAt: true, editedBy: true },
    });
    res.json({ count: rows.length, items: rows });
  });

  // Fiche d'une photo. Une description corrigée dans l'admin (editedAt) n'est pas écrasée par le PC.
  router.put("/photo-library-sync/item", async (req, res) => {
    if (!(await guard(req, res))) return;
    const slug = slugOf(req, res);
    if (!slug) return;
    const parsed = syncItemInput.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, firstError(parsed.error));
    const origin = slug.split("/")[0] as Origin;
    const found = await prisma.photoLibraryItem.findUnique({ where: { slug }, select: { id: true, editedAt: true, name: true, description: true, category: true } });
    const d = parsed.data;
    const kept = found?.editedAt ? { name: found.name, description: found.description, category: found.category } : { name: d.name, description: d.description, category: d.category };
    const data = { ...d, ...kept, search: searchText({ ...d, ...kept }) };
    const row = found
      ? await prisma.photoLibraryItem.update({ where: { slug }, data, select: { id: true } })
      : await prisma.photoLibraryItem.create({ data: { ...data, slug, origin, onMenu: defaultOnMenu(origin, d.licence) }, select: { id: true } });
    res.json({ id: row.id, kept: !!found?.editedAt });
  });

  // Photo HD (JPEG) ou vignette (?size=thumb) d'une fiche déjà créée. ?hash= : empreinte de la photo HD.
  router.put("/photo-library-sync/image", express.raw({ type: () => true, limit: MAX_LIBRARY_IMAGE_BYTES }), async (req, res) => {
    if (!(await guard(req, res))) return;
    const slug = slugOf(req, res);
    if (!slug) return;
    if (!config.files) return fail(res, 503, "Stockage des photos indisponible");
    const body = Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : null;
    if (!body || body.length < 4 || body[0] !== 0xff || body[1] !== 0xd8 || body[2] !== 0xff) return fail(res, 400, "Photo non reconnue : JPEG attendu");
    const row = await prisma.photoLibraryItem.findUnique({ where: { slug }, select: { id: true } });
    if (!row) return fail(res, 404, "Fiche introuvable : envoyez d'abord la fiche de la photo");
    const thumb = req.query.size === "thumb";
    await config.files.put(`${LIBRARY_PREFIX}${thumb ? THUMBS : ""}${row.id}.jpg`, body, "image/jpeg");
    const hash = typeof req.query.hash === "string" && isHash(req.query.hash) ? req.query.hash : null;
    await prisma.photoLibraryItem.update({ where: { slug }, data: thumb ? { hasThumb: true } : { hasImage: true, hash } });
    res.json({ ok: true });
  });

  return router;
}

// --- 2. Admin ---
const PAGE = 48;
const listQuery = z.object({
  q: z.string().trim().max(100).optional(),
  origin: z.enum(ORIGINS).optional(),
  onMenu: z.enum(["1", "0"]).optional(),
  edited: z.enum(["1"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
const editInput = z
  .object({
    name: z.string().trim().min(1, "Le nom du plat est obligatoire").max(160).optional(),
    description: text(600).optional(),
    category: text(120).optional(),
    onMenu: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Rien à changer");

// Filtre de recherche : chaque mot doit apparaître.
const searchWhere = (q: string | undefined) => {
  const words = fold(q ?? "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 6);
  return words.length ? { AND: words.map((w) => ({ search: { contains: w } })) } : {};
};

export function adminPhotoLibraryRouter(prisma: PrismaClient, config: { frontendOrigin?: string; adminSecret: string }) {
  const router = Router();
  const origin = config.frontendOrigin || "https://zedeka.poinderecharge.com";

  router.get("/photo-library", async (req, res) => {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) return fail(res, 400, firstError(parsed.error));
    const { q, page } = parsed.data;
    const where = {
      ...searchWhere(q),
      ...(parsed.data.origin ? { origin: parsed.data.origin } : {}),
      ...(parsed.data.onMenu ? { onMenu: parsed.data.onMenu === "1" } : {}),
      ...(parsed.data.edited ? { editedAt: { not: null } } : {}),
    };
    const [total, rows, byOrigin] = await Promise.all([
      prisma.photoLibraryItem.count({ where }),
      prisma.photoLibraryItem.findMany({ where, orderBy: [{ name: "asc" }, { slug: "asc" }], skip: (page - 1) * PAGE, take: PAGE, select: listSelect }),
      prisma.photoLibraryItem.groupBy({ by: ["origin"], _count: { _all: true } }),
    ]);
    res.json({
      total,
      page,
      pageSize: PAGE,
      origins: Object.fromEntries(byOrigin.map((o) => [o.origin, o._count._all])),
      items: rows.map(withUrls(origin)),
    });
  });

  // Clé à coller dans l'outil de synchronisation du PC (directeur seul, audit du 15 décembre 2026). Une fois une
  // nouvelle clé tirée, elle n'est plus jamais réaffichée : on en tire une autre si elle est perdue.
  const endpoint = `${origin.replace(/\/+$/, "")}/api/photo-library-sync`;
  router.get("/photo-library/sync-key", async (_req, res) => {
    if (!isDirector(res)) return fail(res, 403, "Clé de synchronisation : réservée au directeur");
    const settings = await prisma.settings.findFirst({ where: { id: 1 }, select: { photoSyncKeyHash: true } });
    if (settings?.photoSyncKeyHash) return res.json({ key: null, rotated: true, endpoint });
    res.json({ key: librarySyncKey(config.adminSecret), rotated: false, endpoint });
  });

  // Tirer une nouvelle clé : l'ancienne (et la clé dérivée du secret) cesse de marcher tout de suite.
  router.post("/photo-library/sync-key", async (_req, res) => {
    if (!isDirector(res)) return fail(res, 403, "Clé de synchronisation : réservée au directeur");
    const key = newLibrarySyncKey();
    await prisma.settings.upsert({ where: { id: 1 }, update: { photoSyncKeyHash: hashLibrarySyncKey(key) }, create: { id: 1, photoSyncKeyHash: hashLibrarySyncKey(key) } });
    res.json({ key, rotated: true, endpoint });
  });

  router.patch("/photo-library/:id", async (req, res) => {
    const id = String(req.params.id);
    if (!isId(id)) return fail(res, 404, "Photo introuvable");
    const parsed = editInput.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, firstError(parsed.error));
    const found = await prisma.photoLibraryItem.findUnique({ where: { id }, select: { name: true, description: true, category: true, restaurant: true, origin: true } });
    if (!found) return fail(res, 404, "Photo introuvable");
    const d = parsed.data;
    const next = {
      name: d.name ?? found.name,
      description: d.description !== undefined ? d.description : found.description,
      category: d.category !== undefined ? d.category : found.category,
      restaurant: found.restaurant,
    };
    const textChanged = d.name !== undefined || d.description !== undefined || d.category !== undefined;
    const row = await prisma.photoLibraryItem.update({
      where: { id },
      data: {
        ...d,
        search: searchText(next),
        ...(textChanged ? { editedAt: new Date(), editedBy: staffName(res) ?? "Direction" } : {}),
      },
      select: listSelect,
    });
    res.json(withUrls(origin)(row));
  });

  return router;
}

// --- 3. Lien d'édition des plats ---
export function libraryForLinkRouter(
  prisma: PrismaClient,
  config: { files?: FileStore; frontendOrigin?: string; linkOf: (token: string, res: Response) => Promise<{ restaurantId: string; restaurant: { name: string } } | null> },
) {
  const router = Router();
  const origin = config.frontendOrigin || "https://zedeka.poinderecharge.com";

  // Recherche de modèles : 30 photos au plus, celles qui peuvent aller sur la carte d'abord.
  router.get("/plats-edition/:token/bibliotheque", async (req, res) => {
    const link = await config.linkOf(String(req.params.token), res);
    if (!link) return;
    const q = String(req.query.q ?? "").slice(0, 100);
    if (fold(q).length < 2) return res.json({ items: [] });
    const rows = await prisma.photoLibraryItem.findMany({
      where: { ...searchWhere(q), hasImage: true },
      orderBy: [{ onMenu: "desc" }, { name: "asc" }],
      take: 60,
      select: { id: true, name: true, description: true, category: true, restaurant: true, origin: true, licence: true, credit: true, hasImage: true, hasThumb: true, onMenu: true },
    });
    const items = rows
      .map((r) => ({ ...withUrls(origin)(r), usable: usableFor(r, link.restaurant.name) }))
      .sort((a, b) => Number(b.usable) - Number(a.usable))
      .slice(0, 30)
      .map(({ onMenu: _o, hasImage: _h, hasThumb: _t, imageUrl: _i, ...r }) => r);
    res.json({ items });
  });

  // Choisir une photo : copiée dans les photos du restaurant (menu-images/<restaurant>/<id>.jpg, avec sa vignette).
  // Renvoie son lien, à mettre dans la proposition du plat, et la description de la bibliothèque.
  router.post("/plats-edition/:token/bibliotheque/:id", async (req, res) => {
    const link = await config.linkOf(String(req.params.token), res);
    if (!link) return;
    if (!config.files) return fail(res, 503, "Envoi de photos indisponible");
    const id = String(req.params.id);
    const row = isId(id)
      ? await prisma.photoLibraryItem.findUnique({ where: { id }, select: { id: true, name: true, description: true, origin: true, onMenu: true, restaurant: true, hasImage: true, hasThumb: true } })
      : null;
    if (!row || !row.hasImage) return fail(res, 404, "Photo introuvable");
    if (!usableFor(row, link.restaurant.name)) return fail(res, 403, "Cette photo sert seulement de modèle : elle ne peut pas aller sur la carte");
    const file = await config.files.get(`${LIBRARY_PREFIX}${row.id}.jpg`);
    if (!file) return fail(res, 404, "Photo introuvable");
    const name = `${randomUUID()}.jpg`;
    await config.files.put(`menu-images/${link.restaurantId}/${name}`, new Uint8Array(file.body), "image/jpeg");
    if (row.hasThumb) {
      const thumb = await config.files.get(`${LIBRARY_PREFIX}${THUMBS}${row.id}.jpg`);
      if (thumb) await config.files.put(`menu-images/${link.restaurantId}/thumbs/${name}`, new Uint8Array(thumb.body), "image/jpeg");
    }
    res.status(201).json({ url: `${origin.replace(/\/+$/, "")}/api/media/menu-images/${link.restaurantId}/${name}`, name: row.name, description: row.description });
  });

  return router;
}

// --- Fichiers de la bibliothèque (admin et lien d'édition) ---
// Noms tirés au hasard (UUID), jamais listés ailleurs que dans l'admin et les liens d'édition ; pas d'indexation.
export function photoLibraryMediaRouter(config: { files: FileStore }) {
  const router = Router();
  router.get(`/media/${LIBRARY_PREFIX}:name`, async (req, res) => {
    const name = String(req.params.name);
    if (!/^[0-9a-f-]{36}\.jpg$/.test(name)) return fail(res, 404, "Photo introuvable");
    const thumb = req.query.size === "thumb" ? await config.files.get(`${LIBRARY_PREFIX}${THUMBS}${name}`) : null;
    const file = thumb ?? (await config.files.get(`${LIBRARY_PREFIX}${name}`));
    if (!file) return fail(res, 404, "Photo introuvable");
    res.set("X-Robots-Tag", "noindex, nofollow");
    res.set("Cache-Control", "public, max-age=86400");
    res.type("image/jpeg").send(Buffer.from(new Uint8Array(file.body)));
  });
  return router;
}
