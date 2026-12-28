import { type Request, type Response, Router } from "express";
import type { OrderStatus, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { ChatError, type Sender, chatOpen, customerChatOrder, driverAccepted, driverChatOrder, sendChatError } from "./chat.js";
import { RIDE_WITH_DRIVER } from "./zed.js";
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
// Appel terminé : les descriptions de session (qui contiennent les adresses IP des téléphones) sont effacées.
const PURGE = { offer: "", answer: null };
// Avec le relais TURN, la voix passe toujours par Cloudflare : aucun téléphone ne voit l'adresse IP de l'autre.
export const relayOnly = (servers: IceServer[]) => servers.some((s) => [s.urls].flat().some((u) => u.startsWith("turn:") || u.startsWith("turns:")));

export type CallConfig = { publish?: LivePublisher; ice?: IceProvider };

type CallRow = { id: string; orderId: string | null; rideId: string | null; driverId: string | null; caller: string; status: string; endReason: string | null; offer: string; answer: string | null; createdAt: Date; answeredAt: Date | null; endedAt: Date | null };

// Ce qu'on appelle : une commande (repas, colis, vente d'une boutique) ou une course Zed.
// open : appel possible en ce moment ; closed : message quand il ne l'est pas.
export type CallTarget = { kind: "order" | "ride"; id: string; code: string; customerId: string | null; driverId: string | null; open: boolean; closed: string };

export function orderTarget(o: { id: string; code: string; status: OrderStatus; driverId: string | null; customerId: string | null }, accepted: boolean): CallTarget {
  return {
    kind: "order",
    id: o.id,
    code: o.code,
    customerId: o.customerId,
    driverId: o.driverId,
    open: chatOpen(o, accepted),
    closed: ["DELIVERED", "CANCELLED"].includes(o.status) ? "Livraison terminée : l'appel n'est plus possible" : "L'appel s'ouvre dès qu'un livreur a accepté la course",
  };
}

// Course Zed : appel possible du moment où le conducteur l'accepte jusqu'à la fin de la course.
export function rideTarget(r: { id: string; code: string; status: string; driverId: string | null; customerId: string }): CallTarget {
  return { kind: "ride", id: r.id, code: r.code, customerId: r.customerId, driverId: r.driverId, open: !!r.driverId && (RIDE_WITH_DRIVER as readonly string[]).includes(r.status), closed: "L'appel est possible pendant la course seulement" };
}

const key = (t: CallTarget) => (t.kind === "order" ? { orderId: t.id } : { rideId: t.id });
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

// Adresse de l'écran qui répond à l'appel, pour la personne appelée.
export function callUrl(t: Pick<CallTarget, "kind" | "id" | "code">, callee: Sender): string {
  if (t.kind === "ride") return callee === "DRIVER" ? `/livreur/zed/course/${t.id}?appel=1` : "/app/zed?appel=1";
  return callee === "DRIVER" ? `/livreur/course/${t.id}?appel=1` : `/commande/${t.code}?appel=1`;
}

// Notification de l'appel entrant : sonne fort (alarm), ouvre l'écran de la course ou du suivi, périmée avec la sonnerie.
// call « ring » : sonne comme un appel jusqu'à until (fin de la sonnerie), même appli ou site fermés.
export function callNotice(t: Pick<CallTarget, "kind" | "id" | "code">, from: Sender, driverFirstName: string | null, until?: number): PushPayload {
  const base = { body: "Touchez pour répondre dans l'appli.", tag: `call-${t.id}`, alarm: true, expiresIn: RING_MS / 1000, call: "ring" as const, until };
  if (from === "CUSTOMER") return { ...base, title: `Appel du client · ${t.code}`, url: callUrl(t, "DRIVER") };
  return { ...base, title: `${driverFirstName ?? (t.kind === "ride" ? "Votre conducteur" : "Votre livreur")} vous appelle · ${t.code}`, url: callUrl(t, "CUSTOMER") };
}

// L'appel a cessé de sonner avant qu'on décroche (l'appelant a raccroché) : la notification qui sonne est remplacée,
// sous le même tag, par une notification muette « Appel manqué ».
export function callEndNotice(t: Pick<CallTarget, "kind" | "id" | "code">, from: Sender, driverFirstName: string | null): PushPayload {
  const who = from === "CUSTOMER" ? "du client" : `de ${driverFirstName ?? (t.kind === "ride" ? "votre conducteur" : "votre livreur")}`;
  return { title: `Appel manqué ${who} · ${t.code}`, body: "Touchez pour rappeler dans l'appli.", tag: `call-${t.id}`, url: callUrl(t, from === "CUSTOMER" ? "DRIVER" : "CUSTOMER"), expiresIn: 120, call: "end" };
}

// Écrans à réveiller : page de suivi (commande), appli du client, appli du livreur.
function channels(t: CallTarget, driverId: string | null): string[] {
  return [t.kind === "order" && `order:${t.code}`, t.customerId && `customer:${t.customerId}`, driverId && `driver:${driverId}`].filter((c): c is string => Boolean(c));
}

export function callService(prisma: PrismaClient, notifier: Notifier, config: CallConfig, clock: () => number = Date.now) {
  const wake = (t: CallTarget, driverId: string | null) => config.publish?.(channels(t, driverId));

  // Marque au passage la sonnerie trop longue (manqué) ou l'appel trop long (terminé).
  async function settle(row: CallRow, now: number): Promise<CallRow> {
    const e = effective(row, now);
    if (e.expired) {
      await prisma.voiceCall.updateMany({ where: { id: row.id, status: row.status }, data: { ...PURGE, status: "ENDED", endReason: e.endReason, endedAt: new Date(now) } });
      Object.assign(row, { status: "ENDED", endReason: e.endReason, endedAt: new Date(now) });
    }
    return row;
  }

  // Dernier appel vu par une personne ; le livreur ne voit que les siens (course passée à un autre livreur).
  async function latest(t: CallTarget, viewer: Sender, driverId: string | null, id?: string): Promise<CallRow | null> {
    const row = (await prisma.voiceCall.findFirst({
      where: { ...key(t), ...(id ? { id } : {}), ...(viewer === "DRIVER" ? { driverId } : {}) },
      orderBy: { createdAt: "desc" },
    })) as CallRow | null;
    if (!row) return null;
    const now = clock();
    await settle(row, now);
    if (row.status === "ENDED" && now - (row.endedAt ?? row.createdAt).getTime() > RECENT_MS) return null;
    return row;
  }

  async function state(t: CallTarget, viewer: Sender, driverId: string | null, open = t.open) {
    const row = await latest(t, viewer, driverId);
    return { open, call: row ? callView(row, viewer, clock()) : null };
  }

  async function start(t: CallTarget, from: Sender, offer: string) {
    if (!t.open) throw new ChatError(409, t.closed);
    const now = clock();
    const recent = await prisma.voiceCall.count({ where: { ...key(t), caller: from, createdAt: { gte: new Date(now - CALL_BURST_MS) } } });
    if (recent >= CALL_BURST) throw new ChatError(429, "Trop d'appels d'un coup, patientez un instant ou écrivez un message");
    const current = await latest(t, from, t.driverId);
    if (current && current.status !== "ENDED") {
      // Les deux appellent en même temps : on répond à l'appel déjà en cours plutôt que d'en lancer un second.
      if (current.caller !== from && current.status === "RINGING") throw new ChatError(409, "L'autre personne vous appelle déjà : répondez à son appel");
      if (current.status === "ACTIVE") throw new ChatError(409, "Un appel est déjà en cours");
      await prisma.voiceCall.updateMany({ where: { id: current.id, status: "RINGING" }, data: { ...PURGE, status: "ENDED", endReason: "CANCELLED", endedAt: new Date(now) } });
    }
    const row = (await prisma.voiceCall.create({ data: { ...key(t), driverId: t.driverId, caller: from, offer, createdAt: new Date(now) } })) as CallRow;
    void notifyCallee(t, from, t.driverId, (first) => callNotice(t, from, first, now + RING_MS));
    wake(t, t.driverId);
    return callView(row, from, now);
  }

  // Notification à la personne appelée : le livreur quand le client appelle, sinon le client (compte connecté).
  async function notifyCallee(t: CallTarget, from: Sender, driverId: string | null, payload: (driverFirstName: string | null) => PushPayload) {
    if (from === "CUSTOMER") {
      if (driverId) await notifier.push("driver", driverId, payload(null)).catch(() => 0);
    } else if (t.customerId && driverId) {
      const driver = await prisma.driver.findUnique({ where: { id: driverId }, select: { name: true } }).catch(() => null);
      await notifier.push("customer", t.customerId, payload(driver?.name.split(" ")[0] ?? null)).catch(() => 0);
    }
  }

  async function find(t: CallTarget, id: string, viewer: Sender, driverId: string | null): Promise<CallRow> {
    const row = await latest(t, viewer, driverId, id);
    if (!row) throw new ChatError(404, "Appel introuvable ou terminé");
    return row;
  }

  // L'appelé décroche : sa réponse est gardée pour l'appelant, l'appel passe « en cours ».
  async function answer(t: CallTarget, id: string, viewer: Sender, driverId: string | null, sdp: string) {
    const row = await find(t, id, viewer, driverId);
    if (row.caller === viewer) throw new ChatError(409, "Vous ne pouvez pas répondre à votre propre appel");
    if (row.status !== "RINGING") throw new ChatError(409, row.status === "ACTIVE" ? "Appel déjà décroché" : "Appel terminé");
    const now = clock();
    const done = await prisma.voiceCall.updateMany({ where: { id: row.id, status: "RINGING" }, data: { status: "ACTIVE", answer: sdp, answeredAt: new Date(now) } });
    if (!done.count) throw new ChatError(409, "Appel terminé");
    wake(t, row.driverId);
    return callView({ ...row, status: "ACTIVE", answer: sdp, answeredAt: new Date(now) }, viewer, now);
  }

  // Raccrocher, refuser (appelé qui sonne) ou annuler (appelant avant la réponse).
  async function end(t: CallTarget, id: string, viewer: Sender, driverId: string | null, reason: "HANGUP" | "DECLINED" | "FAILED") {
    const row = await find(t, id, viewer, driverId);
    const now = clock();
    if (row.status === "ENDED") return callView(row, viewer, now);
    const endReason: EndReason = row.status === "RINGING" ? (row.caller === viewer ? "CANCELLED" : reason === "FAILED" ? "FAILED" : "DECLINED") : reason === "FAILED" ? "FAILED" : "HANGUP";
    await prisma.voiceCall.updateMany({ where: { id: row.id, status: row.status }, data: { ...PURGE, status: "ENDED", endReason, endedAt: new Date(now) } });
    // L'appelant raccroche avant la réponse : le téléphone de l'appelé arrête de sonner.
    if (endReason === "CANCELLED") void notifyCallee(t, row.caller as Sender, row.driverId, (first) => callEndNotice(t, row.caller as Sender, first));
    wake(t, row.driverId);
    return callView({ ...row, status: "ENDED", endReason, endedAt: new Date(now) }, viewer, now);
  }

  const ice = () => (config.ice ? config.ice() : Promise.resolve(STUN_ONLY));

  // Appel qui sonne pour cette personne, où qu'elle soit dans l'appli (bandeau « … vous appelle »).
  async function incoming(viewer: Sender, who: string) {
    const now = clock();
    const since = new Date(now - RING_MS);
    const where =
      viewer === "DRIVER"
        ? { driverId: who, caller: "CUSTOMER", status: "RINGING", createdAt: { gte: since } }
        : { caller: "DRIVER", status: "RINGING", createdAt: { gte: since }, OR: [{ order: { customerId: who } }, { ride: { customerId: who } }] };
    const row = (await prisma.voiceCall.findFirst({
      where,
      orderBy: { createdAt: "desc" },
      include: { order: { select: { id: true, code: true, customerName: true } }, ride: { select: { id: true, code: true } }, driver: { select: { name: true } } },
    })) as (CallRow & { order: { id: string; code: string; customerName: string } | null; ride: { id: string; code: string } | null; driver: { name: string } | null }) | null;
    if (!row || effective(row, now).status !== "RINGING") return null;
    const target = row.order ? { kind: "order" as const, id: row.order.id, code: row.order.code } : { kind: "ride" as const, id: row.ride!.id, code: row.ride!.code };
    const name = viewer === "DRIVER" ? (row.order?.customerName.split(" ")[0] ?? "Client") : (row.driver?.name.split(" ")[0] ?? null);
    return { callId: row.id, kind: target.kind, code: target.code, name, url: callUrl(target, viewer), ringsUntil: new Date(row.createdAt.getTime() + RING_MS) };
  }

  return { state, start, answer, end, ice, incoming };
}

function parse<T>(schema: z.ZodType<T>, req: Request, res: Response): T | null {
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: firstError(parsed.error) });
    return null;
  }
  return parsed.data;
}

type Calls = ReturnType<typeof callService>;
// Qui appelle quoi : la cible, la personne et, pour le livreur, son id.
type Resolve = (req: Request, res: Response) => Promise<{ target: CallTarget; viewer: Sender; driverId: string | null; open?: boolean; mayStart?: string | null }>;

// Les cinq routes d'un appel : état, serveurs réseau, appeler, décrocher, raccrocher. base : ex. « /chat/:code/call ».
function mountCallRoutes(router: Router, base: string, calls: Calls, resolve: Resolve) {
  const run = (handler: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      const out = await handler(req, res);
      if (out !== undefined) res.json(out);
    } catch (e) {
      sendChatError(res, e);
    }
  };
  router.get(base, run(async (req, res) => {
    const r = await resolve(req, res);
    return calls.state(r.target, r.viewer, r.driverId, r.open);
  }));
  router.get(`${base}/ice`, run(async (req, res) => {
    await resolve(req, res);
    const iceServers = await calls.ice();
    return { iceServers, relayOnly: relayOnly(iceServers) };
  }));
  router.post(base, run(async (req, res) => {
    const body = parse(offerInput, req, res);
    if (!body) return undefined;
    const r = await resolve(req, res);
    if (r.mayStart) throw new ChatError(409, r.mayStart);
    return calls.start(r.target, r.viewer, body.offer);
  }));
  router.post(`${base}/:callId/answer`, run(async (req, res) => {
    const body = parse(answerInput, req, res);
    if (!body) return undefined;
    const r = await resolve(req, res);
    return calls.answer(r.target, String(req.params.callId), r.viewer, r.driverId, body.answer);
  }));
  router.post(`${base}/:callId/end`, run(async (req, res) => {
    const body = parse(endInput, req, res);
    if (!body) return undefined;
    const r = await resolve(req, res);
    return calls.end(r.target, String(req.params.callId), r.viewer, r.driverId, body.reason);
  }));
}

// Côté client, depuis la page de suivi : /api/chat/:code/call. Même accès que la conversation.
export function customerCallRouter(prisma: PrismaClient, config: CallConfig & { secret: string; notifier: Notifier }, clock?: () => number) {
  const router = Router();
  const calls = callService(prisma, config.notifier, config, clock);
  mountCallRoutes(router, "/chat/:code/call", calls, async (req) => {
    const order = await customerChatOrder(prisma, config.secret, req);
    return { target: orderTarget(order, await driverAccepted(prisma, order)), viewer: "CUSTOMER", driverId: order.driverId };
  });
  return router;
}

// Côté client connecté (/api/customer/…) : course Zed et bandeau d'appel entrant dans toute l'appli.
export function customerAccountCallRoutes(router: Router, prisma: PrismaClient, notifier: Notifier, config: CallConfig, clock?: () => number) {
  const calls = callService(prisma, notifier, config, clock);
  mountCallRoutes(router, "/zed/:id/call", calls, async (req, res) => {
    const ride = await prisma.zedRide.findUnique({ where: { id: String(req.params.id) }, select: { id: true, code: true, status: true, driverId: true, customerId: true } });
    if (!ride || ride.customerId !== res.locals.customerId) throw new ChatError(404, "Course introuvable");
    return { target: rideTarget(ride), viewer: "CUSTOMER", driverId: ride.driverId };
  });
  router.get("/calls/incoming", async (_req, res) => {
    res.json(await calls.incoming("CUSTOMER", res.locals.customerId as string));
  });
}

// Côté livreur (/api/livreur/…) : course (commande), course Zed, et bandeau d'appel entrant dans toute l'appli.
export function driverCallRoutes(router: Router, prisma: PrismaClient, notifier: Notifier, config: CallConfig, clock?: () => number) {
  const calls = callService(prisma, notifier, config, clock);
  mountCallRoutes(router, "/orders/:id/call", calls, async (req, res) => {
    const me = res.locals.driverId as string;
    const order = await driverChatOrder(prisma, String(req.params.id), me);
    const mine = order.driverId === me;
    return { target: orderTarget(order, true), viewer: "DRIVER", driverId: me, open: mine && chatOpen(order, true), mayStart: mine ? null : "Cette course a été confiée à un autre livreur" };
  });
  mountCallRoutes(router, "/zed/rides/:id/call", calls, async (req, res) => {
    const ride = await prisma.zedRide.findUnique({ where: { id: String(req.params.id) }, select: { id: true, code: true, status: true, driverId: true, customerId: true } });
    if (!ride || ride.driverId !== res.locals.driverId) throw new ChatError(404, "Course introuvable");
    return { target: rideTarget(ride), viewer: "DRIVER", driverId: ride.driverId };
  });
  router.get("/calls/incoming", async (_req, res) => {
    res.json(await calls.incoming("DRIVER", res.locals.driverId as string));
  });
}

// Admin : appels de la commande (journal pour l'équipe, en cas de litige). Ni l'offre ni la réponse : seulement qui,
// quand, combien de temps et comment l'appel s'est terminé.
export async function adminCalls(prisma: PrismaClient, orderId: string) {
  const rows = await prisma.voiceCall.findMany({
    where: { orderId },
    orderBy: { createdAt: "asc" },
    take: 100,
    select: { id: true, caller: true, status: true, endReason: true, createdAt: true, answeredAt: true, endedAt: true, driver: { select: { name: true } } },
  });
  return rows.map((c) => ({
    id: c.id,
    from: c.caller as Sender,
    at: c.createdAt,
    endReason: c.status === "ENDED" ? c.endReason : null,
    seconds: c.answeredAt && c.endedAt ? Math.max(0, Math.round((c.endedAt.getTime() - c.answeredAt.getTime()) / 1000)) : null,
    driverName: c.driver?.name ?? null,
  }));
}
