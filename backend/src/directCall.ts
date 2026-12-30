import { type Request, type Response, Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { ChatError, sendChatError } from "./chat.js";
import type { Notifier, PushPayload } from "./notify.js";
import { CALL_BURST, type CallConfig, type EndReason, RING_MS, STUN_ONLY, answerInput, effective, endInput, offerInput, relayOnly } from "./voiceCall.js";
import { firstError } from "./util.js";
import type { z } from "zod";

// Appel direct dans l'appli entre l'équipe Zedeka, les livreurs, les restaurants (et boutiques) et les marchands, par
// Internet (WebRTC), sans commande : même chemin que l'appel client ↔ livreur (src/voiceCall.ts), aucun numéro montré.
// Plan validé par Rachade le 28 décembre 2026 :
// - l'équipe appelle n'importe quel livreur, restaurant, boutique ou marchand ;
// - les livreurs salariés s'appellent entre eux (le collègue appelé doit être en service) ;
// - livreurs, restaurants, boutiques et marchands appellent l'équipe (« Appeler Zedeka »).
// L'équipe et un restaurant sont des « lignes partagées » : l'appel sonne chez tous leurs comptes connectés, le premier
// qui décroche le prend ; les autres ne le voient plus.
//
// Appels entre équipiers d'un même restaurant (30 décembre 2026, demande de Rachade) : le gérant (« owner:<restaurant> »),
// chaque membre (« staff:<id> » : manageuse, caissière, serveur) et « la caisse » (« desk:<restaurant> », ligne partagée
// de toutes les caissières). Seulement à l'intérieur du restaurant : ni l'équipe Zedeka ni un livreur n'appellent un
// membre précis. Le même code tourne sur le serveur local : sans Internet, l'appel passe par le Wi-Fi du restaurant.

export type Party = { kind: "TEAM" } | { kind: "DRIVER" | "RESTAURANT" | "MERCHANT" | "STAFF" | "OWNER" | "DESK"; id: string };
// Parties internes à un restaurant (appels entre équipiers).
export const INTERNAL_KINDS = ["STAFF", "OWNER", "DESK"] as const;
export const isInternal = (p: Party) => (INTERNAL_KINDS as readonly string[]).includes(p.kind);
const ROLE_LABEL: Record<string, string> = { MANAGER: "Manageuse", CASHIER: "Caissière", WAITER: "Serveur" };
// Qui regarde : sa ligne et, sur une ligne partagée, son compte (membre de l'équipe, membre du restaurant).
export type Viewer = { party: Party; user: string };

// Rôles de l'équipe qui appellent et décrochent (pas les RH ni la comptabilité).
export const CALL_ROLES = ["DIRECTOR", "DEPUTY", "MANAGER", "DISPATCHER"] as const;
export const TEAM_NAME = "Équipe Zedeka";
const RECENT_MS = 2 * 60_000;
const BURST_MS = 10 * 60_000;
const PURGE = { offer: "", answer: null };

export const partyKey = (p: Party) => (p.kind === "TEAM" ? "team" : `${p.kind.toLowerCase()}:${p.id}`);
export function parseParty(key: string): Party | null {
  if (key === "team") return { kind: "TEAM" };
  const m = /^(driver|restaurant|merchant|staff|owner|desk):([A-Za-z0-9_-]{1,64})$/.exec(key);
  return m ? { kind: m[1].toUpperCase() as "DRIVER" | "RESTAURANT" | "MERCHANT" | "STAFF" | "OWNER" | "DESK", id: m[2] } : null;
}
export const lineOf = (a: Party, b: Party) => [partyKey(a), partyKey(b)].sort().join("|");
const shared = (p: Party) => p.kind === "TEAM" || p.kind === "RESTAURANT" || p.kind === "DESK";

type Row = {
  id: string;
  line: string;
  callerParty: string;
  callerUser: string;
  calleeParty: string;
  answeredBy: string | null;
  status: string;
  endReason: string | null;
  offer: string;
  answer: string | null;
  createdAt: Date;
  answeredAt: Date | null;
  endedAt: Date | null;
};

// Une personne prend-elle part à cet appel ? L'appelant (son compte), et côté appelé : toute la ligne tant que ça
// sonne, puis celui qui a décroché.
export function takesPart(c: Row, v: Viewer): boolean {
  const me = partyKey(v.party);
  if (c.callerParty === me && c.callerUser === v.user) return true;
  if (c.calleeParty !== me) return false;
  return c.status === "RINGING" || c.answeredBy === v.user;
}

// Appel vu par une personne (même forme que src/voiceCall.ts, pour le même écran d'appel).
export function directView(c: Row, v: Viewer, now: number) {
  const { status, endReason } = effective(c as never, now);
  const mine = c.callerParty === partyKey(v.party) && c.callerUser === v.user;
  return {
    id: c.id,
    from: c.callerParty,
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

// Écran qui répond, dans l'appli de la personne appelée.
export function directUrl(callee: Party, caller: Party): string {
  const avec = encodeURIComponent(partyKey(caller));
  if (callee.kind === "TEAM") return `/admin/appels?avec=${avec}`;
  if (callee.kind === "DRIVER") return `/livreur/appels?avec=${avec}`;
  if (callee.kind === "RESTAURANT" || isInternal(callee)) return `/restaurant/appels?avec=${avec}`;
  return `/marchand/appels?avec=${avec}`;
}

export function directService(prisma: PrismaClient, notifier: Notifier, config: CallConfig, clock: () => number = Date.now) {
  // Nom montré à l'autre (jamais de numéro) et état de la personne appelée.
  type Who = { name: string; detail: string | null; exists: boolean; online?: boolean; staff?: boolean; customerId?: string; restaurantId?: string; role?: string };
  async function describe(p: Party): Promise<Who> {
    if (p.kind === "TEAM") return { name: TEAM_NAME, detail: "Répartition et service clients", exists: true };
    if (p.kind === "STAFF") {
      const m = await prisma.restaurantStaff.findUnique({ where: { id: p.id }, select: { name: true, role: true, active: true, restaurantId: true } });
      if (!m || !m.active) return { name: "Membre de l'équipe", detail: null, exists: false };
      return { name: m.name, detail: ROLE_LABEL[m.role] ?? null, exists: true, restaurantId: m.restaurantId, role: m.role };
    }
    if (p.kind === "OWNER" || p.kind === "DESK") {
      const r = await prisma.restaurant.findUnique({ where: { id: p.id }, select: { id: true } });
      if (!r) return { name: p.kind === "OWNER" ? "Gérant" : "Caisse", detail: null, exists: false };
      return p.kind === "OWNER" ? { name: "Gérant", detail: "Gérant", exists: true, restaurantId: r.id } : { name: "Caisse", detail: "Sonne chez toutes les caissières", exists: true, restaurantId: r.id };
    }
    if (p.kind === "DRIVER") {
      const d = await prisma.driver.findUnique({ where: { id: p.id }, select: { name: true, active: true, status: true, online: true, employment: true } });
      if (!d || !d.active || d.status !== "APPROVED") return { name: "Livreur", detail: null, exists: false };
      return { name: d.name, detail: d.employment === "STAFF" ? "Livreur salarié" : "Livreur indépendant", exists: true, online: d.online, staff: d.employment === "STAFF" };
    }
    if (p.kind === "RESTAURANT") {
      const r = await prisma.restaurant.findUnique({ where: { id: p.id }, select: { name: true, kind: true } });
      if (!r) return { name: "Restaurant", detail: null, exists: false };
      return { name: r.name, detail: r.kind === "RESTAURANT" ? "Restaurant" : "Boutique", exists: true };
    }
    const m = await prisma.merchant.findUnique({ where: { id: p.id }, select: { shopName: true, active: true, customerId: true } });
    if (!m || !m.active) return { name: "Marchand", detail: null, exists: false };
    return { name: m.shopName, detail: "Marchand", exists: true, customerId: m.customerId };
  }

  // Qui peut lancer un appel vers qui (sens de la flèche du schéma). null : permis ; sinon la raison.
  async function mayCall(from: Party, to: Party): Promise<string | null> {
    if (partyKey(from) === partyKey(to)) return "Vous ne pouvez pas vous appeler vous-même";
    // Entre équipiers : seulement dans le même restaurant ; « la caisse » reçoit, elle n'appelle pas.
    if (isInternal(from) || isInternal(to)) {
      if (!isInternal(from) || !isInternal(to) || from.kind === "DESK") return "Appel non permis";
      const [me, them] = await Promise.all([describe(from), describe(to)]);
      if (!them.exists) return "Personne introuvable";
      if (!me.exists || me.restaurantId !== them.restaurantId) return "Appel non permis";
      return null;
    }
    const peer = await describe(to);
    if (!peer.exists) return "Personne introuvable";
    if (from.kind === "TEAM") return to.kind === "TEAM" ? "Appel non permis" : null;
    if (to.kind === "TEAM") return null;
    if (from.kind === "DRIVER" && to.kind === "DRIVER") {
      const me = await describe(from);
      if (!me.staff || !peer.staff) return "Les appels entre livreurs sont réservés aux livreurs salariés";
      if (!peer.online) return `${firstName(peer.name)} n'est pas en service`;
      return null;
    }
    return "Appel non permis";
  }

  async function latest(v: Viewer, peer: Party, id?: string): Promise<Row | null> {
    const row = (await prisma.directCall.findFirst({ where: { line: lineOf(v.party, peer), ...(id ? { id } : {}) }, orderBy: { createdAt: "desc" } })) as Row | null;
    if (!row) return null;
    const now = clock();
    const e = effective(row as never, now);
    if (e.expired) {
      await prisma.directCall.updateMany({ where: { id: row.id, status: row.status }, data: { ...PURGE, status: "ENDED", endReason: e.endReason, endedAt: new Date(now) } });
      Object.assign(row, { status: "ENDED", endReason: e.endReason, endedAt: new Date(now) });
    }
    if (row.status === "ENDED" && now - (row.endedAt ?? row.createdAt).getTime() > RECENT_MS) return null;
    return row;
  }

  async function state(v: Viewer, peer: Party) {
    const [may, who, row] = await Promise.all([mayCall(v.party, peer), describe(peer), latest(v, peer)]);
    return {
      open: may === null,
      closed: may,
      peer: { key: partyKey(peer), name: who.name, detail: who.detail },
      // Appel d'un collègue de la même ligne (ou décroché par un autre) : pas le sien, il ne le voit pas.
      call: row && takesPart(row, v) ? directView(row, v, clock()) : null,
    };
  }

  // Écrans à réveiller : un équipier écoute le canal de son restaurant.
  const channelOf = async (p: Party) => {
    if (p.kind === "TEAM") return "admin";
    if (p.kind === "STAFF") {
      const r = await describe(p);
      return r.restaurantId ? `restaurant:${r.restaurantId}` : null;
    }
    if (p.kind === "OWNER" || p.kind === "DESK") return `restaurant:${p.id}`;
    return `${p.kind.toLowerCase()}:${p.id}`;
  };
  const wake = (...parties: Party[]) => {
    if (!config.publish) return;
    void Promise.all(parties.map(channelOf))
      .then((channels) => config.publish?.([...new Set(channels.filter((c): c is string => !!c))]))
      .catch(() => {});
  };

  // Notification qui sonne comme un appel chez la personne appelée (toute la ligne pour l'équipe et un restaurant),
  // jusqu'à until, même appli ou site fermés.
  function ring(callee: Party, caller: Party, callerName: string, until: number) {
    return notify(callee, {
      title: `${callerName} vous appelle`,
      body: "Touchez pour répondre dans l'appli.",
      tag: `direct-${partyKey(caller)}`,
      alarm: true,
      expiresIn: RING_MS / 1000,
      url: directUrl(callee, caller),
      call: "ring",
      until,
    });
  }

  // L'appel ne sonne plus : manqué (l'appelant a raccroché) ou pris par un collègue de la même ligne. La notification
  // qui sonne est remplacée, sous le même tag, par une notification muette.
  async function stopRinging(callee: Party, caller: Party, taken: boolean) {
    const who = await describe(caller);
    return notify(callee, {
      title: taken ? `Appel de ${who.name} pris par un collègue` : `Appel manqué de ${who.name}`,
      body: taken ? "L'appel a été décroché sur un autre appareil." : "Touchez pour rappeler dans l'appli.",
      tag: `direct-${partyKey(caller)}`,
      expiresIn: 120,
      url: directUrl(callee, caller),
      call: "end",
    });
  }

  async function notify(callee: Party, payload: PushPayload) {
    if (callee.kind === "DRIVER") return notifier.push("driver", callee.id, payload);
    if (callee.kind === "RESTAURANT") return notifier.push("restaurant", callee.id, payload);
    if (callee.kind === "OWNER") return notifier.pushMember?.("restaurant", callee.id, "owner", payload) ?? 0;
    if (callee.kind === "STAFF") {
      const m = await describe(callee);
      if (!m.exists || !m.restaurantId) return 0;
      // Un serveur a ses appareils à lui (« restaurant-waiter ») ; les autres membres, sous le restaurant avec leur compte.
      if (m.role === "WAITER") return notifier.push("restaurant-waiter", callee.id, payload);
      return notifier.pushMember?.("restaurant", m.restaurantId, callee.id, payload) ?? 0;
    }
    if (callee.kind === "DESK") {
      const cashiers = await prisma.restaurantStaff.findMany({ where: { restaurantId: callee.id, role: "CASHIER", active: true }, select: { id: true } });
      const sent = await Promise.all(cashiers.map((c) => notifier.pushMember?.("restaurant", callee.id, c.id, payload).catch(() => 0) ?? 0));
      return sent.reduce((a, b) => a + b, 0);
    }
    if (callee.kind === "MERCHANT") {
      const m = await describe(callee);
      return m.customerId ? notifier.push("customer", m.customerId, payload) : 0;
    }
    // Équipe : chaque compte abonné aux notifications dont le rôle décroche (le compte du directeur, « admin », aussi).
    const subs = await prisma.pushSubscription.findMany({ where: { role: "admin" }, select: { subject: true } });
    const subjects = [...new Set(subs.map((s) => s.subject))];
    const members = await prisma.teamMember.findMany({ where: { id: { in: subjects }, active: true, role: { in: [...CALL_ROLES] } }, select: { id: true } });
    const allowed = new Set(["admin", ...members.map((m) => m.id)]);
    const sent = await Promise.all(subjects.filter((s) => allowed.has(s)).map((s) => notifier.push("admin", s, payload).catch(() => 0)));
    return sent.reduce((a, b) => a + b, 0);
  }

  async function start(v: Viewer, peer: Party, offer: string) {
    const may = await mayCall(v.party, peer);
    if (may) throw new ChatError(409, may);
    const now = clock();
    const line = lineOf(v.party, peer);
    const recent = await prisma.directCall.count({ where: { line, callerParty: partyKey(v.party), callerUser: v.user, createdAt: { gte: new Date(now - BURST_MS) } } });
    if (recent >= CALL_BURST) throw new ChatError(429, "Trop d'appels d'un coup, patientez un instant");
    const current = await latest(v, peer);
    if (current && current.status !== "ENDED") {
      if (current.calleeParty === partyKey(v.party) && current.status === "RINGING") throw new ChatError(409, "Cette personne vous appelle déjà : répondez à son appel");
      if (current.status === "ACTIVE" || !takesPart(current, v)) throw new ChatError(409, "Un appel est déjà en cours avec cette personne");
      await prisma.directCall.updateMany({ where: { id: current.id, status: "RINGING" }, data: { ...PURGE, status: "ENDED", endReason: "CANCELLED", endedAt: new Date(now) } });
    }
    const row = (await prisma.directCall.create({
      data: { line, callerParty: partyKey(v.party), callerUser: v.user, calleeParty: partyKey(peer), offer, createdAt: new Date(now) },
    })) as Row;
    const me = await describe(v.party);
    void ring(peer, v.party, me.name, now + RING_MS).catch(() => 0);
    wake(v.party, peer);
    return directView(row, v, now);
  }

  async function find(v: Viewer, peer: Party, id: string): Promise<Row> {
    const row = await latest(v, peer, id);
    if (!row || !takesPart(row, v)) throw new ChatError(404, "Appel introuvable ou terminé");
    return row;
  }

  // Décrocher : sur une ligne partagée, le premier qui décroche prend l'appel.
  async function answer(v: Viewer, peer: Party, id: string, sdp: string) {
    const row = await find(v, peer, id);
    if (row.calleeParty !== partyKey(v.party)) throw new ChatError(409, "Vous ne pouvez pas répondre à votre propre appel");
    if (row.status !== "RINGING") throw new ChatError(409, row.status === "ACTIVE" ? "Appel déjà décroché" : "Appel terminé");
    const now = clock();
    const done = await prisma.directCall.updateMany({ where: { id: row.id, status: "RINGING" }, data: { status: "ACTIVE", answer: sdp, answeredBy: v.user, answeredAt: new Date(now) } });
    if (!done.count) throw new ChatError(409, "Appel déjà décroché");
    // Ligne partagée : les autres appareils de la ligne arrêtent de sonner.
    if (shared(v.party)) void stopRinging(v.party, peer, true).catch(() => 0);
    wake(v.party, peer);
    return directView({ ...row, status: "ACTIVE", answer: sdp, answeredBy: v.user, answeredAt: new Date(now) }, v, now);
  }

  // Raccrocher, refuser ou annuler. Sur une ligne partagée qui sonne, « Refuser » ne coupe que chez soi : un autre
  // membre peut encore décrocher.
  async function end(v: Viewer, peer: Party, id: string, reason: "HANGUP" | "DECLINED" | "FAILED") {
    const row = await find(v, peer, id);
    const now = clock();
    if (row.status === "ENDED") return directView(row, v, now);
    const callee = row.calleeParty === partyKey(v.party);
    if (row.status === "RINGING" && callee && shared(v.party)) return { ...directView(row, v, now), status: "ENDED" as const, endReason: "DECLINED" as EndReason };
    const endReason: EndReason = row.status === "RINGING" ? (!callee ? "CANCELLED" : reason === "FAILED" ? "FAILED" : "DECLINED") : reason === "FAILED" ? "FAILED" : "HANGUP";
    await prisma.directCall.updateMany({ where: { id: row.id, status: row.status }, data: { ...PURGE, status: "ENDED", endReason, endedAt: new Date(now) } });
    // L'appelant raccroche avant la réponse : le téléphone de l'appelé arrête de sonner.
    if (endReason === "CANCELLED") void stopRinging(peer, v.party, false).catch(() => 0);
    wake(v.party, peer);
    return directView({ ...row, status: "ENDED", endReason, endedAt: new Date(now) }, v, now);
  }

  // Appel qui sonne pour cette ligne, où qu'on soit dans l'appli (bandeau « … vous appelle »).
  async function incoming(v: Viewer) {
    const now = clock();
    const row = (await prisma.directCall.findFirst({
      where: { calleeParty: partyKey(v.party), status: "RINGING", createdAt: { gte: new Date(now - RING_MS) } },
      orderBy: { createdAt: "desc" },
    })) as Row | null;
    if (!row || effective(row as never, now).status !== "RINGING") return null;
    const caller = parseParty(row.callerParty);
    if (!caller) return null;
    const who = await describe(caller);
    return { callId: row.id, kind: "direct" as const, code: who.detail ?? who.name, name: who.name, url: directUrl(v.party, caller), ringsUntil: new Date(row.createdAt.getTime() + RING_MS) };
  }

  // Personnes qu'on peut appeler d'ici : l'équipe, et pour un livreur salarié ses collègues salariés.
  async function contacts(v: Viewer) {
    const list: { key: string; name: string; detail: string | null; online: boolean | null }[] = [];
    if (isInternal(v.party)) {
      // Collègues du restaurant : le gérant, « la caisse », puis chaque membre actif (pas soi-même).
      if (v.party.kind === "DESK") return list;
      const me = await describe(v.party);
      if (!me.restaurantId) return list;
      if (v.party.kind !== "OWNER") list.push({ key: `owner:${me.restaurantId}`, name: "Gérant", detail: "Gérant", online: null });
      const members = await prisma.restaurantStaff.findMany({ where: { restaurantId: me.restaurantId, active: true }, select: { id: true, name: true, role: true }, orderBy: [{ role: "asc" }, { name: "asc" }], take: 200 });
      if (members.some((m) => m.role === "CASHIER")) list.push({ key: `desk:${me.restaurantId}`, name: "Caisse", detail: "Sonne chez toutes les caissières", online: null });
      for (const m of members) if (!(v.party.kind === "STAFF" && m.id === v.party.id)) list.push({ key: `staff:${m.id}`, name: m.name, detail: ROLE_LABEL[m.role] ?? null, online: null });
      return list;
    }
    if (v.party.kind !== "TEAM") list.push({ key: "team", name: TEAM_NAME, detail: "Répartition et service clients", online: null });
    if (v.party.kind === "DRIVER") {
      const me = await describe(v.party);
      if (me.staff) {
        const colleagues = await prisma.driver.findMany({
          where: { employment: "STAFF", active: true, status: "APPROVED", id: { not: v.party.id } },
          select: { id: true, name: true, online: true },
          orderBy: [{ online: "desc" }, { name: "asc" }],
          take: 200,
        });
        for (const c of colleagues) list.push({ key: `driver:${c.id}`, name: c.name, detail: "Livreur salarié", online: c.online });
      }
    }
    return list;
  }

  // Derniers appels de cette ligne (passés et reçus), pour l'écran « Appels » de l'appli.
  async function recent(v: Viewer) {
    const me = partyKey(v.party);
    const rows = (await prisma.directCall.findMany({ where: { OR: [{ callerParty: me }, { calleeParty: me }] }, orderBy: { createdAt: "desc" }, take: 10 })) as Row[];
    const names = new Map<string, string>();
    const out = [];
    for (const r of rows) {
      const other = r.callerParty === me ? r.calleeParty : r.callerParty;
      if (!names.has(other)) {
        const p = parseParty(other);
        names.set(other, p ? (await describe(p)).name : other);
      }
      const e = effective(r as never, clock());
      out.push({
        id: r.id,
        at: r.createdAt,
        peer: { key: other, name: names.get(other)! },
        outgoing: r.callerParty === me,
        status: e.status,
        endReason: e.status === "ENDED" ? e.endReason : null,
        seconds: r.answeredAt && r.endedAt ? Math.max(0, Math.round((r.endedAt.getTime() - r.answeredAt.getTime()) / 1000)) : null,
      });
    }
    return out;
  }

  const ice = () => (config.ice ? config.ice() : Promise.resolve(STUN_ONLY));

  return { state, start, answer, end, incoming, contacts, recent, describe, mayCall, ice, latest };
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

// Routes d'un appli : contacts, appel en cours avec une personne, et bandeau d'appel entrant.
// /calls/contacts · /calls/incoming · /calls/with/:peer (+ /ice, /:callId/answer, /:callId/end).
// viewersOf : toutes les lignes d'un compte (restaurant : la ligne du commerce pour Zedeka, la sienne pour ses
// collègues, et « la caisse » pour une caissière). La ligne d'un appel est choisie selon la personne appelée.
export function mountDirectCallRoutes(
  router: Router,
  prisma: PrismaClient,
  notifier: Notifier,
  config: CallConfig,
  viewerOf: (res: Response) => Viewer,
  opts: { incomingPath?: string; clock?: () => number; viewersOf?: (res: Response) => Viewer[] } = {},
) {
  const calls = directService(prisma, notifier, config, opts.clock);
  const viewersOf = (res: Response) => opts.viewersOf?.(res) ?? [viewerOf(res)];
  // Ligne qui parle à cette personne : celle où un appel avec elle est en cours, sinon la première qui convient.
  const pick = async (res: Response, peer: Party): Promise<Viewer> => {
    const fits = viewersOf(res).filter((v) => isInternal(v.party) === isInternal(peer));
    if (fits.length <= 1) return fits[0] ?? viewerOf(res);
    for (const v of fits) {
      const row = await calls.latest(v, peer);
      if (row && row.status !== "ENDED" && takesPart(row, v)) return v;
    }
    return fits[0]!;
  };
  const run = (handler: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
    try {
      const out = await handler(req, res);
      if (out !== undefined) res.json(out);
    } catch (e) {
      sendChatError(res, e);
    }
  };
  const peerOf = (req: Request) => {
    const p = parseParty(String(req.params.peer));
    if (!p) throw new ChatError(404, "Personne introuvable");
    return p;
  };
  const body = <T>(schema: z.ZodType<T>, req: Request): T => {
    const parsed = schema.safeParse(req.body ?? {});
    if (!parsed.success) throw new ChatError(400, firstError(parsed.error));
    return parsed.data;
  };
  router.get("/calls/contacts", run(async (_req, res) => {
    const seen = new Set<string>();
    return (await Promise.all(viewersOf(res).map((v) => calls.contacts(v)))).flat().filter((c) => !seen.has(c.key) && !!seen.add(c.key));
  }));
  router.get("/calls/recent", run(async (_req, res) => {
    const all = (await Promise.all(viewersOf(res).map((v) => calls.recent(v)))).flat();
    const seen = new Set<string>();
    return all.sort((a, b) => b.at.getTime() - a.at.getTime()).filter((r) => !seen.has(r.id) && !!seen.add(r.id)).slice(0, 10);
  }));
  router.get(opts.incomingPath ?? "/calls/incoming", run(async (_req, res) => {
    const rings = (await Promise.all(viewersOf(res).map((v) => calls.incoming(v)))).filter((r) => !!r);
    return rings.sort((a, b) => b.ringsUntil.getTime() - a.ringsUntil.getTime())[0] ?? null;
  }));
  router.get("/calls/with/:peer", run(async (req, res) => {
    const peer = peerOf(req);
    return calls.state(await pick(res, peer), peer);
  }));
  router.get("/calls/with/:peer/ice", run(async (req) => {
    peerOf(req);
    const iceServers = await calls.ice();
    return { iceServers, relayOnly: relayOnly(iceServers) };
  }));
  // Un appel lancé part toujours de sa propre ligne (jamais de « la caisse »).
  router.post("/calls/with/:peer", run(async (req, res) => {
    const peer = peerOf(req);
    const own = viewersOf(res).find((v) => isInternal(v.party) === isInternal(peer) && v.party.kind !== "DESK") ?? viewerOf(res);
    return calls.start(own, peer, body(offerInput, req).offer);
  }));
  router.post("/calls/with/:peer/:callId/answer", run(async (req, res) => {
    const peer = peerOf(req);
    return calls.answer(await pick(res, peer), peer, String(req.params.callId), body(answerInput, req).answer);
  }));
  router.post("/calls/with/:peer/:callId/end", run(async (req, res) => {
    const peer = peerOf(req);
    return calls.end(await pick(res, peer), peer, String(req.params.callId), body(endInput, req).reason);
  }));
}

// Journal des appels directs pour l'équipe : qui, quand, combien de temps, comment ça s'est terminé. Jamais la voix.
// peer : seulement les appels avec cette personne (« driver:<id> »…), pour sa fiche.
export async function directCallLog(prisma: PrismaClient, notifier: Notifier, take = 100, peer?: string | null) {
  const only = peer && parseParty(peer) ? { OR: [{ callerParty: peer }, { calleeParty: peer }] } : {};
  // Les appels entre équipiers d'un restaurant restent au restaurant (journal du gérant) : pas dans celui de Zedeka.
  const notInternal = { NOT: [{ callerParty: { startsWith: "staff:" } }, { callerParty: { startsWith: "owner:" } }] };
  const rows = (await prisma.directCall.findMany({ where: { ...only, ...notInternal }, orderBy: { createdAt: "desc" }, take: Math.min(Math.max(take, 1), 300) })) as Row[];
  const svc = directService(prisma, notifier, {});
  const names = new Map<string, string>();
  const nameOf = async (key: string) => {
    if (!names.has(key)) {
      const p = parseParty(key);
      names.set(key, p ? (await svc.describe(p)).name : key);
    }
    return names.get(key)!;
  };
  const team = new Map<string, string>();
  const ids = [...new Set(rows.flatMap((r) => [r.callerParty === "team" ? r.callerUser : null, r.calleeParty === "team" ? r.answeredBy : null]).filter((x): x is string => !!x && x !== "admin"))];
  if (ids.length) for (const m of await prisma.teamMember.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })) team.set(m.id, m.name);
  const member = (id: string | null) => (id === "admin" ? "Directeur" : id ? (team.get(id) ?? null) : null);
  const out = [];
  for (const r of rows) {
    const e = effective(r as never, Date.now());
    out.push({
      id: r.id,
      at: r.createdAt,
      from: { key: r.callerParty, name: await nameOf(r.callerParty), member: r.callerParty === "team" ? member(r.callerUser) : null },
      to: { key: r.calleeParty, name: await nameOf(r.calleeParty), member: r.calleeParty === "team" ? member(r.answeredBy) : null },
      status: e.status,
      endReason: e.status === "ENDED" ? e.endReason : null,
      seconds: r.answeredAt && r.endedAt ? Math.max(0, Math.round((r.endedAt.getTime() - r.answeredAt.getTime()) / 1000)) : null,
    });
  }
  return out;
}


// Journal des appels entre équipiers d'un restaurant, pour le gérant et la manageuse : qui, quand, durée. Jamais la voix.
export async function teamCallLog(prisma: PrismaClient, restaurantId: string, take = 100) {
  const members = await prisma.restaurantStaff.findMany({ where: { restaurantId }, select: { id: true, name: true, role: true } });
  const names = new Map<string, string>([[`owner:${restaurantId}`, "Gérant"], [`desk:${restaurantId}`, "Caisse"]]);
  for (const m of members) names.set(`staff:${m.id}`, m.name);
  const keys = [...names.keys()];
  const rows = (await prisma.directCall.findMany({
    where: { callerParty: { in: keys }, calleeParty: { in: keys } },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(take, 1), 300),
  })) as Row[];
  const memberName = (id: string | null) => (id === "owner" ? "Gérant" : id ? (names.get(`staff:${id}`) ?? null) : null);
  return rows.map((r) => {
    const e = effective(r as never, Date.now());
    return {
      id: r.id,
      at: r.createdAt,
      from: { key: r.callerParty, name: names.get(r.callerParty) ?? "?" },
      to: { key: r.calleeParty, name: names.get(r.calleeParty) ?? "?", member: r.calleeParty.startsWith("desk:") ? memberName(r.answeredBy) : null },
      status: e.status,
      endReason: e.status === "ENDED" ? e.endReason : null,
      seconds: r.answeredAt && r.endedAt ? Math.max(0, Math.round((r.endedAt.getTime() - r.answeredAt.getTime()) / 1000)) : null,
    };
  });
}
