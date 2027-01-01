"use client";

import { clearCache } from "./panelCache";
import { tr } from "@/lib/i18n";
import { API_URL } from "./api";
import { AuthError, type AdminMenuItem, type AdminOption, type AdminOrder } from "./admin";

export { AuthError };

const TOKEN_KEY = "zedeka-restaurant-token";
const NAME_KEY = "zedeka-restaurant-name";
const ROLE_KEY = "zedeka-restaurant-role";
// Heure (ms) à laquelle la session se fermera quoi qu'il arrive, donnée par l'API (en-tête X-Session-Ends).
const ENDS_KEY = "zedeka-restaurant-session-ends";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string | null) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // stockage indisponible (navigation privée) : la session durera le temps de la page
  }
}

export const getRestaurantToken = () => read(TOKEN_KEY);
export const getRestaurantName = () => read(NAME_KEY);
// Rôle retenu à la connexion (affichage immédiat du menu) ; /me fait foi.
export const getRestaurantRole = (): RestaurantRole => {
  const r = read(ROLE_KEY);
  return r === "MANAGER" || r === "CASHIER" || r === "WAITER" ? r : "OWNER";
};

export function saveRestaurantSession(token: string, name?: string) {
  store(TOKEN_KEY, token);
  store(ENDS_KEY, null); // nouvelle connexion : l'heure de fin revient avec la prochaine réponse
  if (name) store(NAME_KEY, name);
}

// Écran en service : au moins un pouls reçu depuis la connexion. Une session refusée ensuite est une panne à signaler
// fort (SessionLost), pas une simple page de connexion que personne ne regarde en cuisine.
let serving = false;
export const markServing = () => {
  serving = true;
};
const LOST_EVENT = "zedeka-restaurant-session-lost";
export function onSessionLost(fn: () => void) {
  window.addEventListener(LOST_EVENT, fn);
  return () => window.removeEventListener(LOST_EVENT, fn);
}
// Suite d'une AuthError : alerte plein écran si l'écran servait, sinon la page de connexion.
export function toLogin(router: { replace: (href: string) => void }) {
  if (serving) window.dispatchEvent(new Event(LOST_EVENT));
  else router.replace("/restaurant/connexion");
}

// Déconnexion voulue (bouton).
export function logout() {
  serving = false;
  clearSession();
}

function clearSession() {
  clearCache("restaurant");
  store(TOKEN_KEY, null);
  store(NAME_KEY, null);
  store(ROLE_KEY, null);
  store(ENDS_KEY, null);
}

// Fin de la session (ms) ; null tant que l'API ne l'a pas donnée.
export function getSessionEnds(): number | null {
  const n = Number(read(ENDS_KEY));
  return n > 0 ? n : null;
}

// L'API prolonge la session d'un écran resté ouvert (en-tête X-Session-Token) et donne l'heure où elle se fermera
// (X-Session-Ends). Seulement si l'appareil a toujours le jeton qui a servi à la demande : une déconnexion ou une
// autre connexion entre-temps l'emporte.
function keepSession(res: Response, used: string | null) {
  if (!used || getRestaurantToken() !== used) return;
  const fresh = res.headers.get("X-Session-Token");
  if (fresh) store(TOKEN_KEY, fresh);
  const ends = res.headers.get("X-Session-Ends");
  if (ends) store(ENDS_KEY, ends);
}

// Session refusée : elle n'est effacée que si c'est bien celle de l'appareil (pas une réponse en retard d'une ancienne).
function dropSession(used: string | null) {
  if (getRestaurantToken() === used) clearSession();
}

// Envoie la demande avec le jeton de l'appareil et lit la réponse. Refus (401) d'un jeton qui n'est plus celui de
// l'appareil (mot de passe changé ou « se déconnecter partout » depuis cet écran pendant la demande, prolongation
// arrivée entre-temps) : un seul nouvel essai avec le jeton actuel, au lieu de l'écran rouge « déconnecté ». Sans
// risque pour un envoi : un 401 veut dire que l'API l'a refusé avant de rien faire.
async function withSession(send: (token: string | null) => Promise<Response>) {
  let token = getRestaurantToken();
  let res = await send(token);
  const current = getRestaurantToken();
  if (res.status === 401 && current && current !== token) {
    token = current;
    res = await send(token);
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401) {
    dropSession(token);
    throw new AuthError(body.error ?? tr("Connexion requise"));
  }
  keepSession(res, token);
  if (!res.ok) throw new Error(body.error ?? tr("Erreur {status}", { status: res.status }));
  return body;
}

export async function restaurantFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  return (await withSession((token) =>
    fetch(`${API_URL}/api/restaurant${path}`, {
      method: init.method ?? "GET",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token ?? ""}` },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }),
  )) as T;
}

// Photo d'un plat envoyée depuis l'appareil (déjà réduite par MenuEditor) ; renvoie son lien.
export async function restaurantUploadImage(path: string, photo: Blob): Promise<string> {
  const body = await withSession((token) =>
    fetch(`${API_URL}/api/restaurant${path}`, {
      method: "POST",
      headers: { "Content-Type": photo.type, Authorization: `Bearer ${token ?? ""}` },
      body: photo,
    }),
  );
  return body.url as string;
}

// Son d'un message du talkie (WAV), lu avec le jeton de l'appareil.
export async function restaurantAudio(path: string): Promise<Blob> {
  const token = getRestaurantToken();
  const res = await fetch(`${API_URL}/api/restaurant${path}`, { headers: { Authorization: `Bearer ${token ?? ""}` } });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? tr("Erreur {status}", { status: res.status }));
  return res.blob();
}

export const restaurantLogin = (email: string, password: string) => openSession("/login", { email, password });
// Gérant : numéro du commerce et code PIN.
export const restaurantPinLogin = (phone: string, pin: string) => openSession("/pin/login", { phone, pin });

async function openSession(path: string, credentials: Record<string, string>) {
  const res = await fetch(`${API_URL}/api/restaurant${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(credentials),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? tr("Connexion impossible"));
  serving = false;
  store(ENDS_KEY, null);
  store(TOKEN_KEY, body.token);
  store(NAME_KEY, body.name);
  store(ROLE_KEY, body.role ?? "OWNER");
}

// Gérant (compte créé par Zedeka), manageuse ou caissière (équipe créée par le gérant).
export type RestaurantRole = "OWNER" | "MANAGER" | "CASHIER" | "WAITER";
// Temps de préparation annoncé quand le restaurant accepte en un geste (alarme, liste, fiche).
// Commande de la borne à encaisser au comptoir avant de partir en cuisine (réglage du restaurant) : le bouton
// d'acceptation devient « Encaissé · accepter », qui enregistre le paiement du même geste.
export const mustCollectFirst = (o: { status: string; payBeforeKitchen?: boolean; paymentStatus?: string }) => o.status === "PENDING" && !!o.payBeforeKitchen && o.paymentStatus !== "PAID";

export const DEFAULT_PREP_MINUTES = 15;

export const ROLE_LABEL: Record<RestaurantRole, string> = { OWNER: "Gérant", MANAGER: "Manageuse", CASHIER: "Caissière", WAITER: "Serveur / Serveuse" };

// zones, tables : ce qui est attribué à un serveur (rôle WAITER).
export type TeamMember = {
  id: string;
  name: string;
  email: string;
  role: "MANAGER" | "CASHIER" | "WAITER";
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  zones?: { name: string }[];
  tables?: { number: number }[];
};

// « Mes tables » du serveur : ses tables, les appels en cours, les commandes de ses tables pas encore servies.
export type MyTables = {
  tables: { id: string; number: number; zone: string | null }[];
  calls: PanelTableCall[];
  orders: { id: string; code: string; status: "CONFIRMED" | "PREPARING" | "READY"; tableNumber: number; createdAt: string; items: { name: string; variantName: string | null; quantity: number }[] }[];
};

export type OpeningSlot = { day: number; open: string; close: string };

export type Me = {
  id: string;
  slug: string;
  name: string;
  phone: string;
  address: string;
  logoUrl: string | null;
  // Mentions légales imprimées sur les tickets (module B étape 1), saisies par le gérant.
  legalName?: string | null;
  nif?: string | null;
  rccm?: string | null;
  kind?: "RESTAURANT" | "SHOP"; // type de commerce : caisse et tables pour un restaurant, bannières pour une boutique
  hasPin?: boolean; // gérant seulement : connexion par numéro et PIN possible
  payoutPhone?: string | null; // mobile money pour les reversements (gérant)
  commissionRate?: number; // absent pour la caissière
  subscriptionFee?: number | null;
  plan?: "FREE" | "ESSENTIEL" | "PRO"; // palier (ESSENTIEL = Standard)
  temporarilyClosed: boolean;
  closedUntil: string | null;
  ownerEmail?: string | null;
  account: { role: RestaurantRole; name: string; email: string | null };
  openingHours: OpeningSlot[];
  minOrderAmount: number;
  tableCallsEnabled: boolean;
  // Demande sans réponse : collègues prévenus après callHelpMin minutes (null : pas de relance), gérant après
  // callManagerMin (null : jamais) ; ZONE : collègues de la même zone d'abord.
  callHelpMin?: number | null;
  callManagerMin?: number | null;
  callHelpScope?: "ZONE" | "ALL";
  reelsEnabled?: boolean; // vidéos Nouveautés activées par l'équipe
  // Modules en option allumés par l'équipe dans le backoffice.
  kioskEnabled?: boolean;
  counterEnabled?: boolean;
  reservationsEnabled?: boolean;
  feedbackEnabled?: boolean;
  liveEnabled?: boolean; // vente en live (onglet Live)
  stockEnabled?: boolean; // module Stock des articles vendus
  kitchenStockEnabled?: boolean; // module Stock de cuisine (ingrédients)
  watchesEnabled?: boolean; // module Montres des serveurs
  deliveryTimeMin: number;
  deliveryTimeMax: number;
  zone: { name: string } | null;
  availability: { open: boolean; reason: string | null };
};

// Sonnerie de table : appels ouverts (« J'arrive » pas encore touché) ou pris en charge, et temps de réponse sur 7 jours.
// waiterName : serveur attribué à la table (null : toute l'équipe) ; mine : appel pour la personne connectée.
export type PanelTableCall = {
  id: string;
  tableNumber: number;
  kind: "WAITER" | "BILL" | "OTHER" | "SERVICE" | "SERVE"; // SERVE : plat prêt, appel lancé par la cuisine
  payment: string | null;
  note: string | null;
  serviceName?: string | null;
  status: "OPEN" | "ACK";
  label: string;
  rungAt: string;
  ackAt: string | null;
  ackBy: string | null;
  reminded: boolean;
  // Relance par étapes (28 décembre 2026) : escalated, gérant prévenu ; help, renfort pour un collègue ; ring, l'écran
  // de la personne connectée sonne ; waitingSince, attente depuis ; sentBy, envoyé par le gérant.
  escalated?: boolean;
  help?: boolean;
  ring?: boolean;
  waitingSince?: string;
  sentBy?: string | null;
  waiterId?: string | null;
  waiterName?: string | null;
  mine?: boolean;
};
export type TableCalls = { calls: PanelTableCall[]; stats: { answered: number; avgResponseSec: number | null } };

// Le restaurant ne reçoit pas la rémunération du livreur.
export type OrderEdit = { id: string; reason: string; changes: { name: string; from: number; to: number; replacement?: string }[]; oldTotal: number; newTotal: number; refund: number; createdAt: string };

// Livreur vu par le restaurant : minutes avant d'arriver (dernière position) ou déjà au restaurant.
export type PanelDriver = { id: string; name: string; phone: string; plate: string | null; atRestaurant: boolean; etaMin: number | null; rating?: number | null };
export type RestaurantOrder = Omit<AdminOrder, "driverEarning" | "items" | "driver" | "restaurant"> & {
  // Mentions légales du commerce (module B étape 1), imprimées sur le bon.
  restaurant: { name: string; phone: string; legalName?: string | null; nif?: string | null; rccm?: string | null } | null;
  driver: PanelDriver | null;
  items: (AdminOrder["items"][number] & { id: string; menuItemId: string })[];
  edits: OrderEdit[];
  refundDue: number;
  counterPaidBy: string | null;
  counterPaidAt: string | null;
};
export type Menu = { menuItems: AdminMenuItem[]; addons: AdminOption[] };

export type Settlement = {
  id: string;
  periodStart: string;
  periodEnd: string;
  orderCount: number;
  orderTotal: number;
  commission: number;
  amountDue: number;
  paidAt: string | null;
  payoutMethod?: "CASH" | "MOBILE_MONEY" | null; // façon dont Zedeka a versé le relevé
  payoutRef?: string | null;
  createdAt: string;
};

export const DAYS = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];

// Écran de cuisine en direct (« En direct » des commandes, « Tableau cuisine » de la caisse) : réservé au plan Pro
// depuis le 30 novembre 2026 (décision de Rachade). Les boutiques gardent leur tableau de préparation.
export const hasKitchenScreen = (me: Pick<Me, "kind" | "plan"> | null | undefined): boolean =>
  !me || me.kind === "SHOP" || me.plan === "PRO";
