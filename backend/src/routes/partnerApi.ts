// API des partenaires (src/partnerApi.ts), sous /api/partenaires/v1, avec la clé API du partenaire :
// en-tête « Authorization: Bearer zdk_… ». Documentation pour le partenaire : backend/API-PARTENAIRES.md.
import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import type { ApiPartner, Prisma, PrismaClient } from "@prisma/client";
import { cashDue } from "../driver.js";
import type { Notifier } from "../notify.js";
import { afterCancelled, OPEN } from "../orderFlow.js";
import { priceParcel } from "../parcel.js";
import { formatFcfa } from "../pricing.js";
import { checkQuote, hashPartnerToken, KEY_PREFIX, QUOTE_TTL_MS, signQuote, newPartnerToken, newWebhookSecret, partnerStatement, partnerView } from "../partnerApi.js";
import { codeMatches } from "../receipt.js";
import { isDirector, staffName } from "../team.js";
import { createOrderWithCode, firstError, getSettings, phone, webUrl } from "../util.js";

const point = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) });
const place = z.object({
  address: z.string().trim().min(3).max(300),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  name: z.string().trim().min(1).max(80),
  phone,
});

const deliveryInput = z.object({
  ref: z.string().trim().min(1).max(64),
  pickup: place,
  dropoff: place,
  // Prix des articles encaissé par le livreur à la livraison (0 si déjà payé en ligne).
  codAmount: z.number().int().min(0).max(5_000_000).default(0),
  // Qui paie la livraison : le marchand (facturée au partenaire) ou le client (encaissée à la livraison).
  payer: z.enum(["MERCHANT", "CUSTOMER"]),
  paymentMethod: z.enum(["CASH", "MOBILE_MONEY"]).default("CASH"),
  weightKg: z.number().min(0.1).max(50).default(1),
  note: z.string().trim().max(500).optional(),
  // Devis demandé avant (POST /devis) : le prix annoncé est gardé s'il est encore valable.
  quoteId: z.string().trim().max(600).optional(),
});

// Devis à l'avance : seulement les points et le poids, avant que le client du partenaire valide son panier.
const quoteInput = z.object({ pickup: point, dropoff: point, weightKg: z.number().min(0.1).max(50).default(1) });

const acceptInput = z.object({ courier: z.object({ name: z.string().trim().min(1).max(80), phone }) });
const positionInput = point;
// code : code de remise donné par le client au livreur du partenaire, obligatoire pour « delivered » quand la commande
// en a un (audit du 15 décembre 2026).
const statusInput = z
  .object({ status: z.enum(["picked_up", "delivered", "failed"]), reason: z.string().trim().max(300).optional(), code: z.string().trim().max(12).optional() })
  .merge(point.partial());
// Codes faux avant blocage de la clôture par le partenaire (Zedeka la termine alors).
export const PARTNER_CODE_MAX_FAILS = 5;

// Code de remise envoyé par le partenaire : l'essai est compté par la base AVANT la comparaison, comme
// tryDeliveryCode pour nos livreurs. Renvoie "OK", "LOCKED" (déjà 5 codes faux), ou le nombre de codes faux.
export async function tryPartnerCode(prisma: Pick<PrismaClient, "partnerOrder">, linkId: string, expected: string, given: string): Promise<"OK" | "LOCKED" | number> {
  const { count } = await prisma.partnerOrder.updateMany({ where: { id: linkId, codeFails: { lt: PARTNER_CODE_MAX_FAILS } }, data: { codeFails: { increment: 1 } } });
  if (!count) return "LOCKED";
  if (codeMatches(expected, given)) {
    await prisma.partnerOrder.updateMany({ where: { id: linkId, codeFails: { gt: 0 } }, data: { codeFails: { decrement: 1 } } });
    return "OK";
  }
  return (await prisma.partnerOrder.findUnique({ where: { id: linkId }, select: { codeFails: true } }))?.codeFails ?? PARTNER_CODE_MAX_FAILS;
}

const partnerSettings = z.object({
  name: z.string().trim().min(2).max(80),
  webhookUrl: webUrl.nullable().optional(),
  offerUrl: webUrl.nullable().optional(),
  priorityWindowSec: z.number().int().min(15).max(900).optional(),
  offerAfterSec: z.number().int().min(30).max(3600).optional(),
  sharePercent: z.number().int().min(0).max(100).optional(),
  active: z.boolean().optional(),
});

function send(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}

const partnerOf = (res: Response) => res.locals.apiPartner as ApiPartner;

export function partnerApiRouter(prisma: PrismaClient, config: { notifier: Notifier; secret?: string }) {
  const router = Router();

  // Clé API du partenaire : refusée si absente, inconnue ou si le partenaire est suspendu.
  router.use(async (req: Request, res: Response, next: NextFunction) => {
    const key = (req.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    if (!key.startsWith(KEY_PREFIX)) return send(res, 401, "Clé API manquante");
    const partner = await prisma.apiPartner.findUnique({ where: { keyHash: hashPartnerToken(key) } });
    if (!partner || !partner.active) return send(res, 401, "Clé API invalide");
    res.locals.apiPartner = partner;
    next();
  });

  // ----- API 1 : commandes du partenaire livrées par Zedeka -----

  async function findDelivery(partnerId: string, ref: string) {
    const link = await prisma.partnerOrder.findUnique({ where: { partnerId_ref: { partnerId, ref } }, include: { order: { include: { driver: { select: { name: true, lastLatitude: true, lastLongitude: true, lastLocationAt: true } } } } } });
    return link?.direction === "INBOUND" ? link : null;
  }

  function view(link: NonNullable<Awaited<ReturnType<typeof findDelivery>>>, p: ApiPartner) {
    const d = link.order.driver;
    const position = d?.lastLocationAt && d.lastLatitude != null && d.lastLongitude != null ? { latitude: d.lastLatitude, longitude: d.lastLongitude, at: d.lastLocationAt } : null;
    return partnerView(link.order, link, { windowSec: p.priorityWindowSec, driverName: d?.name, position });
  }

  // Devis de livraison à l'avance : prix, distance et numéro de devis valable 15 min (src/partnerApi.ts signQuote).
  router.post("/devis", async (req, res) => {
    const p = partnerOf(res);
    if (!config.secret) return send(res, 503, "Devis indisponible");
    const parsed = quoteInput.safeParse(req.body);
    if (!parsed.success) return send(res, 400, firstError(parsed.error));
    const input = parsed.data;
    const [settings, category] = await Promise.all([getSettings(prisma), prisma.parcelCategory.findFirst({ where: { active: true }, orderBy: [{ surcharge: "asc" }, { perKgFee: "asc" }] })]);
    if (!category) return send(res, 503, "Aucune catégorie de colis active chez Zedeka");
    const price = await priceParcel(prisma, settings, input.pickup, input.dropoff, category, input.weightKg);
    const expiresAt = Date.now() + QUOTE_TTL_MS;
    const quoteId = signQuote(config.secret, { partnerId: p.id, fee: price.fee, extraFee: price.extraFee, km: price.km, zoneId: price.zoneId, pickup: input.pickup, dropoff: input.dropoff, weightKg: input.weightKg, expiresAt });
    res.json({ quoteId, deliveryFee: price.fee + price.extraFee, currency: "XOF", distanceKm: price.km, expiresAt: new Date(expiresAt).toISOString() });
  });

  router.post("/livraisons", async (req, res) => {
    const p = partnerOf(res);
    const parsed = deliveryInput.safeParse(req.body);
    if (!parsed.success) return send(res, 400, firstError(parsed.error));
    const input = parsed.data;
    // Même référence envoyée deux fois : la commande déjà créée est renvoyée, rien n'est dupliqué.
    const existing = await findDelivery(p.id, input.ref);
    if (existing) {
      res.status(200).json({ ...view(existing, p), duplicate: true });
      return;
    }
    const [settings, category] = await Promise.all([getSettings(prisma), prisma.parcelCategory.findFirst({ where: { active: true }, orderBy: [{ surcharge: "asc" }, { perKgFee: "asc" }] })]);
    if (!category) return send(res, 503, "Aucune catégorie de colis active chez Zedeka");
    let price: { zoneId: string; km: number | null; fee: number; extraFee: number };
    if (input.quoteId) {
      // Devis encore valable : le prix annoncé au client du partenaire est gardé.
      const checked = checkQuote(config.secret ?? "", input.quoteId, p.id, input.pickup, input.dropoff, input.weightKg);
      if (!checked.ok) return send(res, 409, checked.error);
      price = checked.quote;
    } else {
      price = await priceParcel(prisma, settings, input.pickup, input.dropoff, category, input.weightKg);
    }
    const payer = input.payer === "CUSTOMER" ? "RECIPIENT" : "SENDER";
    const delivery = price.fee + price.extraFee;
    const total = input.codAmount + (payer === "RECIPIENT" ? delivery : 0);
    const now = new Date();
    let order;
    try {
      order = await createOrderWithCode(prisma, {
        type: "PARCEL",
        source: "PARTNER",
        partnerLink: { create: { partnerId: p.id, direction: "INBOUND", ref: input.ref } },
        dispatchRoute: "OPEN",
        zoneId: price.zoneId,
        distanceKm: price.km,
        customerName: input.pickup.name,
        customerPhone: input.pickup.phone,
        termsAcceptedAt: now,
        pickupAddress: input.pickup.address,
        pickupLatitude: input.pickup.latitude,
        pickupLongitude: input.pickup.longitude,
        address: input.dropoff.address,
        latitude: input.dropoff.latitude,
        longitude: input.dropoff.longitude,
        locationSource: "SENDER",
        recipientName: input.dropoff.name,
        recipientPhone: input.dropoff.phone,
        parcelCategoryId: category.id,
        weightKg: input.weightKg,
        note: input.note ? `${p.name} : ${input.note}` : `Commande ${p.name} ${input.ref}`,
        codAmount: input.codAmount,
        paymentMethod: input.paymentMethod,
        payer,
        subtotal: input.codAmount,
        deliveryFee: price.fee,
        extraFee: price.extraFee,
        total,
      });
    } catch (e) {
      // Deux envois simultanés de la même référence : le second relit la commande du premier.
      const again = (e as { code?: string }).code === "P2002" ? await findDelivery(p.id, input.ref) : null;
      if (!again) throw e;
      res.status(200).json({ ...view(again, p), duplicate: true });
      return;
    }
    void config.notifier.staff("ORDERS", {
      title: `Colis ${order.code} · ${p.name}`,
      body: `${p.priorityWindowSec} s pour le prendre · ${formatFcfa(delivery)}`,
      url: `/admin/commandes/${order.id}`,
      tag: `order-${order.id}`,
      alarm: true,
    });
    const created = await findDelivery(p.id, input.ref);
    res.status(201).json(view(created!, p));
  });

  router.get("/livraisons/:ref", async (req, res) => {
    const p = partnerOf(res);
    const link = await findDelivery(p.id, String(req.params.ref));
    if (!link) return send(res, 404, "Livraison introuvable");
    res.json(view(link, p));
  });

  // Annulation par le partenaire : possible tant que le colis n'est pas récupéré.
  router.post("/livraisons/:ref/annuler", async (req, res) => {
    const p = partnerOf(res);
    const link = await findDelivery(p.id, String(req.params.ref));
    if (!link) return send(res, 404, "Livraison introuvable");
    const o = link.order;
    const reason = z.string().trim().max(300).optional().safeParse(req.body?.reason).data;
    const { count } = await prisma.order.updateMany({
      where: { id: o.id, status: { in: ["PENDING", "CONFIRMED", "PREPARING", "READY"] } },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancellationReason: `Annulée par ${p.name}${reason ? ` : ${reason}` : ""}` },
    });
    if (!count) return send(res, 409, "Livraison déjà récupérée, livrée ou annulée");
    // Propositions retirées aux livreurs, et paiement éventuel noté « à rembourser », comme toute annulation.
    await afterCancelled(prisma, o.id, new Date(), config.notifier);
    if (o.driverId) void config.notifier.push("driver", o.driverId, { title: `Course ${o.code} annulée`, body: `${p.name} a annulé la livraison`, url: "/livreur", tag: `order-${o.id}` });
    const fresh = await findDelivery(p.id, link.ref!);
    res.json(view(fresh!, p));
  });

  // ----- API 2 : courses Zedeka livrées par les livreurs du partenaire -----

  async function offeredJob(partnerId: string, code: string) {
    // releasedAt posé quand le livreur du partenaire a rendu la course (« failed ») : elle n'est plus à lui.
    return prisma.partnerOrder.findFirst({ where: { partnerId, direction: "OFFER", releasedAt: null, order: { code: code.toUpperCase() } }, include: { order: { select: { id: true, code: true } } } });
  }

  // Un livreur du partenaire accepte : premier arrivé, et seulement si aucun livreur Zedeka ne l'a prise entre-temps.
  router.post("/courses/:code/accepter", async (req, res) => {
    const p = partnerOf(res);
    const parsed = acceptInput.safeParse(req.body);
    if (!parsed.success) return send(res, 400, firstError(parsed.error));
    const link = await offeredJob(p.id, String(req.params.code));
    if (!link) return send(res, 404, "Course introuvable");
    const job = link.order;
    // Pris d'abord côté partenaire (takenAt), puis vérifié côté Zedeka : si un livreur Zedeka a pris la course
    // entre-temps, la prise du partenaire est annulée.
    const { count } = await prisma.partnerOrder.updateMany({
      where: { id: link.id, takenAt: null },
      data: { takenAt: new Date(), courierName: parsed.data.courier.name, courierPhone: parsed.data.courier.phone },
    });
    if (!count) return send(res, 409, "Course déjà prise");
    const still = await prisma.order.findFirst({ where: { id: job.id, driverId: null, status: { in: OPEN } }, select: { id: true } });
    if (!still) {
      await prisma.partnerOrder.update({ where: { id: link.id }, data: { takenAt: null, courierName: null, courierPhone: null } });
      return send(res, 409, "Course déjà prise");
    }
    // Proposition en cours à un livreur Zedeka : retirée.
    await prisma.driverAssignment.updateMany({ where: { orderId: job.id, status: "SENT" }, data: { status: "WITHDRAWN" } });
    void config.notifier.staff("ORDERS", { title: `${job.code} pris par ${p.name}`, body: `Livreur : ${parsed.data.courier.name}`, url: `/admin/commandes/${job.id}`, tag: `order-${job.id}` });
    // Détails complets pour le livreur qui a accepté : contacts et montant à encaisser.
    const full = await prisma.order.findUnique({ where: { id: job.id }, include: { restaurant: { select: { name: true, address: true, phone: true, latitude: true, longitude: true } } } });
    const o = full!;
    const pickup =
      o.type === "FOOD" && o.restaurant
        ? { name: o.restaurant.name, phone: o.restaurant.phone, address: o.restaurant.address, latitude: o.restaurant.latitude, longitude: o.restaurant.longitude }
        : { name: o.customerName, phone: o.customerPhone, address: o.pickupAddress, latitude: o.pickupLatitude, longitude: o.pickupLongitude };
    const dropoff = { name: o.recipientName ?? o.customerName, phone: o.recipientPhone ?? o.customerPhone, address: o.address, latitude: o.latitude, longitude: o.longitude };
    res.json({ code: o.code, status: "accepted", pickup, dropoff, fee: o.deliveryFee + o.extraFee, cashToCollect: cashDue(o), note: o.note, support: "Zedeka · +228 78 27 87 44" });
  });

  async function takenJob(partnerId: string, code: string) {
    // Course réattribuée à un livreur Zedeka depuis l'admin : le partenaire n'y touche plus (ni position, ni statut).
    return prisma.partnerOrder.findFirst({
      where: { partnerId, direction: "OFFER", takenAt: { not: null }, releasedAt: null, order: { code: code.toUpperCase(), driverId: null } },
      include: { order: { select: { id: true, code: true, deliveryCode: true } } },
    });
  }

  router.post("/courses/:code/position", async (req, res) => {
    const p = partnerOf(res);
    const parsed = positionInput.safeParse(req.body);
    if (!parsed.success) return send(res, 400, firstError(parsed.error));
    const link = await takenJob(p.id, String(req.params.code));
    if (!link) return send(res, 404, "Course introuvable");
    await prisma.partnerOrder.update({ where: { id: link.id }, data: { latitude: parsed.data.latitude, longitude: parsed.data.longitude, locationAt: new Date() } });
    res.json({ ok: true });
  });

  router.post("/courses/:code/statut", async (req, res) => {
    const p = partnerOf(res);
    const parsed = statusInput.safeParse(req.body);
    if (!parsed.success) return send(res, 400, firstError(parsed.error));
    const link = await takenJob(p.id, String(req.params.code));
    if (!link) return send(res, 404, "Course introuvable");
    const job = link.order;
    const now = new Date();
    if (parsed.data.latitude !== undefined && parsed.data.longitude !== undefined) {
      await prisma.partnerOrder.update({ where: { id: link.id }, data: { latitude: parsed.data.latitude, longitude: parsed.data.longitude, locationAt: now } });
    }
    if (parsed.data.status === "picked_up") {
      // Repas : récupéré seulement une fois prêt (le restaurant l'a marqué « prêt ») ; colis : dès qu'il est ouvert.
      const { count } = await prisma.order.updateMany({
        where: { id: job.id, driverId: null, OR: [{ type: "PARCEL", status: { in: ["PENDING", "CONFIRMED", "PREPARING", "READY"] } }, { status: "READY" }] },
        data: { status: "PICKED_UP", pickedUpAt: now },
      });
      if (!count) return send(res, 409, "Statut impossible pour cette course");
    } else if (parsed.data.status === "delivered") {
      // Code de remise exigé (audit du 15 décembre 2026) : sans lui, le partenaire pourrait clôturer une course pas
      // remise. 5 codes faux : bloqué, l'équipe Zedeka est prévenue et termine la course.
      if (job.deliveryCode) {
        if (!parsed.data.code) return send(res, 400, "Code de remise requis : demandez au client le code affiché dans son suivi");
        // Essai réservé AVANT la comparaison, par la base (revue du 24 décembre 2026, modèle tryDeliveryCode) : des
        // envois en rafale ne dépassent plus la limite de 5 codes faux.
        const tried = await tryPartnerCode(prisma, link.id, job.deliveryCode, parsed.data.code);
        if (tried === "LOCKED") return send(res, 423, "Trop de codes faux : la clôture est bloquée, appelez le support Zedeka");
        if (tried !== "OK") {
          const fails = tried;
          if (fails >= PARTNER_CODE_MAX_FAILS) {
            void config.notifier.staff("ORDERS", {
              title: `${job.code} : codes faux (${p.name})`,
              body: `${fails} codes de remise faux : clôture par le partenaire bloquée, à vérifier`,
              url: `/admin/commandes/${job.id}`,
              tag: `order-${job.id}`,
              alarm: true,
            });
            return send(res, 423, "Trop de codes faux : la clôture est bloquée, appelez le support Zedeka");
          }
          return send(res, 400, "Code incorrect : demandez au client le code affiché dans son suivi");
        }
      }
      const { count } = await prisma.order.updateMany({ where: { id: job.id, driverId: null, status: "PICKED_UP" }, data: { status: "DELIVERED", deliveredAt: now, closedBy: "PARTNER" } });
      if (!count) return send(res, 409, "La course doit d'abord être récupérée");
    } else {
      // Échec : la course revient à Zedeka, qui la répartit à nouveau (elle n'est plus reproposée au partenaire).
      const open = await prisma.order.findFirst({ where: { id: job.id, status: { in: ["PENDING", "CONFIRMED", "PREPARING", "READY"] } }, select: { id: true } });
      if (!open) return send(res, 409, "Course déjà récupérée : appelez le support Zedeka");
      // Le lien reste (sans livreur) : la course n'est pas reproposée au partenaire et revient à la répartition Zedeka.
      // releasedAt : le partenaire ne peut plus la reprendre (ni accepter, ni position, ni statut).
      await prisma.partnerOrder.update({ where: { id: link.id }, data: { takenAt: null, releasedAt: now, courierName: null, courierPhone: null, latitude: null, longitude: null, locationAt: null } });
      void config.notifier.staff("ORDERS", { title: `${job.code} rendu par ${p.name}`, body: parsed.data.reason ?? "Le livreur du partenaire ne peut pas faire la course", url: `/admin/commandes/${job.id}`, tag: `order-${job.id}`, alarm: true });
    }
    res.json({ ok: true, status: parsed.data.status });
  });

  return router;
}

// Partenaires dans l'admin (directeur seulement) : création, réglages, nouvelle clé. La clé et le secret ne sont
// montrés qu'à la création ou au renouvellement : seule l'empreinte de la clé est gardée.
export function adminApiPartnersRouter(prisma: PrismaClient) {
  const router = Router();
  const director = (res: Response) => {
    if (isDirector(res)) return true;
    send(res, 403, "Réservé au directeur");
    return false;
  };
  const publicFields = { id: true, name: true, keyPrefix: true, webhookUrl: true, offerUrl: true, priorityWindowSec: true, offerAfterSec: true, sharePercent: true, active: true, createdAt: true } as const;

  router.get("/api-partners", async (_req, res) => {
    if (!director(res)) return;
    res.json(await prisma.apiPartner.findMany({ orderBy: { createdAt: "asc" }, select: publicFields }));
  });

  router.post("/api-partners", async (req, res) => {
    if (!director(res)) return;
    const parsed = partnerSettings.safeParse(req.body);
    if (!parsed.success) return send(res, 400, firstError(parsed.error));
    const key = newPartnerToken();
    const webhookSecret = newWebhookSecret();
    const partner = await prisma.apiPartner.create({ data: { ...parsed.data, keyHash: key.hash, keyPrefix: key.prefix, webhookSecret }, select: publicFields });
    res.status(201).json({ ...partner, apiKey: key.token, webhookSecret });
  });

  router.patch("/api-partners/:id", async (req, res) => {
    if (!director(res)) return;
    const parsed = partnerSettings.partial().safeParse(req.body);
    if (!parsed.success) return send(res, 400, firstError(parsed.error));
    const { count } = await prisma.apiPartner.updateMany({ where: { id: String(req.params.id) }, data: parsed.data });
    if (!count) return send(res, 404, "Partenaire introuvable");
    res.json({ ok: true });
  });

  // Reversements (Finances) : courses Zedeka livrées par un livreur du partenaire. L'argent encaissé auprès du client
  // est reversé par le partenaire à Zedeka, puis la course est marquée « versé ». Droits : ceux de /finance (team.ts).
  const remittanceWhere = { direction: "OFFER", takenAt: { not: null }, releasedAt: null, order: { status: "DELIVERED" as const, driverId: null } };
  const remittanceInclude = {
    partner: { select: { name: true } },
    order: { select: { id: true, code: true, deliveredAt: true, deliveryFee: true, extraFee: true, paymentMethod: true, paymentStatus: true, total: true, companyId: true } },
  } as const;
  type RemittanceLink = Prisma.PartnerOrderGetPayload<{ include: typeof remittanceInclude }>;
  const remittanceRow = (l: RemittanceLink) => ({
    id: l.id,
    partner: l.partner.name,
    code: l.order.code,
    orderId: l.order.id,
    courierName: l.courierName,
    deliveredAt: l.order.deliveredAt,
    fee: l.order.deliveryFee + l.order.extraFee,
    amount: cashDue(l.order),
    remittedAt: l.remittedAt,
    remittedBy: l.remittedBy,
  });

  router.get("/finance/partner-remittances", async (_req, res) => {
    const [due, done] = await Promise.all([
      prisma.partnerOrder.findMany({ where: { ...remittanceWhere, remittedAt: null }, include: remittanceInclude, orderBy: { createdAt: "asc" }, take: 500 }),
      prisma.partnerOrder.findMany({ where: { ...remittanceWhere, remittedAt: { not: null } }, include: remittanceInclude, orderBy: { remittedAt: "desc" }, take: 30 }),
    ]);
    const dueRows = due.map(remittanceRow);
    res.json({ due: dueRows, totalDue: dueRows.reduce((sum, r) => sum + r.amount, 0), done: done.map(remittanceRow) });
  });

  // Marquer « versé » (ou annuler une erreur de saisie).
  router.post("/finance/partner-remittances/:id", async (req, res) => {
    const parsed = z.object({ paid: z.boolean() }).safeParse(req.body);
    if (!parsed.success) return send(res, 400, firstError(parsed.error));
    const { count } = await prisma.partnerOrder.updateMany({
      where: { id: String(req.params.id), ...remittanceWhere },
      data: parsed.data.paid ? { remittedAt: new Date(), remittedBy: staffName(res) ?? "Direction" } : { remittedAt: null, remittedBy: null },
    });
    if (!count) return send(res, 404, "Course introuvable");
    res.json({ ok: true });
  });

  // Relevé du mois d'un partenaire (API 1) : articles encaissés à lui reverser, livraisons à lui facturer, solde.
  // Directeur seulement ; aucun versement automatique.
  router.get("/api-partners/:id/statement", async (req, res) => {
    if (!director(res)) return;
    const month = String(req.query.month ?? new Date().toISOString().slice(0, 7));
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return send(res, 400, "Mois invalide (AAAA-MM)");
    const statement = await partnerStatement(prisma, String(req.params.id), month);
    if (!statement) return send(res, 404, "Partenaire introuvable");
    res.json(statement);
  });

  router.post("/api-partners/:id/rotate", async (req, res) => {
    if (!director(res)) return;
    const key = newPartnerToken();
    const webhookSecret = newWebhookSecret();
    const { count } = await prisma.apiPartner.updateMany({ where: { id: String(req.params.id) }, data: { keyHash: key.hash, keyPrefix: key.prefix, webhookSecret } });
    if (!count) return send(res, 404, "Partenaire introuvable");
    res.json({ apiKey: key.token, webhookSecret });
  });

  return router;
}
