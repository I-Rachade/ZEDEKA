import { notServedNow } from "./menuHours";
import { tr } from "@/lib/i18n";
import type { CallApi, CallInfo, CallState } from "./voiceCall";

// Même domaine que le site : /api/* est envoyé à l'API par le Worker du site (worker.ts), ou par `next dev`.
export const API_URL = "";

// Zone : sert à placer les livreurs et à répartir les courses. deliveryFee : son prix fixe, appliqué quand les
// réglages facturent la livraison par zone (mode ZONE) ; au km, il est ignoré.
export type Zone = { id: string; name: string; latitude?: number | null; longitude?: number | null; deliveryFee?: number };

// group : rubrique du supplément dans la fiche du plat (« Boissons », « Accompagnement »…) ; vide : « Suppléments ».
export type Option = { id: string; name: string; price: number; group?: string | null; imageUrl?: string | null };

// Nombre de choix permis dans une rubrique de suppléments d'un plat ; max vide : sans limite.
export type ChoiceLimit = { group: string; min: number; max: number | null };
export const limitFor = (item: { choiceLimits?: ChoiceLimit[] }, group: string): ChoiceLimit | undefined => (item.choiceLimits ?? []).find((l) => l.group === group);

export type MenuItem = {
  id: string;
  category: string;
  name: string;
  description: string | null;
  price: number;
  imageUrl: string | null;
  imageUrls?: string[]; // photos en plus, dans la fiche du plat
  options?: OptionGroup[]; // choix sans prix : une réponse par groupe
  requiredGroups?: string[]; // rubriques de suppléments où le client doit en choisir un (ex. Accompagnement)
  choiceLimits?: ChoiceLimit[]; // nombre de choix par rubrique (ex. Accompagnements : au moins 2, au plus 6)
  unitName?: string | null; // plat à composer : pièce choisie en nombre (ex. « boule »), prix par pièce
  minUnits?: number; // nombre minimum de pièces par plat
  stock?: number | null; // vide : illimité ; 0 : épuisé
  onSiteOnly?: boolean; // sur place uniquement (vin, etc.) : visible et commandable seulement à table
  // Menu du jour (lib/menuHours.ts) : jours « 1,3,5 » et heures où le plat est servi ; « Plat du jour » en tête.
  serveDays?: string;
  serveFrom?: string | null;
  serveUntil?: string | null;
  dishOfDay?: boolean;
  variants: Option[];
  addons: Option[];
};

// optional : le client peut ne rien choisir ; multiple : plusieurs réponses, au plus max (absent : sans limite).
// off : réponses épuisées pour le moment, montrées grisées (values ne garde que les réponses disponibles).
export type OptionGroup = { name: string; values: string[]; optional?: boolean; multiple?: boolean; max?: number; off?: string[] };

// Plusieurs réponses à une même question : envoyées dans une seule chaîne, séparées par des virgules.
export const joinChoice = (values: string[]) => values.join(", ");
export const splitChoice = (raw: string | undefined | null) => [...new Set((raw ?? "").split(",").map((v) => v.trim()).filter(Boolean))];
// Réponse attendue mais absente (question obligatoire sans réponse).
export const choiceMissing = (g: OptionGroup, raw: string | undefined | null) => !g.optional && splitChoice(raw).length === 0;

// Épuisé, ou pas servi à cette heure ni ce jour (menu du jour) : le plat ne s'ajoute pas au panier.
export const soldOut = (item: Pick<MenuItem, "stock"> & Partial<Pick<MenuItem, "serveDays" | "serveFrom" | "serveUntil">>) => item.stock === 0 || notServedNow(item);
// Libellé du badge d'un plat qu'on ne peut pas commander.
export const offLabel = (item: Pick<MenuItem, "stock">) => (item.stock === 0 ? "Épuisé" : "Pas servi maintenant");

export type Restaurant = {
  slug: string;
  name: string;
  // Type de commerce : restaurant (par défaut) ou boutique, et bannières en haut de sa page.
  kind?: "RESTAURANT" | "SHOP";
  shopCategory?: string | null;
  // false : partenaire « sur place seulement » (commande depuis le QR d'une table ou la borne, pas en ligne).
  onlineOrders?: boolean;
  banners?: { id: string; kind: "IMAGE" | "VIDEO"; url: string; posterUrl: string | null; title: string; menuItemId: string | null }[];
  address: string;
  logoUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  zone: { id: string; name: string } | null;
  deliveryTimeMin: number;
  deliveryTimeMax: number;
  minOrderAmount: number;
  availability: { open: boolean; reason: string | null };
  // Photo de couverture (premier plat photographié) et note moyenne des clients.
  coverUrl?: string | null;
  rating?: { avg: number; count: number } | null;
  // Promotion propre au restaurant : bandeau sous son nom, prix barrés pour un pourcentage sans minimum.
  // perCustomer : utilisations par compte (0 : sans compte) ; maxUsesReached : code épuisé. Prix barrés seulement pour
  // qui peut avoir la remise.
  promo?: {
    code: string;
    title: string | null;
    label: string;
    kind: PromoKind;
    value: number;
    maxDiscount: number | null;
    minSubtotal: number;
    endsAt: string | null;
    perCustomer?: number;
    maxUsesReached?: boolean;
  } | null;
  // Horaires de la semaine (0 = dimanche, heure de Lomé). Vide : ouvert en permanence.
  openingHours?: { day: number; open: string; close: string }[];
  menuItems: MenuItem[];
  popularIds?: string[]; // plats les plus commandés (60 jours), du plus au moins commandé
};

export type ParcelCategory = { id: string; name: string; surcharge: number; perKgFee: number };

export type OrderLine = {
  name: string;
  variantName: string | null;
  addons: { name: string; price: number }[];
  unitPrice: number;
  quantity: number;
};

export function lineLabel(l: Pick<OrderLine, "name" | "variantName" | "addons">): string {
  const extras = [l.variantName, ...(l.addons ?? []).map((a) => `+ ${a.name}`)].filter(Boolean);
  return extras.length ? `${l.name} (${extras.join(", ")})` : l.name;
}

export type OrderStatus = "PENDING" | "CONFIRMED" | "PREPARING" | "READY" | "PICKED_UP" | "DELIVERED" | "CANCELLED";

export type OrderSummary = {
  code: string;
  type: "FOOD" | "PARCEL";
  // Facturée à l'entreprise du client : rien à payer à la livraison.
  billedToCompany?: boolean;
  // Colis à retrait programmé : heure du retrait, et livreur réservé (il a accepté la course à l'avance).
  pickupAt?: string | null;
  driverReserved?: boolean;
  fulfillment: "DELIVERY" | "PICKUP";
  // Commande sur place (QR code d'une table) : numéro de la table.
  tableNumber?: number | null;
  // Commande passée à la borne du restaurant : numéro d'appel du jour.
  kioskNumber?: number | null;
  status: OrderStatus;
  subtotal: number;
  discount: number;
  deliveryFee: number;
  extraFee: number;
  total: number;
  paymentMethod: "CASH" | "MOBILE_MONEY";
  paymentStatus?: "PAID" | "UNPAID";
  createdAt: string;
  confirmedAt?: string | null;
  preparingAt?: string | null;
  prepMinutes?: number | null;
  readyAt?: string | null;
  pickedUpAt?: string | null;
  deliveredAt?: string | null;
  // Remise déclarée par le livreur : en attente de la confirmation du client.
  handedOverAt?: string | null;
  cancelledAt?: string | null;
  driver?: { firstName: string; vehicle: "MOTO" | "VELO" | "VOITURE" } | null;
  restaurant: { name: string; kind?: string; deliveryTimeMin?: number; deliveryTimeMax?: number } | null;
  zone: { name: string };
  items: OrderLine[];
  refundDue?: number;
  // Colis : demande de position au destinataire (null si l'expéditeur a écrit l'adresse).
  locationStatus?: LocationStatus | null;
  // Colis : en attente de la position du destinataire, le prix de livraison n'est pas encore fixé.
  awaitingPosition?: boolean;
  promoCode?: string | null;
  distanceKm?: number | null;
  payer?: "SENDER" | "RECIPIENT" | null;
  category?: string | null;
  // Vente d'une boutique en ligne : la boutique et ses articles (le reste suit le circuit des colis).
  storeSale?: boolean;
  edits?: { reason: string; changes: { name: string; from: number; to: number; replacement?: string }[]; oldTotal: number; newTotal: number; refund: number; createdAt: string }[];
};

type Contact = {
  // Case « conditions et confidentialité acceptées » cochée : l'API refuse sans elle.
  acceptTerms: true;
  zoneId: string;
  customerName: string;
  customerPhone: string;
  note?: string;
  paymentMethod: "CASH" | "MOBILE_MONEY";
  latitude?: number;
  longitude?: number;
};

// Repas : la zone se déduit du point de livraison ; l'adresse n'est plus qu'un repère facultatif.
export type NewOrder = Omit<Contact, "zoneId"> & {
  restaurantSlug: string;
  fulfillment: "DELIVERY" | "PICKUP";
  address: string;
  // Repas pour quelqu'un d'autre : clé de la demande de position (réponse déjà reçue).
  locationRequestKey?: string;
  items: { menuItemId: string; quantity: number; variantId?: string; addonIds?: string[]; choices?: string[] }[];
  promoCode?: string;
  // Livraison offerte gagnée par le parrainage (client connecté, sans code promo).
  useFreeDelivery?: boolean;
  // Facturer à l'entreprise du client connecté (bureau, école) : rien à encaisser à la livraison.
  companyId?: string;
  // Clé anti-doublon tirée pour cet envoi : un second envoi (réponse perdue, double appui) renvoie la même commande.
  clientKey?: string;
  // Venue de l'affiche QR ou du lien du commerce (kit « Commandez chez nous »).
  via?: "QR" | "LIEN";
};

// Codes promo : offres de l'accueil, aperçu de la remise à la caisse (la commande la recalcule côté serveur).
export type PromoKind = "PERCENT" | "AMOUNT" | "FREE_DELIVERY";
export type HomePromo = {
  code: string;
  title: string | null;
  label: string;
  kind: PromoKind;
  value: number;
  maxDiscount: number | null;
  minSubtotal: number;
  endsAt: string | null;
  restaurant: { slug: string; name: string } | null;
};
export type PromoCheck = { code: string; discount: number; label: string; payer: "ZEDEKA" | "RESTAURANT" };
export const fetchPromos = () => apiGet<HomePromo[]>("/api/promos");
// fulfillment, paymentMethod : même règle qu'à la commande (un code payé par Zedeka est refusé en retrait payé en
// espèces). Sans eux, le serveur suppose une livraison.
export const checkPromo = (body: { code: string; restaurantSlug: string; subtotal: number; deliveryFee: number; customerPhone?: string; fulfillment?: "DELIVERY" | "PICKUP"; paymentMethod?: "CASH" | "MOBILE_MONEY"; onSite?: boolean }) =>
  apiPost<PromoCheck>("/api/promos/check", body);
// Code activé sur l'accueil (« Activer ») : repris tout seul à la caisse.
export const ACTIVE_PROMO_KEY = "zedeka.promo";

// Commande sur place, depuis le QR code d'une table : ni adresse ni numéro de téléphone obligatoire.
export type NewTableOrder = Omit<NewOrder, "customerPhone" | "fulfillment" | "address"> & { tableToken: string; customerPhone?: string };
// Service d'une zone de tables (ex. Glaçons), proposé aux clients de ses tables.
export type ZoneServiceInfo = { id: string; name: string; hint: string | null; icon: string | null };
export type BellSize = "SMALL" | "MEDIUM" | "LARGE";
// zone : ex. « Rooftop » ; focus : ce que la zone met en avant (la carte ou le service) ; waiter : prénom du serveur ;
// availability : ouverture de la table (sa zone, sinon le restaurant).
export type TableInfo = {
  number: number;
  zone?: string;
  restaurant: { slug: string; name: string };
  calls?: boolean;
  focus?: "MENU" | "SERVICE";
  bellSize?: BellSize;
  waiter?: string | null; // plus envoyé depuis le 2 janv. 2027 : le client ne voit aucun nom
  hasWaiter?: boolean;
  services?: ZoneServiceInfo[];
  availability?: { open: boolean; reason: string | null };
};
// Sonnerie de table : appel en cours vu par le client (prénom du serveur une fois « J'arrive » touché).
export type TableCallKind = "WAITER" | "BILL" | "OTHER" | "SERVICE";
export type TableCall = { id: string; kind: TableCallKind; payment: "CASH" | "MOBILE_MONEY" | null; note: string | null; serviceName?: string | null; status: "OPEN" | "ACK"; rungAt: string; ackAt: string | null; ackBy: string | null; etaAt?: string | null; reminded?: boolean; escalated?: boolean; canRingAgainAt: string };
// Commande à table : le téléphone du client garde la clé, pour noter son repas une fois servi.
export const createTableOrder = (order: NewTableOrder) => created<CreatedOrder & { tableNumber?: number }>("/api/orders", order);
// Borne de commande du restaurant : prénom facultatif, payé au comptoir, numéro d'appel en retour.
export type KioskMode = "SUR_PLACE" | "A_EMPORTER";
export type NewKioskOrder = Omit<NewOrder, "customerPhone" | "fulfillment" | "address" | "paymentMethod"> & { kioskToken: string; kioskMode: KioskMode; paymentMethod: "CASH"; kioskDeviceId?: string };
export type KioskInfo = { restaurant: { slug: string; name: string }; payFirst?: boolean };
// Écran client : numéros d'appel du jour dans chaque colonne (seulement des numéros).
export type KioskScreen = { restaurant: { name: string }; toPay: number[]; preparing: number[]; ready: number[] };
export async function kioskScreen(token: string): Promise<KioskScreen> {
  const res = await fetch(`${API_URL}/api/borne/${encodeURIComponent(token)}/ecran`, { cache: "no-store" });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}
export const createKioskOrder = (order: NewKioskOrder) =>
  apiPost<CreatedOrder & { kioskNumber?: number; kioskDeviceName?: string | null; payBeforeKitchen?: boolean; discount?: number; subtotal?: number }>("/api/orders", order);
// Tablette d'une borne : numéro et nom reçus au premier lancement (plusieurs bornes sur le même lien).
export type KioskDevice = { id: string; number: number; name: string };
export const registerKioskDevice = (token: string, name: string) => apiPost<KioskDevice>(`/api/borne/${encodeURIComponent(token)}/bornes`, { name });
// Signe de vie : la borne à jour (nom changé dans l'espace restaurant), null si le restaurant l'a retirée.
export async function pingKioskDevice(token: string, id: string): Promise<KioskDevice | null> {
  const res = await fetch(`${API_URL}/api/borne/${encodeURIComponent(token)}/bornes/${encodeURIComponent(id)}/ping`, { method: "POST" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API ${res.status}`);
  return res.json() as Promise<KioskDevice>;
}

export type NewParcel = Omit<Contact, "zoneId"> & {
  pickupAddress: string;
  pickupLatitude?: number;
  pickupLongitude?: number;
  address: string;
  askRecipientLocation?: boolean;
  // Demande de position faite depuis le formulaire : clé de suivi de la réponse.
  locationRequestKey?: string;
  // Qui paie la livraison : l'expéditeur, ou le destinataire en espèces à la réception.
  payer?: "SENDER" | "RECIPIENT";
  // Retrait programmé (ISO, heure de Lomé = UTC) ; absent : dès que possible.
  pickupAt?: string;
  recipientName: string;
  recipientPhone: string;
  parcelCategoryId: string;
  weightKg: number;
  parcelSize?: "SMALL" | "MEDIUM" | "LARGE";
  // Envoi différé (hors ligne) : clé anti-doublon tirée par le téléphone.
  clientKey?: string;
};

export type LocationStatus = "PENDING" | "SHARED" | "DECLINED" | "EXPIRED";
// Lien à envoyer au destinataire d'un colis pour qu'il partage sa position.
export type LocationLink = { url: string; text?: string; expiresAt: string };
// Demande faite depuis le formulaire, avant la commande : la clé sert à suivre la réponse.
export type LocationRequest = LocationLink & { pollKey: string };
export type LocationAnswer = { status: "PENDING" | "OPENED" | "SHARED" | "DECLINED"; latitude?: number; longitude?: number; accuracy?: number | null; landmark?: string | null };
// Tarif des colis (réglages) : même calcul que l'API.
// mode : KM (tarif au km, par défaut) ou ZONE (prix fixe de la zone de livraison).
// Grille par tranches (mode GRID) : 1re tranche jusqu'à tier1Km inclus, 2e jusqu'à tier2Km inclus, 3e au-delà.
// surcharge : supplément de nuit ou de week-end en cours, calculé par l'API au moment de la lecture (0 : aucun).
export type PriceGrid = { gridTier1Km: number; gridTier1Fee: number; gridTier2Km: number; gridTier2Fee: number; gridTier3Fee: number; surcharge?: number };
export type ParcelPricing = { mode?: "GRID" | "KM"; minFee: number; perKmFee: number; maxFee: number | null; grid?: PriceGrid };
export const GRID_DEFAULT: PriceGrid = { gridTier1Km: 5, gridTier1Fee: 500, gridTier2Km: 10, gridTier2Fee: 1000, gridTier3Fee: 1500 };

export type CreatedOrder = { code: string; total: number; receiptKey?: string | null; whatsappUrl: string; locationLink?: LocationLink | null; awaitingPosition?: boolean; priceToConfirm?: boolean };

export const LAST_FRESH_KEY = "zedeka.lastFresh";

// Lectures en cours : deux écrans (ou deux composants) qui demandent la même adresse au même moment partagent
// une seule requête au lieu d'en envoyer deux.
const inFlight = new Map<string, Promise<unknown>>();

// Renvoie null si la ressource n'existe pas (404).
export function apiGet<T>(path: string): Promise<T | null> {
  const pending = inFlight.get(path);
  if (pending) return pending as Promise<T | null>;
  const p = fetchGet<T>(path).finally(() => inFlight.delete(path));
  inFlight.set(path, p);
  return p;
}

async function fetchGet<T>(path: string): Promise<T | null> {
  const res = await fetch(`${API_URL}${path}`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`API ${res.status} sur ${path}`);
  // Réponse fraîche (pas la copie du service worker) : heure gardée pour le bandeau « Hors ligne, données de… ».
  if (typeof window !== "undefined" && !res.headers.has("x-zedeka-saved-at")) {
    try {
      localStorage.setItem(LAST_FRESH_KEY, String(Date.now()));
    } catch {
      // Pas de stockage : le bandeau dira seulement « hors ligne ».
    }
  }
  return res.json() as Promise<T>;
}

// Jeton du client connecté dans l'application, pour rattacher la commande à son compte.
function customerAuth(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const token = (JSON.parse(window.localStorage.getItem("zedeka.customer") ?? "null") as { token?: string } | null)?.token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

export async function apiPost<T>(path: string, payload: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...customerAuth(), ...headers },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({}));
  // Le corps de la réponse reste joint à l'erreur (ex. nouveaux prix d'un panier refusé).
  if (!res.ok) throw Object.assign(new Error(body.error ?? tr("L'envoi n'a pas abouti.")), { body });
  return body as T;
}

// Clôture de la livraison par le client : état, code à donner au livreur, confirmation et notes.
export type Receipt = {
  state: "CONFIRM" | "DISPUTED" | "RATE" | null;
  allowed: boolean;
  guest?: boolean;
  handedOverAt: string | null;
  deliveryCode: string | null;
  driverFirstName: string | null;
  hasDriver?: boolean;
  restaurantName: string | null;
  driverRating: number | null;
  restaurantRating: number | null;
};
export type ReceiptAnswer = { received: true; driverRating?: number; restaurantRating?: number; comment?: string } | { received: false; note: string };

// Commande sans compte : clé de suivi remise par l'API à la commande, gardée seulement sur cet appareil.
// Elle permet de voir le code de livraison et de confirmer la réception (le livreur connaît le code de la commande).
// Effacée à la déconnexion avec les autres données de l'appareil (lib/customer.ts).
const RECEIPT_KEYS = "zedeka.receiptKeys";

function receiptKeys(): Record<string, string> {
  try {
    return (JSON.parse(window.localStorage.getItem(RECEIPT_KEYS) ?? "null") as Record<string, string> | null) ?? {};
  } catch {
    return {};
  }
}

function rememberReceiptKey(code: string, key: string | null | undefined) {
  if (!key || typeof window === "undefined") return;
  const kept = Object.entries(receiptKeys()).filter(([c]) => c !== code).slice(-29);
  try {
    window.localStorage.setItem(RECEIPT_KEYS, JSON.stringify(Object.fromEntries([...kept, [code, key]])));
  } catch {
    // stockage indisponible : la livraison se clôturera d'elle-même
  }
}

function receiptKeyHeader(code: string): Record<string, string> {
  if (typeof window === "undefined") return {};
  const key = receiptKeys()[code];
  return key ? { "X-Receipt-Key": key } : {};
}

// Lien de suivi envoyé sur WhatsApp : clé du reçu dans le fragment « #k=… » (jamais envoyé au serveur). Gardée
// comme celle d'une commande passée dans l'appli, puis effacée de l'adresse (audit du 15 décembre 2026).
export function keepReceiptKeyFromLink(code: string): boolean {
  if (typeof window === "undefined") return false;
  const m = /(?:^#|&)k=([A-Za-z0-9_-]{16,128})(?:&|$)/.exec(window.location.hash);
  if (!m) return false;
  rememberReceiptKey(code, m[1]);
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  return true;
}

// Ce téléphone a-t-il passé la commande (compte connecté ou clé de suivi gardée) ? Sinon, pas de bouton d'annulation.
export function placedHere(code: string): boolean {
  return Object.keys(customerAuth()).length > 0 || Object.keys(receiptKeyHeader(code)).length > 0;
}

// Annulation gratuite par le client, pendant le délai des Réglages et avant la préparation.
export async function cancelOrder(code: string): Promise<void> {
  const res = await fetch(`${API_URL}/api/orders/${encodeURIComponent(code)}/cancel`, { method: "POST", headers: { ...customerAuth(), ...receiptKeyHeader(code) } });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? tr("L'annulation n'a pas abouti."));
}

// Paiement mobile money (Mixx by Yas, Flooz) sur le compte marchand de Zedeka : état et demande sur le téléphone.
export type MobileNetwork = "MIXX" | "FLOOZ";
export type OrderPayment = {
  enabled: boolean;
  test: boolean;
  paymentMethod: "CASH" | "MOBILE_MONEY";
  paid: boolean;
  total: number;
  suggestedPhone: string;
  suggestedNetwork: MobileNetwork | null;
  last: { status: "PENDING" | "APPROVED" | "DECLINED" | "EXPIRED"; network: MobileNetwork; phone: string; amount: number; at: string; failure: string | null } | null;
};

export async function readPayment(code: string): Promise<OrderPayment | null> {
  const res = await fetch(`${API_URL}/api/orders/${encodeURIComponent(code)}/payment`, { cache: "no-store", headers: { ...customerAuth(), ...receiptKeyHeader(code) } });
  return res.ok ? (res.json() as Promise<OrderPayment>) : null;
}

export async function payOrder(code: string, phone: string, network: MobileNetwork): Promise<void> {
  await apiPost(`/api/orders/${encodeURIComponent(code)}/pay`, { phone, network }, receiptKeyHeader(code));
}

export async function readReceipt(code: string): Promise<Receipt | null> {
  const res = await fetch(`${API_URL}/api/orders/${encodeURIComponent(code)}/receipt`, { cache: "no-store", headers: { ...customerAuth(), ...receiptKeyHeader(code) } });
  return res.ok ? (res.json() as Promise<Receipt>) : null;
}
// Détail de la livraison (adresses, destinataire, colis) : seulement pour qui a passé la commande.
export type OrderDetails = {
  sender: { name: string; phone: string };
  pickupAddress: string | null;
  from?: { name: string; address: string } | null;
  address: string | null;
  note: string | null;
  distanceKm: number | null;
  recipient: { name: string; phone: string | null } | null;
  locationSource: "SENDER" | "RECIPIENT" | null;
  payer: "SENDER" | "RECIPIENT" | null;
  category: string | null;
  weightKg: number | null;
  parcelSize: "SMALL" | "MEDIUM" | "LARGE" | null;
  driverPlate: string | null;
  map?: { from: GeoPoint | null; to: GeoPoint | null; driver: (GeoPoint & { at: string }) | null };
  // photoUrl : photo de profil du livreur (lien signé, pendant la livraison seulement).
  driver?: { firstName: string; vehicle: "MOTO" | "VELO" | "VOITURE"; plate: string | null; photoUrl?: string | null; rating: number | null; deliveries: number } | null;
};
export type GeoPoint = { latitude: number; longitude: number };
export async function readDetails(code: string): Promise<OrderDetails | null> {
  const res = await fetch(`${API_URL}/api/orders/${encodeURIComponent(code)}/details`, { cache: "no-store", headers: { ...customerAuth(), ...receiptKeyHeader(code) } });
  return res.ok ? (res.json() as Promise<OrderDetails>) : null;
}
// Lien de suivi partagé (personne sans compte ni clé) : seulement la carte du trajet et le prénom du livreur.
export async function readLive(code: string): Promise<Pick<OrderDetails, "map" | "driver"> | null> {
  const res = await fetch(`${API_URL}/api/orders/${encodeURIComponent(code)}/live`, { cache: "no-store" });
  return res.ok ? (res.json() as Promise<Pick<OrderDetails, "map" | "driver">>) : null;
}
// Messagerie avec le livreur (page de suivi) : même accès que la clôture, compte ou appareil qui a commandé.
export type ChatMessage = { id: string; from: "CUSTOMER" | "DRIVER"; mine: boolean; body: string; at: string; read: boolean };
export type ChatThreadData = { open: boolean; messages: ChatMessage[]; unread: number; quickReplies: string[] };
// driverWhatsapp (format wa.me) et driverPhone (+228…) : numéro du livreur, donné seulement à qui a commandé et pendant la course.
export type CustomerChat = ChatThreadData & { driverFirstName: string | null; driverWhatsapp?: string | null; driverPhone?: string | null };
export async function readChat(code: string, peek = false): Promise<CustomerChat | null> {
  const res = await fetch(`${API_URL}/api/chat/${encodeURIComponent(code)}${peek ? "?peek=1" : ""}`, { cache: "no-store", headers: { ...customerAuth(), ...receiptKeyHeader(code) } });
  return res.ok ? (res.json() as Promise<CustomerChat>) : null;
}
// Appel dans l'appli avec le livreur (par Internet, sans numéro) : mêmes droits que la conversation.
export function customerCallApi(code: string): CallApi {
  const base = `/api/chat/${encodeURIComponent(code)}/call`;
  return {
    read: async () => {
      const res = await fetch(`${API_URL}${base}`, { cache: "no-store", headers: { ...customerAuth(), ...receiptKeyHeader(code) } });
      return res.ok ? (res.json() as Promise<CallState>) : null;
    },
    ice: async () => {
      const res = await fetch(`${API_URL}${base}/ice`, { cache: "no-store", headers: { ...customerAuth(), ...receiptKeyHeader(code) } });
      if (!res.ok) throw new Error(tr("L'appel n'a pas abouti."));
      return res.json() as Promise<{ iceServers: RTCIceServer[]; relayOnly?: boolean }>;
    },
    start: (offer) => apiPost<CallInfo>(base, { offer }, receiptKeyHeader(code)),
    answer: (id, answer) => apiPost<CallInfo>(`${base}/${encodeURIComponent(id)}/answer`, { answer }, receiptKeyHeader(code)),
    end: (id, reason = "HANGUP") => apiPost<CallInfo>(`${base}/${encodeURIComponent(id)}/end`, { reason }, receiptKeyHeader(code)),
  };
}
export const sendChat = (code: string, body: string) => apiPost<ChatMessage>(`/api/chat/${encodeURIComponent(code)}`, { body }, receiptKeyHeader(code));

export const answerReceipt = (code: string, answer: ReceiptAnswer) => apiPost<{ ok: true }>(`/api/orders/${encodeURIComponent(code)}/receipt`, answer, receiptKeyHeader(code));

// La clé de suivi d'une commande sans compte est gardée dès la réponse, quel que soit l'écran qui suit.
async function created<T extends CreatedOrder = CreatedOrder>(path: string, payload: unknown): Promise<T> {
  const order = await apiPost<T>(path, payload);
  rememberReceiptKey(order.code, order.receiptKey);
  return order;
}
export const createOrder = (order: NewOrder) => created("/api/orders", order);
export const createParcel = (parcel: NewParcel) => created("/api/parcels", parcel);
// Nouveau lien de position depuis le suivi : compte de l'expéditeur, ou son numéro.
// Le serveur demande le compte ou la clé du reçu de ce téléphone (le numéro seul ne suffit plus).
export const requestLocationLink = (code: string, phone?: string) => apiPost<LocationLink>(`/api/parcels/${encodeURIComponent(code)}/location-link`, { phone }, receiptKeyHeader(code));
export const createLocationRequest = (senderName: string, recipientName?: string, kind: "FOOD" | "PARCEL" = "PARCEL") =>
  apiPost<LocationRequest>("/api/location-requests", { senderName, recipientName, kind });
export const readLocationAnswer = (pollKey: string) => apiGet<LocationAnswer>(`/api/location-requests/${encodeURIComponent(pollKey)}`);
export const locateZone = (p: { latitude: number; longitude: number }) => apiGet<{ zoneId: string | null }>(`/api/zones/locate?latitude=${p.latitude}&longitude=${p.longitude}`);

// Même règle que l'API : grille par tranches (sans distance, la 1re tranche), ou au km.
export function gridFee(g: PriceGrid, distance: number | null): number {
  const km = distance === null ? null : Math.round(distance * 10) / 10; // arrondi au dixième, comme l'API
  const base = km === null || km <= g.gridTier1Km ? g.gridTier1Fee : km <= g.gridTier2Km ? g.gridTier2Fee : g.gridTier3Fee;
  return base + (g.surcharge ?? 0);
}

export function parcelFee(t: ParcelPricing, km: number | null): number {
  if (t.mode === "GRID") return gridFee(t.grid ?? GRID_DEFAULT, km);
  if (km === null || !t.perKmFee) return t.minFee;
  return Math.min(Math.max(Math.ceil((km * t.perKmFee) / 50) * 50, t.minFee), t.maxFee ?? Infinity);
}

// Même règle que l'API : selon la distance seulement (grille par tranches ou au km), sans facteur de zone.
export function deliveryPrice(t: ParcelPricing, km: number | null): number {
  return parcelFee(t, km);
}

// Frais exacts d'un restaurant jusqu'à la position du client, calculés par l'API comme à la commande (par la route).
// tooFar : au-delà de la distance maximale de livraison des Réglages (maxKm), la commande livrée est refusée.
export type DeliveryQuote = { distanceKm: number | null; deliveryFee: number; tooFar?: boolean; maxKm?: number | null };
export const deliveryQuote = (slug: string, p: { latitude: number; longitude: number }) =>
  apiGet<DeliveryQuote>(`/api/restaurants/${encodeURIComponent(slug)}/delivery-fee?latitude=${p.latitude.toFixed(5)}&longitude=${p.longitude.toFixed(5)}`);

// Recherche de lieu pour la carte : nom (quartier, rue, marché…) ou lien Google Maps collé.
export type PlaceResult = { latitude: number; longitude: number; name: string; detail: string };
export async function searchPlaces(q: string): Promise<PlaceResult[]> {
  const res = await fetch(`${API_URL}/api/places?q=${encodeURIComponent(q)}`, { cache: "no-store" });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error((body as { error?: string } | null)?.error ?? "Recherche indisponible"); // i18n-ignore : message de l'API, traduit à l'affichage
  return body as PlaceResult[];
}

// Lien Google Maps (même court) ou coordonnées collés : position du point.
export const resolveMapsLink = (url: string) => apiPost<{ latitude: number; longitude: number }>("/api/maps-link", { url });
// L'expéditeur place lui-même le point de livraison depuis le suivi : le prix est alors fixé.
export const setDeliveryPoint = (code: string, point: { latitude: number; longitude: number }, phone?: string) =>
  apiPost<{ deliveryFee: number; total: number; distanceKm: number | null }>(`/api/parcels/${encodeURIComponent(code)}/delivery-point`, { ...point, phone }, receiptKeyHeader(code));

export function fcfa(amount: number): string {
  return `${amount.toLocaleString("fr-FR")} FCFA`;
}
