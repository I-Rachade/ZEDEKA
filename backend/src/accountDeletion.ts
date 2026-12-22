import { releaseMotorbike } from "./fleet.js";
import type { PrismaClient } from "@prisma/client";
import { OPEN } from "./orderFlow.js";
import { REQUEST_OPEN, REQUEST_WITH_PROVIDER } from "./serviceRequests.js";
import type { FileStore } from "./storage.js";
import { RIDE_OPEN, RIDE_SCHEDULED, RIDE_WITH_DRIVER } from "./zed.js";
import { freezeWallet } from "./wallet.js";

// Suppression des comptes : ce qui est effacé, ce qui reste pour la comptabilité (10 ans, Acte uniforme OHADA)
// et sans plus aucun lien avec la personne. Promis par la politique de confidentialité et la page
// « Supprimer mes données » (frontend/src/components/legal).

export type DeletionResult = { ok: true; kept: boolean } | { ok: false; status: number; error: string };

// Ce qui reste d'une commande d'un client qui a supprimé son compte : montants, dates, restaurant, plats.
export const DELETED_CUSTOMER_NAME = "Client supprimé";
const ANONYMOUS_ORDER = {
  customerName: DELETED_CUSTOMER_NAME,
  customerPhone: "",
  address: "",
  latitude: null,
  longitude: null,
  note: null,
  pickupAddress: null,
  pickupLatitude: null,
  pickupLongitude: null,
  recipientName: null,
  recipientPhone: null,
  ratingComment: null,
  receiptDisputeNote: null,
};

// Client (depuis son profil). Refusé tant qu'une commande ou un Zed est en cours : le livreur et le restaurant
// ont encore besoin du numéro et de l'adresse. Ensuite : compte anonymisé, adresses et abonnements effacés,
// commandes et courses Zed gardées sans nom, numéro, adresse ni position.
export async function deleteCustomerAccount(prisma: PrismaClient, id: string): Promise<DeletionResult> {
  const [orders, rides, services] = await Promise.all([
    prisma.order.count({ where: { customerId: id, status: { in: OPEN } } }),
    prisma.zedRide.count({ where: { customerId: id, status: { in: [...RIDE_OPEN, RIDE_SCHEDULED] } } }),
    // Table absente des faux Prisma des anciens tests : aucune demande.
    prisma.serviceRequest?.count({ where: { customerId: id, status: { in: [...REQUEST_OPEN] } } }) ?? 0,
  ]);
  if (orders > 0) return { ok: false, status: 409, error: "Une commande est en cours. Attendez sa livraison ou annulez-la avant de supprimer votre compte." };
  if (rides > 0) return { ok: false, status: 409, error: "Un Zed est en cours ou réservé. Terminez ou annulez la course avant de supprimer votre compte." };
  if (services > 0) return { ok: false, status: 409, error: "Une demande de service est en cours. Attendez sa fin ou annulez-la avant de supprimer votre compte." };
  // Vidéos « Nouveautés » aimées ou commentées : « j'aime » et commentaires effacés, compteurs refaits ensuite.
  const reelIds = prisma.reelLike
    ? [
        ...new Set([
          ...(await prisma.reelLike.findMany({ where: { customerId: id }, select: { reelId: true } })).map((l) => l.reelId),
          ...(await prisma.reelComment.findMany({ where: { customerId: id }, select: { reelId: true } })).map((c) => c.reelId),
        ]),
      ]
    : [];
  await prisma.$transaction([
    ...(prisma.reelLike ? [prisma.reelLike.deleteMany({ where: { customerId: id } }), prisma.reelComment.deleteMany({ where: { customerId: id } })] : []),
    prisma.customerAddress.deleteMany({ where: { customerId: id } }),
    prisma.pushSubscription.deleteMany({ where: { role: "customer", subject: id } }),
    // Messages écrits avec les livreurs : effacés avec le compte (ils peuvent contenir adresse et numéro).
    // Table absente des faux Prisma des anciens tests : rien à effacer.
    ...(prisma.chatMessage ? [prisma.chatMessage.deleteMany({ where: { order: { customerId: id } } })] : []),
    // Les commandes restent rattachées au compte anonyme : détachées, linkHistory les rendrait au prochain
    // compte créé avec le même numéro.
    prisma.order.updateMany({ where: { customerId: id }, data: ANONYMOUS_ORDER }),
    // Position de prise en charge : colonnes obligatoires, ramenées à 0.
    prisma.zedRide.updateMany({ where: { customerId: id }, data: { latitude: 0, longitude: 0, accuracy: null, landmark: null, destination: null, ratingComment: null } }),
    ...(prisma.serviceRequest ? [prisma.serviceRequest.updateMany({ where: { customerId: id }, data: { address: "", latitude: null, longitude: null, note: null, details: "{}", ratingComment: null } })] : []),
    prisma.customer.update({ where: { id }, data: { phone: `supprime:${id}`, name: null, email: null, pinHash: null, deletedAt: new Date() } }),
  ]);
  // Solde Zedeka : gelé, gardé pour la comptabilité (PORTEFEUILLE.md §15). Le reste est listé dans l'admin.
  if (prisma.wallet) {
    const w = await prisma.wallet.findUnique({ where: { ownerType_ownerId: { ownerType: "CUSTOMER", ownerId: id } } });
    if (w) await freezeWallet(prisma, w.id, "Compte supprimé", "Client");
  }
  for (const reelId of reelIds) {
    const [likes, comments] = await Promise.all([prisma.reelLike.count({ where: { reelId } }), prisma.reelComment.count({ where: { reelId, hidden: false } })]);
    await prisma.reel.update({ where: { id: reelId }, data: { likeCount: likes, commentCount: comments } }).catch(() => {});
  }
  return { ok: true, kept: true };
}

// Photos du dossier Zed (selfie, pièce d'identité, permis, moto) : fichiers et lignes effacés.
export async function deleteZedDocuments(prisma: PrismaClient, files: FileStore | undefined, driverId: string) {
  const docs = await prisma.zedDocument.findMany({ where: { driverId }, select: { fileKey: true } });
  for (const d of docs) await files?.delete(d.fileKey).catch(() => {});
  await prisma.zedDocument.deleteMany({ where: { driverId } });
}

// Tables d'argent du livreur qui comptent comme historique (Prisma les efface en cascade avec la ligne).
type Counter = { count(args: { where: { driverId: string } }): Promise<number> };
const DRIVER_MONEY_HISTORY = ["leaseContract", "leasePayment", "riderFinance", "driverBag", "driverSubscription", "driverChallengeReward"] as const;

// Ce que le livreur doit encore ou garde de Zedeka (audit du 15 décembre 2026) : contrat de leasing en cours, crédit
// accordé pas soldé, sac pas rendu. Les espèces à remettre sont vérifiées à part. null : rien.
export async function driverMoneyOwed(prisma: PrismaClient, id: string): Promise<{ admin: string; self: string } | null> {
  const [leases, loans, bags] = await Promise.all([
    prisma.leaseContract?.count({ where: { driverId: id, status: "ACTIVE" } }) ?? 0,
    prisma.riderFinance?.count({ where: { driverId: id, kind: "LOAN", status: { in: ["APPROVED", "ACTIVE"] } } }) ?? 0,
    prisma.driverBag?.count({ where: { driverId: id, returnedAt: null } }) ?? 0,
  ]);
  if (leases) return { admin: "Ce livreur a un contrat de leasing en cours. Terminez-le dans Leasing avant de le supprimer.", self: "Vous avez un contrat de leasing en cours. Contactez Zedeka pour le terminer avant de supprimer votre compte." };
  if (loans) return { admin: "Ce livreur a un crédit pas encore remboursé. Clôturez-le avant de le supprimer.", self: "Vous avez un crédit pas encore remboursé. Remboursez-le avant de supprimer votre compte." };
  if (bags) return { admin: "Ce livreur n'a pas rendu son sac Zedeka. Notez le retour du sac avant de le supprimer.", self: "Rendez d'abord votre sac Zedeka avant de supprimer votre compte." };
  return null;
}

// Livreur ou conducteur Zed (depuis l'admin ou depuis son profil). Refusé tant qu'il a une course ou un Zed en
// cours, ou des espèces à remettre. Sans aucun historique, il est effacé ; sinon le compte est fermé et ses
// coordonnées, PIN, positions, plaque et photos du dossier Zed effacées, mais la ligne garde son nom pour les
// commandes passées, les remises d'espèces, les paiements du plan Zed et les rapports.
export async function deleteDriverAccount(prisma: PrismaClient, files: FileStore | undefined, id: string, by: "admin" | "self"): Promise<DeletionResult> {
  const driver = await prisma.driver.findUnique({ where: { id }, select: { id: true, deletedAt: true } });
  if (!driver || driver.deletedAt) return { ok: false, status: 404, error: "Livreur introuvable" };
  const self = by === "self";
  const [ongoing, rides, missions, cashDue, orders, history] = await Promise.all([
    prisma.order.count({ where: { driverId: id, status: { in: OPEN } } }),
    prisma.zedRide.count({ where: { driverId: id, status: { in: [...RIDE_WITH_DRIVER] } } }),
    // Mission de service acceptée et pas finie : sinon elle resterait bloquée sans prestataire.
    // (Table absente des faux Prisma des anciens tests : aucune mission.)
    prisma.serviceRequest?.count({ where: { providerId: id, status: { in: [...REQUEST_WITH_PROVIDER] } } }) ?? 0,
    prisma.order.count({ where: { driverId: id, status: "DELIVERED", paymentMethod: "CASH", cashCollectionId: null } }),
    prisma.order.count({ where: { driverId: id } }),
    Promise.all([
      prisma.driverAssignment.count({ where: { driverId: id } }),
      prisma.cashCollection.count({ where: { driverId: id } }),
      prisma.driverIssue.count({ where: { driverId: id } }),
      prisma.zedRide.count({ where: { driverId: id } }),
      prisma.zedPayment.count({ where: { driverId: id, amount: { gt: 0 } } }),
      // Missions de service faites : le nom du prestataire reste dans l'historique des demandes.
      prisma.serviceRequest?.count({ where: { providerId: id } }) ?? 0,
      // Argent entre Zedeka et le livreur : leasing, crédits, sac, abonnements, primes de défis. Gardé pour la
      // comptabilité (audit du 15 décembre 2026) : le compte est fermé, pas effacé.
      ...DRIVER_MONEY_HISTORY.map((table) => (prisma[table] as unknown as Counter | undefined)?.count({ where: { driverId: id } }) ?? 0),
    ]),
  ]);
  const owed = await driverMoneyOwed(prisma, id);
  if (owed) return { ok: false, status: 409, error: self ? owed.self : owed.admin };
  if (ongoing > 0 || rides > 0) {
    return {
      ok: false,
      status: 409,
      error: self ? "Vous avez une course en cours. Terminez-la avant de supprimer votre compte." : "Ce livreur a une course en cours. Réattribuez-la ou terminez-la avant de le supprimer.",
    };
  }
  if (missions > 0) {
    return {
      ok: false,
      status: 409,
      error: self ? "Vous avez une mission de service en cours. Terminez-la ou libérez-la avant de supprimer votre compte." : "Ce livreur a une mission de service en cours. Réattribuez-la ou annulez-la avant de le supprimer.",
    };
  }
  if (cashDue > 0) {
    return {
      ok: false,
      status: 409,
      error: self ? "Vous avez encore des espèces à remettre. Remettez-les à Zedeka avant de supprimer votre compte." : "Ce livreur a encore des espèces à remettre. Enregistrez la remise dans Finances avant de le supprimer.",
    };
  }
  await deleteZedDocuments(prisma, files, id);
  // Moto du parc rendue (absente des faux Prisma des anciens tests).
  if (prisma.motorbike) await releaseMotorbike(prisma, id);
  await prisma.driverLocation.deleteMany({ where: { driverId: id } });
  // Téléphones abonnés aux notifications : désabonnés dans les deux cas.
  await prisma.pushSubscription.deleteMany({ where: { role: "driver", subject: id } });
  if (orders === 0 && history.every((n) => n === 0)) {
    // Alertes Zed et essais gratuits partent avec (ON DELETE CASCADE).
    await prisma.driver.delete({ where: { id } });
    return { ok: true, kept: false };
  }
  const now = new Date();
  await prisma.zedOffer.deleteMany({ where: { driverId: id } });
  await prisma.driver.update({
    where: { id },
    data: {
      deletedAt: now,
      active: false,
      online: false,
      // Numéro libéré (il est unique) : la personne pourra se réinscrire plus tard.
      phone: `supprime-${id}`,
      email: null,
      pinHash: null,
      pinAttempts: 0,
      pinLockedUntil: null,
      pinResetUntil: null,
      sessionsValidFrom: now,
      lastLatitude: null,
      lastLongitude: null,
      lastLocationAt: null,
      lastSeenAt: null,
      monthlySalary: null,
      zedAvailable: false,
      plate: null,
      zedNote: null,
    },
  });
  return { ok: true, kept: true };
}

// Dossier de candidature d'un restaurant supprimé : fichiers envoyés (logo, couverture, pièce légale) effacés,
// coordonnées du gérant, mobile money, RCCM, NIF et mot de passe vidés. Restent la référence et le nom du commerce.
export async function eraseVendorApplication(prisma: PrismaClient, files: FileStore | undefined, restaurantId: string) {
  const a = await prisma.vendorApplication.findUnique({ where: { restaurantId }, select: { id: true, logoPath: true, coverPath: true, legalDocPath: true } });
  if (!a) return;
  for (const key of [a.logoPath, a.coverPath, a.legalDocPath]) if (key) await files?.delete(key).catch(() => {});
  await prisma.vendorApplication.update({
    where: { id: a.id },
    data: {
      address: "",
      latitude: null,
      longitude: null,
      logoPath: "",
      coverPath: "",
      legalDocPath: null,
      ownerFirstName: "",
      ownerLastName: "",
      phone: "",
      whatsapp: null,
      momoNumber: "",
      rccm: null,
      nif: null,
      email: "",
      passwordHash: "",
    },
  });
}

// Membre de l'équipe Zedeka (directeur seulement). Son nom reste écrit tel quel dans les demandes et les
// validations qu'il a faites ; son compte, ses réglages de notification et ses abonnements sont effacés.
export async function deleteTeamMember(prisma: PrismaClient, id: string, actorId: string | null | undefined): Promise<DeletionResult> {
  if (id === actorId) return { ok: false, status: 409, error: "Vous ne pouvez pas supprimer votre propre compte" };
  const member = await prisma.teamMember.findUnique({ where: { id }, select: { id: true } });
  if (!member) return { ok: false, status: 404, error: "Membre introuvable" };
  await prisma.pushSubscription.deleteMany({ where: { role: "admin", subject: id } });
  await prisma.staffNotificationPrefs.deleteMany({ where: { subject: id } });
  await prisma.teamMember.delete({ where: { id } });
  return { ok: true, kept: false };
}
