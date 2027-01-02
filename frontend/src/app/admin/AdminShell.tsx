"use client";

import AppUpdate from "@/components/AppUpdate";
import type { UpdateLevel, VersionReport } from "@/lib/appVersion";
import { IncomingCallBanner } from "@/components/VoiceCall";
import type { IncomingCall } from "@/lib/voiceCall";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Shell, { type NavBadge, type NavGroup, type NavItem } from "@/components/panel/Shell";
import { adminFetch, BACK_OFFICE_HOME, backOfficeMayOpen, getToken, onSessionExpired, ROLE_LABEL, roleOf, saveStaff, seesEverything, sessionHasExpired, setToken, useStaff, type Staff } from "@/lib/admin";
import { adaptiveInterval, onRealtime, ticketFrom, useRealtime } from "@/lib/realtime";
import NotificationCenter from "./NotificationCenter";
import SessionExpired from "./SessionExpired";
import { inTeamApp } from "@/lib/native";

const reportVersion = (body: VersionReport) => adminFetch<{ level: UpdateLevel }>("/app-version", { method: "POST", body });

const readAdminIncoming = () => adminFetch<IncomingCall | null>("/calls/incoming");

type Counts = {
  newOrders: number;
  ordersInProgress?: number;
  toDispatch: number;
  driverIssues?: number;
  parcelsInProgress?: number;
  parcelsAwaitingPosition?: number;
  pendingDrivers: number;
  driversFree?: number;
  driversBusy?: number;
  restaurantsOpen?: number;
  restaurantsClosed?: number;
  cashOrders: number;
  pendingVendors: number;
  openRequests: number;
  urgentRequests?: number;
  zedToReview?: number;
  crmDue?: number;
  leasePayments?: number;
  hrLeaves?: number;
  payrollToPay?: number;
  schoolPending?: number;
};

// Chiffres de chaque entrée du menu, lisibles d'un coup d'œil (détail au survol).
function badgesOf(c: Counts | null) {
  const b = (value: number | undefined, tone: NavBadge["tone"], title: string, showZero = false): NavBadge => ({ value: c ? value : undefined, tone, title, showZero });
  return {
    dispatch: [b(c?.toDispatch, "amber", "{n} course(s) à attribuer"), b(c?.driverIssues, "red", "{n} problème(s) signalé(s) par les livreurs")],
    orders: [b(c?.newOrders, "amber", "{n} nouvelle(s) commande(s) à confirmer"), b(c?.ordersInProgress, "grey", "{n} commande(s) en cours")],
    parcels: [b(c?.parcelsAwaitingPosition, "amber", "{n} colis en attente de la position du destinataire"), b(c?.parcelsInProgress, "grey", "{n} colis en cours")],
    requests: [b(c?.urgentRequests, "red", "{n} demande(s) urgente(s) non closes"), b(c?.openRequests, "amber", "{n} demande(s) à traiter")],
    vendors: [b(c?.pendingVendors, "amber", "{n} candidature(s) à examiner")],
    restaurants: [b(c?.restaurantsOpen, "green", "{n} ouvert(s) en ce moment", true), b(c?.restaurantsClosed, "red", "{n} fermé(s) en ce moment", true)],
    drivers: [
      b(c?.driversFree, "green", "{n} livreur(s) en ligne et libre(s)", true),
      b(c?.driversBusy, "grey", "{n} livreur(s) en course", true),
      b(c?.pendingDrivers, "amber", "{n} candidature(s) de livreur à examiner"),
    ],
    zed: [b(c?.zedToReview, "amber", "{n} dossier(s) ou paiement(s) Zed à vérifier")],
    lease: [b(c?.leasePayments, "amber", "{n} paiement(s) de leasing à confirmer")],
    school: [b(c?.schoolPending, "amber", "{n} demande(s) de transport scolaire à valider")],
    crm: [b(c?.crmDue, "amber", "{n} suivi(s) à faire aujourd'hui")],
    finances: [b(c?.cashOrders, "amber", "{n} encaissement(s) d'espèces à récupérer")],
    hr: [b(c?.hrLeaves, "amber", "{n} demande(s) de congé à traiter")],
    accounting: [b(c?.payrollToPay, "amber", "{n} salaire(s) validé(s) à payer")],
  };
}

const TEAM_APP_PAGES = ["/admin/qui-fait-quoi", "/admin/messages-equipe", "/admin/appels"];

export default function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [counts, setCounts] = useState<Counts | null>(null);
  const login = pathname === "/admin/connexion";
  const staff = useStaff();
  const role = roleOf(staff);
  // Directeur et administrateur adjoint ont le même menu ; l'adjoint a certaines pages en lecture seule.
  const director = seesEverything(role);
  const manager = role === "MANAGER";
  // Ressources humaines et comptable : leurs écrans seulement, sans les opérations.
  const backOfficeHome = BACK_OFFICE_HOME[role];
  // Appli Zedeka Équipe : le bureau y suit l'équipe (qui fait quoi, messages, appels). Le reste du back-office reste
  // dans l'appli Admin et le navigateur.
  const [teamApp, setTeamApp] = useState(false);
  useEffect(() => setTeamApp(inTeamApp()), []);
  useEffect(() => {
    if (teamApp && !login && !TEAM_APP_PAGES.some((p) => pathname.startsWith(p))) router.replace(TEAM_APP_PAGES[0]);
  }, [teamApp, login, pathname, router]);
  // Session fermée (inactivité, Cloudflare Access ou jeton expiré) : la page admin est remplacée par un écran clair.
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (sessionHasExpired()) setExpired(true);
    return onSessionExpired(() => setExpired(true));
  }, []);

  // Rôle à jour à chaque ouverture (un compte peut changer de rôle ou être désactivé).
  useEffect(() => {
    if (login || !getToken()) return;
    adminFetch<Staff>("/me").then(saveStaff, () => {});
  }, [login]);

  // Le dispatcheur ou la managerin qui ouvre un écran du directeur revient au tableau de bord ;
  // le dispatcheur n'a pas non plus les demandes ni la liste des partenaires.
  const directorOnly = /^\/admin\/(candidatures|restaurants|marchands|partenaires-api|zones|finances|portefeuilles|rapport|reglages|equipe|zed|leasing|recharge|assurance|logistique|ecole|publicites|promotions|sante|mdm|rh|comptabilite|ecrans|indicateurs|performance|bilan|mobile|versions|serveurs-locaux|montres)(\/|$)/.test(pathname);
  const managerOnly = /^\/admin\/(demandes|partenaires)(\/|$)/.test(pathname);
  useEffect(() => {
    if (login) return;
    if (backOfficeHome) {
      if (!backOfficeMayOpen(role, pathname)) router.replace(backOfficeHome);
      return;
    }
    if ((!director && directorOnly) || (role === "DISPATCHER" && managerOnly)) router.replace("/admin");
  }, [login, backOfficeHome, pathname, director, directorOnly, managerOnly, role, router]);

  // Compteurs relus toutes les 15 s : ce même appel repère aussi une session expirée. Au retour sur l'onglet
  // (ordinateur sorti de veille, autre fenêtre), relecture immédiate pour fermer la page sans attendre.
  useEffect(() => {
    if (login || expired || !getToken()) return;
    const load = () => adminFetch<Counts>("/nav").then(setCounts).catch(() => {});
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    load();
    // Compteurs du menu : 15 s sans temps réel, une fois par minute avec (chaque changement est signalé).
    const stopTimer = adaptiveInterval(load, 15_000);
    const stopLive = onRealtime(load);
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopTimer();
      stopLive();
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [login, pathname, expired]);
  // Temps réel : compteurs, répartition et listes de commandes relus dès qu'une commande change.
  // Rôles limités (RH, comptabilité, secrétariat…) : seulement leur propre canal, qui les montre en ligne à l'écran technique.
  useRealtime(!login && !expired && staff ? ticketFrom(adminFetch, backOfficeHome ? "/equipe/realtime" : "/realtime") : null, staff ? (staff.id ?? "admin") : null);

  const badges = badgesOf(counts);

  // Connexion : plein écran, comme celles du client et du livreur (bandeau vert et carte, refonte du 02/01).
  if (login) return <main className="min-h-screen bg-surface">{children}</main>;
  if (expired) return <SessionExpired />;
  // Appli Équipe sur une page du back-office : rien ne s'affiche le temps d'aller sur « Qui fait quoi ».
  if (teamApp && !TEAM_APP_PAGES.some((p) => pathname.startsWith(p))) return <div className="min-h-screen bg-stone-50" />;
  // Appli mobile (/admin/mobile) : plein écran, sans le menu ; le temps réel et les contrôles d'accès restent.
  // Appel d'un livreur, d'un commerce ou d'un marchand (« Appeler Zedeka ») : bandeau partout, rôles qui décrochent.
  const callBanner = (
    <>
      {!backOfficeHome && <IncomingCallBanner read={readAdminIncoming} />}
      <AppUpdate report={reportVersion} />
    </>
  );
  if (pathname.startsWith("/admin/mobile"))
    return (
      <>
        {callBanner}
        {children}
      </>
    );

  // Ressources humaines : l'outil RH. Comptable : comptabilité, finances, rapport et leasing.
  // Appli d'équipe : « Qui fait quoi » pour tous les rôles (statuts en direct des livreurs et du bureau).
  const whoDoesWhat: NavItem = { href: "/admin/qui-fait-quoi", label: "Qui fait quoi", icon: "team" };
  const teamMessages: NavItem = { href: "/admin/messages-equipe", label: "Messages de l'équipe", icon: "chat" };
  const backOfficeNav: NavGroup[] | null =
    role === "HR"
      ? [{ title: "Ressources humaines", items: [{ href: "/admin/rh", label: "Employés et paie", icon: "team", count: counts?.hrLeaves, badges: badges.hr }, whoDoesWhat, teamMessages] }]
      : role === "SECRETARY"
        ? [
            {
              title: "Secrétariat",
              items: [
                { href: "/admin/demandes", label: "Demandes des clients", icon: "phone", count: counts?.openRequests, badges: badges.requests },
                { href: "/admin/commandes", label: "Commandes", icon: "orders", count: counts?.newOrders, badges: badges.orders },
                { href: "/admin/crm", label: "Suivi CRM", icon: "team", count: counts?.crmDue, badges: badges.crm },
                whoDoesWhat,
        teamMessages,
              ],
            },
          ]
        : role === "FIELD"
          ? [
              {
                title: "Terrain",
                items: [
                  { href: "/admin/crm/prospects", label: "Prospects et visites", icon: "pin" },
                  { href: "/admin/crm", label: "Suivi CRM", icon: "team", count: counts?.crmDue, badges: badges.crm, exact: true },
                  whoDoesWhat,
        teamMessages,
                ],
              },
            ]
          : role === "VIDEO"
            ? [{ title: "Vidéo", items: [whoDoesWhat, teamMessages] }]
            : role === "ACCOUNTANT"
        ? [
            {
              title: "Comptabilité",
              items: [
                { href: "/admin/comptabilite", label: "Comptabilité", icon: "receipt", count: counts?.payrollToPay, badges: badges.accounting },
                { href: "/admin/finances", label: "Finances", icon: "wallet", count: counts?.cashOrders, badges: badges.finances },
                { href: "/admin/portefeuilles", label: "Portefeuilles", icon: "wallet" },
                { href: "/admin/rapport", label: "Rapport", icon: "chart" },
                { href: "/admin/indicateurs", label: "Indicateurs (KPI)", icon: "chart" },
                { href: "/admin/leasing", label: "Leasing motos", icon: "rider", count: counts?.leasePayments, badges: badges.lease },
                whoDoesWhat,
        teamMessages,
              ],
            },
          ]
        : null;

  // Menu rangé en 7 entrées (Aujourd'hui, Livraisons, Partenaires, Clients, Argent, Équipe et flotte, Réglages ;
  // écran validé le 25/12). Toutes les pages restent dans leur groupe et dans « Aller à… ». Chaque groupe se replie ; on ne garde que les entrées permises au rôle,
  // et un groupe vide disparaît. Dispatcheur : opérations et livreurs ; managerin : + clients et partenaires.
  const notDispatcher = role !== "DISPATCHER";
  type Entry = NavItem & { show?: boolean };
  const group = (title: string | undefined, entries: Entry[]): NavGroup => ({ title, items: entries.filter((e) => e.show !== false) });
  const nav: NavGroup[] = (
    backOfficeNav ?? [
      group(undefined, [{ href: "/admin", label: "Aujourd'hui", icon: "home", exact: true }]),
      group("Livraisons", [
        { href: "/admin/dispatch", label: "Répartition", icon: "dispatch", count: counts?.toDispatch, badges: badges.dispatch },
        { href: "/admin/commandes", label: "Commandes", icon: "orders", count: counts?.newOrders, badges: badges.orders },
        { href: "/admin/colis", label: "Colis", icon: "box", badges: badges.parcels },
        // Appels dans l'appli avec livreurs, restaurants, boutiques et marchands (écran validé le 28/12).
        { href: "/admin/appels", label: "Appels", icon: "phone" },
        { href: "/admin/repas-planifies", label: "Repas planifiés", icon: "clock", show: notDispatcher },
        { href: "/admin/bilan", label: "Bilan du jour", icon: "shield", show: director },
        { href: "/admin/services/demandes", label: "Demandes services", icon: "grid" },
        { href: "/admin/zed", label: "Zed", icon: "car", count: counts?.zedToReview, badges: badges.zed, show: director },
        { href: "/admin/ecole", label: "Transport scolaire", icon: "user", count: counts?.schoolPending, badges: badges.school, show: director },
        { href: "/admin/logistique", label: "Logistique", icon: "box", show: director },
        { href: "/admin/services", label: "Catalogue des services", icon: "grid", exact: true, show: director },
      ]),
      group("Partenaires", [
        { href: "/admin/candidatures", label: "Candidatures", icon: "bell", count: counts?.pendingVendors, badges: badges.vendors, show: director },
        { href: "/admin/restaurants", label: "Restaurants", icon: "store", badges: badges.restaurants, show: director },
        { href: "/admin/partenaires", label: "Restaurants et boutiques", icon: "store", badges: badges.restaurants, show: manager },
        { href: "/admin/marchands", label: "Boutiques (marchands)", icon: "bag", show: director },
        { href: "/admin/partenaires-api", label: "Partenaires API", icon: "globe", show: director },
      ]),
      group("Clients", [
        { href: "/admin/demandes", label: "Demandes", icon: "phone", count: counts?.openRequests, badges: badges.requests, show: notDispatcher },
        { href: "/admin/crm", label: "Suivi CRM", icon: "team", count: counts?.crmDue, badges: badges.crm, show: notDispatcher },
        { href: "/admin/crm/prospects", label: "Prospects", icon: "pin", show: notDispatcher },
        { href: "/admin/entreprises", label: "Entreprises", icon: "team", show: notDispatcher },
        { href: "/admin/envois-groupes", label: "Envois groupés WhatsApp", icon: "send", show: notDispatcher },
        { href: "/admin/promotions", label: "Promotions", icon: "tag", show: director },
        { href: "/admin/zedeka-plus", label: "Zedeka+", icon: "tag", show: director },
        { href: "/admin/publicites", label: "Publicités", icon: "globe", show: director },
        { href: "/admin/mises-en-avant", label: "Mises en avant", icon: "globe", show: director },
        { href: "/admin/bibliotheque", label: "Bibliothèque photos", icon: "menu", show: director },
        { href: "/admin/nouveautes", label: "Nouveautés", icon: "reel", show: director },
      ]),
      group("Argent", [
        { href: "/admin/finances", label: "Finances", icon: "wallet", count: counts?.cashOrders, badges: badges.finances, show: director },
        { href: "/admin/portefeuilles", label: "Portefeuilles", icon: "wallet", show: director },
        { href: "/admin/comptabilite", label: "Comptabilité", icon: "receipt", count: counts?.payrollToPay, badges: badges.accounting, show: director },
        { href: "/admin/rapport", label: "Rapport", icon: "chart", show: director },
        { href: "/admin/indicateurs", label: "Indicateurs (KPI)", icon: "chart", show: director },
      ]),
      group("Équipe et flotte", [
        whoDoesWhat,
        teamMessages,
        { href: "/admin/livreurs", label: "Livreurs", icon: "rider", count: counts?.pendingDrivers, badges: badges.drivers },
        { href: "/admin/motos", label: "Parc motos", icon: "rider" },
        { href: "/admin/leasing", label: "Leasing motos", icon: "wallet", count: counts?.leasePayments, badges: badges.lease, show: director },
        { href: "/admin/recharge", label: "Recharge", icon: "fire", show: director },
        { href: "/admin/assurance", label: "Assurance et crédit", icon: "shield", show: director },
        { href: "/admin/defis", label: "Défis livreurs", icon: "chart", show: director },
        { href: "/admin/equipe", label: "Comptes de l'équipe", icon: "user", show: director },
        { href: "/admin/rh", label: "Ressources humaines", icon: "team", count: counts?.hrLeaves, badges: badges.hr, show: director },
      ]),
      group("Réglages", [
        { href: "/admin/reglages", label: "Réglages", icon: "settings", show: director },
        { href: "/admin/zones", label: "Zones", icon: "map", show: director },
        { href: "/admin/sante", label: "Santé", icon: "shield", show: director },
        { href: "/admin/performance", label: "Performance de l'appli", icon: "clock", show: director },
        { href: "/admin/versions", label: "Versions des applis", icon: "phone", show: director },
        { href: "/admin/serveurs-locaux", label: "Serveurs locaux", icon: "globe", show: director },
        { href: "/admin/montres", label: "Montres des serveurs", icon: "watch", show: director },
        { href: "/admin/ecrans", label: "Écran du bureau", icon: "chart", show: director },
        { href: "/admin/mobile", label: "Appli mobile", icon: "phone", show: director },
        { href: "/admin/mdm", label: "Parc mobile", icon: "phone", show: director },
      ]),
    ]
  ).filter((g) => g.items.length > 0);

  const teamNav: NavGroup[] = [{ title: "Équipe", items: [whoDoesWhat, teamMessages, { href: "/admin/appels", label: "Appels", icon: "phone" }] }];

  return (
    <Shell
      area={teamApp ? "Équipe" : "Admin"}
      nav={teamApp ? teamNav : nav}
      collapsible
      mobileNav={
        teamApp
          ? TEAM_APP_PAGES
          : role === "ACCOUNTANT"
          ? ["/admin/comptabilite", "/admin/finances", "/admin/rapport", "/admin/qui-fait-quoi"]
          : role === "HR"
            ? ["/admin/rh", "/admin/qui-fait-quoi"]
            : role === "SECRETARY"
              ? ["/admin/demandes", "/admin/commandes", "/admin/crm", "/admin/qui-fait-quoi"]
              : role === "FIELD"
                ? ["/admin/crm/prospects", "/admin/crm", "/admin/qui-fait-quoi"]
                : role === "VIDEO"
                  ? ["/admin/qui-fait-quoi", "/admin/messages-equipe"]
            : ["/admin", "/admin/dispatch", "/admin/commandes", director ? "/admin/restaurants" : manager ? "/admin/demandes" : "/admin/livreurs"]
      }
      userName={staff?.id ? staff.name : "Direction"}
      userRole={staff?.id ? ROLE_LABEL[staff.role] : "Directeur des opérations"}
      onLogout={() => setToken(null)}
      searchPlaceholder={backOfficeHome || teamApp ? undefined : "Rechercher une commande (code, nom, téléphone)"}
      onSearch={backOfficeHome || teamApp ? undefined : (q) => router.push(`/admin/commandes?q=${encodeURIComponent(q)}`)}
      headerActions={<NotificationCenter role={staff?.role} />}
    >
      {callBanner}
      {children}
    </Shell>
  );
}
