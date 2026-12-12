// Bird (bird.com) : signature des webhooks (Standard Webhooks) et envoi de messages WhatsApp de service.
// Doc : https://bird.com/docs/guides/webhooks#verify-signatures et /docs/guides/whatsapp/message-types/plain-text.
import type { Inbound, LatLng, Reply } from "./whatsappBot.js";

const enc = new TextEncoder();

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: ArrayBuffer): string {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin);
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function signBird(secret: string, id: string, timestamp: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", b64ToBytes(secret.replace(/^whsec_/, "")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return bytesToB64(await crypto.subtle.sign("HMAC", key, enc.encode(`${id}.${timestamp}.${body}`)));
}

// Vrai si la notification vient bien de Bird : signature HMAC-SHA256 sur « id.horodatage.corps brut », horodatage
// de moins de 5 minutes. Plusieurs signatures possibles pendant un changement de secret.
export async function verifyBird(
  secret: string,
  headers: { id?: string; timestamp?: string; signature?: string },
  body: string,
  now = Date.now(),
): Promise<boolean> {
  const { id, timestamp, signature } = headers;
  if (!secret || !id || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > 300) return false;
  const expected = await signBird(secret, id, timestamp, body);
  return signature.split(" ").some((part) => safeEqual(part.replace(/^v1,/, ""), expected));
}

// Événement Bird, réduit à ce que le robot utilise.
export type BirdEvent =
  | { kind: "inbound"; from: string; to: string; message: Inbound; messageId: string | null }
  | { kind: "human"; customer: string } // message envoyé par un humain depuis l'appli WhatsApp Business
  | { kind: "ignore" };

// Marque de nos propres envois, pour les distinguer des réponses tapées dans l'appli.
export const BOT_MARK = "zedeka-bot";

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | null => (v && typeof v === "object" ? (v as Raw) : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

export function parseBirdEvent(json: unknown, findPoint: (text: string) => LatLng | null): BirdEvent {
  const e = obj(json);
  const data = obj(e?.data);
  if (!e || !data) return { kind: "ignore" };
  const type = str(e.type);
  const phone = (v: unknown) => str(obj(v)?.phone_number);

  if (type === "whatsapp.received") {
    const from = phone(data.from);
    if (!from) return { kind: "ignore" };
    const base = { kind: "inbound" as const, from, to: phone(data.to), messageId: str(data.whatsapp_id) || null };
    const loc = obj(data.location);
    if (loc) {
      const latitude = num(loc.latitude);
      const longitude = num(loc.longitude);
      if (latitude !== null && longitude !== null) return { ...base, message: { type: "location", point: { latitude, longitude } } };
    }
    const reply = obj(data.interactive_reply);
    if (reply) {
      const picked = obj(reply.button) ?? obj(reply.list) ?? obj(reply.quick_reply) ?? reply;
      return { ...base, message: { type: "choice", slug: str(picked.slug) || str(picked.id), text: str(picked.text) || str(picked.title) } };
    }
    const text = obj(data.text);
    if (text) {
      const body = str(text.body);
      return { ...base, message: { type: "text", text: body, point: body ? findPoint(body) : null } };
    }
    const what = ["audio", "image", "video", "document", "sticker", "contact_cards", "unsupported"].find((k) => data[k] !== undefined) ?? "inconnu";
    return { ...base, message: { type: "other", what } };
  }

  // Message parti de notre numéro sans notre marque : quelqu'un de l'équipe a répondu depuis l'appli.
  if (str(data.direction) === "outbound" && (type === "whatsapp.accepted" || type === "whatsapp.sent")) {
    const meta = obj(data.metadata);
    const ours = meta && str(meta.source) === BOT_MARK;
    if (str(data.origin) === "business_app_echo" || !ours) {
      const customer = phone(data.to);
      return customer ? { kind: "human", customer } : { kind: "ignore" };
    }
  }
  return { kind: "ignore" };
}

// Contenu Bird d'une réponse du robot : texte, boutons (avec photo au-dessus), ou liste à dérouler.
export function birdContent(reply: Reply) {
  if ("list" in reply) {
    return { interactive: { type: "list", body_text: reply.text.slice(0, 4096), list: { button_text: reply.list.button, sections: reply.list.sections } } };
  }
  if ("buttons" in reply) {
    return {
      interactive: {
        type: "button",
        body_text: reply.text.slice(0, 1024),
        ...(reply.image ? { header: { type: "image", url: reply.image } } : {}),
        buttons: reply.buttons.map((b) => ({ type: "quick_reply", quick_reply: { slug: b.slug, text: b.text } })),
      },
    };
  }
  return { text: { body: reply.text.slice(0, 4096) } };
}

export type BirdSender = (to: string, reply: Reply, inReplyTo?: string | null) => Promise<void>;

// Envoi d'un message de service (dans les 24 h qui suivent le message du client) depuis le numéro Zedeka.
export function birdSender(opts: { apiKey: string; from: string; region?: string; fetcher?: typeof fetch }): BirdSender {
  const region = opts.region || (opts.apiKey.startsWith("bk_eu1_") ? "eu1" : "us1");
  const url = `https://${region}.platform.bird.com/v1/whatsapp/messages`;
  const doFetch = opts.fetcher ?? fetch;
  const post = (body: unknown) =>
    doFetch(url, { method: "POST", headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return async (to, reply, inReplyTo) => {
    const base = { to, from: opts.from, metadata: { source: BOT_MARK }, ...(inReplyTo ? { in_reply_to_message_id: inReplyTo } : {}) };
    let res = await post({ ...base, ...birdContent(reply) });
    // Photo du plat refusée (format, adresse) : le même message, sans la photo.
    if (!res.ok && "image" in reply && reply.image) res = await post({ ...base, ...birdContent({ ...reply, image: undefined }) });
    if (!res.ok) throw new Error(`Bird ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
  };
}

// Premier message à un client (hors des 24 h) : seulement avec un modèle approuvé par Meta, créé dans Bird. Envoi
// payant. Sert à la vente en live (src/liveSale.ts) : le client a laissé son numéro et accepté d'être contacté.
// Doc : https://bird.com/docs/guides/whatsapp/sending-whatsapp#template-parameters
export type BirdTemplateSender = (to: string, slug: string, parameters: Record<string, string>) => Promise<void>;

export function birdTemplateSender(opts: { apiKey: string; from: string; region?: string; language?: string; fetcher?: typeof fetch }): BirdTemplateSender {
  const region = opts.region || (opts.apiKey.startsWith("bk_eu1_") ? "eu1" : "us1");
  const url = `https://${region}.platform.bird.com/v1/whatsapp/messages`;
  const doFetch = opts.fetcher ?? fetch;
  return async (to, slug, parameters) => {
    const res = await doFetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ to, from: opts.from, metadata: { source: BOT_MARK }, template: { slug, language: opts.language ?? "fr", parameters } }),
    });
    if (!res.ok) throw new Error(`Bird ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`);
  };
}
