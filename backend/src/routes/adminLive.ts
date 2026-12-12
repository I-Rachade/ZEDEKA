import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { HttpError, write } from "./adminWrite.js";
import { liveProspects } from "../liveSale.js";
import { staffName } from "../team.js";

// Admin : acheteurs des lives TikTok à contacter (décision de Rachade, 12 déc. 2026). Un acheteur qui laisse son
// numéro reçoit l'achat du robot WhatsApp. Les autres sont listés ici et Zedeka (répartition, équipe) les contacte un
// à un en message privé TikTok, puis note qui l'a fait :
// - paniers sans numéro : on lui envoie son code ZK ;
// - intéressés sans panier (question, article non reconnu) : on lui propose le produit.

const DAYS = 7;
const MAX_SESSIONS = 60; // reste sous la limite de D1 (100 valeurs par requête)

export function adminLiveRouter(prisma: PrismaClient) {
  const router = Router();

  router.get("/live-leads", async (_req, res) => {
    const since = new Date(Date.now() - DAYS * 86_400_000);
    const sessions = await prisma.liveSession.findMany({
      where: { startedAt: { gt: since } },
      orderBy: { startedAt: "desc" },
      take: MAX_SESSIONS,
      select: { id: true, tiktokHandle: true, startedAt: true, status: true, restaurant: { select: { name: true } }, merchant: { select: { shopName: true } } },
    });
    const ids = sessions.map((s) => s.id);
    const [comments, carts] = ids.length
      ? await Promise.all([
          prisma.liveComment.findMany({
            where: { sessionId: { in: ids } },
            orderBy: { seq: "asc" },
            take: 5000,
            select: { sessionId: true, buyer: true, nickname: true, text: true, intent: true, phone: true, action: true, contactedAt: true, contactedBy: true },
          }),
          prisma.liveCart.findMany({
            where: { sessionId: { in: ids } },
            select: { id: true, sessionId: true, code: true, buyer: true, buyerPhone: true, amount: true, status: true, invitedAt: true, inviteError: true, contactedAt: true, contactedBy: true },
          }),
        ])
      : [[], []];
    res.json(
      sessions
        .map((s) => {
          const mine = comments.filter((c) => c.sessionId === s.id);
          const cartsOf = carts.filter((c) => c.sessionId === s.id);
          const leads = liveProspects(mine, cartsOf).map((p) => {
            const done = mine.filter((c) => c.buyer === p.buyer && c.contactedAt).at(-1);
            return { ...p, contactedAt: done?.contactedAt ?? null, contactedBy: done?.contactedBy ?? null };
          });
          const open = cartsOf.filter((c) => c.status === "OPEN");
          // Paniers sans numéro : code à envoyer en message privé TikTok.
          const toMessage = open.filter((c) => !c.buyerPhone);
          // Paniers avec numéro dont le message WhatsApp n'est pas parti (modèle pas encore validé, refus) : à appeler.
          const toCall = open.filter((c) => c.buyerPhone && !c.invitedAt);
          return { sessionId: s.id, shop: s.restaurant?.name ?? s.merchant?.shopName ?? "—", tiktokHandle: s.tiktokHandle, startedAt: s.startedAt, live: s.status === "OPEN", toMessage, toCall, leads };
        })
        .filter((s) => s.leads.length || s.toCall.length || s.toMessage.length),
    );
  });

  // Acheteur contacté (ou remis à contacter) : noté sur ses paniers et ses commentaires du live.
  router.post(
    "/live-leads/contacted",
    write(z.object({ sessionId: z.string().min(1), buyer: z.string().min(1).max(60), done: z.boolean().default(true) }), async (d, _id, res) => {
      const where = { sessionId: d.sessionId, buyer: d.buyer };
      const data = d.done ? { contactedAt: new Date(), contactedBy: staffName(res) ?? "Direction" } : { contactedAt: null, contactedBy: null };
      const [carts, comments] = await Promise.all([prisma.liveCart.updateMany({ where, data }), prisma.liveComment.updateMany({ where, data })]);
      if (!carts.count && !comments.count) throw new HttpError(404, "Acheteur introuvable");
      return { ok: true };
    }),
  );

  return router;
}
