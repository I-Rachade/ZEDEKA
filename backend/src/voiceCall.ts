import { type Request, type Response, Router } from "express";
import type { OrderStatus, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { ChatError, type Sender, chatOpen, customerChatOrder, driverAccepted, driverChatOrder, sendChatError } from "./chat.js";
import type { LivePublisher } from "./live.js";
import type { Notifier, PushPayload } from "./notify.js";
import { firstError } from "./util.js";

// Appel dans l'appli entre le client et le livreur d'une commande (repas, colis, vente d'une boutique), par Internet
// (WebRTC) : la voix passe d'un téléphone à l'autre, aucun numéro n'est montré ni échangé.
// - Mêmes règles que la conversation écrite (src/chat.ts) : ouvert dès que le livreur a accepté la course, fermé à la
//   livraison ou à l'annulation ; client = son compte ou l'appareil qui a commandé.
// - L'API ne transporte pas la voix : elle garde seulement l'offre de l'appelant et la réponse de l'appelé (descriptions
//   de session, SDP, avec leurs candidats réseau), puis réveille l'autre écran (temps réel et notification).
// - Sonnerie de 45 s au plus, appel de 30 min au plus ; un seul appel à la fois par commande.
// - Relais TURN de Cloudflare (Realtime) quand la clé est configurée, sinon STUN seul (gratuit) : certains réseaux
//   mobiles empêchent alors la voix de passer.

export const RING_MS = 45_000;
export const MAX_CALL_MS = 30 * 60_000;
// Appel terminé encore montré (« Appel manqué », « Refusé ») pendant 2 min.
const RECENT_MS = 2 * 60_000;
// Pas plus de 6 appels en 10 min par personne et par commande.
export const CALL_BURST = 6;
const CALL_BURST_MS = 10 * 60_000;
export const SDP_MAX = 20_000;

export type CallStatus = "RINGING" | "ACTIVE" | "ENDED";
export type EndReason = "HANGUP" | "DECLINED" | "MISSED" | "CANCELLED" | "FAILED";

export type IceServer = { urls: string | string[]; username?: string; credential?: string };
export type IceProvider = () => Promise<IceServer[]>;
export const STUN_ONLY: IceServer[] = [{ urls: ["stun:stun.cloudflare.com:3478"] }];

export type CallConfig = { publish?: LivePublisher; ice?: IceProvider };

type CallRow = { id: string; orderId: string; driverId: string | null; caller: string; status: string; endReason: string | null; offer: string; answer: string | null; createdAt: Date; answeredAt: Date | null; endedAt: Date | null };
type CallOrder = { id: string; code: string; status: OrderStatus; driverId: string | null; customerId: string | null };

const sdpInput = z
  .string({ error: "Description de l'appel manquante" })
  .min(10, "Description de l'appel invalide")
  .max(SDP_MAX, "Description de l'appel trop longue");
export const offerInput = z.object({ offer: sdpInput });
export const answerInput = z.object({ answer: sdpInput });
export const endInput = z.object({ reason: z.enum(["HANGUP", "DECLINED", "FAILED"]).default("HANGUP") });

// Relais TURN de Cloudflare Realtime : identifiants valables 2 h, demandés à chaque appel.
// https://developers.cloudflare.com/realtime/turn/generate-credentials/
export function cloudflareIce(keyId: string, apiToken: string, fetcher: typeof fetch = fetch): IceProvider {
  return async () => {
    try {
      const res = await fetcher(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: 7200 }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`TURN ${res.status}`);
      const body = (await res.json()) as { iceServers?: IceServer | IceServer[] };
      const list = Array.isArray(body.iceServers) ? body.iceServers : body.iceServers ? [body.iceServers] : [];
      return list.length ? list : STUN_ONLY;
    } catch (e) {
      console.error("relais TURN", e);
      return STUN_ONLY;
    }
  };
}

// État réel d'un appel : sonnerie trop longue = manqué, appel trop long = terminé (écrit au passage).
export function effective(c: CallRow, now: number): { status: CallStatus; endReason: EndReason | null; expired: boolean } {
  if (c.status === "RINGING" && now - c.createdAt.getTime() >= RING_MS) return { status: "ENDED", endReason: "MISSED", expired: true };
  if (c.status === "ACTIVE" && now - (c.answeredAt ?? c.createdAt).getTime() >= MAX_CALL_MS) return { status: "ENDED", endReason: "HANGUP", expired: true };
  return { status: c.status as CallStatus, endReason: (c.endReason as EndReason | null) ?? null, expired: false };
}

// Appel vu par une personne : l'offre seulement pour l'appelé qui sonne, la réponse seulement pour l'appelant.
export function callView(c: CallRow, viewer: Sender, now: number) {
  const { status, endReason } = effective(c, now);
  const mine = c.caller === viewer;
  return {
    id: c.id,
    from: c.caller as Sender,
    mine,
    status,
    endReason,
    offer: !mine && status === "RINGING" ? c.offer : null,
    answer: mine && status === "ACTIVE" ? c.answer : null,
    at: c.createdAt,
    answeredAt: c.answeredAt,
    endedAt: c.endedAt,
    ringsUntil: new Date(c.createdAt.getTime() + RING_MS),
  };
}
export type CallView = ReturnType<typeof callView>;

// Notification de l'appel entrant : sonne fort (alarm), ouvre l'écran de la course ou du suivi, périmée avec la sonnerie.
export function callNotice(o: Pick<CallOrder, "id" | "code">, from: Sender, driverFirstName: string | null): PushPayload {
  if (from === "CUSTOMER") return { title: `Appel du client · ${o.code}`, body: "Touchez pour répondre dans l'appli.", url: `/livreur/course/${o.id}?appel=1`, tag: `call-${o.id}`, alarm: true, expiresIn: RING_MS / 1000 };
  return { title: `${driverFirstName ?? "Votre livreur"} vous appelle · ${o.code}`, body: "Touchez pour répondre dans l'appli.", url: `/commande/${o.code}?appel=1`, tag: `call-${o.id}`, alarm: true, expiresIn: RING_MS / 1000 };
}

// Écrans à réveiller : page de suivi, appli du client, appli du livreur.
function channels(o: CallOrder, driverId: string | null): string[] {
  return [`order:${o.code}`, o.customerId && `customer:${o.customerId}`, driverId && `driver:${driverId}`].filter((c): c is string => Boolean(c));
}

export function callService(prisma: PrismaClient, notifier: Notifier, config: CallConfig, clock: () => number = Date.now) {
  const wake = (o: CallOrder, driverId: string | null) => config.publish?.(channels(o, driverId));

  // Appels de la commande vus par une personne ; le livreur ne voit que les siens (course passée à un autre livreur).
  async function latest(o: CallOrder, viewer: Sender, driverId: string | null, id?: string): Promise<CallRow | null> {
    const row = (await prisma.voiceCall.findFirst({
      where: { orderId: o.id, ...(id ? { id } : {}), ...(viewer === "DRIVER" ? { driverId } : {}) },
      orderBy: { createdAt: "desc" },
    })) as CallRow | null;
    if (!row) return null;
    const now = clock();
    const e = effective(row, now);
    if (e.expired) {
      await prisma.voiceCall.updateMany({ where: { id: row.id, status: row.status }, data: { status: "ENDED", endReason: e.endReason, endedAt: new Date(now) } });
      Object.assign(row, { status: "ENDED", endReason: e.endReason, endedAt: new Date(now) });
    }
    if (row.status === "ENDED" && now - (row.endedAt ?? row.createdAt).getTime() > RECENT_MS) return null;
    return row;
  }

  async function state(o: CallOrder, viewer: Sender, driverId: string | null, open: boolean) {
    const row = await latest(o, viewer, driverId);
    return { open, call: row ? callView(row, viewer, clock()) : null };
  }

  async function start(o: CallOrder, from: Sender, offer: string, accepted: boolean) {
    if (!chatOpen(o, accepted))
      throw new ChatError(409, ["DELIVERED", "CANCELLED"].includes(o.status) ? "Livraison terminée : l'appel n'est plus possible" : "L'appel s'ouvre dès qu'un livreur a accepté la course");
    const now = clock();
    const recent = await prisma.voiceCall.count({ where: { orderId: o.id, caller: from, createdAt: { gte: new Date(now - CALL_BURST_MS) } } });
    if (recent >= CALL_BURST) throw new ChatError(429, "Trop d'appels d'un coup, patientez un instant ou écrivez un message");
    const current = await latest(o, from, o.driverId);
    if (current && current.status !== "ENDED") {
      // Les deux appellent en même temps : on répond à l'appel déjà en cours plutôt que d'en lancer un second.
      if (current.caller !== from && current.status === "RINGING") throw new ChatError(409, "L'autre personne vous appelle déjà : répondez à son appel");
      if (current.status === "ACTIVE") throw new ChatError(409, "Un appel est déjà en cours");
      await prisma.voiceCall.updateMany({ where: { id: current.id, status: "RINGING" }, data: { status: "ENDED", endReason: "CANCELLED", endedAt: new Date(now) } });
    }
    const row = (await prisma.voiceCall.create({ data: { orderId: o.id, driverId: o.driverId, caller: from, offer, createdAt: new Date(now) } })) as CallRow;
    if (from === "CUSTOMER") {
      void notifier.push("driver", o.driverId!, callNotice(o, from, null)).catch(() => {});
    } else if (o.customerId) {
      const driver = await prisma.driver.findUnique({ where: { id: o.driverId! }, select: { name: true } }).catch(() => null);
      void notifier.push("customer", o.customerId, callNotice(o, from, driver?.name.split(" ")[0] ?? null)).catch(() => {});
    }
    wake(o, o.driverId);
    return callView(row, from, now);
  }

  async function find(o: CallOrder, id: string, viewer: Sender, driverId: string | null): Promise<CallRow> {
    const row = await latest(o, viewer, driverId, id);
    if (!row) throw new ChatError(404, "Appel introuvable ou terminé");
    return row;
  }

  // L'appelé décroche : sa réponse est gardée pour l'appelant, l'appel passe « en cours ».
  async function answer(o: CallOrder, id: string, viewer: Sender, driverId: string | null, sdp: string) {
    const row = await find(o, id, viewer, driverId);
    if (row.caller === viewer) throw new ChatError(409, "Vous ne pouvez pas répondre à votre propre appel");
    if (row.status !== "RINGING") throw new ChatError(409, row.status === "ACTIVE" ? "Appel déjà décroché" : "Appel terminé");
    const now = clock();
    const done = await prisma.voiceCall.updateMany({ where: { id: row.id, status: "RINGING" }, data: { status: "ACTIVE", answer: sdp, answeredAt: new Date(now) } });
    if (!done.count) throw new ChatError(409, "Appel terminé");
    wake(o, row.driverId);
    return callView({ ...row, status: "ACTIVE", answer: sdp, answeredAt: new Date(now) }, viewer, now);
  }

  // Raccrocher, refuser (appelé qui sonne) ou annuler (appelant avant la réponse).
  async function end(o: CallOrder, id: string, viewer: Sender, driverId: string | null, reason: "HANGUP" | "DECLINED" | "FAILED") {
    const row = await find(o, id, viewer, driverId);
    const now = clock();
    if (row.status === "ENDED") return callView(row, viewer, now);
    const endReason: EndReason = row.status === "RINGING" ? (row.caller === viewer ? "CANCELLED" : reason === "FAILED" ? "FAILED" : "DECLINED") : reason === "FAILED" ? "FAILED" : "HANGUP";
    await prisma.voiceCall.updateMany({ where: { id: row.id, status: row.status }, data: { status: "ENDED", endReason, endedAt: new Date(now) } });
    wake(o, row.driverId);
    return callView({ ...row, status: "ENDED", endReason, endedAt: new Date(now) }, viewer, now);
  }

  const ice = () => (config.ice ? config.ice() : Promise.resolve(STUN_ONLY));

  return { state, start, answer, end, ice };
}

function parse<T>(schema: z.ZodType<T>, req: Request, res: Response): T | null {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: firstError(parsed.error) });
    return null;
  }
  return parsed.data;
}

// Côté client, depuis la page de suivi : /api/chat/:code/call. Même accès que la conversation.
export function customerCallRouter(prisma: PrismaClient, config: CallConfig & { secret: string; notifier: Notifier }, clock?: () => number) {
  const router = Router();
  const calls = callService(prisma, config.notifier, config, clock);
  const orderFor = (req: Request) => customerChatOrder(prisma, config.secret, req);

  router.get("/chat/:code/call", async (req, res) => {
    try {
      const order = await orderFor(req);
      const open = chatOpen(order, await driverAccepted(prisma, order));
      res.json(await calls.state(order, "CUSTOMER", order.driverId, open));
    } catch (e) {
      sendChatError(res, e);
    }
  });

  router.get("/chat/:code/call/ice", async (req, res) => {
    try {
      await orderFor(req);
      res.json({ iceServers: await calls.ice() });
    } catch (e) {
      sendChatError(res, e);
    }
  });

  router.post("/chat/:code/call", async (req, res) => {
    const body = parse(offerInput, req, res);
    if (!body) return;
    try {
      const order = await orderFor(req);
      res.json(await calls.start(order, "CUSTOMER", body.offer, await driverAccepted(prisma, order)));
    } catch (e) {
      sendChatError(res, e);
    }
  });

  router.post("/chat/:code/call/:id/answer", async (req, res) => {
    const body = parse(answerInput, req, res);
    if (!body) return;
    try {
      const order = await orderFor(req);
      res.json(await calls.answer(order, String(req.params.id), "CUSTOMER", order.driverId, body.answer));
    } catch (e) {
      sendChatError(res, e);
    }
  });

  router.post("/chat/:code/call/:id/end", async (req, res) => {
    const body = parse(endInput, req, res);
    if (!body) return;
    try {
      const order = await orderFor(req);
      res.json(await calls.end(order, String(req.params.id), "CUSTOMER", order.driverId, body.reason));
    } catch (e) {
      sendChatError(res, e);
    }
  });

  return router;
}

// Côté livreur (/api/livreur/orders/:id/call) : seulement le livreur de la course.
export function driverCallRoutes(router: Router, prisma: PrismaClient, notifier: Notifier, config: CallConfig, clock?: () => number) {
  const calls = callService(prisma, notifier, config, clock);
  const orderFor = (req: Request, res: Response) => driverChatOrder(prisma, String(req.params.id), res.locals.driverId as string);

  router.get("/orders/:id/call", async (req, res) => {
    try {
      const driverId: string = res.locals.driverId;
      const order = await orderFor(req, res);
      res.json(await calls.state(order, "DRIVER", driverId, order.driverId === driverId && chatOpen(order, true)));
    } catch (e) {
      sendChatError(res, e);
    }
  });

  router.get("/orders/:id/call/ice", async (req, res) => {
    try {
      await orderFor(req, res);
      res.json({ iceServers: await calls.ice() });
    } catch (e) {
      sendChatError(res, e);
    }
  });

  router.post("/orders/:id/call", async (req, res) => {
    const body = parse(offerInput, req, res);
    if (!body) return;
    try {
      const order = await orderFor(req, res);
      if (order.driverId !== res.locals.driverId) throw new ChatError(409, "Cette course a été confiée à un autre livreur");
      res.json(await calls.start(order, "DRIVER", body.offer, true));
    } catch (e) {
      sendChatError(res, e);
    }
  });

  router.post("/orders/:id/call/:callId/answer", async (req, res) => {
    const body = parse(answerInput, req, res);
    if (!body) return;
    try {
      const order = await orderFor(req, res);
      res.json(await calls.answer(order, String(req.params.callId), "DRIVER", res.locals.driverId, body.answer));
    } catch (e) {
      sendChatError(res, e);
    }
  });

  router.post("/orders/:id/call/:callId/end", async (req, res) => {
    const body = parse(endInput, req, res);
    if (!body) return;
    try {
      const order = await orderFor(req, res);
      res.json(await calls.end(order, String(req.params.callId), "DRIVER", res.locals.driverId, body.reason));
    } catch (e) {
      sendChatError(res, e);
    }
  });
}
