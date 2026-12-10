import { Router, type Request, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { requireCustomer, revokedLongToken } from "../auth.js";
import type { FileStore } from "../storage.js";
import { webUrl } from "../util.js";
import { linkedCustomerId } from "./customer.js";
import { rawImage, rawVideo, storeMenuImage, storeVideo } from "./menuImages.js";
import { HttpError, write } from "./adminWrite.js";
import { liveAdsWhere } from "./ads.js";

// Onglet « Nouveautés » de l'appli client : courtes vidéos de produits (5 à 7 s) que le client fait défiler,
// comme sur un réseau social. Il aime, commente et commande directement : la vidéo mène à un plat d'un
// restaurant, à un produit d'une boutique en ligne ou à un lien. L'équipe les ajoute dans l'admin ; un restaurant
// que l'équipe a autorisé (Restaurant.reelsEnabled) publie aussi les siennes depuis son espace, 10 au plus.

// Vidéos et affiches rangées à part : /api/media/store-videos/nouveautes/… et /api/media/menu-images/nouveautes/…
const FOLDER = "nouveautes";
export const PAGE_SIZE = 20;
export const COMMENT_MAX = 300;
// Vidéos d'un même restaurant, en ligne ou masquées.
export const MAX_RESTAURANT_REELS = 10;
// Vidéos des restaurants : après celles de l'équipe dans le fil, sauf si l'équipe change leur ordre.
export const RESTAURANT_REEL_POSITION = 100;
const COMMENTS_SHOWN = 100;

const link = z.union([z.string().trim().regex(/^\/(?!\/)[^\s]{0,300}$/, "lien invalide"), webUrl]).nullable();
const date = z.coerce.date().nullable();
const id = z.string().trim().min(1).max(64).nullable();

export const reelInput = z.object({
  title: z.string().trim().min(2).max(80),
  caption: z.string().trim().max(200).nullable().default(null),
  videoUrl: webUrl,
  posterUrl: webUrl.nullable().default(null),
  menuItemId: id.default(null),
  linkUrl: link.default(null),
  position: z.number().int().min(0).max(999).default(0),
  active: z.boolean().default(true),
  startsAt: date.default(null),
  endsAt: date.default(null),
});

export const commentInput = z.object({ text: z.string().trim().min(1, "Écrivez un commentaire").max(COMMENT_MAX, `${COMMENT_MAX} caractères au plus`) });


function checkPeriod(startsAt: Date | null, endsAt: Date | null) {
  if (startsAt && endsAt && startsAt >= endsAt) throw new HttpError(400, "La date de fin doit suivre la date de début");
}

type TargetRow = {
  linkUrl: string | null;
  menuItem: { id: string; name: string; price: number; available: boolean; onSiteOnly?: boolean; restaurant: { slug: string; name: string; active: boolean } } | null;
};

export type ReelOrder = { kind: "DISH" | "LINK"; href: string; price: number | null; seller: string | null; sellerHref: string | null; available: boolean };

// Où mène « Commander », et si c'est possible maintenant (plat disponible, produit en ligne et en stock).
export function orderOf(r: TargetRow): ReelOrder | null {
  if (r.menuItem) {
    const m = r.menuItem;
    return {
      kind: "DISH",
      href: `/r/${m.restaurant.slug}?plat=${m.id}`,
      price: m.price,
      seller: m.restaurant.name,
      sellerHref: `/r/${m.restaurant.slug}`,
      available: m.available && !m.onSiteOnly && m.restaurant.active,
    };
  }
  if (r.linkUrl) return { kind: "LINK", href: r.linkUrl, price: null, seller: null, sellerHref: null, available: true };
  return null;
}

// Vidéo d'un restaurant : dans le fil tant que l'équipe laisse la fonction activée et que le restaurant est en ligne.
const liveRestaurant = { reelsEnabled: true, active: true, deletedAt: null };

const targetSelect = {
  linkUrl: true,
  menuItem: { select: { id: true, name: true, price: true, available: true, onSiteOnly: true, restaurant: { select: { slug: true, name: true, active: true } } } },
} as const;

// Prénom seul sous un commentaire (« Ama K. »), jamais le numéro.
export function authorName(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Client Zedeka";
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
}

async function liveReel(prisma: PrismaClient, reelId: string) {
  return prisma.reel.findFirst({ where: { id: reelId, ...liveAdsWhere(new Date()) }, select: { id: true } });
}

async function recount(prisma: PrismaClient, reelId: string) {
  const [likes, comments] = await Promise.all([prisma.reelLike.count({ where: { reelId } }), prisma.reelComment.count({ where: { reelId, hidden: false } })]);
  return prisma.reel.update({ where: { id: reelId }, data: { likeCount: likes, commentCount: comments }, select: { likeCount: true, commentCount: true } });
}

// Ordre mélangé, toujours le même pour un même nombre tiré (mulberry32 sur une empreinte de ce nombre).
export function shuffledIds(ids: string[], seed: string, first: string | null = null): string[] {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const rand = () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...ids];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  const at = first ? out.indexOf(first) : -1;
  if (at > 0) out.unshift(...out.splice(at, 1));
  return out;
}

export function publicReelsRouter(prisma: PrismaClient, config: { secret: string }) {
  const router = Router();
  const auth = requireCustomer(config.secret);

  // Client connecté et toujours valide (compte non supprimé, session non révoquée).
  async function customer(req: Request, res: Response): Promise<string | null> {
    const c = await prisma.customer.findUnique({ where: { id: res.locals.customerId }, select: { deletedAt: true, sessionsValidFrom: true } });
    if (!c || c.deletedAt || revokedLongToken(req, config.secret, c.sessionsValidFrom)) {
      res.status(401).json({ error: "Connexion requise" });
      return null;
    }
    return res.locals.customerId as string;
  }

  // Le fil : vidéos en ligne, mélangées à chaque ouverture de l'onglet. L'appli tire un nombre au hasard
  // (?melange=) et le garde pendant qu'elle fait défiler : les pages suivantes (?apres=<id> de la dernière vue)
  // suivent le même ordre, sans doublon. ?premier=<id> (lien partagé) met cette vidéo en tête.
  router.get("/reels", async (req, res) => {
    const me = await linkedCustomerId(prisma, req, config.secret);
    const after = typeof req.query.apres === "string" ? req.query.apres : null;
    const seed = typeof req.query.melange === "string" ? req.query.melange.slice(0, 40) : "";
    const first = typeof req.query.premier === "string" ? req.query.premier.slice(0, 64) : null;
    const where = { ...liveAdsWhere(new Date()), OR: [{ restaurantId: null }, { restaurant: liveRestaurant }] };
    const select = { id: true, title: true, caption: true, videoUrl: true, posterUrl: true, likeCount: true, commentCount: true, ...targetSelect } as const;
    let rows;
    if (seed) {
      const ids = shuffledIds((await prisma.reel.findMany({ where, select: { id: true }, orderBy: { id: "asc" }, take: 2000 })).map((r) => r.id), seed, first);
      const start = after ? ids.indexOf(after) + 1 : 0;
      const wanted = ids.slice(start, start + PAGE_SIZE + 1);
      const found = new Map((await prisma.reel.findMany({ where: { id: { in: wanted } }, select })).map((r) => [r.id, r]));
      rows = wanted.map((id) => found.get(id)).filter((r): r is NonNullable<typeof r> => !!r);
    } else {
      rows = await prisma.reel.findMany({
        where,
        orderBy: [{ position: "asc" }, { createdAt: "desc" }, { id: "asc" }],
        take: PAGE_SIZE + 1,
        ...(after ? { cursor: { id: after }, skip: 1 } : {}),
        select,
      });
    }
    const page = rows.slice(0, PAGE_SIZE);
    const liked = me && page.length ? new Set((await prisma.reelLike.findMany({ where: { customerId: me, reelId: { in: page.map((r) => r.id) } }, select: { reelId: true } })).map((l) => l.reelId)) : new Set<string>();
    res.set("Cache-Control", "private, no-store");
    res.json({
      reels: page.map((r) => ({
        id: r.id,
        title: r.title,
        caption: r.caption,
        videoUrl: r.videoUrl,
        posterUrl: r.posterUrl,
        likeCount: r.likeCount,
        commentCount: r.commentCount,
        liked: liked.has(r.id),
        order: orderOf(r),
      })),
      next: rows.length > PAGE_SIZE ? page[page.length - 1].id : null,
    });
  });

  // « J'aime » : PUT pour aimer, DELETE pour retirer. Sans effet s'il est déjà dans cet état.
  router.put("/reels/:id/like", auth, async (req, res) => {
    const me = await customer(req, res);
    if (!me) return;
    if (!(await liveReel(prisma, String(req.params.id)))) return void res.status(404).json({ error: "Vidéo introuvable" });
    const already = await prisma.reelLike.findUnique({ where: { reelId_customerId: { reelId: String(req.params.id), customerId: me } }, select: { id: true } });
    if (!already) await prisma.reelLike.create({ data: { reelId: String(req.params.id), customerId: me } }).catch(() => {});
    const counts = await recount(prisma, String(req.params.id));
    res.json({ liked: true, likeCount: counts.likeCount });
  });

  router.delete("/reels/:id/like", auth, async (req, res) => {
    const me = await customer(req, res);
    if (!me) return;
    if (!(await prisma.reel.findUnique({ where: { id: String(req.params.id) }, select: { id: true } }))) return void res.status(404).json({ error: "Vidéo introuvable" });
    await prisma.reelLike.deleteMany({ where: { reelId: String(req.params.id), customerId: me } });
    const counts = await recount(prisma, String(req.params.id));
    res.json({ liked: false, likeCount: counts.likeCount });
  });

  // Commentaires visibles, du plus récent au plus ancien ; « mine » permet au client de supprimer les siens.
  router.get("/reels/:id/comments", async (req, res) => {
    const me = await linkedCustomerId(prisma, req, config.secret);
    const rows = await prisma.reelComment.findMany({
      where: { reelId: String(req.params.id), hidden: false },
      orderBy: { createdAt: "desc" },
      take: COMMENTS_SHOWN,
      select: { id: true, text: true, createdAt: true, customerId: true, customer: { select: { name: true } } },
    });
    res.set("Cache-Control", "private, no-store");
    res.json(rows.map((c) => ({ id: c.id, text: c.text, createdAt: c.createdAt, author: authorName(c.customer.name), mine: c.customerId === me })));
  });

  router.post("/reels/:id/comments", auth, async (req, res) => {
    const me = await customer(req, res);
    if (!me) return;
    const parsed = commentInput.safeParse(req.body ?? {});
    if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Commentaire invalide" });
    if (!(await liveReel(prisma, String(req.params.id)))) return void res.status(404).json({ error: "Vidéo introuvable" });
    const c = await prisma.reelComment.create({
      data: { reelId: String(req.params.id), customerId: me, text: parsed.data.text },
      select: { id: true, text: true, createdAt: true, customer: { select: { name: true } } },
    });
    const counts = await recount(prisma, String(req.params.id));
    res.status(201).json({ comment: { id: c.id, text: c.text, createdAt: c.createdAt, author: authorName(c.customer.name), mine: true }, commentCount: counts.commentCount });
  });

  router.delete("/reels/:id/comments/:commentId", auth, async (req, res) => {
    const me = await customer(req, res);
    if (!me) return;
    const { count } = await prisma.reelComment.deleteMany({ where: { id: String(req.params.commentId), reelId: String(req.params.id), customerId: me } });
    if (!count) return void res.status(404).json({ error: "Commentaire introuvable" });
    const counts = await recount(prisma, String(req.params.id));
    res.json({ commentCount: counts.commentCount });
  });

  return router;
}

// Vidéo et affiche envoyées depuis l'appareil : retirées du stockage (un lien externe reste tel quel).
async function removeFiles(files: FileStore | undefined, reel: { videoUrl: string; posterUrl: string | null }) {
  if (!files) return;
  const keys = [reel.videoUrl, reel.posterUrl].map((u) => u?.match(/\/api\/media\/((?:store-videos|menu-images)\/nouveautes\/[0-9a-f-]{36}\.(?:mp4|webm|jpg|png|webp))$/)?.[1]).filter((k): k is string => !!k);
  await Promise.all(keys.map((k) => files.delete(k).catch(() => {})));
}

export function adminReelsRouter(prisma: PrismaClient, config: { files?: FileStore; frontendOrigin: string }) {
  const router = Router();

  router.get("/reels", async (_req, res) => {
    const rows = await prisma.reel.findMany({
      orderBy: [{ position: "asc" }, { createdAt: "desc" }],
      select: {
        id: true,
        title: true,
        caption: true,
        videoUrl: true,
        posterUrl: true,
        menuItemId: true,
        position: true,
        active: true,
        startsAt: true,
        endsAt: true,
        likeCount: true,
        commentCount: true,
        createdAt: true,
        restaurant: { select: { name: true } },
        ...targetSelect,
      },
    });
    res.json(
      rows.map(({ menuItem, restaurant, ...r }) => ({
        ...r,
        author: restaurant?.name ?? null,
        targetName: menuItem?.name ?? null,
        order: orderOf({ linkUrl: r.linkUrl, menuItem }),
      })),
    );
  });

  router.post("/reels/videos", rawVideo, async (req, res) => {
    if (!config.files) return void res.status(503).json({ error: "Envoi de vidéos indisponible" });
    await storeVideo(req, res, config.files, FOLDER, config.frontendOrigin);
  });

  router.post("/reels/images", rawImage, async (req, res) => {
    if (!config.files) return void res.status(503).json({ error: "Envoi de photos indisponible" });
    await storeMenuImage(req, res, config.files, FOLDER, config.frontendOrigin);
  });

  // Plats et articles à relier à une vidéo (recherche sur le nom, ou celui du restaurant ou de la boutique).
  router.get("/reels/targets", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 60) : "";
    if (q.length < 2) return void res.json({ dishes: [] });
    const dishes = await prisma.menuItem.findMany({
      where: { OR: [{ name: { contains: q } }, { restaurant: { name: { contains: q } } }] },
      take: 15,
      orderBy: { name: "asc" },
      select: { id: true, name: true, price: true, available: true, restaurant: { select: { name: true } } },
    });
    res.json({ dishes: dishes.map((d) => ({ id: d.id, name: d.name, price: d.price, seller: d.restaurant.name, available: d.available })) });
  });

  async function checkRefs(data: { menuItemId?: string | null }) {
    if (data.menuItemId && !(await prisma.menuItem.findUnique({ where: { id: data.menuItemId }, select: { id: true } }))) throw new HttpError(400, "Plat introuvable");
  }

  router.post(
    "/reels",
    write(reelInput, async (data) => {
      checkPeriod(data.startsAt, data.endsAt);
      await checkRefs(data);
      return prisma.reel.create({ data });
    }),
  );

  router.patch(
    "/reels/:id",
    write(
      reelInput,
      async (data, reelId) => {
        const current = await prisma.reel.findUnique({ where: { id: reelId } });
        if (!current) throw new HttpError(404, "Vidéo introuvable");
        checkPeriod(data.startsAt === undefined ? current.startsAt : data.startsAt, data.endsAt === undefined ? current.endsAt : data.endsAt);
        await checkRefs(data);
        return prisma.reel.update({ where: { id: reelId }, data });
      },
      { partial: true },
    ),
  );

  router.delete("/reels/:id", async (req, res) => {
    const reel = await prisma.reel.findUnique({ where: { id: String(req.params.id) } });
    if (!reel) return void res.status(404).json({ error: "Vidéo introuvable" });
    await prisma.reel.delete({ where: { id: reel.id } });
    await removeFiles(config.files, reel);
    res.status(204).end();
  });

  // Modération : tous les commentaires d'une vidéo, masqués compris.
  router.get("/reels/:id/comments", async (req, res) => {
    const rows = await prisma.reelComment.findMany({
      where: { reelId: String(req.params.id) },
      orderBy: { createdAt: "desc" },
      take: 200,
      select: { id: true, text: true, hidden: true, createdAt: true, customer: { select: { name: true, phone: true } } },
    });
    res.json(rows.map((c) => ({ id: c.id, text: c.text, hidden: c.hidden, createdAt: c.createdAt, author: c.customer.name ?? "—", phone: c.customer.phone.startsWith("supprime:") ? null : c.customer.phone })));
  });

  router.patch("/reels/:id/comments/:commentId", async (req, res) => {
    const parsed = z.object({ hidden: z.boolean() }).safeParse(req.body ?? {});
    if (!parsed.success) return void res.status(400).json({ error: "Valeur invalide" });
    const { count } = await prisma.reelComment.updateMany({ where: { id: String(req.params.commentId), reelId: String(req.params.id) }, data: { hidden: parsed.data.hidden } });
    if (!count) return void res.status(404).json({ error: "Commentaire introuvable" });
    const counts = await recount(prisma, String(req.params.id));
    res.json({ hidden: parsed.data.hidden, commentCount: counts.commentCount });
  });

  router.delete("/reels/:id/comments/:commentId", async (req, res) => {
    const { count } = await prisma.reelComment.deleteMany({ where: { id: String(req.params.commentId), reelId: String(req.params.id) } });
    if (!count) return void res.status(404).json({ error: "Commentaire introuvable" });
    const counts = await recount(prisma, String(req.params.id));
    res.json({ commentCount: counts.commentCount });
  });

  return router;
}

// Espace restaurant (monté derrière sa connexion) : le restaurant publie ses propres vidéos, 10 au plus, reliées à
// un plat de sa carte. Seulement si l'équipe a activé la fonction pour lui dans l'admin.
export const restaurantReelInput = reelInput.pick({ title: true, caption: true, videoUrl: true, posterUrl: true, menuItemId: true, active: true, startsAt: true, endsAt: true });

export function restaurantReelsRouter(prisma: PrismaClient, config: { files?: FileStore; frontendOrigin: string }) {
  const router = Router();
  const me = (res: Response) => String(res.locals.restaurantId);

  // Toutes les routes : fonction activée par l'équipe, sinon 403.
  router.use("/reels", async (_req, res, next) => {
    const r = await prisma.restaurant.findUnique({ where: { id: me(res) }, select: { reelsEnabled: true } });
    if (!r?.reelsEnabled) return void res.status(403).json({ error: "Les vidéos Nouveautés ne sont pas activées pour votre restaurant. Demandez-les à l'équipe Zedeka." });
    next();
  });

  router.get("/reels", async (_req, res) => {
    const rows = await prisma.reel.findMany({
      where: { restaurantId: me(res) },
      orderBy: [{ createdAt: "desc" }],
      select: { id: true, title: true, caption: true, videoUrl: true, posterUrl: true, menuItemId: true, active: true, startsAt: true, endsAt: true, likeCount: true, commentCount: true, createdAt: true, ...targetSelect },
    });
    res.json({
      max: MAX_RESTAURANT_REELS,
      reels: rows.map(({ menuItem, ...r }) => ({ ...r, position: RESTAURANT_REEL_POSITION, targetName: menuItem?.name ?? null, order: orderOf({ linkUrl: r.linkUrl, menuItem }) })),
    });
  });

  router.post("/reels/videos", rawVideo, async (req, res) => {
    if (!config.files) return void res.status(503).json({ error: "Envoi de vidéos indisponible" });
    await storeVideo(req, res, config.files, FOLDER, config.frontendOrigin);
  });

  router.post("/reels/images", rawImage, async (req, res) => {
    if (!config.files) return void res.status(503).json({ error: "Envoi de photos indisponible" });
    await storeMenuImage(req, res, config.files, FOLDER, config.frontendOrigin);
  });

  // Plats de sa carte à relier à une vidéo.
  router.get("/reels/targets", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 60) : "";
    const dishes = await prisma.menuItem.findMany({
      where: { restaurantId: me(res), ...(q ? { name: { contains: q } } : {}) },
      take: 15,
      orderBy: { name: "asc" },
      select: { id: true, name: true, price: true, available: true, restaurant: { select: { name: true } } },
    });
    res.json({ dishes: dishes.map((d) => ({ id: d.id, name: d.name, price: d.price, seller: d.restaurant.name, available: d.available })) });
  });

  async function ownDish(menuItemId: string | null | undefined, res: Response) {
    if (menuItemId && !(await prisma.menuItem.findFirst({ where: { id: menuItemId, restaurantId: me(res) }, select: { id: true } }))) {
      throw new HttpError(400, "Ce plat n'est pas sur votre carte");
    }
  }

  router.post(
    "/reels",
    write(restaurantReelInput, async (data, _id, res) => {
      checkPeriod(data.startsAt, data.endsAt);
      await ownDish(data.menuItemId, res);
      const count = await prisma.reel.count({ where: { restaurantId: me(res) } });
      if (count >= MAX_RESTAURANT_REELS) throw new HttpError(400, `${MAX_RESTAURANT_REELS} vidéos au maximum : supprimez-en une pour en publier une autre`);
      return prisma.reel.create({ data: { ...data, restaurantId: me(res), position: RESTAURANT_REEL_POSITION } });
    }),
  );

  router.patch(
    "/reels/:id",
    write(
      restaurantReelInput,
      async (data, reelId, res) => {
        const current = await prisma.reel.findFirst({ where: { id: reelId, restaurantId: me(res) } });
        if (!current) throw new HttpError(404, "Vidéo introuvable");
        checkPeriod(data.startsAt === undefined ? current.startsAt : data.startsAt, data.endsAt === undefined ? current.endsAt : data.endsAt);
        await ownDish(data.menuItemId, res);
        return prisma.reel.update({ where: { id: reelId }, data });
      },
      { partial: true },
    ),
  );

  router.delete("/reels/:id", async (req, res) => {
    const reel = await prisma.reel.findFirst({ where: { id: String(req.params.id), restaurantId: me(res) } });
    if (!reel) return void res.status(404).json({ error: "Vidéo introuvable" });
    await prisma.reel.delete({ where: { id: reel.id } });
    await removeFiles(config.files, reel);
    res.status(204).end();
  });

  return router;
}
