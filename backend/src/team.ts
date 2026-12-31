// Équipe Zedeka dans l'admin : qui est connecté et ce que son rôle lui permet.
// Le mot de passe ADMIN_PASSWORD ouvre l'admin en directeur des opérations (sujet « admin » du jeton) ;
// chaque membre a sinon son propre compte (sujet = id du membre).

export type TeamRole = "DIRECTOR" | "DEPUTY" | "MANAGER" | "DISPATCHER" | "HR" | "ACCOUNTANT" | "SECRETARY" | "FIELD" | "VIDEO";
export const TEAM_ROLES = ["DIRECTOR", "DEPUTY", "MANAGER", "DISPATCHER", "HR", "ACCOUNTANT", "SECRETARY", "FIELD", "VIDEO"] as const satisfies readonly TeamRole[];
export type Staff = { id: string | null; name: string; role: TeamRole };

export const MASTER: Staff = { id: null, name: "Directeur des opérations", role: "DIRECTOR" };

// Ce que le dispatcheur peut ouvrir : commandes, répartition, disponibilité des livreurs, et les listes
// en lecture dont ces écrans ont besoin. Finances, rapport, réglages, catalogue, candidatures et équipe
// restent au directeur.
const DISPATCHER_ROUTES: [method: "GET" | "POST" | "ANY", path: RegExp][] = [
  ["GET", /^\/(nav|dashboard|me|zones|parcel-categories|drivers|restaurants)$/],
  ["GET", /^\/restaurants\/[^/]+$/],
  ["GET", /^\/partner-logos\/[^/]+$/],
  ["ANY", /^\/(orders|dispatch|service-requests)(\/|$)/],
  ["GET", /^\/service-providers$/],
  // Parc de motos : la répartition voit les motos et les donne ou les reprend aux livreurs salariés.
  ["GET", /^\/fleet$/],
  // Livreurs favoris des restaurants et boutiques : la répartition voit qui est favori de qui.
  ["GET", /^\/favorites$/],
  ["POST", /^\/fleet\/[^/]+\/(assign|release)$/],
  ["ANY", /^\/push(\/|$)/],
  ["ANY", /^\/notifications(\/|$)/],
  ["ANY", /^\/app-version$/],
  // Appels dans l'appli (src/directCall.ts) : livreurs, restaurants, boutiques, marchands, et journal des appels.
  ["ANY", /^\/calls(\/|$)/],
  // Appli d'équipe (src/teamPresence.ts) : tableau, statuts, et correction du statut d'un livreur.
  ["ANY", /^\/equipe(\/|$)/],
];

export function dispatcherMay(method: string, path: string): boolean {
  if (method === "PATCH" && /^\/drivers\/[^/]+$/.test(path)) return true; // champs limités dans la route
  return DISPATCHER_ROUTES.some(([m, re]) => (m === "ANY" || m === method) && re.test(path));
}

// La managerin : tout ce que fait le dispatcheur, plus les demandes (appels, WhatsApp) des clients, restaurants,
// boutiques et livreurs, qu'elle traite avec les autres managerins. Elle peut annuler et accorder une remise, mais
// pas changer les frais de livraison (voir MANAGER_LOCKED_ORDER_FIELDS). Ni finances, ni réglages, ni candidatures,
// ni zones, ni équipe.
export function managerMay(method: string, path: string): boolean {
  if (/^\/requests(\/|$)/.test(path)) return true;
  // Suivi CRM : notes, rappels et étiquettes sur les livreurs, clients, commerces et marchands.
  if (/^\/crm(\/|$)/.test(path)) return true;
  // Envois groupés WhatsApp : la managerin prépare et fait les essais ; seul le directeur valide (voir la route).
  if (/^\/broadcasts(\/|$)/.test(path)) return true;
  // Remboursements dus aux clients : la managerin les fait et les marque (audit du 15 décembre 2026).
  if (/^\/refunds(\/|$)/.test(path)) return true;
  return dispatcherMay(method, path);
}

// L'administrateur adjoint : tout l'admin en lecture (équipe et rôles compris) et tout le travail courant
// (commandes, répartition, demandes, restaurants et boutiques, livreurs, candidatures). Seul le directeur
// crée des comptes, attribue les rôles et change le back-office : réglages, zones, catégories de colis
// (tarifs) et finances (encaissements, versements).
// Ressources humaines et comptabilité : l'adjoint les consulte, sans les modifier (salaires et argent).
// Audit du 15 décembre 2026 : l'argent des livreurs et des clients aussi (Zedeka+, sponsors, défis, leasing,
// financement, frais et abonnements d'un livreur, factures payées des entreprises). Les champs d'argent d'un
// restaurant ou d'un marchand (numéro de reversement, commission, abonnement) sont gardés dans leurs routes.
const DIRECTOR_WRITE_ONLY = /^\/(team|settings|zones|parcel-categories|finance|promos|services|hr|accounting|screens|plus|sponsors|challenges|leases|lease-payments|rider-finance)(\/|$)/;
const DIRECTOR_WRITE_ONLY_PATHS = [/^\/drivers\/[^/]+\/(fee|subscriptions)(\/|$)/, /^\/companies\/[^/]+\/invoices\/[^/]+\/paid$/];
export function deputyMay(method: string, path: string): boolean {
  if (method === "GET") return true;
  return !DIRECTOR_WRITE_ONLY.test(path) && !DIRECTOR_WRITE_ONLY_PATHS.some((re) => re.test(path));
}

// Champs d'argent d'un restaurant ou d'un marchand que seul le directeur change (audit du 15 décembre 2026).
export const DIRECTOR_RESTAURANT_FIELDS = ["payoutPhone", "commissionRate", "subscriptionFee"] as const;
// Le palier change le prix de l'abonnement : il reste aussi au directeur.
export const DIRECTOR_RESTAURANT_MONEY_FIELDS = [...DIRECTOR_RESTAURANT_FIELDS, "plan"] as const;
// Marchand : l'admin ne change pas son numéro de reversement (il le saisit dans son appli) ; le tarif du live, oui.
export const DIRECTOR_MERCHANT_FIELDS = ["payoutPhone", "liveFeeMode", "liveCommissionRate", "liveMonthlyFee"] as const;
// Noms des champs réservés présents dans le corps et différents de la valeur actuelle.
export function lockedFieldsChanged(body: Record<string, unknown>, current: Record<string, unknown>, fields: readonly string[]): string[] {
  return fields.filter((f) => body[f] !== undefined && body[f] !== current[f]);
}

// Écrans communs à tous les comptes : qui je suis, compteurs du menu (réduits au rôle, voir /nav),
// notifications et leurs pop-ups.
const COMMON_ROUTES: [method: "GET" | "ANY", path: RegExp][] = [
  ["GET", /^\/(me|nav)$/],
  ["ANY", /^\/push(\/|$)/],
  ["ANY", /^\/notifications(\/|$)/],
  // Version de l'appli Android, dite à chaque ouverture (écrans de mise à jour du 28 décembre 2026).
  ["ANY", /^\/app-version$/],
  // Appli d'équipe (src/teamPresence.ts) : tableau « Qui fait quoi » et son propre statut, pour tous les rôles.
  // La correction du statut d'un livreur est gardée dans sa route (répartition et direction).
  ["ANY", /^\/equipe(\/|$)/],
];
const common = (method: string, path: string) => COMMON_ROUTES.some(([m, re]) => (m === "ANY" || m === method) && re.test(path));

// Secrétariat (31 décembre 2026, appli d'équipe) : demandes des clients (appels, WhatsApp), suivi CRM, commandes
// en lecture, et l'équipe. Ni répartition, ni finances, ni réglages.
export function secretaryMay(method: string, path: string): boolean {
  if (/^\/(requests|crm)(\/|$)/.test(path)) return true;
  if (method === "GET" && /^\/(orders|zones|restaurants)(\/|$)/.test(path)) return true;
  return common(method, path);
}

// Terrain (prospection, visites) : suivi CRM et l'équipe.
export function fieldMay(method: string, path: string): boolean {
  if (/^\/crm(\/|$)/.test(path)) return true;
  if (method === "GET" && /^\/(zones|restaurants)$/.test(path)) return true;
  return common(method, path);
}

// Vidéaste : l'équipe seulement pour l'instant (contenus plus tard).
export function videoMay(method: string, path: string): boolean {
  return common(method, path);
}

// Ressources humaines : employés (fiches, contrats, postes, salaires), congés et absences, documents, et la paie
// jusqu'à sa validation. Rien d'autre : ni commandes, ni livreurs, ni finances, ni réglages, ni équipe.
export function hrMay(method: string, path: string): boolean {
  if (/^\/hr(\/|$)/.test(path)) return true;
  return common(method, path);
}

// Comptable : journal des recettes et dépenses, comptes de trésorerie, paiement des salaires validés par les RH,
// exports ; finances (espèces des livreurs, reversements et dépôts des restaurants), rapport, abonnements et leasing
// (consultation, et paiements des livreurs à confirmer ou encaisser). Ni commandes, ni répartition, ni réglages,
// ni équipe, ni fiches des employés (seulement les bulletins de paie à payer).
const ACCOUNTANT_ROUTES: [method: "GET" | "POST" | "ANY", path: RegExp][] = [
  ["ANY", /^\/(accounting|finance)(\/|$)/],
  // Remboursements dus aux clients : en lecture (la route réserve le marquage à la direction et aux managerins).
  ["GET", /^\/refunds$/],
  // Portefeuilles (PORTEFEUILLE.md §12) : en lecture.
  ["GET", /^\/wallets(\/|$)/],
  ["GET", /^\/report$/],
  // Indicateurs (KPI) : revenus, abonnements et volume, en lecture.
  ["GET", /^\/kpi$/],
  ["GET", /^\/leases(\/summary|\/[^/]+)?$/],
  ["GET", /^\/lease-payments$/],
  ["POST", /^\/lease-payments\/[^/]+\/review$/],
  ["POST", /^\/leases\/[^/]+\/payments$/],
];
export function accountantMay(method: string, path: string): boolean {
  if (ACCOUNTANT_ROUTES.some(([m, re]) => (m === "ANY" || m === method) && re.test(path))) return true;
  return common(method, path);
}

// Montants qu'une managerin ou un dispatcheur ne touche pas sur une commande : seuls le directeur les change.
export const MANAGER_LOCKED_ORDER_FIELDS = ["deliveryFee", "extraFee"] as const;
// Ce que le dispatcheur ne touche pas non plus : la remise et la case « payé » (argent encaissé ou non).
export const DISPATCHER_LOCKED_ORDER_FIELDS = ["discount", "paymentStatus"] as const;

// Le rôle peut-il ouvrir cette route de l'admin ?
export function staffMay(role: TeamRole, method: string, rawPath: string): boolean {
  if (role === "DIRECTOR") return true;
  // Express trouve /Team comme /team : les règles comparent donc le chemin en minuscules.
  const path = rawPath.toLowerCase();
  if (role === "DEPUTY") return deputyMay(method, path);
  if (role === "MANAGER") return managerMay(method, path);
  if (role === "HR") return hrMay(method, path);
  if (role === "ACCOUNTANT") return accountantMay(method, path);
  if (role === "DISPATCHER") return dispatcherMay(method, path);
  if (role === "SECRETARY") return secretaryMay(method, path);
  if (role === "FIELD") return fieldMay(method, path);
  if (role === "VIDEO") return videoMay(method, path);
  // Rôle inconnu (base plus récente que ce code) : rien d'ouvert.
  return false;
}

// Champs d'un livreur réservés au directeur : statut salarié, salaire, et l'identité (nom, numéro).
// Le numéro sert à la connexion par code SMS : le changer reviendrait à prendre le compte du livreur.
export const DIRECTOR_DRIVER_FIELDS = ["employment", "monthlySalary", "name", "phone", "email"] as const;
// L'administrateur adjoint gère les livreurs, mais le salaire reste au directeur.
export const DEPUTY_LOCKED_DRIVER_FIELDS = ["monthlySalary"] as const;

// Membre connecté, placé dans res.locals.staff par le routeur admin (absent pour les appels sans admin).
type WithStaff = { locals: Record<string, unknown> };
const staffOf = (res: WithStaff) => res.locals.staff as Staff | undefined;
export const isDirector = (res: WithStaff) => (staffOf(res)?.role ?? "DIRECTOR") === "DIRECTOR";
export const staffName = (res: WithStaff) => staffOf(res)?.name ?? null;
export const staffRole = (res: WithStaff): TeamRole => staffOf(res)?.role ?? "DIRECTOR";
export const isManager = (res: WithStaff) => staffRole(res) === "MANAGER";
export const isDeputy = (res: WithStaff) => staffRole(res) === "DEPUTY";
export const isHr = (res: WithStaff) => staffRole(res) === "HR";
export const isAccountant = (res: WithStaff) => staffRole(res) === "ACCOUNTANT";
// Voit les montants (tableau de bord, finances, rapport) : directeur et administrateur adjoint.
export const seesMoney = (res: WithStaff) => ["DIRECTOR", "DEPUTY"].includes(staffRole(res));

export const ROLE_LABEL: Record<TeamRole, string> = {
  DIRECTOR: "Directeur",
  DEPUTY: "Administrateur adjoint",
  MANAGER: "Managerin",
  DISPATCHER: "Dispatcheur",
  HR: "Ressources humaines",
  ACCOUNTANT: "Comptable",
  SECRETARY: "Secrétariat",
  FIELD: "Terrain",
  VIDEO: "Vidéaste",
};

// Notifications de l'équipe : catégories d'événements que chaque rôle reçoit. Un nouveau rôle (ex. une
// manageuse) n'a qu'une ligne à ajouter ici ; un rôle absent de la liste reçoit les commandes, les restaurants
// et les livreurs, sans candidatures ni finances.
// TECH : alertes de performance (erreurs du serveur, lenteurs), src/perfReport.ts.
export const NOTIFICATION_CATEGORIES = ["ORDERS", "RESTAURANTS", "DRIVERS", "APPLICATIONS", "FINANCE", "TECH"] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
const DEFAULT_CATEGORIES: NotificationCategory[] = ["ORDERS", "RESTAURANTS", "DRIVERS"];
const CATEGORIES_BY_ROLE: Partial<Record<TeamRole, NotificationCategory[]>> = {
  DIRECTOR: [...NOTIFICATION_CATEGORIES],
  // Administrateur adjoint : tout sauf les finances, qu'il ne fait que consulter.
  DEPUTY: ["ORDERS", "RESTAURANTS", "DRIVERS", "APPLICATIONS", "TECH"],
  // Managerin : commandes, restaurants et livreurs ; ni candidatures ni finances.
  MANAGER: ["ORDERS", "RESTAURANTS", "DRIVERS"],
  DISPATCHER: ["ORDERS", "RESTAURANTS", "DRIVERS"],
  // Ressources humaines : aucun événement des opérations.
  HR: [],
  // Comptable : l'argent seulement (espèces à récupérer, paiements).
  ACCOUNTANT: ["FINANCE"],
  // Secrétariat : les commandes (clients au téléphone).
  SECRETARY: ["ORDERS"],
  FIELD: [],
  VIDEO: [],
};
export const notificationCategoriesFor = (role: string): NotificationCategory[] => CATEGORIES_BY_ROLE[role as TeamRole] ?? DEFAULT_CATEGORIES;
