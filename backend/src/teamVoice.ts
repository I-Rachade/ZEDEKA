import { type Request, type Response, Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { LivePublisher } from "./live.js";
import type { Notifier, PushPayload } from "./notify.js";
import { firstError } from "./util.js";

// Talkie-walkie entre équipiers d'un restaurant (30 décembre 2026, plan validé par Rachade : « talkie-walkie d'abord »).
// - Message vocal court : on garde le doigt sur « Parler », on parle, on relâche. Le son est un WAV mono 16 bits
//   (8 ou 16 kHz), que lisent tous les appareils : navigateur, Android, montre Wear OS et Apple Watch. 15 s au plus.
// - Message rapide : une phrase toute prête (« Viens en cuisine »…), choisie par le gérant, envoyée d'un toucher. Une
//   montre sans haut-parleur l'affiche et vibre.
// - Pour : un membre (« staff:<id> »), le gérant (« owner »), « la caisse » (« desk » : toutes les caissières) ou
//   « toute la salle » (« salle » : tous les serveurs).
// - Le même code tourne sur le cloud et sur le serveur local du restaurant : sans Internet, le talkie marche par le
//   Wi-Fi du restaurant. Les messages ne sont pas synchronisés entre les deux et sont effacés 12 h après l'envoi.

export const VOICE_MAX_MS = 15_000;
export const KEEP_MS = 12 * 60 * 60_000;
// WAV de 15 s en 16 kHz mono 16 bits : 480 Ko (+ en-tête). Au-delà, refusé.
export const AUDIO_MAX_BYTES = 500_000;
const BURST = 20;
const BURST_MS = 60_000;
export const QUICK_MAX = 8;
export const DEFAULT_QUICK = ["Viens en cuisine", "J'ai besoin d'aide", "Commande prête", "Table à débarrasser", "J'arrive", "Bien reçu"];

export type TalkieRole = "OWNER" | "MANAGER" | "CASHIER" | "WAITER";
// Qui envoie ou lit : son restaurant, sa clé (« staff:<id> » ou « owner »), son nom et son rôle.
export type Talker = { restaurantId: string; key: string; name: string; role: TalkieRole };

const ROLE_LABEL: Record<string, string> = { MANAGER: "Manageuse", CASHIER: "Caissière", WAITER: "Serveur" };
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

// Un message est-il pour cette personne ? Le sien (envoyé), le sien (reçu), la caisse pour une caissière, la salle pour
// un serveur.
export function isFor(note: { fromKey: string; toKey: string }, me: Pick<Talker, "key" | "role">): boolean {
  if (note.fromKey === me.key || note.toKey === me.key) return true;
  if (note.toKey === "desk") return me.role === "CASHIER";
  if (note.toKey === "salle") return me.role === "WAITER";
  return false;
}

// Son reçu : un vrai WAV PCM 16 bits mono, pas plus long que 15 s. Renvoie sa durée en ms, ou la raison du refus.
export function checkWav(bytes: Uint8Array): { ms: number } | { error: string } {
  if (bytes.length < 44 || bytes.length > AUDIO_MAX_BYTES) return { error: bytes.length > AUDIO_MAX_BYTES ? "Message trop long (15 secondes au plus)" : "Son invalide" };
  const text = (at: number) => String.fromCharCode(...bytes.slice(at, at + 4));
  if (text(0) !== "RIFF" || text(8) !== "WAVE") return { error: "Son invalide" };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Morceaux « fmt » puis « data » (on saute les autres, ex. « LIST »).
  let at = 12;
  let rate = 0;
  let bytesPerSec = 0;
  let dataLen = -1;
  while (at + 8 <= bytes.length) {
    const id = text(at);
    const len = view.getUint32(at + 4, true);
    if (id === "fmt ") {
      if (len < 16 || at + 8 + 16 > bytes.length) return { error: "Son invalide" };
      const format = view.getUint16(at + 8, true);
      const channels = view.getUint16(at + 10, true);
      rate = view.getUint32(at + 12, true);
      bytesPerSec = view.getUint32(at + 16, true);
      const bits = view.getUint16(at + 22, true);
      if (format !== 1 || channels !== 1 || bits !== 16 || rate < 8000 || rate > 48000) return { error: "Son invalide (WAV mono 16 bits attendu)" };
    } else if (id === "data") {
      dataLen = Math.min(len, bytes.length - at - 8);
      break;
    }
    at += 8 + len + (len % 2);
  }
  if (!rate || dataLen < 0 || !bytesPerSec) return { error: "Son invalide" };
  const ms = Math.round((dataLen / bytesPerSec) * 1000);
  if (ms > VOICE_MAX_MS + 1000) return { error: "Message trop long (15 secondes au plus)" };
  return { ms };
}

export function parseQuick(json: string | null | undefined): string[] {
  try {
    const list = JSON.parse(json ?? "null");
    if (Array.isArray(list)) {
      const clean = list.filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim().slice(0, 40)).slice(0, QUICK_MAX);
      if (clean.length) return clean;
    }
  } catch {
    /* liste par défaut */
  }
  return DEFAULT_QUICK;
}

const sendInput = z
  .object({
    to: z.string().min(1).max(80),
    text: z.string().trim().min(1, "Message vide").max(120, "120 caractères au maximum").optional(),
    audio: z.string().max(Math.ceil((AUDIO_MAX_BYTES * 4) / 3) + 8, "Message trop long (15 secondes au plus)").optional(),
  })
  .refine((v) => !!v.text !== !!v.audio, "Envoyez un message vocal ou un message rapide");
const quickInput = z.object({ messages: z.array(z.string().trim().min(1).max(40, "40 caractères au maximum")).min(1, "Gardez au moins un message").max(QUICK_MAX, `${QUICK_MAX} messages au maximum`) });

type NoteRow = { id: string; restaurantId: string; fromKey: string; fromName: string; toKey: string; text: string | null; audio: string | null; durationMs: number; createdAt: Date };

export function teamVoiceService(prisma: PrismaClient, notifier: Notifier | null, publish?: LivePublisher, clock: () => number = Date.now) {
  // Destinataires possibles, et leur nom à l'écran.
  async function targets(restaurantId: string) {
    const members = await prisma.restaurantStaff.findMany({ where: { restaurantId, active: true }, select: { id: true, name: true, role: true }, orderBy: [{ role: "asc" }, { name: "asc" }] });
    const list: { key: string; name: string; detail: string | null }[] = [{ key: "owner", name: "Gérant", detail: "Gérant" }];
    if (members.some((m) => m.role === "CASHIER")) list.push({ key: "desk", name: "Caisse", detail: "Toutes les caissières" });
    if (members.some((m) => m.role === "WAITER")) list.push({ key: "salle", name: "Toute la salle", detail: "Tous les serveurs" });
    for (const m of members) list.push({ key: `staff:${m.id}`, name: m.name, detail: ROLE_LABEL[m.role] ?? null });
    return { list, members };
  }

  async function contacts(me: Talker) {
    const { list } = await targets(me.restaurantId);
    const r = await prisma.restaurant.findUnique({ where: { id: me.restaurantId }, select: { teamQuickMessages: true } });
    return { contacts: list.filter((c) => c.key !== me.key), quick: parseQuick(r?.teamQuickMessages) };
  }

  const view = (n: NoteRow, me: Talker, names: Map<string, string>) => ({
    id: n.id,
    at: n.createdAt,
    from: { key: n.fromKey, name: n.fromName },
    to: { key: n.toKey, name: names.get(n.toKey) ?? "?" },
    mine: n.fromKey === me.key,
    text: n.text,
    // Un message vocal a toujours une durée (1 ms au moins) ; un message rapide, 0.
    hasAudio: n.durationMs > 0,
    durationMs: n.durationMs,
  });

  // Messages des 12 dernières heures pour cette personne (les plus récents d'abord) ; since : seulement les nouveaux.
  async function inbox(me: Talker, since?: Date | null) {
    const now = clock();
    const from = new Date(Math.max(now - KEEP_MS, since?.getTime() ?? 0));
    // Sans le son (lu à part, message par message).
    const rows = (await prisma.teamVoiceNote.findMany({
      where: { restaurantId: me.restaurantId, createdAt: { gt: from } },
      select: { id: true, restaurantId: true, fromKey: true, fromName: true, toKey: true, text: true, durationMs: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    })) as Omit<NoteRow, "audio">[];
    const { list } = await targets(me.restaurantId);
    const names = new Map(list.map((c) => [c.key, c.name]));
    return rows
      .filter((n) => isFor(n, me))
      .slice(0, 50)
      .map((n) => view({ ...n, audio: null }, me, names));
  }

  async function audio(me: Talker, id: string): Promise<Uint8Array | null> {
    const n = await prisma.teamVoiceNote.findUnique({ where: { id } });
    if (!n || n.restaurantId !== me.restaurantId || !n.audio || !isFor(n, me) || clock() - n.createdAt.getTime() > KEEP_MS) return null;
    return Uint8Array.from(Buffer.from(n.audio, "base64"));
  }

  // Appareils à faire vibrer : chaque destinataire, sauf l'expéditeur.
  async function ring(restaurantId: string, toKey: string, fromKey: string, payload: PushPayload) {
    if (!notifier) return 0;
    const members = await prisma.restaurantStaff.findMany({ where: { restaurantId, active: true }, select: { id: true, role: true } });
    const pick =
      toKey === "owner"
        ? []
        : toKey === "desk"
          ? members.filter((m) => m.role === "CASHIER")
          : toKey === "salle"
            ? members.filter((m) => m.role === "WAITER")
            : members.filter((m) => `staff:${m.id}` === toKey);
    const sends = pick
      .filter((m) => `staff:${m.id}` !== fromKey)
      .map((m) => (m.role === "WAITER" ? notifier.push("restaurant-waiter", m.id, payload) : (notifier.pushMember?.("restaurant", restaurantId, m.id, payload) ?? Promise.resolve(0))));
    if (toKey === "owner" && fromKey !== "owner") sends.push(notifier.pushMember?.("restaurant", restaurantId, "owner", payload) ?? Promise.resolve(0));
    const sent = await Promise.all(sends.map((p) => p.catch(() => 0)));
    return sent.reduce((a, b) => a + b, 0);
  }

  async function send(me: Talker, input: z.infer<typeof sendInput>) {
    const { list } = await targets(me.restaurantId);
    const target = list.find((c) => c.key === input.to);
    if (!target) throw new TalkieError(404, "Destinataire introuvable");
    if (target.key === me.key) throw new TalkieError(400, "Vous ne pouvez pas vous envoyer un message");
    const now = clock();
    const recent = await prisma.teamVoiceNote.count({ where: { restaurantId: me.restaurantId, fromKey: me.key, createdAt: { gt: new Date(now - BURST_MS) } } });
    if (recent >= BURST) throw new TalkieError(429, "Trop de messages d'un coup, patientez un instant");
    let durationMs = 0;
    let audioB64: string | null = null;
    if (input.audio) {
      const bytes = Uint8Array.from(Buffer.from(input.audio, "base64"));
      const ok = checkWav(bytes);
      if ("error" in ok) throw new TalkieError(400, ok.error);
      durationMs = Math.max(1, ok.ms);
      audioB64 = Buffer.from(bytes).toString("base64");
    }
    // Ménage : les messages de plus de 12 h sont effacés (son compris).
    await prisma.teamVoiceNote.deleteMany({ where: { createdAt: { lt: new Date(now - KEEP_MS) } } }).catch(() => {});
    const row = (await prisma.teamVoiceNote.create({
      data: { restaurantId: me.restaurantId, fromKey: me.key, fromName: me.name, toKey: target.key, text: input.text ?? null, audio: audioB64, durationMs, createdAt: new Date(now) },
    })) as NoteRow;
    const who = firstName(me.name);
    const toGroup = target.key === "desk" ? " (caisse)" : target.key === "salle" ? " (toute la salle)" : "";
    void ring(me.restaurantId, target.key, me.key, {
      title: input.text ? `${who}${toGroup} : ${input.text}` : `Message vocal de ${who}${toGroup}`,
      body: input.text ? "Talkie de l'équipe" : `${Math.max(1, Math.round(durationMs / 1000))} s · touchez pour écouter`,
      tag: `talkie-${row.id}`,
      alarm: true,
      expiresIn: 600,
      url: "/restaurant/talkie",
    }).catch(() => 0);
    publish?.([`restaurant:${me.restaurantId}`]);
    const names = new Map(list.map((c) => [c.key, c.name]));
    return view(row, me, names);
  }

  async function setQuick(restaurantId: string, messages: string[]) {
    const clean = [...new Set(messages.map((m) => m.trim()).filter(Boolean))].slice(0, QUICK_MAX);
    await prisma.restaurant.update({ where: { id: restaurantId }, data: { teamQuickMessages: JSON.stringify(clean) } });
    return clean;
  }

  return { contacts, inbox, audio, send, setQuick, targets };
}

export class TalkieError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// Routes du talkie, pour l'espace restaurant (/api/restaurant/talkie) et la montre (/api/montre/talkie).
// GET / (?since=) · GET /contacts · POST / · GET /:id/audio · PUT /quick (gérant et manageuse).
export function teamVoiceRouter(
  prisma: PrismaClient,
  notifier: Notifier | null,
  talkerOf: (res: Response) => Talker | null,
  opts: { publish?: LivePublisher; clock?: () => number } = {},
) {
  const router = Router();
  const svc = teamVoiceService(prisma, notifier, opts.publish, opts.clock);
  const run = (handler: (req: Request, res: Response, me: Talker) => Promise<unknown>) => async (req: Request, res: Response) => {
    const me = talkerOf(res);
    if (!me) return void res.status(403).json({ error: "Talkie indisponible sur ce compte" });
    try {
      const out = await handler(req, res, me);
      if (out !== undefined) res.json(out);
    } catch (e) {
      if (e instanceof TalkieError) return void res.status(e.status).json({ error: e.message });
      throw e;
    }
  };
  router.get(
    "/",
    run(async (req, _res, me) => {
      const since = typeof req.query.since === "string" && !Number.isNaN(Date.parse(req.query.since)) ? new Date(req.query.since) : null;
      return { notes: await svc.inbox(me, since), now: new Date() };
    }),
  );
  router.get("/contacts", run(async (_req, _res, me) => svc.contacts(me)));
  router.post(
    "/",
    run(async (req, res, me) => {
      const parsed = sendInput.safeParse(req.body ?? {});
      if (!parsed.success) throw new TalkieError(400, firstError(parsed.error));
      res.status(201);
      return svc.send(me, parsed.data);
    }),
  );
  router.get(
    "/:id/audio",
    run(async (req, res, me) => {
      const bytes = await svc.audio(me, String(req.params.id));
      if (!bytes) throw new TalkieError(404, "Message introuvable ou effacé");
      res.set({ "Content-Type": "audio/wav", "Cache-Control": "private, max-age=3600" }).send(Buffer.from(bytes));
      return undefined;
    }),
  );
  router.put(
    "/quick",
    run(async (req, _res, me) => {
      if (me.role !== "OWNER" && me.role !== "MANAGER") throw new TalkieError(403, "Réservé au gérant ou à la manageuse");
      const parsed = quickInput.safeParse(req.body ?? {});
      if (!parsed.success) throw new TalkieError(400, firstError(parsed.error));
      return { quick: await svc.setQuick(me.restaurantId, parsed.data.messages) };
    }),
  );
  return router;
}
