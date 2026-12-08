// Prospection sur le terrain : chaque prospecteur reçoit un lien (créé dans l'admin, page Prospects) qu'il ouvre sur
// son téléphone, sans compte, et fait son check-in (nom et prénom) chaque jour. Chez un restaurant ou un commerce, il remplit une fiche : nom de la structure, responsable,
// numéro, domaine, position prise sur place, repère, horaires d'ouverture. Si le responsable est d'accord, il crée
// tout de suite son compte :
// - restaurant (maquis, fast-food, pâtisserie…) : un commerce dans l'admin, masqué jusqu'à ce que l'équipe ajoute la
//   carte et le rende visible ; le gérant se connecte à l'espace restaurant avec son numéro et un code PIN ;
// - boutique, vendeuse en ligne, autre commerce : un compte marchand (appli marchand : envois de colis, boutique en
//   ligne), avec le même numéro et code PIN.
// Chaque fiche part avec la position GPS du prospecteur : la carte de l'admin montre quels quartiers ont été prospectés,
// et par qui. Le responsable choisit lui-même son code PIN sur le téléphone du prospecteur. Les fiches arrivent dans les prospects
// de l'admin (étape « Visite effectuée »), avec le nom du prospecteur comme commercial. Un lien terminé ne s'ouvre plus.

import { randomBytes } from "node:crypto";
import { STORE_CATEGORIES } from "./store.js";

export type LeadKind = "RESTAURANT" | "SHOP" | "ONLINE_SELLER" | "COMPANY" | "OTHER";
export type AccountType = "RESTAURANT" | "MERCHANT" | null;
export type Domain = { key: string; label: string; kind: LeadKind };

// Domaines proposés sur la fiche, regroupés par type de prospect.
export const DOMAINS: Domain[] = [
  { key: "restaurant", label: "Restaurant", kind: "RESTAURANT" },
  { key: "maquis", label: "Maquis, bar", kind: "RESTAURANT" },
  { key: "fast-food", label: "Fast-food, grillades", kind: "RESTAURANT" },
  { key: "patisserie", label: "Pâtisserie, boulangerie", kind: "RESTAURANT" },
  ...STORE_CATEGORIES.map((c) => ({ key: c.key, label: c.label, kind: "SHOP" as const })),
  { key: "vente-en-ligne", label: "Vente en ligne (réseaux sociaux)", kind: "ONLINE_SELLER" },
  { key: "entreprise", label: "Entreprise, bureau, école", kind: "COMPANY" },
  { key: "autre", label: "Autre", kind: "OTHER" },
];
export const DOMAIN_KEYS = DOMAINS.map((d) => d.key) as [string, ...string[]];
export const domainOf = (key: string | null | undefined) => DOMAINS.find((d) => d.key === key) ?? null;

// Compte proposé selon le type : restaurant, marchand, ou aucun (entreprise : comptes entreprise faits par l'équipe).
export function accountTypeFor(kind: string): AccountType {
  if (kind === "RESTAURANT") return "RESTAURANT";
  if (kind === "COMPANY") return null;
  return "MERCHANT";
}

// Catégorie de boutique en ligne du marchand, quand le domaine en est une.
export const storeCategoryOf = (key: string | null | undefined) => (STORE_CATEGORIES.some((c) => c.key === key) ? (key as string) : null);

// Intérêt du responsable et étape de la fiche : pas intéressé = perdu, sinon visite effectuée.
export const INTERESTS = ["YES", "LATER", "NO"] as const;
export const statusForInterest = (interest: string | null | undefined) => (interest === "NO" ? "LOST" : "VISITED");

// Jeton du lien : 24 caractères (18 octets aléatoires), impossible à deviner.
export const newFieldToken = () => randomBytes(18).toString("base64url");
export const isFieldToken = (token: string) => /^[A-Za-z0-9_-]{24}$/.test(token);
export const fieldLinkUrl = (origin: string, token: string) => `${origin.replace(/\/$/, "")}/terrain/${token}`;

// Message de bienvenue envoyé sur WhatsApp au numéro du responsable dès que son compte est créé : lien de connexion,
// vidéo d'explication (inscription et utilisation, dossier frontend/public/tutoriels) et numéro officiel de Zedeka.
// Aujourd'hui le prospecteur l'envoie d'un geste depuis son téléphone ; le même texte servira à l'envoi automatique
// depuis le numéro officiel quand il sera relié à WhatsApp Business.
export const ZEDEKA_OFFICIAL_WHATSAPP = "+228 78 27 87 44";
export const TUTORIAL_VIDEOS = { RESTAURANT: "/tutoriels/video-appli-restaurant.mp4", MERCHANT: "/tutoriels/video-appli-marchand.mp4" } as const;
export function welcomeMessage(type: "RESTAURANT" | "MERCHANT", who: { contact: string | null; name: string; phone: string }, origin: string) {
  const site = origin.replace(/\/$/, "");
  const restaurant = type === "RESTAURANT";
  return [
    `Bonjour${who.contact ? ` ${who.contact}` : ""}, bienvenue chez Zedeka !`,
    `Votre ${restaurant ? "espace restaurant" : "compte marchand"} « ${who.name} » est créé.`,
    `Connexion : ${site}${restaurant ? "/restaurant/connexion" : "/marchand/connexion?suite=/marchand"} avec votre numéro ${who.phone} et le code PIN que vous avez choisi.`,
    restaurant ? "Votre restaurant sera visible des clients dès que l'équipe Zedeka aura ajouté votre carte avec vous." : null,
    `Vidéo d'explication (2 min) : ${site}${TUTORIAL_VIDEOS[type]}`,
    `Une question ? Écrivez à Zedeka sur WhatsApp au ${ZEDEKA_OFFICIAL_WHATSAPP}.`,
  ]
    .filter(Boolean)
    .join("\n");
}
