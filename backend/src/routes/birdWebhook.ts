// Notifications WhatsApp de Bird (POST /api/whatsapp/bird) : le robot répond aux clients (src/whatsappBot.ts).
// Adresse à déclarer dans Bird (Platform tools > Webhooks) : https://zedeka.poinderecharge.com/api/whatsapp/bird,
// événements whatsapp.received, whatsapp.accepted et whatsapp.sent.
//
// Sécurité : rien ne part vers un client tant que BIRD_BOT n'est pas « on » (règle d'or : OK écrit de Rachade).
// BIRD_BOT=test : le robot ne répond qu'aux numéros de BIRD_BOT_TEST_NUMBERS (essais de l'équipe).
import { Router } from "express";
import type { PrismaClient } from "@prisma/client";
import { parseBirdEvent, verifyBird, type BirdSender } from "../bird.js";
import { isOptOut } from "../broadcasts.js";
import { gridFee } from "../delivery.js";
import { parseMapsLink } from "../mapsLink.js";
import type { Notifier } from "../notify.js";
import { roadKm } from "../roadDistance.js";
import { getSettings } from "../util.js";
import { HUMAN_PAUSE_MS, NEW_SESSION, step, type BotSession, type DeliveryCatalog, type DeliveryDraft, type LatLng, type Quote } from "../whatsappBot.js";
import { NEW_FOOD, type FoodCatalog, type FoodState } from "../whatsappFood.js";
import { whatsappCatalog, whatsappDelivery, type OrderPoster } from "../whatsappCatalog.js";
import type { RoutingConfig } from "./zedApp.js";

export type BirdBotConfig = {
  webhookSecret: string;
  send: BirdSender | null;
  mode: "off" | "test" | "on";
  testNumbers: string[];
  resolvePoint?: (text: string) => Promise<LatLng | null>; // liens courts Google Maps
  food?: FoodCatalog; // commande de repas dans la conversation (src/whatsappCatalog.ts), sinon construite avec postOrder
  postOrder?: OrderPoster; // création de la commande par les routes publiques POST /api/orders et /api/parcels
  delivery?: DeliveryCatalog; // colis et courses créés par le robot, sinon construit avec postOrder
};

const digits = (p: string) => p.replace(/\D/g, "");

export function parseBotMode(v: string | undefined): BirdBotConfig["mode"] {
  return v === "on" ? "on" : v === "test" ? "test" : "off";
}

type Row = {
  step: string;
  kind: string | null;
  keyword: string | null;
  pickupLat: number | null;
  pickupLng: number | null;
  dropLat: number | null;
  dropLng: number | null;
  details: string | null;
  misses: number;
  pausedUntil: Date | null;
  absenceSentAt: Date | null;
  updatedAt: Date;
  food?: string | null;
  delivery?: string | null;
};

function deliveryOf(raw: string | null | undefined): DeliveryDraft | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as DeliveryDraft;
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

// Commande de repas gardée en JSON : illisible (ancienne forme) = pas de commande en cours.
function foodOf(raw: string | null | undefined): FoodState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as FoodState;
    return v && typeof v === "object" && Array.isArray(v.cart) ? { ...NEW_FOOD, ...v } : null;
  } catch {
    return null;
  }
}

function fromRow(r: Row | null): BotSession {
  if (!r) return NEW_SESSION;
  return {
    step: r.step as BotSession["step"],
    kind: r.kind as BotSession["kind"],
    keyword: r.keyword,
    pickup: r.pickupLat !== null && r.pickupLng !== null ? { latitude: r.pickupLat, longitude: r.pickupLng } : null,
    drop: r.dropLat !== null && r.dropLng !== null ? { latitude: r.dropLat, longitude: r.dropLng } : null,
    details: r.details,
    misses: r.misses,
    pausedUntil: r.pausedUntil,
    absenceSentAt: r.absenceSentAt,
    updatedAt: r.updatedAt,
    food: foodOf(r.food),
    delivery: deliveryOf(r.delivery),
  };
}

function toRow(s: BotSession) {
  return {
    step: s.step,
    kind: s.kind,
    keyword: s.keyword,
    pickupLat: s.pickup?.latitude ?? null,
    pickupLng: s.pickup?.longitude ?? null,
    dropLat: s.drop?.latitude ?? null,
    dropLng: s.drop?.longitude ?? null,
    details: s.details,
    misses: s.misses,
    pausedUntil: s.pausedUntil,
    absenceSentAt: s.absenceSentAt,
    food: s.food ? JSON.stringify(s.food) : null,
    delivery: s.delivery ? JSON.stringify(s.delivery) : null,
  };
}

export function birdWebhookRouter(
  prisma: PrismaClient,
  notifier: Notifier,
  config: BirdBotConfig,
  clock: () => Date = () => new Date(),
  frontendOrigin = "",
  routing: RoutingConfig = {},
) {
  const router = Router();
  const food = config.food ?? (config.postOrder ? whatsappCatalog(prisma, { postOrder: config.postOrder, frontendOrigin, notifier }) : undefined);
  const delivery = config.delivery ?? (config.postOrder ? whatsappDelivery(prisma, { postOrder: config.postOrder, frontendOrigin, notifier, routing }) : undefined);

  router.post("/whatsapp/bird", async (req, res) => {
    const raw = typeof req.body === "string" ? req.body : "";
    const headers = { id: req.get("webhook-id"), timestamp: req.get("webhook-timestamp"), signature: req.get("webhook-signature") };
    // 400 : Bird réessaie plus tard (utile si le secret vient de changer).
    if (!(await verifyBird(config.webhookSecret, headers, raw, clock().getTime()))) {
      res.status(400).json({ error: "Signature refusée" });
      return;
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      res.status(400).json({ error: "Corps illisible" });
      return;
    }
    // Déjà traitée (Bird livre au moins une fois) : rien à refaire.
    const fresh = await prisma.whatsappBotEvent
      .create({ data: { id: headers.id! } })
      .then(() => true)
      .catch(() => false);
    if (!fresh) {
      res.json({ ok: true, duplicate: true });
      return;
    }

    const event = parseBirdEvent(json, parseMapsLink);
    const now = clock();

    // « STOP » ou bouton « Ne plus recevoir » : plus d'envois groupés vers ce numéro (même robot coupé).
    if (event.kind === "inbound") {
      const said = event.message.type === "text" ? event.message.text : event.message.type === "choice" ? event.message.text || event.message.slug : "";
      if (said && isOptOut(said)) {
        await prisma.whatsappOptOut
          // INBOUND : demandé par la personne, jamais retiré par l'équipe (audit du 15 décembre 2026).
          .upsert({ where: { phone: event.from }, update: { source: "INBOUND" }, create: { phone: event.from, reason: `A écrit « ${said.slice(0, 40)} »`, source: "INBOUND" } })
          .catch((e) => console.error("envois groupés : STOP", e));
      }
    }

    if (event.kind === "human") {
      // Quelqu'un de l'équipe a répondu depuis l'appli : le robot se tait pour ce client.
      const pausedUntil = new Date(now.getTime() + HUMAN_PAUSE_MS);
      await prisma.whatsappBotSession.upsert({
        where: { phone: event.customer },
        update: { pausedUntil },
        create: { phone: event.customer, pausedUntil, step: "DONE" },
      });
      res.json({ ok: true });
      return;
    }
    if (event.kind !== "inbound" || config.mode === "off" || !config.send) {
      res.json({ ok: true });
      return;
    }
    if (config.mode === "test" && !config.testNumbers.some((n) => digits(n) === digits(event.from))) {
      res.json({ ok: true });
      return;
    }

    // Lien Google Maps (maps.app.goo.gl, share.google…) : suivi pour en tirer la position, sinon nom du lieu cherché.
    let message = event.message;
    if (message.type === "text" && !message.point && config.resolvePoint && /https?:\/\//.test(message.text)) {
      const point = await config.resolvePoint(message.text).catch((e) => (console.warn("robot WhatsApp : lien de position", e), null));
      if (point) message = { ...message, point };
      // Domaine seulement (jamais le lien entier) : pour voir dans les journaux quels liens restent illisibles.
      else console.warn("robot WhatsApp : position introuvable dans un lien", linkHost(message.text));
    }

    const settings = await getSettings(prisma);
    const quote = async (a: LatLng, b: LatLng): Promise<Quote> => {
      const km = await roadKm(a, b);
      return { km, fee: gridFee(settings, km, now) };
    };

    const prev = fromRow(await prisma.whatsappBotSession.findUnique({ where: { phone: event.from } }));
    const result = await step(prev, message, now, quote, food || delivery ? { catalog: food, delivery, phone: event.from } : undefined);
    await prisma.whatsappBotSession.upsert({
      where: { phone: event.from },
      update: toRow(result.session),
      create: { phone: event.from, ...toRow(result.session) },
    });

    for (const reply of result.replies) {
      try {
        await config.send(event.from, reply);
      } catch (e) {
        console.error("robot WhatsApp : envoi", e);
        break;
      }
    }
    if (result.handoff) {
      await notifier
        .staff("ORDERS", {
          title: `WhatsApp ${event.from} : ${result.handoff.reason}`,
          body: result.handoff.summary || "Ouvrir la conversation sur WhatsApp Business.",
          url: "/admin/commandes/nouvelle",
          tag: `whatsapp-${digits(event.from)}`,
          alarm: result.handoff.reason === "Commande à confirmer",
        })
        .catch((e) => console.error("robot WhatsApp : alerte", e));
    }
    res.json({ ok: true });
  });

  return router;
}

// Domaine d'un lien, réduit à des lettres, chiffres, points et tirets : rien d'autre n'entre dans les journaux.
function linkHost(text: string): string {
  const host = text.match(/https?:\/\/([^/\s]+)/)?.[1] ?? "";
  const safe = host.toLowerCase().replace(/[^a-z0-9.-]/g, "").slice(0, 60);
  return KNOWN_HOSTS.has(safe) ? safe : "autre domaine";
}
const KNOWN_HOSTS = new Set(["share.google", "maps.app.goo.gl", "goo.gl", "g.co", "www.google.com", "google.com", "maps.google.com", "www.google.tg"]);
