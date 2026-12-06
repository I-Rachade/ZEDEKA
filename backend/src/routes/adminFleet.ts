import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { decodePhoto, photoInput, plateInput, saveDocument } from "../driverDocuments.js";
import { driverKit } from "./driverKit.js";
import type { Notifier } from "../notify.js";
import { assignMotorbike, releaseMotorbike } from "../fleet.js";
import type { FileStore } from "../storage.js";
import { staffName } from "../team.js";
import { DOCUMENT_KINDS, type DocumentKind } from "../zed.js";
import { HttpError, write } from "./adminWrite.js";
import { bagBalance } from "../driverBag.js";
import { FEE_MODES, feeSummary, SUB_PLANS, subscriptionEnd, subscriptionPeriod, type SubPlan } from "../driverFee.js";
import { getSettings } from "../util.js";

// Admin : parc de motos de Zedeka (ajout, photo, retrait du service), attribution aux livreurs salariés et
// historique ; pièces des livreurs (photo de profil, pièce d'identité, permis, moto).

const bikeInput = z.object({
  plate: plateInput,
  label: z.string().trim().max(80).nullable().default(null),
  note: z.string().trim().max(300).nullable().default(null),
  active: z.boolean().default(true),
});

const sendFile = (res: import("express").Response, file: { body: ArrayBuffer | Uint8Array; contentType: string }) => {
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("Cache-Control", "private, no-store");
  res.end(Buffer.from(file.body instanceof Uint8Array ? file.body : new Uint8Array(file.body)));
};

export function adminFleetRouter(prisma: PrismaClient, config: { files?: FileStore; notifier?: Notifier }) {
  const router = Router();

  // --- Sac de livraison des livreurs indépendants (src/driverBag.ts, contrat art. 5) ---
  const bagView = async (driverId: string) => {
    const [bags, s] = await Promise.all([
      prisma.driverBag.findMany({ where: { driverId }, orderBy: { issuedAt: "desc" }, include: { payments: { orderBy: { createdAt: "desc" } } } }),
      getSettings(prisma),
    ]);
    return {
      settings: { startFee: s.bagStartFee, monthlyFee: s.bagMonthlyFee, value: s.bagValue },
      bags: bags.map((b) => ({ ...b, balance: bagBalance(b, b.payments) })),
    };
  };
  router.get("/drivers/:id/bag", async (req, res) => {
    res.json(await bagView(String(req.params.id)));
  });
  router.post(
    "/drivers/:id/bag",
    write(z.object({ ref: z.string().trim().min(1).max(40), issuedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), condition: z.string().trim().max(200).optional() }), async (data, id, res) => {
      const driver = await prisma.driver.findUnique({ where: { id }, select: { employment: true } });
      if (!driver) throw new HttpError(404, "Livreur introuvable");
      if (driver.employment !== "FREELANCE") throw new HttpError(409, "Le sac en location concerne les livreurs indépendants");
      if (await prisma.driverBag.count({ where: { driverId: id, returnedAt: null } })) throw new HttpError(409, "Ce livreur a déjà un sac : enregistrez d'abord son retour");
      const issuedAt = new Date(`${data.issuedAt}T00:00:00Z`);
      if (Number.isNaN(issuedAt.getTime())) throw new HttpError(400, "Date invalide");
      const s = await getSettings(prisma);
      await prisma.driverBag.create({
        data: { driverId: id, ref: data.ref, issuedAt, startFee: s.bagStartFee, monthlyFee: s.bagMonthlyFee, conditionOut: data.condition || null, createdBy: staffName(res) ?? "Direction" },
      });
      return bagView(id);
    }),
  );
  router.post(
    "/drivers/:id/bag/payments",
    write(z.object({ amount: z.number().int().min(1).max(1_000_000), method: z.enum(["CASH", "MOBILE_MONEY", "RETENUE"]), note: z.string().trim().max(200).optional() }), async (data, id, res) => {
      const bag = await prisma.driverBag.findFirst({ where: { driverId: id }, orderBy: { issuedAt: "desc" } });
      if (!bag) throw new HttpError(404, "Aucun sac remis à ce livreur");
      await prisma.driverBagPayment.create({ data: { bagId: bag.id, amount: data.amount, method: data.method, note: data.note || null, createdBy: staffName(res) ?? "Direction" } });
      return bagView(id);
    }),
  );
  // --- Part de Zedeka sur un livreur indépendant : pourcentage, ou abonnement (src/driverFee.ts) ---
  const feeView = async (driverId: string) => {
    const [driver, subs, s] = await Promise.all([
      prisma.driver.findUnique({ where: { id: driverId }, select: { employment: true, feeMode: true, zedekaShare: true } }),
      prisma.driverSubscription.findMany({ where: { driverId }, orderBy: { createdAt: "desc" }, take: 50 }),
      getSettings(prisma),
    ]);
    if (!driver) throw new HttpError(404, "Livreur introuvable");
    return {
      ...feeSummary(driver, s, subs),
      employment: driver.employment,
      settings: { foodDriverCommission: s.foodDriverCommission, parcelDriverCommission: s.parcelDriverCommission, dayPrice: s.driverSubDayPrice, monthPrice: s.driverSubMonthPrice },
      subscriptions: subs,
    };
  };
  router.get("/drivers/:id/fee", async (req, res) => {
    try {
      res.json(await feeView(String(req.params.id)));
    } catch (e) {
      if (e instanceof HttpError) res.status(e.status).json({ error: e.message });
      else throw e;
    }
  });
  router.put(
    "/drivers/:id/fee",
    write(z.object({ feeMode: z.enum(FEE_MODES), zedekaShare: z.number().int().min(0).max(100).nullable() }), async (data, id) => {
      const driver = await prisma.driver.findUnique({ where: { id }, select: { employment: true } });
      if (!driver) throw new HttpError(404, "Livreur introuvable");
      if (driver.employment !== "FREELANCE") throw new HttpError(409, "Seul un livreur indépendant paie une part ou un abonnement");
      await prisma.driver.update({ where: { id }, data: { feeMode: data.feeMode, zedekaShare: data.feeMode === "COMMISSION" ? data.zedekaShare : null } });
      return feeView(id);
    }),
  );
  router.post(
    "/drivers/:id/subscriptions",
    write(
      z.object({
        plan: z.enum(Object.keys(SUB_PLANS) as [SubPlan, ...SubPlan[]]),
        count: z.number().int().min(1).max(31),
        method: z.enum(["CASH", "MOBILE_MONEY", "RETENUE"]),
        note: z.string().trim().max(200).optional(),
      }),
      async (data, id, res) => {
        const driver = await prisma.driver.findUnique({ where: { id }, select: { employment: true } });
        if (!driver) throw new HttpError(404, "Livreur introuvable");
        if (driver.employment !== "FREELANCE") throw new HttpError(409, "L'abonnement concerne les livreurs indépendants");
        const [s, subs] = await Promise.all([getSettings(prisma), prisma.driverSubscription.findMany({ where: { driverId: id }, select: { endsAt: true } })]);
        const period = subscriptionPeriod(data.plan, data.count, subscriptionEnd(subs));
        const amount = (data.plan === "DAY" ? s.driverSubDayPrice : s.driverSubMonthPrice) * data.count;
        await prisma.driverSubscription.create({
          data: { driverId: id, plan: data.plan, count: data.count, amount, method: data.method, note: data.note || null, ...period, createdBy: staffName(res) ?? "Direction" },
        });
        return feeView(id);
      },
    ),
  );
  router.post(
    "/drivers/:id/bag/return",
    write(z.object({ condition: z.string().trim().max(200).optional() }), async (data, id) => {
      const { count } = await prisma.driverBag.updateMany({ where: { driverId: id, returnedAt: null }, data: { returnedAt: new Date(), conditionIn: data.condition || null } });
      if (!count) throw new HttpError(404, "Aucun sac en cours chez ce livreur");
      return bagView(id);
    }),
  );

  // Les motos, qui les a en ce moment, et les livreurs salariés à qui en donner une.
  router.get("/fleet", async (_req, res) => {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [bikes, staff, shifts] = await Promise.all([
      prisma.motorbike.findMany({
        orderBy: [{ active: "desc" }, { plate: "asc" }],
        select: { id: true, plate: true, label: true, note: true, active: true, photoKey: true, assignedAt: true, createdAt: true, driver: { select: { id: true, name: true, phone: true, online: true } } },
      }),
      prisma.driver.findMany({
        where: { employment: "STAFF", deletedAt: null, status: "APPROVED" },
        orderBy: { name: "asc" },
        select: { id: true, name: true, online: true, active: true, vehicle: true, motorbike: { select: { id: true, plate: true } } },
      }),
      prisma.motorbikeShift.groupBy({ by: ["motorbikeId"], where: { startedAt: { gte: since } }, _count: { _all: true } }),
    ]);
    res.json({
      motorbikes: bikes.map(({ photoKey, ...b }) => ({ ...b, hasPhoto: !!photoKey, shifts30d: shifts.find((s) => s.motorbikeId === b.id)?._count._all ?? 0 })),
      drivers: staff,
    });
  });

  router.post(
    "/fleet",
    write(bikeInput, async (data) => prisma.motorbike.create({ data })),
  );

  router.patch(
    "/fleet/:id",
    write(
      bikeInput,
      async (data, id) => {
        const bike = await prisma.motorbike.findUnique({ where: { id }, select: { driverId: true } });
        if (!bike) throw new HttpError(404, "Moto introuvable");
        if (data.active === false && bike.driverId) throw new HttpError(409, "Cette moto est prise : reprenez-la au livreur avant de la retirer du service");
        const updated = await prisma.motorbike.update({ where: { id }, data });
        // Plaque corrigée pendant qu'un livreur l'a : le client voit la bonne.
        if (data.plate && bike.driverId) await prisma.driver.update({ where: { id: bike.driverId }, data: { plate: updated.plate } });
        return updated;
      },
      { partial: true },
    ),
  );

  // Supprimer une moto jamais utilisée (erreur de saisie) ; une moto avec un historique se retire du service.
  router.delete("/fleet/:id", async (req, res) => {
    const id = String(req.params.id);
    const bike = await prisma.motorbike.findUnique({ where: { id }, select: { driverId: true, photoKey: true, _count: { select: { shifts: true } } } });
    if (!bike) {
      res.status(404).json({ error: "Moto introuvable" });
      return;
    }
    if (bike.driverId || bike._count.shifts > 0) {
      res.status(409).json({ error: "Cette moto a déjà servi : retirez-la du service au lieu de la supprimer" });
      return;
    }
    if (bike.photoKey) await config.files?.delete(bike.photoKey).catch(() => {});
    await prisma.motorbike.delete({ where: { id } });
    res.json({ deleted: true });
  });

  router.post("/fleet/:id/assign", async (req, res) => {
    const parsed = z.object({ driverId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Choisissez un livreur" });
      return;
    }
    try {
      const bike = await assignMotorbike(prisma, String(req.params.id), parsed.data.driverId, staffName(res) ?? "Direction");
      // Le livreur voit la plaque de sa moto du jour dans « Ma moto ».
      await config.notifier
        ?.push("driver", parsed.data.driverId, {
          title: "Moto du jour attribuée",
          body: `La répartition vous a attribué la moto ${bike.plate}.`,
          url: "/livreur/moto",
          tag: `fleet-${parsed.data.driverId}`,
        })
        .catch(() => {});
      res.json({ ok: true });
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      res.status(e.status).json({ error: e.message });
    }
  });

  // Reprendre la moto au livreur (fin de service oubliée, panne).
  router.post("/fleet/:id/release", async (req, res) => {
    const bike = await prisma.motorbike.findUnique({ where: { id: String(req.params.id) }, select: { driverId: true } });
    if (!bike) {
      res.status(404).json({ error: "Moto introuvable" });
      return;
    }
    if (bike.driverId) await releaseMotorbike(prisma, bike.driverId);
    res.json({ ok: true });
  });

  router.get("/fleet/:id/history", async (req, res) => {
    const shifts = await prisma.motorbikeShift.findMany({
      where: { motorbikeId: String(req.params.id) },
      orderBy: { startedAt: "desc" },
      take: 50,
      select: { id: true, startedAt: true, endedAt: true, assignedBy: true, driver: { select: { name: true } } },
    });
    res.json(shifts);
  });

  router.put("/fleet/:id/photo", async (req, res) => {
    const parsed = z.object({ photo: photoInput }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Photo illisible" });
      return;
    }
    const id = String(req.params.id);
    const bike = await prisma.motorbike.findUnique({ where: { id }, select: { photoKey: true } });
    if (!bike) {
      res.status(404).json({ error: "Moto introuvable" });
      return;
    }
    if (!config.files) {
      res.status(503).json({ error: "L'envoi des photos n'est pas disponible pour le moment" });
      return;
    }
    try {
      const { bytes, contentType } = decodePhoto(parsed.data.photo);
      const key = `fleet/${id}-${Date.now()}`;
      await config.files.put(key, bytes, contentType);
      await prisma.motorbike.update({ where: { id }, data: { photoKey: key } });
      if (bike.photoKey) await config.files.delete(bike.photoKey).catch(() => {});
      res.json({ ok: true });
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      res.status(e.status).json({ error: e.message });
    }
  });

  router.get("/fleet/:id/photo", async (req, res) => {
    const bike = await prisma.motorbike.findUnique({ where: { id: String(req.params.id) }, select: { photoKey: true } });
    const file = bike?.photoKey && config.files ? await config.files.get(bike.photoKey) : null;
    if (!file) {
      res.status(404).json({ error: "Photo introuvable" });
      return;
    }
    sendFile(res, file);
  });

  // Pièce d'un livreur (photo de profil, pièce d'identité, permis, moto) : comptes de l'admin seulement.
  router.get("/drivers/:id/documents/:kind", async (req, res) => {
    const kind = String(req.params.kind).toUpperCase() as DocumentKind;
    const doc = DOCUMENT_KINDS.includes(kind) ? await prisma.zedDocument.findUnique({ where: { driverId_kind: { driverId: String(req.params.id), kind } } }) : null;
    const file = doc && config.files ? await config.files.get(doc.fileKey) : null;
    if (!file) {
      res.status(404).json({ error: "Photo introuvable" });
      return;
    }
    sendFile(res, file);
  });

  // Ajouter ou remplacer une pièce d'un livreur : photo de profil, pièce d'identité (avec ses dates), permis ou
  // moto. Seuls le directeur et l'administrateur adjoint y ont accès (voir team.ts) ; le livreur est prévenu.
  router.put("/drivers/:id/documents/:kind", async (req, res) => {
    try {
      const kind = String(req.params.kind).toUpperCase() as DocumentKind;
      if (!DOCUMENT_KINDS.includes(kind)) throw new HttpError(404, "Pièce inconnue");
      const driverId = String(req.params.id);
      const driver = await prisma.driver.findFirst({ where: { id: driverId, deletedAt: null }, select: { id: true } });
      if (!driver) throw new HttpError(404, "Livreur introuvable");
      const had = await saveDocument(prisma, config.files, driverId, kind, req.body);
      if (kind === "SELFIE" || kind === "ID_CARD") {
        await config.notifier
          ?.push("driver", driverId, {
            title: kind === "SELFIE" ? "Photo de profil mise à jour" : "Pièce d'identité enregistrée",
            body: kind === "SELFIE" ? "L'équipe Zedeka a mis à jour votre photo de profil." : "L'équipe Zedeka a enregistré votre pièce d'identité.",
            url: "/livreur/profil",
            tag: `driver-doc-${driverId}-${kind}`,
          })
          .catch(() => {});
      }
      res.status(had ? 200 : 201).json(await driverKit(prisma, driverId));
    } catch (e) {
      if (e instanceof HttpError) {
        res.status(e.status).json({ error: e.message });
        return;
      }
      throw e;
    }
  });

  return router;
}
