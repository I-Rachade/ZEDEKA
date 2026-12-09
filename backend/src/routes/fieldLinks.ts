import { Router, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { accountTypeFor, DOMAIN_KEYS, DOMAINS, domainOf, INTERESTS, isFieldToken, statusForInterest, storeCategoryOf, welcomeMessage } from "../fieldLinks.js";
import { normalizePhone, phoneTail } from "../customer.js";
import { openingHoursInput } from "../openingHours.js";
import { planFee } from "../offers.js";
import { hashPin, newPinInput } from "../pin.js";
import { firstError, getSettings } from "../util.js";
import { addDays, dayOf, distanceMeters, MISSION_AHEAD_DAYS, MISSION_PAST_DAYS, missionState } from "../fieldMissions.js";
import { silentNotifier, type Notifier } from "../notify.js";
import { slugify } from "./adminVendors.js";

// Page du prospecteur (/terrain/<jeton>) : check-in (nom, prénom), fiches des commerces visités avec la position GPS du
// prospecteur à chaque envoi, et création de leur compte. Voir src/fieldLinks.ts.

const GONE = "Ce lien de prospection est terminé. Demandez un nouveau lien à l'équipe Zedeka.";

const phone = z.string().transform((v, ctx) => {
  const p = normalizePhone(v);
  if (!p) {
    ctx.addIssue({ code: "custom", message: "Numéro invalide : 8 chiffres du Togo" });
    return z.NEVER;
  }
  return p;
});
const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);

const leadInput = z
  .object({
    name: z.string().trim().min(2, "Nom de la structure : 2 caractères minimum").max(120),
    contact: text(120),
    phone,
    category: z.enum(DOMAIN_KEYS, { message: "Choisissez le domaine" }),
    area: text(80),
    landmark: text(200),
    latitude: z.number().min(-90).max(90).nullish(),
    longitude: z.number().min(-180).max(180).nullish(),
    locationAccuracy: z.number().min(0).max(100_000).nullish(),
    openingHours: openingHoursInput.default([]),
    interest: z.enum(INTERESTS).default("YES"),
    note: text(1000),
    nextAction: text(200),
  })
  .refine((l) => (l.latitude == null) === (l.longitude == null), { message: "Position incomplète" });

const name = (label: string) => z.string().trim().min(2, `${label} : 2 caractères minimum`).max(60);
const gps = {
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100_000).nullish(),
};
const checkinInput = z.object({
  firstName: name("Prénom"),
  lastName: name("Nom"),
  latitude: gps.latitude.nullish(),
  longitude: gps.longitude.nullish(),
  accuracy: gps.accuracy,
});
// Position du prospecteur à l'envoi de la fiche : elle trace les quartiers prospectés.
// Facultative : si le téléphone refuse la localisation, la fiche part quand même, sans position.
const agentInput = z.object({
  checkinId: z.string().min(1, "Faites d'abord votre check-in"),
  agent: z.object(gps).nullish(),
  missionId: z.string().nullish(),
});
const missionDoneInput = z.object({
  checkinId: z.string().min(1, "Faites d'abord votre check-in"),
  agent: z.object(gps).nullish(),
  note: text(500),
});

const accountInput = z.object({
  pin: newPinInput,
  acceptTerms: z.literal(true, { message: "Le responsable doit accepter les conditions des partenaires" }),
});

const leadSelect = {
  id: true,
  name: true,
  contact: true,
  phone: true,
  area: true,
  landmark: true,
  kind: true,
  category: true,
  latitude: true,
  longitude: true,
  locationAccuracy: true,
  openingHours: true,
  interest: true,
  status: true,
  note: true,
  nextAction: true,
  restaurantId: true,
  merchantId: true,
  accountCreatedAt: true,
  commercial: true,
  fieldMissionId: true,
  createdAt: true,
} as const;
const checkinSelect = { id: true, firstName: true, lastName: true, createdAt: true } as const;
const fullName = (c: { firstName: string; lastName: string }) => `${c.firstName} ${c.lastName}`;
// Un check-in vaut pour la journée (Lomé, UTC+0) : le lendemain, le prospecteur le refait.
const startOfDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

function fail(res: Response, status: number, error: string) {
  res.status(status).json({ error });
}

export function fieldLinkRouter(prisma: PrismaClient, config: { notifier?: Notifier; frontendOrigin?: string } = {}) {
  const router = Router();
  const notifier = config.notifier ?? silentNotifier;
  const welcome = (type: "RESTAURANT" | "MERCHANT", lead: { contact: string | null; name: string }, phone: string) =>
    welcomeMessage(type, { ...lead, phone }, config.frontendOrigin ?? "https://zedeka.poinderecharge.com");

  async function linkOf(token: string, res: Response) {
    const link = isFieldToken(token) ? await prisma.fieldLink.findUnique({ where: { token } }) : null;
    if (!link) {
      fail(res, 404, "Lien de prospection introuvable");
      return null;
    }
    if (link.endedAt) {
      fail(res, 410, GONE);
      return null;
    }
    return link;
  }

  const fields = (data: z.infer<typeof leadInput>) => {
    const kind = domainOf(data.category)?.kind ?? "OTHER";
    const { locationAccuracy, latitude, longitude, ...rest } = data;
    return {
      ...rest,
      kind,
      latitude: latitude ?? null,
      longitude: longitude ?? null,
      locationAccuracy: locationAccuracy == null || latitude == null ? null : Math.round(locationAccuracy),
      status: statusForInterest(data.interest),
    };
  };

  // Le lien : nom du prospecteur, domaines, et ses 200 dernières fiches.
  router.get("/terrain/:token", async (req, res) => {
    const link = await linkOf(String(req.params.token), res);
    if (!link) return;
    const checkinId = typeof req.query.checkin === "string" ? req.query.checkin : null;
    const today = dayOf(new Date());
    const [leads, checkin, missions] = await Promise.all([
      prisma.salesLead.findMany({ where: { fieldLinkId: link.id }, orderBy: { createdAt: "desc" }, take: 200, select: leadSelect }),
      checkinId ? prisma.fieldCheckin.findFirst({ where: { id: checkinId, fieldLinkId: link.id, createdAt: { gte: startOfDay(new Date()) } }, select: checkinSelect }) : null,
      prisma.fieldMission.findMany({
        where: { fieldLinkId: link.id, status: { not: "CANCELLED" }, plannedFor: { gte: addDays(today, -MISSION_PAST_DAYS), lte: addDays(today, MISSION_AHEAD_DAYS) } },
        orderBy: { plannedFor: "asc" },
        select: { id: true, title: true, area: true, latitude: true, longitude: true, plannedFor: true, note: true, status: true, doneAt: true, doneDistance: true, _count: { select: { leads: true } } },
      }),
    ]);
    res.json({
      name: link.name,
      checkin,
      // Missions prévues (aujourd'hui, à venir, manquées récentes) et celles faites aujourd'hui.
      missions: missions
        .map(({ _count, ...m }) => ({ ...m, state: missionState(m, new Date()), leads: _count.leads }))
        .filter((m) => m.state !== "DONE" || (m.doneAt && m.doneAt >= today)),
      domains: DOMAINS.map((d) => ({ ...d, account: accountTypeFor(d.kind) })),
      leads: leads.map((l) => ({ ...l, account: accountTypeFor(l.kind) })),
    });
  });

  // Check-in du prospecteur : nom, prénom et position à l'arrivée.
  router.post("/terrain/:token/checkin", async (req, res) => {
    const link = await linkOf(String(req.params.token), res);
    if (!link) return;
    const parsed = checkinInput.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, firstError(parsed.error));
    const { latitude, longitude, accuracy, ...who } = parsed.data;
    const placed = latitude != null && longitude != null;
    const checkin = await prisma.fieldCheckin.create({
      data: { ...who, fieldLinkId: link.id, latitude: placed ? latitude : null, longitude: placed ? longitude : null, accuracy: placed && accuracy != null ? Math.round(accuracy) : null },
      select: checkinSelect,
    });
    res.status(201).json(checkin);
  });

  router.post("/terrain/:token/leads", async (req, res) => {
    const link = await linkOf(String(req.params.token), res);
    if (!link) return;
    const parsed = leadInput.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, firstError(parsed.error));
    const sent = agentInput.safeParse(req.body ?? {});
    if (!sent.success) return fail(res, 400, firstError(sent.error));
    const checkin = await prisma.fieldCheckin.findFirst({ where: { id: sent.data.checkinId, fieldLinkId: link.id }, select: checkinSelect });
    if (!checkin) return fail(res, 400, "Faites d'abord votre check-in");
    const { agent, missionId } = sent.data;
    const mission = missionId ? await prisma.fieldMission.findFirst({ where: { id: missionId, fieldLinkId: link.id, status: { not: "CANCELLED" } }, select: { id: true } }) : null;
    if (missionId && !mission) return fail(res, 400, "Mission introuvable");
    const now = new Date();
    const lead = await prisma.salesLead.create({
      data: {
        ...fields(parsed.data),
        source: "Terrain",
        commercial: fullName(checkin),
        createdBy: `Terrain : ${fullName(checkin)} (lien ${link.name})`,
        fieldLinkId: link.id,
        fieldCheckinId: checkin.id,
        agentLatitude: agent?.latitude ?? null,
        agentLongitude: agent?.longitude ?? null,
        agentAccuracy: agent?.accuracy == null ? null : Math.round(agent.accuracy),
        fieldMissionId: mission?.id ?? null,
        lastActionAt: now,
      },
      select: leadSelect,
    });
    res.status(201).json({ ...lead, account: accountTypeFor(lead.kind) });
  });

  // Terminer une mission sur place : position du prospecteur et distance au lieu prévu.
  router.post("/terrain/:token/missions/:id/done", async (req, res) => {
    const link = await linkOf(String(req.params.token), res);
    if (!link) return;
    const parsed = missionDoneInput.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, firstError(parsed.error));
    const [mission, checkin] = await Promise.all([
      prisma.fieldMission.findFirst({ where: { id: String(req.params.id), fieldLinkId: link.id } }),
      prisma.fieldCheckin.findFirst({ where: { id: parsed.data.checkinId, fieldLinkId: link.id }, select: checkinSelect }),
    ]);
    if (!mission) return fail(res, 404, "Mission introuvable");
    if (!checkin) return fail(res, 400, "Faites d'abord votre check-in");
    if (mission.status !== "PLANNED") return fail(res, 409, mission.status === "DONE" ? "Cette mission est déjà terminée" : "Cette mission a été annulée");
    const { agent, note } = parsed.data;
    const doneDistance = agent ? distanceMeters(agent, mission) : null;
    const updated = await prisma.fieldMission.update({
      where: { id: mission.id },
      data: { status: "DONE", doneAt: new Date(), doneBy: fullName(checkin), doneLatitude: agent?.latitude ?? null, doneLongitude: agent?.longitude ?? null, doneDistance, doneNote: note },
      select: { id: true, status: true, doneAt: true, doneDistance: true },
    });
    res.json(updated);
  });

  // Corriger une fiche de ce lien (pas une fiche déjà passée en contrat ou partenaire par l'équipe).
  router.patch("/terrain/:token/leads/:id", async (req, res) => {
    const link = await linkOf(String(req.params.token), res);
    if (!link) return;
    const lead = await prisma.salesLead.findFirst({ where: { id: String(req.params.id), fieldLinkId: link.id } });
    if (!lead) return fail(res, 404, "Fiche introuvable");
    if (!["IDENTIFIED", "CONTACTED", "MEETING", "VISITED", "LOST"].includes(lead.status)) return fail(res, 409, "L'équipe suit déjà ce partenaire : la fiche ne change plus ici");
    const parsed = leadInput.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, firstError(parsed.error));
    const data = fields(parsed.data);
    // Compte déjà créé : le numéro et le type restent ceux du compte.
    if (lead.accountCreatedAt && (data.phone !== lead.phone || accountTypeFor(data.kind) !== accountTypeFor(lead.kind))) {
      return fail(res, 409, "Le compte est déjà créé : le numéro et le type de commerce ne changent plus");
    }
    const updated = await prisma.salesLead.update({ where: { id: lead.id }, data: { ...data, lastActionAt: new Date() }, select: leadSelect });
    res.json({ ...updated, account: accountTypeFor(updated.kind) });
  });

  // Créer le compte du responsable : restaurant (masqué jusqu'à la validation de l'équipe) ou marchand.
  router.post("/terrain/:token/leads/:id/account", async (req, res) => {
    const link = await linkOf(String(req.params.token), res);
    if (!link) return;
    const lead = await prisma.salesLead.findFirst({ where: { id: String(req.params.id), fieldLinkId: link.id } });
    if (!lead) return fail(res, 404, "Fiche introuvable");
    if (lead.accountCreatedAt) return fail(res, 409, "Le compte de ce commerce est déjà créé");
    const type = accountTypeFor(lead.kind);
    if (!type) return fail(res, 400, "Pas de compte à créer pour une entreprise : l'équipe Zedeka la contactera");
    const owner = lead.phone ? normalizePhone(lead.phone) : null;
    if (!owner) return fail(res, 400, "Ajoutez d'abord le numéro du responsable");
    const parsed = accountInput.safeParse(req.body ?? {});
    if (!parsed.success) return fail(res, 400, firstError(parsed.error));
    const pinHash = await hashPin(parsed.data.pin);
    const address = [lead.area, lead.landmark].filter(Boolean).join(", ") || "Adresse à compléter";
    const now = new Date();

    if (type === "RESTAURANT") {
      // Connexion par numéro et PIN : un seul commerce par numéro.
      const tail = phoneTail(owner);
      const same = (await prisma.restaurant.findMany({ where: { deletedAt: null, phone: { contains: tail.slice(-4) } }, select: { phone: true } })).some((r) =>
        r.phone.replace(/\D/g, "").endsWith(tail),
      );
      if (same) return fail(res, 409, "Un commerce Zedeka a déjà ce numéro. Appelez l'équipe Zedeka pour le relier.");
      const base = slugify(lead.name);
      let slug = base;
      for (let n = 2; await prisma.restaurant.findUnique({ where: { slug } }); n++) slug = `${base}-${n}`;
      const restaurant = await prisma.restaurant.create({
        data: {
          slug,
          name: lead.name,
          phone: owner,
          address,
          latitude: lead.latitude,
          longitude: lead.longitude,
          openingHours: (lead.openingHours ?? []) as object,
          // Masqué jusqu'à ce que l'équipe ajoute la carte et le rende visible.
          active: false,
          pinHash,
          subscriptionFee: planFee("ESSENTIEL", await getSettings(prisma)),
        },
        select: { id: true },
      });
      await prisma.salesLead.update({ where: { id: lead.id }, data: { restaurantId: restaurant.id, accountCreatedAt: now, lastActionAt: now } });
      void notifier.staff("RESTAURANTS", {
        title: "Restaurant inscrit sur le terrain",
        body: `${lead.name} · ${owner} · par ${lead.commercial ?? link.name}. Ajoutez la carte puis rendez-le visible.`,
        url: `/admin/restaurants/${restaurant.id}`,
        tag: `field-${lead.id}`,
      });
      res.status(201).json({ type, phone: owner, loginPath: "/restaurant/connexion", welcomeMessage: welcome(type, lead, owner) });
      return;
    }

    // Marchand : un compte Zedeka (numéro et PIN) avec sa boutique. Un numéro qui a déjà un compte n'est pas touché.
    if (await prisma.customer.findUnique({ where: { phone: owner }, select: { id: true } })) {
      return fail(res, 409, "Ce numéro a déjà un compte Zedeka. Le responsable se connecte à l'appli marchand avec son code PIN et crée sa boutique.");
    }
    const customer = await prisma.customer.create({ data: { phone: owner, name: lead.contact, pinHash, termsAcceptedAt: now }, select: { id: true } });
    try {
      const merchant = await prisma.merchant.create({
        data: {
          customerId: customer.id,
          shopName: lead.name,
          phone: owner,
          pickupAddress: address,
          pickupLatitude: lead.latitude,
          pickupLongitude: lead.longitude,
          storeCategory: storeCategoryOf(lead.category),
        },
        select: { id: true },
      });
      await prisma.salesLead.update({ where: { id: lead.id }, data: { merchantId: merchant.id, accountCreatedAt: now, lastActionAt: now } });
      void notifier.staff("APPLICATIONS", {
        title: "Marchand inscrit sur le terrain",
        body: `${lead.name} · ${owner} · par ${lead.commercial ?? link.name}`,
        url: "/admin/marchands",
        tag: `field-${lead.id}`,
      });
    } catch (e) {
      // Sans transaction (D1) : pas de compte à moitié créé.
      await prisma.customer.delete({ where: { id: customer.id } }).catch(() => {});
      throw e;
    }
    res.status(201).json({ type, phone: owner, loginPath: "/marchand/connexion?suite=/marchand", welcomeMessage: welcome(type, lead, owner) });
  });

  return router;
}
