"use client";

import { useSyncExternalStore } from "react";
import { callApiOn, type CallApi, type IncomingCall } from "./voiceCall";
import { tr } from "@/lib/i18n";
import { API_URL, type Zone } from "./api";
import { readStored, useStored, writeStored } from "./device";

// Compte client de l'application : connexion par numéro et code à usage unique.

export type Session = { token: string; phone: string; name: string | null; email?: string | null; hasPin?: boolean };

const SESSION_KEY = "zedeka.customer";

export const useSession = () => useStored<Session>(SESSION_KEY);
export const getSession = () => readStored<Session>(SESSION_KEY);
export const saveSession = (s: Session | null) => writeStored(SESSION_KEY, s);
// Déconnexion volontaire : le téléphone est souvent partagé, on efface aussi les données personnelles gardées
// sur l'appareil (contact et adresse de la caisse, adresse choisie, position, commandes récentes).
export const logout = () => {
  saveSession(null);
  for (const key of ["zedeka.guest", "zedeka.contact", "zedeka.place", "zedeka.position", "zedeka.recent", "zedeka.receiptKeys"]) writeStored(key, null);
};

// Nom et téléphone de la dernière commande sans compte, pour ne pas les retaper à la suivante.
export type Contact = { name: string; phone: string };
const CONTACT_KEY = "zedeka.contact";
export const useContact = () => useStored<Contact>(CONTACT_KEY);
export const rememberContact = (c: Contact) => writeStored(CONTACT_KEY, c);

export type Address = {
  id: string;
  label: string;
  quarter: string;
  landmark: string;
  latitude: number | null;
  longitude: number | null;
  zone: { id: string; name: string };
};

// Zedeka+ : abonnement client (livraison des repas offerte ou réduite), état renvoyé par /me et /loyalty.
export type PlusState = { enabled: boolean; active: boolean; until: string | null; requestedAt: string | null; monthlyFee: number; deliveryDiscount: number; minSubtotal: number };
export type Profile = { phone: string; name: string | null; email: string | null; hasPin: boolean; createdAt: string; addresses: Address[]; freeDeliveries?: number; plus?: PlusState };

export type HistoryItem = { menuItemId: string; name: string; variantName: string | null; addons: string[]; quantity: number };

export type HistoryEntry = {
  kind: "FOOD" | "PARCEL";
  code: string;
  status: string;
  total: number;
  createdAt: string;
  ongoing: boolean;
  // Distance de livraison en km (null : à emporter ou position inconnue).
  distanceKm?: number | null;
  title: string;
  subtitle: string;
  logoUrl: string | null;
  restaurantSlug?: string | null;
  items?: HistoryItem[];
  scheduledAt?: string | null;
};

export type AppRestaurant = {
  slug: string;
  name: string;
  address: string;
  logoUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  deliveryTimeMin: number;
  deliveryTimeMax: number;
  minOrderAmount: number;
  categories: string[];
  // Tuiles de l'accueil (poulet, pizza, local…), photo du premier plat, note moyenne des clients.
  cuisines?: string[];
  coverUrl?: string | null;
  rating?: { avg: number; count: number } | null;
  // Remise propre au restaurant (« -15 % »), en badge sur sa photo.
  promoBadge?: string | null;
  // Mise en avant payée (pub) : badge « Sponsorisé », en tête des listes.
  sponsored?: boolean;
  availability: { open: boolean; reason: string | null };
  sameZone: boolean;
  deliveryFee: number | null;
  feeFrom: boolean;
  // Au-delà de la distance maximale de livraison des Réglages (position du client connue).
  tooFar?: boolean;
  dishes: { id: string; name: string; price: number; imageUrl: string | null }[];
};

// Appel de l'API du compte client ; une session expirée ou supprimée déconnecte l'appareil.
export async function customerFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const session = getSession();
  const res = await fetch(`${API_URL}/api/customer${path}`, {
    method: init.method ?? "GET",
    headers: {
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 401 && session) saveSession(null);
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? tr("La demande n'a pas abouti.")), { status: res.status, retryIn: body.retryIn, noPin: body.noPin === true, rideId: body.rideId as string | undefined });
  return body as T;
}

export const requestCode = (phone: string) =>
  customerFetch<{ phone: string; expiresInMinutes: number; devCode?: string }>("/otp/request", { method: "POST", body: { phone } });

type SessionReply = { token: string; customer: { phone: string; name: string | null; email: string | null; hasPin: boolean } };

function startSession(r: SessionReply) {
  saveSession({ token: r.token, ...r.customer });
  return r;
}

// Code SMS : inscription, PIN oublié, et clients qui n'ont pas encore de PIN.
export async function verifyCode(phone: string, code: string, extra: { name?: string; email?: string; acceptTerms?: boolean } = {}) {
  return startSession(await customerFetch<SessionReply>("/otp/verify", { method: "POST", body: { phone, code, ...extra } }));
}

// Connexion habituelle : numéro ou e-mail, et code PIN à 4 chiffres.
export async function pinLogin(id: { phone: string } | { email: string }, pin: string) {
  return startSession(await customerFetch<SessionReply>("/pin/login", { method: "POST", body: { ...id, pin } }));
}

export const requestEmailCode = (email: string) =>
  customerFetch<{ email: string; devCode?: string }>("/email/request", { method: "POST", body: { email } });

export async function verifyEmailCode(email: string, code: string) {
  return startSession(await customerFetch<SessionReply>("/email/verify", { method: "POST", body: { email, code } }));
}

// Choisir un PIN (juste après un code vérifié) ou le changer (avec l'ancien).
export async function setPin(pin: string, currentPin?: string) {
  // Le serveur coupe les autres sessions et renvoie un nouveau jeton pour cet appareil.
  const { token } = await customerFetch<{ token?: string }>("/me/pin", { method: "PUT", body: { pin, currentPin } });
  const s = getSession();
  if (s) saveSession({ ...s, ...(token ? { token } : {}), hasPin: true });
}

// Adresse enregistrée choisie sur l'appareil (accueil, panier). Sans adresse choisie, la position du téléphone sert.
// zoneId : gardé pour les anciennes valeurs, il ne sert plus au prix.
export type Place = { addressId?: string; zoneId?: string; label: string };

const PLACE_KEY = "zedeka.place";
export const usePlace = () => useStored<Place>(PLACE_KEY);
export const getPlace = () => readStored<Place>(PLACE_KEY);
export const savePlace = (p: Place | null) => writeStored(PLACE_KEY, p);

// Dernière position connue du client (GPS ou adresse enregistrée), pour les distances et les frais exacts. Gardée
// seulement en mémoire, jamais dans le stockage du téléphone (décision du 10/12/2026) : elle est relevée de nouveau
// à chaque ouverture de l'appli.
export type Position = { latitude: number; longitude: number };
let currentPosition: Position | null = null;
const positionListeners = new Set<() => void>();
const subscribePosition = (fn: () => void) => {
  positionListeners.add(fn);
  return () => positionListeners.delete(fn);
};
export const usePosition = () => useSyncExternalStore(subscribePosition, () => currentPosition, () => null);
export const rememberPosition = (p: Position | null) => {
  if (!p) return;
  currentPosition = { latitude: p.latitude, longitude: p.longitude };
  positionListeners.forEach((fn) => fn());
};
// Ancienne copie gardée sur le téléphone par les versions précédentes : effacée.
if (typeof window !== "undefined") writeStored("zedeka.position", null);

// Adresse enregistrée choisie : elle devient le point de livraison, et sa position sert au prix.
export function chooseAddress(a: Address) {
  savePlace({ addressId: a.id, zoneId: a.zone.id, label: a.label });
  if (a.latitude !== null && a.longitude !== null) rememberPosition({ latitude: a.latitude, longitude: a.longitude });
}

// « Ma position actuelle » : plus d'adresse choisie, la position du téléphone est relevée.
export function locateFromPhone() {
  savePlace(null);
  return locateMe();
}

// Ouverture de l'appli ou d'une page de restaurant : la position du client est relevée de nouveau (rien n'est gardé
// sur le téléphone). Adresse enregistrée choisie : sa position, relue sur le compte ; sinon le GPS du téléphone.
export async function restorePosition(): Promise<Position | null> {
  if (currentPosition) return currentPosition;
  const addressId = getPlace()?.addressId;
  if (addressId && getSession()) {
    const a = await customerFetch<Profile>("/me").then((p) => p.addresses.find((x) => x.id === addressId), () => undefined);
    if (a && a.latitude !== null && a.longitude !== null) {
      rememberPosition({ latitude: a.latitude, longitude: a.longitude });
      return currentPosition;
    }
  }
  return locateMe();
}

export function locateMe(): Promise<Position | null> {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        const pos = { latitude: p.coords.latitude, longitude: p.coords.longitude };
        rememberPosition(pos);
        resolve(pos);
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 5 * 60_000 },
    );
  });
}

// Distance à vol d'oiseau en km (comme l'API), arrondie à 0,1 km.
export function distanceKm(a: Position, b: { latitude: number | null; longitude: number | null }): number | null {
  if (b.latitude === null || b.longitude === null) return null;
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 10) / 10;
}

export const km = (d: number) => `${d.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km`;

export const addressLine = (a: Pick<Address, "label" | "quarter" | "landmark">) => `${a.quarter}, ${a.landmark} (${a.label})`;

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// Même règle que l'API : la zone dont le nom cite le quartier saisi.
export function guessZone(zones: Zone[], quarter: string): Zone | null {
  const words = fold(quarter).split(" ").filter(Boolean);
  if (!words.length) return null;
  return (
    zones.find((zone) => {
      const listed = fold(zone.name.match(/\(([^)]*)\)/)?.[1] ?? zone.name.split(/[–-]/).slice(1).join(" "))
        .split(" ")
        .filter((w) => w.length >= 2);
      return listed.some((w) => words.includes(w));
    }) ?? null
  );
}

// Destinataires de colis déjà servis depuis cet appareil (ou ce compte) : dernière adresse et position, pour les
// reprendre au prochain envoi. Clé : les 8 derniers chiffres du numéro.
export type KnownRecipient = { name: string; address: string; latitude: number | null; longitude: number | null };
const RECIPIENTS_KEY = "zedeka.recipients";
const tail8 = (phone: string) => phone.replace(/\D/g, "").slice(-8);

export function rememberRecipient(phone: string, r: KnownRecipient) {
  if (tail8(phone).length < 8 || (!r.address && r.latitude === null)) return;
  const all = readStored<Record<string, KnownRecipient>>(RECIPIENTS_KEY) ?? {};
  const kept = Object.entries({ ...all, [tail8(phone)]: r }).slice(-30);
  writeStored(RECIPIENTS_KEY, Object.fromEntries(kept));
}

export async function findRecipient(phone: string): Promise<KnownRecipient | null> {
  const key = tail8(phone);
  if (key.length < 8) return null;
  const onDevice = readStored<Record<string, KnownRecipient>>(RECIPIENTS_KEY)?.[key];
  if (onDevice) return onDevice;
  if (!getSession()) return null;
  // Compte connecté : dernière livraison faite à ce numéro par ce compte.
  const last = await customerFetch<{ recipientName: string | null; address: string; latitude: number | null; longitude: number | null }>(`/recipients/${encodeURIComponent(phone)}`).catch(() => null);
  return last && { name: last.recipientName ?? "", address: last.address, latitude: last.latitude, longitude: last.longitude };
}

// Appel dans l'appli avec le conducteur d'une course Zed (par Internet, sans numéro).
export const customerZedCallApi = (rideId: string): CallApi => callApiOn(customerFetch, `/zed/${encodeURIComponent(rideId)}/call`);
// Appel du livreur ou du conducteur qui sonne en ce moment (bandeau dans toute l'appli).
export const readCustomerIncoming = () => customerFetch<IncomingCall | null>("/calls/incoming");
