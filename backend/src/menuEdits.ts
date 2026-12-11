// Liens d'édition de la carte : l'équipe crée, sur la fiche d'un restaurant dans l'admin, un lien pour un opérateur ou
// une secrétaire qui n'a pas accès au back-office. Il l'ouvre sans compte (/edition-plats/<jeton>), voit les plats tels
// qu'ils sont en ligne (nom, description, photos, prix en lecture seule) et propose ses changements : nouvelles photos,
// nouvelles descriptions, nom corrigé. Rien ne change pour les clients tant qu'il travaille.
// Quand il a fini, il « envoie à l'équipe » : ses propositions arrivent sur la fiche du restaurant (avant / après).
// L'équipe les passe en revue et appuie sur « Appliquer » : les plats sont mis à jour dans la base et en ligne tout de
// suite. Une proposition refusée revient à l'opérateur, qui peut la corriger et la renvoyer.
// Les photos envoyées depuis le lien sont rangées comme celles de l'admin (R2, menu-images/<restaurant>/…), mais ne
// sont montrées aux clients qu'une fois la proposition appliquée.

import { randomBytes } from "node:crypto";
import { Router, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { FileStore } from "./storage.js";
import { rawImage, storeMenuImage } from "./routes/menuImages.js";
import { firstError, webUrl } from "./util.js";
import { staffName } from "./team.js";
import { libraryForLinkRouter } from "./photoLibrary.js";

export const PROPOSAL_STATUSES = ["DRAFT", "SUBMITTED", "APPLIED", "REJECTED"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

// Jeton du lien : 24 caractères (18 octets aléatoires), impossible à deviner.
export const newMenuEditToken = () => randomBytes(18).toString("base64url");
export const isMenuEditToken = (token: string) => /^[A-Za-z0-9_-]{24}$/.test(token);
export const menuEditLinkUrl = (origin: string, token: string) => `${origin.replace(/\/$/, "")}/edition-plats/${token}`;

// Ce que l'opérateur peut changer : nom, description et photos. Le prix, la rubrique, le stock et la disponibilité
// restent à l'équipe et au restaurant.
export const proposalInput = z.object({
  name: z.string().trim().min(1, "Le nom du plat est obligatoire").max(120),
  description: z
    .string()
    .trim()
    .max(300, "300 caractères au plus")
    .nullish()
    .transform((v) => v || null),
  imageUrl: webUrl.nullable().default(null),
  imageUrls: z.array(webUrl).max(4, "4 photos en plus au maximum").default([]),
  note: z
    .string()
    .trim()
    .max(300)
    .nullish()
    .transform((v) => v || null),
});
export type ProposalInput = z.infer<typeof proposalInput>;

type Fields = { name: string; description: string | null; imageUrl: string | null; imageUrls: unknown };
const urls = (v: unknown) => (Array.isArray(v) ? v.filter((u): u is string => typeof u === "string") : []);

// Champs changés par la proposition, comparés au plat en ligne.
export function changedFields(item: Fields, proposal: Fields): ("name" | "description" | "imageUrl" | "imageUrls")[] {
  const out: ("name" | "description" | "imageUrl" | "imageUrls")[] = [];
  if (item.name !== proposal.name) out.push("name");
  if ((item.description ?? null) !== (proposal.description ?? null)) out.push("description");
  if ((item.imageUrl ?? null) !== (proposal.imageUrl ?? null)) out.push("imageUrl");
  if (JSON.stringify(urls(item.imageUrls)) !== JSON.stringify(urls(proposal.imageUrls))) out.push("imageUrls");
  return out;
}

const GONE = "Ce lien d'édition est terminé : demandez un nouveau lien à l'équipe Zedeka";
const fail = (res: Response, status: number, error: string) => res.status(status).json({ error });
const who = (res: Response) => staffName(res) ?? "Direction";

const itemSelect = { id: true, category: true, name: true, description: true, price: true, imageUrl: true, imageUrls: true, available: true, sortOrder: true } as const;
const proposalSelect = {
  id: true,
  menuItemId: true,
  name: true,
  description: true,
  imageUrl: true,
  imageUrls: true,
  note: true,
  status: true,
  updatedAt: true,
  submittedAt: true,
  reviewedAt: true,
} as const;

// --- Page de l'opérateur (/api/plats-edition/<jeton>), sans compte ---
export function menuEditPublicRouter(prisma: PrismaClient, config: { files?: FileStore; frontendOrigin?: string } = {}) {
  const router = Router();

  async function linkOf(token: string, res: Response) {
    const link = isMenuEditToken(token)
      ? await prisma.menuEditLink.findUnique({ where: { token }, include: { restaurant: { select: { id: true, name: true, logoUrl: true, deletedAt: true } } } })
      : null;
    if (!link || link.restaurant.deletedAt) {
      fail(res, 404, "Lien d'édition introuvable");
      return null;
    }
    if (link.endedAt) {
      fail(res, 410, GONE);
      return null;
    }
    return link;
  }

  // Les plats du restaurant tels qu'ils sont en ligne, avec la proposition de ce lien pour chacun.
  router.get("/plats-edition/:token", async (req, res) => {
    const link = await linkOf(String(req.params.token), res);
    if (!link) return;
    const [items, proposals] = await Promise.all([
      prisma.menuItem.findMany({ where: { restaurantId: link.restaurantId }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: itemSelect }),
      prisma.menuEditProposal.findMany({ where: { linkId: link.id }, select: proposalSelect }),
    ]);
    const byItem = new Map(proposals.map((p) => [p.menuItemId, p]));
    res.json({
      operator: link.name,
      restaurant: { name: link.restaurant.name, logoUrl: link.restaurant.logoUrl },
      items: items.map((i) => ({ ...i, imageUrls: urls(i.imageUrls), proposal: byItem.has(i.id) ? { ...byItem.get(i.id)!, imageUrls: urls(byItem.get(i.id)!.imageUrls) } : null })),
    });
  });

  // Enregistre le brouillon d'un plat. Sans aucun changement par rapport au plat en ligne (et sans mot), la
  // proposition est retirée.
  router.put("/plats-edition/:token/items/:itemId", async (req, res) => {
    const link = await linkOf(String(req.params.token), res);
    if (!link) return;
    const parsed = proposalInput.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, firstError(parsed.error));
    const item = await prisma.menuItem.findFirst({ where: { id: String(req.params.itemId), restaurantId: link.restaurantId }, select: itemSelect });
    if (!item) return fail(res, 404, "Plat introuvable");
    const where = { linkId_menuItemId: { linkId: link.id, menuItemId: item.id } };
    if (!changedFields(item, parsed.data).length && !parsed.data.note) {
      await prisma.menuEditProposal.deleteMany({ where: { linkId: link.id, menuItemId: item.id } });
      return res.json({ proposal: null });
    }
    const data = { ...parsed.data, status: "DRAFT", submittedAt: null, reviewedAt: null, reviewedBy: null };
    const proposal = await prisma.menuEditProposal.upsert({
      where,
      create: { ...data, linkId: link.id, restaurantId: link.restaurantId, menuItemId: item.id },
      update: data,
      select: proposalSelect,
    });
    res.json({ proposal: { ...proposal, imageUrls: urls(proposal.imageUrls) } });
  });

  // Annule la proposition d'un plat (brouillon ou envoyée, pas encore appliquée).
  router.delete("/plats-edition/:token/items/:itemId", async (req, res) => {
    const link = await linkOf(String(req.params.token), res);
    if (!link) return;
    await prisma.menuEditProposal.deleteMany({ where: { linkId: link.id, menuItemId: String(req.params.itemId), status: { in: ["DRAFT", "SUBMITTED", "REJECTED"] } } });
    res.json({ ok: true });
  });

  // Envoie tous les brouillons à l'équipe.
  router.post("/plats-edition/:token/submit", async (req, res) => {
    const link = await linkOf(String(req.params.token), res);
    if (!link) return;
    const { count } = await prisma.menuEditProposal.updateMany({ where: { linkId: link.id, status: "DRAFT" }, data: { status: "SUBMITTED", submittedAt: new Date() } });
    if (!count) return fail(res, 400, "Aucun changement à envoyer : modifiez d'abord un plat");
    res.json({ sent: count });
  });

  // Bibliothèque photos : chercher un modèle, choisir une photo autorisée sur la carte (photoLibrary.ts).
  router.use(libraryForLinkRouter(prisma, { files: config.files, frontendOrigin: config.frontendOrigin, linkOf }));

  // Photo envoyée depuis le lien (réduite par le navigateur), rangée avec celles du restaurant.
  router.post("/plats-edition/:token/images", rawImage, async (req, res) => {
    const link = await linkOf(String(req.params.token), res);
    if (!link) return;
    if (!config.files) return fail(res, 503, "Envoi de photos indisponible");
    await storeMenuImage(req, res, config.files, link.restaurantId, config.frontendOrigin ?? "");
  });

  return router;
}

// --- Admin : liens d'un restaurant, revue des propositions, « Appliquer » ---
const idsInput = z.object({ ids: z.array(z.string().min(1)).min(1, "Choisissez au moins un changement").max(500) });

export function adminMenuEditRouter(prisma: PrismaClient, config: { frontendOrigin?: string } = {}) {
  const router = Router();
  const origin = config.frontendOrigin || "https://zedeka.poinderecharge.com";

  // Liens du restaurant, avec le nombre de brouillons et de propositions à revoir.
  router.get("/restaurants/:id/menu-edit-links", async (req, res) => {
    const restaurantId = String(req.params.id);
    const [links, counts] = await Promise.all([
      prisma.menuEditLink.findMany({ where: { restaurantId }, orderBy: [{ endedAt: "asc" }, { createdAt: "desc" }], take: 50 }),
      prisma.menuEditProposal.groupBy({ by: ["linkId", "status"], where: { restaurantId }, _count: { _all: true } }),
    ]);
    const count = (linkId: string, status: ProposalStatus) => counts.find((c) => c.linkId === linkId && c.status === status)?._count._all ?? 0;
    res.json(
      links.map((l) => ({
        id: l.id,
        name: l.name,
        url: menuEditLinkUrl(origin, l.token),
        createdBy: l.createdBy,
        createdAt: l.createdAt,
        endedAt: l.endedAt,
        drafts: count(l.id, "DRAFT"),
        submitted: count(l.id, "SUBMITTED"),
        applied: count(l.id, "APPLIED"),
      })),
    );
  });

  router.post("/restaurants/:id/menu-edit-links", async (req, res) => {
    const parsed = z.object({ name: z.string().trim().min(2, "Nom de l'opérateur (2 lettres au moins)").max(60) }).safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, firstError(parsed.error));
    const restaurant = await prisma.restaurant.findUnique({ where: { id: String(req.params.id) }, select: { id: true, deletedAt: true } });
    if (!restaurant || restaurant.deletedAt) return fail(res, 404, "Restaurant introuvable");
    const link = await prisma.menuEditLink.create({ data: { restaurantId: restaurant.id, name: parsed.data.name, token: newMenuEditToken(), createdBy: who(res) } });
    res.status(201).json({ id: link.id, name: link.name, url: menuEditLinkUrl(origin, link.token) });
  });

  // Termine un lien : il ne s'ouvre plus. Les propositions déjà envoyées restent à revoir.
  router.post("/menu-edit-links/:id/end", async (req, res) => {
    const link = await prisma.menuEditLink.findUnique({ where: { id: String(req.params.id) } });
    if (!link) return fail(res, 404, "Lien introuvable");
    if (link.endedAt) return fail(res, 400, "Ce lien est déjà terminé");
    await prisma.menuEditLink.update({ where: { id: link.id }, data: { endedAt: new Date(), endedBy: who(res) } });
    res.json({ ok: true });
  });

  // Propositions envoyées à l'équipe : le plat tel qu'il est en ligne (avant) et la proposition (après).
  router.get("/restaurants/:id/menu-edits", async (req, res) => {
    const proposals = await prisma.menuEditProposal.findMany({
      where: { restaurantId: String(req.params.id), status: "SUBMITTED" },
      orderBy: { submittedAt: "asc" },
      include: { link: { select: { name: true } }, menuItem: { select: itemSelect } },
    });
    res.json(
      proposals.map(({ link, menuItem, ...p }) => ({
        id: p.id,
        operator: link.name,
        submittedAt: p.submittedAt,
        note: p.note,
        before: { ...menuItem, imageUrls: urls(menuItem.imageUrls) },
        after: { name: p.name, description: p.description, imageUrl: p.imageUrl, imageUrls: urls(p.imageUrls) },
        changes: changedFields(menuItem, p),
      })),
    );
  });

  // « Appliquer » : les plats choisis prennent le nom, la description et les photos proposés, en ligne tout de suite
  // (toute écriture de l'admin vide le cache public de la carte, voir app.ts).
  router.post("/restaurants/:id/menu-edits/apply", async (req, res) => {
    const parsed = idsInput.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, firstError(parsed.error));
    const restaurantId = String(req.params.id);
    const proposals = await prisma.menuEditProposal.findMany({ where: { id: { in: parsed.data.ids }, restaurantId, status: "SUBMITTED" } });
    const now = new Date();
    const by = who(res);
    for (const p of proposals) {
      await prisma.menuItem.update({ where: { id: p.menuItemId }, data: { name: p.name, description: p.description, imageUrl: p.imageUrl, imageUrls: urls(p.imageUrls) } });
      await prisma.menuEditProposal.update({ where: { id: p.id }, data: { status: "APPLIED", reviewedAt: now, reviewedBy: by } });
    }
    res.json({ applied: proposals.length });
  });

  // Refus : la proposition revient à l'opérateur, marquée refusée ; il peut la corriger et la renvoyer.
  router.post("/restaurants/:id/menu-edits/reject", async (req, res) => {
    const parsed = idsInput.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, firstError(parsed.error));
    const { count } = await prisma.menuEditProposal.updateMany({
      where: { id: { in: parsed.data.ids }, restaurantId: String(req.params.id), status: "SUBMITTED" },
      data: { status: "REJECTED", reviewedAt: new Date(), reviewedBy: who(res) },
    });
    res.json({ rejected: count });
  });

  return router;
}
