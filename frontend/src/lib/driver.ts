"use client";

import { currentLang, dateLocale, tr } from "@/lib/i18n";
import { callApiOn, type CallApi, type IncomingCall } from "./voiceCall";
import { API_URL } from "./api";
import { readStored, useStored, writeStored } from "./device";

// Application livreur : session, appels à l'API, file des étapes validées sans réseau.

export type DriverSession = { token: string; name: string; phone: string };
// documents : pièces à présenter au bureau (inscription d'un livreur indépendant, selon son engin).
export type Application = { name: string; status: "PENDING" | "REJECTED" | "SUSPENDED"; createdAt: string; zed?: boolean; documents?: string[] };

// Engins acceptés à l'inscription des livreurs indépendants et pièces à présenter (GET /api/livreur/signup/rules).
export type SignupVehicle = { vehicle: "MOTO" | "VELO" | "VOITURE"; documents: string[] };

const SESSION_KEY = "zedeka.driver";
const QUEUE_KEY = "zedeka.driver.queue";
export const APPLICATION_KEY = "zedeka.driver.application";

export const useDriverSession = () => useStored<DriverSession>(SESSION_KEY);
export const getDriverSession = () => readStored<DriverSession>(SESSION_KEY);
export const saveDriverSession = (s: DriverSession | null) => writeStored(SESSION_KEY, s);
// Déconnexion (choisie ou session expirée) : la file des étapes hors ligne est gardée. Chaque étape porte le numéro
// du livreur qui l'a validée ; elle repart quand ce livreur se reconnecte (livraisons et espèces jamais perdues).
export const driverLogout = () => saveDriverSession(null);

export type DriverOrder = {
  id: string;
  code: string;
  type: "FOOD" | "PARCEL";
  status: "PENDING" | "CONFIRMED" | "PREPARING" | "READY" | "PICKED_UP" | "DELIVERED" | "CANCELLED";
  customerName: string;
  customerPhone: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  // Colis : point de livraison donné par le destinataire (lien) ou l'expéditeur, et position du retrait.
  locationSource: "SENDER" | "RECIPIENT" | null;
  locationRequest: { status: string; accuracyM: number | null } | null;
  note: string | null;
  pickupAddress: string | null;
  pickupLatitude: number | null;
  pickupLongitude: number | null;
  recipientName: string | null;
  recipientPhone: string | null;
  weightKg: number | null;
  parcelSize: "SMALL" | "MEDIUM" | "LARGE" | null;
  parcelCategory: { name: string } | null;
  paymentMethod: "CASH" | "MOBILE_MONEY";
  // Colis : RECIPIENT si le destinataire paie, en espèces à la livraison.
  payer?: "SENDER" | "RECIPIENT";
  paymentStatus: "PAID" | "UNPAID";
  total: number;
  deliveryFee: number;
  extraFee: number;
  driverEarning: number;
  cashCollected: number | null;
  cashNote: string | null;
  cashDue: number;
  restaurantPay: number; // à payer au restaurant au retrait (livreur indépendant, restaurant avec dépôt Zedeka)
  prepMinutes: number | null;
  createdAt: string;
  confirmedAt: string | null;
  readyAt: string | null;
  pickedUpAt: string | null;
  deliveredAt: string | null;
  // Remise déclarée, en attente de la confirmation du client (ou de son code de remise).
  handedOverAt: string | null;
  closedBy: "CUSTOMER" | "CODE" | "AUTO" | "ADMIN" | "DRIVER" | null;
  receiptDisputedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  distanceKm?: number | null;
  discount?: number;
  promoCode?: string | null;
  // Dernier message rapide du restaurant (« Prête dans quelques minutes »).
  restaurantMessage?: string | null;
  restaurantMessageAt?: string | null;
  zone: { name: string };
  restaurant: { name: string; phone: string; address: string; latitude: number | null; longitude: number | null } | null;
  items: { name: string; variantName: string | null; quantity: number }[];
  // Colis à retrait programmé : heure du retrait ; réservation : rappel envoyé et confirmation du livreur.
  pickupAt?: string | null;
  slotReminderAt?: string | null;
  slotConfirmedAt?: string | null;
};

// slot : réservation d'un retrait programmé (le livreur reste libre jusqu'à l'heure).
// favorite : proposée parce que le livreur est le favori de ce restaurant ou de cette boutique.
// Course proposée, pas encore acceptée : vue réduite (audit du 15 décembre 2026). Ni numéros, ni adresse exacte,
// ni commission : ils arrivent avec la course une fois acceptée (DriverOrder).
export type OfferOrder = {
  id: string;
  code: string;
  type: "FOOD" | "PARCEL";
  pickupAt: string | null;
  zone: { name: string };
  distanceKm: number | null; // distance de livraison
  pickupKm: number | null; // du livreur au retrait
  fee: number; // frais de livraison et supplément
  driverEarning: number;
  cashDue: number;
  restaurantPay: number;
  itemCount: number;
  pickup: { name: string; area: string | null };
};
export type Offer = { id: string; expiresAt: string; slot?: boolean; favorite?: boolean; order: OfferOrder };
// Retrait réservé dont l'heure est encore loin ; désistement possible jusqu'à releasableUntil (1 h avant).
export type ScheduledPickup = DriverOrder & { releasableUntil: string };
// --- Mode Zed (moto-taxi) ---

export type ZedStatus = "PENDING" | "ACTIVE" | "REJECTED" | "SUSPENDED" | null;
export type ZedOffer = {
  id: string;
  expiresAt: string;
  distanceM: number;
  // mode REQUEST : course demandée, prix de l'itinéraire déjà annoncé au client (quotedPrice), trajet de tripM mètres.
  ride: { code: string; mode?: "CALL" | "REQUEST"; landmark: string | null; destination?: string | null; tripM?: number | null; quotedPrice?: number | null };
};
export type ZedRide = {
  id: string;
  code: string;
  status: "SEARCHING" | "ACCEPTED" | "ONBOARD" | "COMPLETED" | "NO_DRIVER" | "CANCELLED";
  latitude: number;
  longitude: number;
  accuracy: number | null;
  landmark: string | null;
  destination?: string | null;
  // Arrêts dans l'ordre (JSON), pour une course enregistrée par le livreur ; le dernier est la destination.
  stops?: string | null;
  // APP, PHONE… ; DRIVER : enregistrée par le livreur lui-même.
  source?: string;
  mode?: "CALL" | "REQUEST";
  distanceM?: number | null;
  quotedPrice?: number | null;
  price: number | null;
  createdAt: string;
  acceptedAt: string | null;
  onboardAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  customer: { name: string | null; phone: string };
};
export type ZedPayment = {
  id: string;
  plan: "TRIAL" | "MONTH" | "DAY";
  days: number;
  amount: number;
  method: "TRIAL" | "FLOOZ" | "TMONEY" | "CASH";
  reference: string | null;
  status: "PENDING" | "CONFIRMED" | "REJECTED";
  startsAt: string | null;
  endsAt: string | null;
  note: string | null;
  createdAt: string;
};
export type ZedState = {
  status: ZedStatus;
  available: boolean;
  plate: string | null;
  deliveries: boolean;
  note: string | null;
  canApply: boolean;
  plan: { endsAt: string } | null;
  payments: ZedPayment[];
  prices: { month: number; day: number; trialDays: number; paymentNumber: string };
  enabled: boolean;
};

export type Current = {
  online: boolean;
  serverTime: string;
  offers: Offer[];
  // forced : course attribuée d'office par la répartition (salarié), annoncée par un bandeau et la sonnerie.
  active: (DriverOrder & { forced?: boolean })[];
  scheduled?: ScheduledPickup[];
  awaiting?: DriverOrder[];
  deliveries?: boolean;
  // Salarié : onglet « Équipe » (tableau de l'équipe) à la place de « Gains ».
  employment?: "FREELANCE" | "STAFF";
  zed?: { status: ZedStatus; canApply?: boolean; available: boolean; offer: ZedOffer | null; ride: ZedRide | null; planEndsAt?: string | null; today?: number };
  // Missions de service (courses, gaz, lessive…) : null sans service dans le profil.
  missions?: { codes: string[]; available: number; active: number } | null;
  // Pièces encore à fournir (photo de profil, pièce d'identité) et moto du parc prise par un salarié.
  missingDocuments?: ZedDocumentKind[];
  motorbike?: { plate: string; label: string | null } | null;
  // Invitations « livreur favori » de restaurants ou de boutiques, en attente de réponse.
  favoriteInvites?: number;
  // Moto en leasing : état du compte (null sans contrat en cours).
  lease?: { plate: string; kind: LeaseKind; state: LeaseStateName; owed: number; lateDays: number; paidUntil: string | null } | null;
};

// Leasing d'une moto de Zedeka (livreurs indépendants) : écran « Ma moto ».
export type LeaseKind = "HOME" | "ZEDEKA";
export type LeaseStateName = "PAID" | "DUE_TODAY" | "LATE" | "ENDED";
export type LeasePaymentRow = {
  id: string;
  amount: number;
  days: number;
  method: "CASH" | "FLOOZ" | "TMONEY";
  reference: string | null;
  status: "PENDING" | "CONFIRMED" | "REJECTED";
  note: string | null;
  createdAt: string;
};
export type DriverLease = {
  contract: {
    id: string;
    kind: LeaseKind;
    kindLabel: string;
    plate: string;
    label: string | null;
    dailyRate: number;
    startsAt: string;
    status: "ACTIVE" | "ENDED";
    deposit: number | null;
    endedAt: string | null;
  } | null;
  balance: { state: LeaseStateName; daysDue: number; paidDays: number; paidUntil: string | null; lateDays: number; owed: number; credit: number; paid: number } | null;
  payments: LeasePaymentRow[];
  paymentNumber: string;
  blockDays: number;
};

// Restaurant ou boutique dont le livreur est (ou est invité à être) le livreur favori.
export type FavoriteLink = { id: string; status: "INVITED" | "ACTIVE"; rank: number; createdAt: string; kind: "RESTAURANT" | "MERCHANT"; name: string; address: string; phone: string };

// Moto du parc Zedeka (livreurs salariés).
export type FleetBike = { id: string; plate: string; label: string | null; hasPhoto: boolean };

// « Ma moto » d'un salarié : la moto du parc qu'il a, qui la lui a attribuée (null : prise par lui-même).
export type StaffMotorbike = {
  staff: boolean;
  online: boolean;
  motorbike: (FleetBike & { assignedAt: string | null; assignedBy: string | null }) | null;
  needsMotorbike: boolean;
  canChange: boolean;
};

// Pièces, plaque et moto du livreur (profil).
export type DriverKit = {
  // Pièce d'identité : dates et état (VALID, SOON : expire dans 30 jours, EXPIRED, NO_DATES).
  documents: { kind: ZedDocumentKind; updatedAt: string; issuedAt?: string | null; expiresAt?: string | null; status?: "VALID" | "SOON" | "EXPIRED" | "NO_DATES" }[];
  missing: ZedDocumentKind[];
  plate: string | null;
  canEditPlate: boolean;
  motorbike: (FleetBike & { assignedAt: string | null }) | null;
  needsMotorbike: boolean;
};

// Photo protégée (pièce du livreur, moto du parc) : chargée avec le jeton, rendue en adresse locale.
export async function driverImage(path: string): Promise<string | null> {
  try {
    const res = await fetch(`${API_URL}/api/livreur${path}`, { headers: { Authorization: `Bearer ${getDriverSession()?.token ?? ""}` }, cache: "no-store" });
    return res.ok ? URL.createObjectURL(await res.blob()) : null;
  } catch {
    return null;
  }
}

export const distanceLabel = (m: number) => (m < 1000 ? `${m} m` : `${(m / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} km`);
export const ZED_DOCUMENTS = [
  { kind: "SELFIE", label: "Votre photo (visage bien visible)", required: true },
  { kind: "ID_CARD", label: "Pièce d'identité", required: true },
  { kind: "LICENCE", label: "Permis de conduire", required: false },
  { kind: "MOTO", label: "Photo de la moto avec la plaque", required: false },
] as const;
export type ZedDocumentKind = (typeof ZED_DOCUMENTS)[number]["kind"];

export type DriverProfile = {
  name: string;
  phone: string;
  vehicle: "MOTO" | "VELO" | "VOITURE";
  employment: "FREELANCE" | "STAFF";
  monthlySalary: number | null;
  online: boolean;
  createdAt: string;
  zone: { name: string } | null;
  delivered: number;
  dispatchPhone: string;
  hasPin: boolean;
  // Rayon de livraison en km autour de sa position ; null : pas de limite personnelle.
  deliveryRadiusKm: number | null;
};

export class NetworkError extends Error {}

async function request<T>(path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/livreur${path}`, {
      method: init.method ?? "GET",
      headers: { "Content-Type": "application/json", ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
    });
  } catch {
    throw new NetworkError(tr("Pas de réseau"));
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && init.token) driverLogout();
  if (!res.ok) throw Object.assign(new Error(data.error ?? tr("La demande n'a pas abouti")), data, { status: res.status });
  return data as T;
}

export const driverPublic = <T>(path: string, body: unknown) => request<T>(path, { method: "POST", body });
export const driverPublicGet = <T>(path: string) => request<T>(path);

// Défi des livreurs (GET /api/livreur/challenges) : progression et prime.
export type DriverChallenge = { id: string; title: string; target: number; reward: number; startsAt: string; endsAt: string; live: boolean; done: number; reached: boolean; paidAt: string | null };

export function driverFetch<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  return request<T>(path, { ...init, token: getDriverSession()?.token });
}

// Appel dans l'appli avec le client de la course, ou d'une course Zed (par Internet, sans numéro).
export const driverCallApi = (orderId: string): CallApi => callApiOn(driverFetch, `/orders/${encodeURIComponent(orderId)}/call`);
// Appel du client qui sonne en ce moment (bandeau dans toute l'appli livreur).
// Appel de la course d'abord, sinon appel direct (équipe ou collègue salarié, src/directCall.ts).
export const readDriverIncoming = async () =>
  (await driverFetch<IncomingCall | null>("/calls/incoming").catch(() => null)) ?? (await driverFetch<IncomingCall | null>("/calls/direct-incoming"));
export const driverZedCallApi = (rideId: string): CallApi => callApiOn(driverFetch, `/zed/rides/${encodeURIComponent(rideId)}/call`);

// Choisir ou changer le PIN : le serveur coupe les autres sessions et renvoie un nouveau jeton pour cet appareil.
export async function setDriverPin(pin: FormDataEntryValue | null, currentPin?: FormDataEntryValue) {
  const { token } = await driverFetch<{ token?: string }>("/me/pin", { method: "PUT", body: { pin, currentPin } });
  const s = getDriverSession();
  if (s && token) saveDriverSession({ ...s, token });
}

// --- Étapes validées hors connexion : gardées sur le téléphone et renvoyées dans l'ordre au retour du réseau ---

// driver : numéro du livreur qui a validé l'étape (absent des étapes notées avant ce champ : celles du livreur connecté).
export type QueuedStep = { orderId: string; status: "PICKED_UP" | "DELIVERED"; at: string; cashCollected?: number; cashNote?: string; code?: string; driver?: string };

const readQueue = () => readStored<QueuedStep[]>(QUEUE_KEY) ?? [];
const ownedBy = (phone: string | undefined) => (q: QueuedStep) => !!phone && (!q.driver || q.driver === phone);
const sameStep = (a: QueuedStep, b: QueuedStep) => JSON.stringify(a) === JSON.stringify(b);

// Étapes en attente du livreur connecté (affichage, statut avancé des courses).
export function useQueue(): QueuedStep[] {
  const all = useStored<QueuedStep[]>(QUEUE_KEY);
  const phone = useDriverSession()?.phone;
  return (all ?? []).filter(ownedBy(phone));
}
// Toutes les étapes en attente sur ce téléphone, quel que soit le livreur (écran de connexion).
export const usePendingSteps = () => useStored<QueuedStep[]>(QUEUE_KEY)?.length ?? 0;
export const pendingSteps = () => readQueue().filter(ownedBy(getDriverSession()?.phone)).length;

function enqueue(step: QueuedStep, driver: string | undefined) {
  writeStored(QUEUE_KEY, [...readQueue(), { ...step, driver }]);
}

// Session expirée (401), trop de demandes ou serveur indisponible : l'étape n'a pas été refusée, elle attend.
const retryLater = (e: unknown) => {
  const status = (e as { status?: number }).status ?? 0;
  return e instanceof NetworkError || status === 401 || status === 429 || status >= 500;
};

// Envoie l'étape ; sans réseau (ou session expirée) elle part dans la file. Renvoie la commande à jour, ou null si
// mise en file.
export async function sendStep(step: QueuedStep): Promise<DriverOrder | null> {
  // Numéro lu avant l'envoi : un 401 déconnecte le livreur pendant la requête.
  const driver = getDriverSession()?.phone;
  if (readQueue().some((q) => q.orderId === step.orderId)) {
    enqueue(step, driver);
    return null;
  }
  try {
    return await driverFetch<DriverOrder>(`/orders/${step.orderId}/status`, { method: "POST", body: step });
  } catch (e) {
    if (!retryLater(e)) throw e;
    enqueue(step, driver);
    return null;
  }
}

let flushing = false;
// Renvoie, dans l'ordre, les étapes du livreur connecté ; une étape refusée par le serveur est retirée et son message
// renvoyé. Le serveur ignore une étape déjà enregistrée (réponse perdue puis renvoi) : pas de double encaissement.
export async function flushQueue(): Promise<string[]> {
  if (flushing) return [];
  flushing = true;
  const errors: string[] = [];
  try {
    for (;;) {
      const mine = ownedBy(getDriverSession()?.phone);
      const next = readQueue().find(mine);
      if (!next) break;
      // Le numéro reste sur le téléphone : l'API reconnaît le livreur à son jeton.
      const body = { ...next, driver: undefined };
      try {
        await driverFetch(`/orders/${next.orderId}/status`, { method: "POST", body });
      } catch (e) {
        if (retryLater(e)) break;
        errors.push((e as Error).message);
      }
      const queue = readQueue();
      const at = queue.findIndex((q) => sameStep(q, next));
      if (at >= 0) writeStored(QUEUE_KEY, [...queue.slice(0, at), ...queue.slice(at + 1)]);
    }
  } finally {
    flushing = false;
  }
  return errors;
}

// Statut affiché : celui du serveur, avancé par les étapes encore en file.
export function shownStatus(order: DriverOrder, queue: QueuedStep[]): DriverOrder["status"] {
  const mine = queue.filter((q) => q.orderId === order.id);
  if (mine.some((q) => q.status === "DELIVERED")) return "DELIVERED";
  if (mine.some((q) => q.status === "PICKED_UP")) return "PICKED_UP";
  return order.status;
}

export const ISSUE_KINDS = [
  { value: "RESTAURANT_CLOSED", label: "Restaurant fermé ou commande pas prête" },
  { value: "CUSTOMER_UNREACHABLE", label: "Client injoignable" },
  { value: "ADDRESS_NOT_FOUND", label: "Adresse introuvable" },
  { value: "ACCIDENT", label: "Accident ou panne" },
  { value: "PAYMENT", label: "Problème de paiement" },
  { value: "OTHER", label: "Autre" },
] as const;

export const REJECT_REASONS = ["Trop loin", "Déjà en course", "Panne ou plus de carburant", "Fin de service"];

export const mapsUrl = (lat: number | null, lng: number | null, address: string) =>
  lat !== null && lng !== null ? `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${address}, Lomé`)}`;

export const tel = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, "")}`;

export const timeOf = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString(dateLocale(currentLang()), { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" }) : null);

// Arrêts d'une course (JSON en base) ; liste vide pour une course sans arrêts notés.
export function rideStops(r: Pick<ZedRide, "stops">): string[] {
  if (!r.stops) return [];
  try {
    const v = JSON.parse(r.stops);
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}
