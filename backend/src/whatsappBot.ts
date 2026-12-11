// Robot WhatsApp de Zedeka (Bird) : il accueille le client, demande repas, colis ou course, recueille les positions
// et donne le prix de la grille. Colis et courses : il ne crée pas la course, il prévient l'équipe (Jacqueline), qui
// vérifie et crée la commande au back-office (décision de Rachade, 11 déc. 2026 : « Robot prépare, Jacqueline
// confirme »). Repas : le client choisit restaurant et plats dans la conversation et le robot crée la commande
// (demande de Rachade, 11 déc. 2026, 15 h 16 ; voir src/whatsappFood.ts).
// Il se tait dès qu'un humain répond depuis l'appli WhatsApp Business (pause), la nuit (message d'absence) et
// pour tout ce qu'il ne comprend pas (note vocale, photo, plainte) : il passe alors la main à l'équipe.
//
// Ce fichier ne fait que la logique (sans base ni réseau) : src/routes/birdWebhook.ts lit et écrit la session,
// envoie les réponses par Bird et l'alerte à l'équipe.

import { FOOD_STEPS, foodStart, foodStep, foodSummary, type FoodCatalog, type FoodInbound, type FoodState, type FoodStep } from "./whatsappFood.js";

export type BotKind = "FOOD" | "PARCEL" | "RIDE";
export type BotStep = "START" | "KIND" | "FOOD_DETAILS" | "PICKUP" | "DROP" | "PARCEL_DETAILS" | "DONE" | FoodStep;
export type LatLng = { latitude: number; longitude: number };

export type BotSession = {
  step: BotStep;
  kind: BotKind | null;
  keyword: string | null;
  pickup: LatLng | null;
  drop: LatLng | null;
  details: string | null;
  misses: number; // positions non comprises d'affilée
  pausedUntil: Date | null;
  absenceSentAt: Date | null;
  updatedAt: Date | null;
  food: FoodState | null; // commande de repas en cours (restaurant, panier…)
};

export const NEW_SESSION: BotSession = {
  step: "START",
  kind: null,
  keyword: null,
  pickup: null,
  drop: null,
  details: null,
  misses: 0,
  pausedUntil: null,
  absenceSentAt: null,
  updatedAt: null,
  food: null,
};

// Message reçu, ramené à ce qui compte pour le robot.
export type Inbound =
  | { type: "text"; text: string; point: LatLng | null } // point : lien Google Maps ou coordonnées dans le texte
  | { type: "location"; point: LatLng }
  | { type: "choice"; slug: string; text: string } // bouton touché
  | { type: "other"; what: string }; // note vocale, photo, document…

// Réponse : texte seul, avec boutons (et photo au-dessus), ou avec une liste à dérouler (10 lignes au plus).
export type ListRow = { slug: string; text: string; description?: string };
export type Reply =
  | { text: string }
  | { text: string; buttons: { slug: string; text: string }[]; image?: string }
  | { text: string; list: { button: string; sections: { title: string; rows: ListRow[] }[] } };

// Ce que la route doit faire ensuite.
export type Handoff = { reason: string; summary: string };
export type BotResult = {
  session: BotSession;
  replies: Reply[];
  handoff: Handoff | null; // alerte à l'équipe (commande à confirmer, ou question pour un humain)
};

// Réglages : durée de la pause après un message humain, heures de nuit (heure de Lomé = UTC).
export const HUMAN_PAUSE_MS = 2 * 3_600_000;
export const SESSION_IDLE_MS = 6 * 3_600_000;
export const NIGHT_START_HOUR = 0;
export const NIGHT_END_HOUR = 6;
const MAX_MISSES = 2;
const MAX_FOOD_MISSES = 3;

// Mots clés de suivi validés par Rachade (28 nov. 2026, 9 déc. 2026). Le mot clé dit d'où vient le client.
const KEYWORDS: Record<string, BotKind | "RESTO" | "LIVREUR"> = {
  COLIS: "PARCEL",
  COURSE: "RIDE",
  REPAS: "FOOD",
  // REPAS validé par Rachade (11 déc. 2026, 15 h 18) ; « menu » et « commander » lancent aussi la commande.
  MENU: "FOOD",
  COMMANDER: "FOOD",
  "REPAS AFFICHE": "FOOD",
  "REPAS INSTA": "FOOD",
  RESTO: "RESTO",
  LIVREUR: "LIVREUR",
};

// Demandes d'un humain : on passe la main tout de suite.
const HUMAN_WORDS = /\b(humain|conseill[eè]re?|agent|appel(?:le|ez)[- ]moi|jacqueline|plainte|probl[eè]me|arnaque)\b/i;
// Recommencer la conversation.
const RESTART_WORDS = /^(recommencer|stop robot|0)$/i;

// ---------------------------------------------------------------------------------------------------------------
// Textes. Accueil, prix, position, colis, course, repas, resto et absence reprennent les textes validés par Rachade
// le 28 nov. 2026 (whatsapp-commande/etape-1-textes-whatsapp.md). Les autres sont des brouillons à faire valider
// avant d'allumer le robot (BIRD_BOT=on).
// ---------------------------------------------------------------------------------------------------------------
export const TEXTS = {
  welcome:
    "Bonjour et bienvenue chez Zedeka ! On livre repas, colis et courses en moto électrique à Lomé, dès 500 F. Pour commander ici sur WhatsApp : dis-nous si c'est un repas, un colis ou une course.",
  kindButtons: [
    { slug: "kind:FOOD", text: "Un repas" },
    { slug: "kind:PARCEL", text: "Un colis" },
    { slug: "kind:RIDE", text: "Une course" },
  ],
  askKindAgain: "Réponds avec un des boutons : repas, colis ou course.",
  foodDetails: "Pour un repas, dis-nous le restaurant et le plat. Ton livreur paie le plat au restaurant et tu le lui rembourses à la livraison, avec le prix de la livraison.",
  howToSendPosition: "Appuie sur le trombone 📎, puis « Position », puis « Envoyer ma position actuelle ». Un lien Google Maps marche aussi.",
  askDropFood: "Où faut-il livrer ? Envoie ta position.",
  askPickupParcel: "Pour ton colis, envoie d'abord le lieu de départ (position ou lien Google Maps).",
  askDropParcel: "Merci ! Maintenant, envoie la position de la personne qui reçoit (ou son lien Google Maps).",
  askParcelDetails: "Dernière étape : envoie le nom et le numéro de la personne qui reçoit, et une note pour le livreur (fragile, appeler avant…).",
  askPickupRide: "Pour ta course Zed, envoie ton point de départ (position ou lien Google Maps).",
  askDropRide: "Merci ! Maintenant, envoie ton point d'arrivée.",
  positionNotUnderstood: "Je n'ai pas trouvé de position dans ton message.",
  grid: "Nos prix, pour repas, colis et courses : 500 F jusqu'à 5 km, 1 000 F de 5 à 10 km, 1 500 F au-delà. Jamais plus de 1 500 F.",
  payment: "Tu paies à la livraison, en espèces, directement au livreur.",
  confirmLater: "Notre équipe vérifie ta demande et te confirme dans quelques minutes, avec le lien pour suivre ton livreur.",
  resto:
    "Pour demander une livraison, renvoyez-nous ce message rempli :\nRESTO\nNom du client :\nNuméro du client :\nPosition du client (position WhatsApp ou lien Google Maps) :\nNote pour le livreur :\nCommande prête à quelle heure :\nLa course est payée par votre client à la livraison. On envoie le lien de suivi à votre client.",
  livreur: "Pour devenir livreur Zedeka, inscris-toi ici : zedeka.poinderecharge.com/livreur/candidature. Notre équipe te rappelle pour la suite.",
  toHuman: "Merci ! Je passe ton message à notre équipe, elle te répond ici très vite.",
  absence: "Merci pour ton message ! On n'est pas disponibles pour le moment, on te répond dès notre retour. Tu peux aussi commander dans l'appli : zedeka.poinderecharge.com",
};

const KIND_LABEL: Record<BotKind, string> = { FOOD: "Repas", PARCEL: "Colis", RIDE: "Course Zed" };

export const formatF = (n: number) => `${n.toLocaleString("fr-FR").replace(/ | /g, " ")} F`;
export const mapsUrl = (p: LatLng) => `https://maps.google.com/?q=${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`;

export function isNight(now: Date): boolean {
  const h = now.getUTCHours();
  return h >= NIGHT_START_HOUR && h < NIGHT_END_HOUR;
}

// Le texte est-il un mot clé de suivi ? (casse, espaces et accents ignorés)
export function keywordOf(text: string): string | null {
  const t = text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toUpperCase();
  return t in KEYWORDS ? t : null;
}

function kindFromText(text: string): BotKind | null {
  const t = text.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
  if (/^(1|repas|un repas|manger|plat|nourriture)\b/.test(t)) return "FOOD";
  if (/^(2|colis|un colis|paquet|envoi)\b/.test(t)) return "PARCEL";
  if (/^(3|course|une course|zed|moto|taxi)\b/.test(t)) return "RIDE";
  return null;
}

function pointOf(m: Inbound): LatLng | null {
  if (m.type === "location") return m.point;
  if (m.type === "text") return m.point;
  return null;
}

// Prix calculé par la route : gridFee de la grille des réglages, sur la distance donnée.
export type Quote = { km: number; fee: number };

// Commande de repas dans la conversation : la carte des restaurants et le numéro du client.
export type FoodOptions = { catalog: FoodCatalog; phone: string };

// Étape suivante de la conversation. `quote` calcule la distance et le prix entre deux points ; `foodOpts` permet
// de commander un repas dans la conversation (sans lui, l'équipe prend la commande de repas).
export async function step(
  prev: BotSession,
  msg: Inbound,
  now: Date,
  quote: (a: LatLng, b: LatLng) => Promise<Quote>,
  foodOpts?: FoodOptions,
): Promise<BotResult> {
  // Un humain a la main : le robot ne dit rien.
  if (prev.pausedUntil && prev.pausedUntil > now) return { session: prev, replies: [], handoff: null };

  // Conversation trop ancienne ou terminée : on repart de zéro (le mot clé éventuel est relu plus bas).
  const stale = !prev.updatedAt || now.getTime() - prev.updatedAt.getTime() > SESSION_IDLE_MS;
  let s: BotSession = stale || prev.step === "DONE" ? { ...NEW_SESSION, absenceSentAt: prev.absenceSentAt } : { ...prev };
  s.updatedAt = now;
  s.pausedUntil = null;

  // Nuit : message d'absence, une fois par nuit. Rien d'autre.
  if (isNight(now)) {
    const sentTonight = s.absenceSentAt && now.getTime() - s.absenceSentAt.getTime() < (NIGHT_END_HOUR - NIGHT_START_HOUR) * 3_600_000;
    if (sentTonight) return { session: s, replies: [], handoff: null };
    s.absenceSentAt = now;
    return { session: s, replies: [{ text: TEXTS.absence }], handoff: null };
  }

  const text = msg.type === "text" ? msg.text.trim() : msg.type === "choice" ? msg.text : "";

  // Note vocale, photo, document : un humain écoute ou regarde.
  if (msg.type === "other") return handOff(s, now, `Message ${msg.what} reçu`, [{ text: TEXTS.toHuman }]);

  // « annuler » au milieu d'une commande de repas : elle s'arrête ; ailleurs, on recommence.
  if (msg.type === "text" && (RESTART_WORDS.test(text) || /^annuler$/i.test(text))) {
    s = { ...NEW_SESSION, updatedAt: now, absenceSentAt: s.absenceSentAt };
    s.step = "KIND";
    return { session: s, replies: [{ text: TEXTS.welcome, buttons: TEXTS.kindButtons }], handoff: null };
  }

  if (msg.type === "text" && HUMAN_WORDS.test(text)) return handOff(s, now, "Le client demande un humain", [{ text: TEXTS.toHuman }]);

  // Mot clé de suivi : il démarre la conversation (même au milieu d'une autre).
  const kw = msg.type === "text" ? keywordOf(text) : null;
  if (kw) {
    s = { ...NEW_SESSION, updatedAt: now, absenceSentAt: s.absenceSentAt, keyword: kw };
    const target = KEYWORDS[kw];
    if (target === "RESTO") return handOff(s, now, "Restaurant (RESTO)", [{ text: TEXTS.resto }]);
    if (target === "LIVREUR") return handOff(s, now, "Candidat livreur (LIVREUR)", [{ text: TEXTS.livreur }]);
    return startKind(s, target, [{ text: TEXTS.welcome }], now, foodOpts);
  }

  if (isFoodStep(s.step)) {
    if (!foodOpts || !s.food) return startKind(s, "FOOD", [], now, foodOpts);
    return foodTurn(s, s.step, msg as FoodInbound, now, foodOpts);
  }

  switch (s.step) {
    case "START": {
      // Premier message sans mot clé : peut-être déjà « colis », « repas »…
      const k = msg.type === "choice" ? kindFromSlug(msg.slug) : kindFromText(text);
      if (k) return startKind(s, k, [{ text: TEXTS.welcome }], now, foodOpts);
      s.step = "KIND";
      return { session: s, replies: [{ text: TEXTS.welcome, buttons: TEXTS.kindButtons }], handoff: null };
    }
    case "KIND": {
      const k = msg.type === "choice" ? kindFromSlug(msg.slug) : kindFromText(text);
      if (k) return startKind(s, k, [], now, foodOpts);
      if (pointOf(msg)) {
        // Position envoyée avant de choisir : on la garde comme départ et on redemande le service.
        s.pickup = pointOf(msg);
      }
      return { session: s, replies: [{ text: TEXTS.askKindAgain, buttons: TEXTS.kindButtons }], handoff: null };
    }
    case "FOOD_DETAILS": {
      if (!text) return { session: s, replies: [{ text: TEXTS.foodDetails }], handoff: null };
      s.details = text;
      s.step = "DROP";
      return { session: s, replies: [{ text: `${TEXTS.askDropFood} ${TEXTS.howToSendPosition}` }], handoff: null };
    }
    case "PICKUP": {
      const p = pointOf(msg);
      if (!p) return missedPosition(s, now);
      s.pickup = p;
      s.misses = 0;
      s.step = "DROP";
      return { session: s, replies: [{ text: s.kind === "RIDE" ? TEXTS.askDropRide : TEXTS.askDropParcel }], handoff: null };
    }
    case "DROP": {
      const p = pointOf(msg);
      if (!p) return missedPosition(s, now);
      s.drop = p;
      s.misses = 0;
      if (s.kind === "PARCEL") {
        s.step = "PARCEL_DETAILS";
        return { session: s, replies: [{ text: TEXTS.askParcelDetails }], handoff: null };
      }
      return finish(s, now, quote);
    }
    case "PARCEL_DETAILS": {
      if (!text) return { session: s, replies: [{ text: TEXTS.askParcelDetails }], handoff: null };
      s.details = text;
      return finish(s, now, quote);
    }
    default:
      return { session: s, replies: [{ text: TEXTS.welcome, buttons: TEXTS.kindButtons }], handoff: null };
  }
}

function kindFromSlug(slug: string): BotKind | null {
  const k = slug.startsWith("kind:") ? slug.slice(5) : "";
  return k === "FOOD" || k === "PARCEL" || k === "RIDE" ? k : null;
}

async function startKind(s: BotSession, kind: BotKind, before: Reply[], now: Date, foodOpts?: FoodOptions): Promise<BotResult> {
  s.kind = kind;
  s.misses = 0;
  if (kind === "FOOD" && foodOpts) {
    // Liste des restaurants ; aucun restaurant allumé : l'ancien parcours (l'équipe prend la commande).
    const out = await foodStart(foodOpts.catalog, now, before).catch(() => null);
    if (out) {
      s.step = out.step as BotStep;
      s.food = out.food;
      return { session: s, replies: out.replies, handoff: null };
    }
  }
  if (kind === "FOOD") {
    s.step = "FOOD_DETAILS";
    return { session: s, replies: [...before, { text: TEXTS.foodDetails }], handoff: null };
  }
  // Une position déjà reçue sert de départ.
  if (s.pickup) {
    s.step = "DROP";
    return { session: s, replies: [...before, { text: kind === "RIDE" ? TEXTS.askDropRide : TEXTS.askDropParcel }], handoff: null };
  }
  s.step = "PICKUP";
  const ask = kind === "RIDE" ? TEXTS.askPickupRide : TEXTS.askPickupParcel;
  return { session: s, replies: [...before, { text: `${ask} ${TEXTS.howToSendPosition}` }], handoff: null };
}

const isFoodStep = (st: string): st is FoodStep => FOOD_STEPS.includes(st);

// Un tour de la commande de repas (src/whatsappFood.ts).
async function foodTurn(s: BotSession, st: FoodStep, msg: FoodInbound, now: Date, opts: FoodOptions): Promise<BotResult> {
  const out = await foodStep(st, s.food!, msg, now, opts.catalog, { phone: opts.phone, keyword: s.keyword, drop: s.drop });
  s.food = out.food;
  if (out.drop) s.drop = out.drop;
  s.misses = out.miss ? s.misses + 1 : 0;
  if (out.done === "handoff") return handOff(s, now, out.handoffReason ?? "Commande de repas à reprendre", out.replies);
  if (s.misses > MAX_FOOD_MISSES) return handOff(s, now, "Le client ne s'en sort pas avec la commande de repas", [{ text: TEXTS.toHuman }]);
  if (out.done === "placed") {
    // Commande créée : l'équipe et le restaurant sont prévenus par la création ; les questions qui suivent
    // (« où est mon livreur ? ») vont à un humain.
    s.step = "DONE";
    s.pausedUntil = new Date(now.getTime() + HUMAN_PAUSE_MS);
    return { session: s, replies: out.replies, handoff: null };
  }
  s.step = out.step === "DONE" ? "DONE" : out.step;
  return { session: s, replies: out.replies, handoff: null };
}

function missedPosition(s: BotSession, now: Date): BotResult {
  s.misses += 1;
  if (s.misses > MAX_MISSES) return handOff(s, now, "Position non comprise après plusieurs essais", [{ text: TEXTS.toHuman }]);
  return { session: s, replies: [{ text: `${TEXTS.positionNotUnderstood} ${TEXTS.howToSendPosition}` }], handoff: null };
}

function handOff(s: BotSession, now: Date, reason: string, replies: Reply[]): BotResult {
  s.pausedUntil = new Date(now.getTime() + HUMAN_PAUSE_MS);
  s.step = "DONE";
  return { session: s, replies, handoff: { reason, summary: summaryOf(s, null) } };
}

async function finish(s: BotSession, now: Date, quote: (a: LatLng, b: LatLng) => Promise<Quote>): Promise<BotResult> {
  let q: Quote | null = null;
  if (s.pickup && s.drop) q = await quote(s.pickup, s.drop).catch(() => null);
  const kind = s.kind ?? "PARCEL";
  const lines: string[] = [];
  lines.push(`C'est noté ! ${KIND_LABEL[kind]}.`);
  if (q) {
    lines.push(`Distance : environ ${q.km.toLocaleString("fr-FR")} km. Prix de la livraison : ${formatF(q.fee)}.`);
  } else {
    // Repas : le restaurant n'est pas encore placé ; l'équipe donne le prix exact.
    lines.push(`${TEXTS.grid} Notre équipe te donne le prix exact.`);
  }
  if (kind === "FOOD") lines.push("Le prix du plat s'ajoute, à rembourser au livreur à la livraison.");
  lines.push(TEXTS.payment);
  lines.push(TEXTS.confirmLater);
  const result = handOff(s, now, "Commande à confirmer", [{ text: lines.join("\n") }]);
  result.handoff!.summary = summaryOf(s, q);
  return result;
}

// Résumé pour l'équipe (alerte du back-office).
export function summaryOf(s: BotSession, q: Quote | null): string {
  const parts: string[] = [];
  if (s.kind) parts.push(KIND_LABEL[s.kind]);
  if (s.keyword) parts.push(`mot clé ${s.keyword}`);
  if (q) parts.push(`${q.km.toLocaleString("fr-FR")} km, ${formatF(q.fee)}`);
  if (s.details) parts.push(s.details.slice(0, 200));
  const food = foodSummary(s.food);
  if (food) parts.push(food);
  if (s.pickup) parts.push(`départ ${mapsUrl(s.pickup)}`);
  if (s.drop) parts.push(`arrivée ${mapsUrl(s.drop)}`);
  return parts.join(" · ");
}
