"use client";

import AppUpdate from "@/components/AppUpdate";
import type { UpdateLevel, VersionReport } from "@/lib/appVersion";
import { IncomingCallBanner } from "@/components/VoiceCall";
import type { IncomingCall } from "@/lib/voiceCall";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components/panel/icons";
import ConnectionBanner from "@/components/panel/ConnectionBanner";
import Shell, { type NavGroup } from "@/components/panel/Shell";
import { OpenSwitch, OrderAlarm, PushBanner, useWakeLock, type OpenState } from "@/components/panel/partner";
import { restaurantClient } from "@/lib/partnerClients";
import { AuthError, getRestaurantName, getRestaurantRole, getRestaurantToken, getSessionEnds, logout, markServing, onSessionLost, restaurantFetch, ROLE_LABEL, toLogin, type Me, type RestaurantRole } from "@/lib/restaurant";
import { isNetworkError, markFailed, markOk } from "@/lib/panelCache";
import { RestaurantRoleContext } from "./RestaurantRole";
import SessionLost from "./SessionLost";
import { PulseLostAlarm, SessionEnding } from "./SessionWatch";
import TableCallsAlarm from "./TableCallsAlarm";
import { useAlarmAccept } from "./AlarmAccept";
import { tr } from "@/lib/i18n";
import KitchenAutoPrint from "./KitchenAutoPrint";
import { useT } from "@/lib/i18n/client";
import { isPosMode } from "./caisse/mode";
import { onPulseRefresh, pendingIds, publishPulse, type Pulse, type PulseCounts } from "./pulse";
import { adaptiveInterval, onRealtime, ticketFrom, useRealtime } from "@/lib/realtime";

const reportVersion = (body: VersionReport) => restaurantFetch<{ level: UpdateLevel }>("/app-version", { method: "POST", body });

// Appel de l'équipe Zedeka qui sonne (src/directCall.ts) : tous les comptes du commerce le voient.
const readRestaurantIncoming = () => restaurantFetch<IncomingCall | null>("/calls/incoming");

type Counts = PulseCounts;

export default function RestaurantShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [counts, setCounts] = useState<Counts | null>(null);
  // Commandes en attente (identifiants) : l'alarme sonne pour chacune tant qu'elle n'a pas été ouverte.
  const [pending, setPending] = useState<string[]>([]);
  // Dernier pouls réussi (alarme « connexion perdue ») et heure de fin de la session (bandeau de la veille).
  const [lastPulseOk, setLastPulseOk] = useState(() => Date.now());
  const [sessionEnds, setSessionEnds] = useState<number | null>(null);
  const [name, setName] = useState("Restaurant");
  const [ready, setReady] = useState(false);
  // Session fermée pendant que l'écran servait : écran plein qui sonne, au lieu d'une page qui a l'air normale.
  const [lost, setLost] = useState(false);
  const lastPending = useRef<Set<string> | null>(null);
  const login = pathname === "/restaurant/connexion" || pathname === "/restaurant/mot-de-passe";
  // Mode caisse : plein écran, sans menu ; il a sa propre alerte de nouvelle commande.
  const pos = pathname === "/restaurant/caisse";
  // Vente au comptoir : plein écran aussi (version validée le 30/12), avec l'alerte de nouvelle commande du mode complet.
  const counterScreen = pathname === "/restaurant/caisse/nouvelle";
  const [status, setStatus] = useState<OpenState | null>(null);
  const [role, setRole] = useState<RestaurantRole>("OWNER");
  const [memberName, setMemberName] = useState<string | null>(null);
  // Type de commerce : la caisse et les tables servent au restaurant, les bannières à la boutique.
  const [kind, setKind] = useState<"RESTAURANT" | "SHOP">("RESTAURANT");
  const shop = kind === "SHOP";
  // Vidéos Nouveautés : la page n'apparaît que si l'équipe l'a activée pour ce commerce.
  const [reels, setReels] = useState(false);
  // Modules en option : visibles seulement quand l'équipe les a allumés dans le backoffice.
  const [mods, setMods] = useState({ kiosk: false, counter: false, reservations: false, feedback: false, live: false, stock: false, kitchen: false, watches: false });
  const t = useT();
  const loadStatus = () =>
    restaurantFetch<Me>("/me").then((me) => {
      setStatus(me);
      setRole(me.account.role);
      setMemberName(me.account.role === "OWNER" ? null : me.account.name);
      setKind(me.kind === "SHOP" ? "SHOP" : "RESTAURANT");
      setReels(!!me.reelsEnabled);
      setMods({ kiosk: !!me.kioskEnabled, counter: !!me.counterEnabled, reservations: !!me.reservationsEnabled, feedback: !!me.feedbackEnabled, live: !!me.liveEnabled, stock: !!me.stockEnabled, kitchen: !!me.kitchenStockEnabled, watches: !!me.watchesEnabled });
    }, () => {});
  useWakeLock(ready);
  // Temps réel : le pouls est relu dès qu'une commande du restaurant change (nouvelle, annulée, livreur…).
  useRealtime(ready && !login ? ticketFrom(restaurantFetch) : null);
  const quickAccept = useAlarmAccept(ready && !login && counts ? pending : undefined);

  useEffect(() => {
    if (login) return;
    if (!getRestaurantToken()) {
      router.replace("/restaurant/connexion");
      return;
    }
    // Le mode caisse choisi sur cet appareil s'ouvre directement à la place du tableau de bord.
    if (pathname === "/restaurant" && isPosMode()) router.replace("/restaurant/caisse");
    setName(getRestaurantName() ?? "Restaurant");
    setRole(getRestaurantRole());
    setReady(true);
    setLastPulseOk(Date.now());
    // Un seul appel régulier (le pouls) : compteurs, appels des tables et version des commandes en cours.
    // Seules les erreurs de la lecture sont rattrapées (2e argument de then) : une erreur dans le traitement du pouls
    // n'est pas prise pour une coupure réseau, elle remonte.
    const load = () =>
      restaurantFetch<Pulse>("/pulse").then(
        (p) => {
          markOk();
          markServing();
          setLastPulseOk(Date.now());
          setSessionEnds(getSessionEnds());
          publishPulse(p);
          const c = p.counts;
          const ids = pendingIds(p);
          // Nouvelle commande : un identifiant pas encore vu (pas seulement un compte qui monte).
          if (lastPending.current && ids.some((id) => !lastPending.current!.has(id))) {
            window.dispatchEvent(new Event("zedeka:new-order"));
          }
          lastPending.current = new Set(ids);
          setPending((prev) => (prev.join(",") === ids.join(",") ? prev : ids));
          setCounts(c);
          document.title = `${c.PENDING ? `(${c.PENDING}) ` : ""}${tr("Espace commerce")} – Zedeka`;
        },
        (e) => {
          // Réseau coupé : le bandeau « Connexion perdue depuis X min » s'affiche, les lectures continuent ; sans pouls
          // réussi depuis 1 min, PulseLostAlarm sonne.
          if (isNetworkError(e)) return markFailed();
          if (!(e instanceof AuthError) || stopped) return;
          // Plus de session : inutile de continuer à lire. Déjà en service sur cette page : on prévient fort ;
          // page qui vient de s'ouvrir (le matin) : directement la connexion.
          stop();
          toLogin(router);
        },
      );
    let stopped = false;
    load();
    loadStatus();
    // 5 s sans temps réel : l'alarme des tables et des nouvelles commandes sonne vite, même avec l'onglet en
    // arrière-plan. Temps réel ouvert : le serveur signale chaque commande, relecture de secours toutes les 20 s.
    const stopTimer = adaptiveInterval(load, 5_000, 10_000);
    const stopRefresh = onPulseRefresh(load);
    const stopLive = onRealtime(load);
    const stopLost = onSessionLost(() => {
      stop();
      setLost(true);
    });
    window.addEventListener("zedeka:orders-changed", load);
    window.addEventListener("zedeka:settings-changed", loadStatus);
    const stop = () => {
      stopped = true;
      stopTimer();
      stopRefresh();
      stopLive();
      window.removeEventListener("zedeka:orders-changed", load);
      window.removeEventListener("zedeka:settings-changed", loadStatus);
    };
    return () => {
      stop();
      stopLost();
      setLost(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- la redirection ne compte qu'à l'ouverture
  }, [login, router]);

  // La caissière n'ouvre que les commandes, le mode caisse et son compte : les autres pages la renvoient aux commandes.
  // Le serveur n'ouvre que « Mes tables », son compte et « Appeler Zedeka ».
  const waiter = role === "WAITER";
  const cashierBlocked =
    !login &&
    ((role === "CASHIER" && !/^\/restaurant\/(commandes|caisse|compte|livraison|reservations|appels|talkie)(\/|$)/.test(pathname)) ||
      (waiter && !/^\/restaurant\/(mes-tables|compte|appels|talkie)(\/|$)/.test(pathname)));
  useEffect(() => {
    if (cashierBlocked) router.replace(waiter ? "/restaurant/mes-tables" : "/restaurant/commandes");
  }, [cashierBlocked, waiter, router]);
  // Page d'un outil pas encore ouvert : direction « Bientôt » au lieu d'un bandeau rouge (écran validé le 25/12).
  const soonBlocked =
    !!status &&
    !cashierBlocked &&
    ((/^\/restaurant\/avis(\/|$)/.test(pathname) && !mods.feedback) ||
      (/^\/restaurant\/live(\/|$)/.test(pathname) && !mods.live) ||
      (/^\/restaurant\/stock(\/|$)/.test(pathname) && !mods.stock) ||
      (/^\/restaurant\/stock-cuisine(\/|$)/.test(pathname) && !mods.kitchen) ||
      (/^\/restaurant\/montres(\/|$)/.test(pathname) && !mods.watches) ||
      (/^\/restaurant\/videos(\/|$)/.test(pathname) && !reels));
  useEffect(() => {
    if (soonBlocked) router.replace("/restaurant/bientot");
  }, [soonBlocked, router]);

  // Connexion : plein écran, comme celles du client et du livreur (refonte du 02/01) ; mot de passe oublié : inchangé.
  if (pathname === "/restaurant/connexion") return <main className="min-h-screen bg-surface">{children}</main>;
  if (login) return <div className="mx-auto max-w-2xl px-4 py-6">{children}</div>;
  if (lost) return <SessionLost />;
  const watch = ready && (
    <>
      <SessionEnding ends={sessionEnds} />
      <PulseLostAlarm lastOk={lastPulseOk} />
    </>
  );
  if (pos || counterScreen)
    return (
      <>
        <ConnectionBanner />
        {watch}
        {ready && (
          <div className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-xl">
            <PushBanner api={restaurantClient} what="nouvelle commande" />
          </div>
        )}
        {ready && <TableCallsAlarm />}
        {ready && !waiter && <KitchenAutoPrint />}
        {ready && <IncomingCallBanner read={readRestaurantIncoming} />}
        {ready && <AppUpdate report={reportVersion} />}
        <RestaurantRoleContext.Provider value={role}>{ready && !cashierBlocked ? children : null}</RestaurantRoleContext.Provider>
        {counterScreen && ready && counts && !waiter && (
          <OrderAlarm area="restaurant" pending={pending} label={(n) => (n > 1 ? t("{n} nouvelles commandes", { n }) : t("Nouvelle commande"))} onView={() => router.push("/restaurant/commandes")} quick={quickAccept} />
        )}
      </>
    );

  const active = counts ? counts.CONFIRMED + counts.PREPARING : undefined;
  const cashier = role === "CASHIER";
  const orders: NavGroup = {
    title: "Commandes",
    items: [
      ...(shop ? [] : [{ href: "/restaurant/caisse", label: "Mode caisse", icon: "receipt" as const }]),
      // Client présent au comptoir : la commande est saisie ici et part en cuisine.
      ...(mods.counter ? [{ href: "/restaurant/caisse/nouvelle", label: shop ? "Vente comptoir" : "Vente au comptoir", icon: "plus" as const }] : []),
      ...(mods.reservations ? [{ href: "/restaurant/reservations", label: "Réservations", icon: "clock" as const }] : []),
      // Vente en live (gérant et manageuse) : paniers notés pendant un live TikTok, avec un code par acheteur.
      ...(mods.live && !cashier ? [{ href: "/restaurant/live", label: "Vente en live", icon: "reel" as const }] : []),
      { href: "/restaurant/commandes", label: "Commandes", icon: "orders", count: counts?.PENDING },
      { href: "/restaurant/commandes?statut=PREPARING", label: shop ? "En préparation" : "En cuisine", icon: "fire", count: active },
      // Client venu par téléphone ou WhatsApp : la livraison est enregistrée ici.
      { href: "/restaurant/livraison", label: "Nouvelle livraison", icon: "dispatch" },
      // La caissière suit aussi les commandes prêtes, que le livreur ou le client vient chercher.
      ...(cashier ? [{ href: "/restaurant/commandes?statut=READY", label: "Prêtes", icon: "bag" as const, count: counts?.READY }] : []),
    ],
  };
  // « Appeler Zedeka » (src/directCall.ts) : pour tous les comptes, caissière comprise.
  const account: NavGroup = {
    title: "Compte",
    items: [
      // Appels (src/directCall.ts) : Zedeka et les collègues du restaurant ; talkie entre équipiers (src/teamVoice.ts).
      { href: "/restaurant/appels", label: "Appels", icon: "phone" },
      { href: "/restaurant/talkie", label: "Talkie", icon: "mic" },
      { href: "/restaurant/compte", label: "Mon compte", icon: "user" },
      // Imprimantes de tickets de cette tablette (Wi-Fi, Ethernet, Bluetooth, USB) : la caissière aussi.
      { href: "/restaurant/imprimantes", label: "Imprimantes", icon: "print" },
    ],
  };
  // Caissière : commandes seulement. Serveur : ses tables. Gérant et manageuse : tout l'espace, avec l'équipe.
  const myTables: NavGroup = { title: "Service", items: [{ href: "/restaurant/mes-tables", label: "Mes tables", icon: "bell", count: counts?.READY || undefined }] };
  const nav: NavGroup[] = waiter
    ? [myTables, account]
    : cashier
    ? [orders, account]
    : [
        { items: [{ href: "/restaurant", label: "Tableau de bord", icon: "home", exact: true }] },
        orders,
        {
          title: shop ? "Boutique" : "Restaurant",
          items: [
            { href: "/restaurant/carte", label: shop ? "Articles" : "Carte", icon: "menu" },
            ...(mods.stock ? [{ href: "/restaurant/stock", label: "Stock", icon: "box" as const }] : []),
            ...(mods.kitchen && !shop ? [{ href: "/restaurant/stock-cuisine", label: "Stock cuisine", icon: "box" as const }] : []),
            ...(shop
              ? [{ href: "/restaurant/bannieres", label: "Bannières", icon: "grid" as const }]
              : [{ href: "/restaurant/tables", label: "Tables et QR codes", icon: "qr" as const }]),
            ...(reels ? [{ href: "/restaurant/videos", label: "Vidéos Nouveautés", icon: "reel" as const }] : []),
            { href: "/restaurant/partager", label: "Commandez chez nous", icon: "share" },
            { href: "/restaurant/reglages", label: "Horaires et réglages", icon: "settings" },
            { href: "/restaurant/releves", label: "Relevés", icon: "wallet" },
            { href: "/restaurant/depenses", label: "Dépenses et bénéfice", icon: "wallet" },
            ...(mods.feedback ? [{ href: "/restaurant/avis", label: "Avis clients", icon: "comment" as const }] : []),
            { href: "/restaurant/livreurs", label: "Mes livreurs", icon: "heart" },
            { href: "/restaurant/equipe", label: "Équipe", icon: "team" },
            // Montres des serveurs (module) : ajout, code d'appairage et attribution à un serveur.
            ...(mods.watches && !shop ? [{ href: "/restaurant/montres", label: "Montres des serveurs", icon: "watch" as const }] : []),
          ],
        },
        // Outils pas encore ouverts : une seule entrée « Bientôt », en bas (écran validé le 25/12).
        { title: "Bientôt", items: [{ href: "/restaurant/bientot", label: "Avis, réservations…", icon: "grid" }] },
        account,
      ];

  return (
    <RestaurantRoleContext.Provider value={role}>
    <Shell
      area={shop ? "Boutique" : "Restaurant"}
      nav={nav}
      mobileNav={waiter ? ["/restaurant/mes-tables", "/restaurant/talkie", "/restaurant/appels", "/restaurant/compte"] : cashier ? ["/restaurant/commandes", "/restaurant/commandes?statut=PREPARING", "/restaurant/commandes?statut=READY", "/restaurant/compte"] : // Vente au comptoir active : elle prend la place des réglages dans la barre du bas (réglages dans « Plus »).
        mods.counter ? ["/restaurant", "/restaurant/commandes", "/restaurant/caisse/nouvelle", "/restaurant/carte"]
        : ["/restaurant", "/restaurant/commandes", "/restaurant/carte", "/restaurant/reglages"]}
      userName={memberName ? `${memberName} · ${name}` : name}
      userRole={ROLE_LABEL[role]}
      onLogout={logout}
      searchPlaceholder="Rechercher une commande (code, nom, téléphone)"
      onSearch={(q) => router.push(`/restaurant/commandes?q=${encodeURIComponent(q)}`)}
      accountHref="/restaurant/compte"
      headerActions={
        waiter ? undefined : (
          <>
            {/* Vente au comptoir toujours à portée, comme en mode caisse (demande du 30/12). */}
            {mods.counter && pathname !== "/restaurant/caisse/nouvelle" && (
              <Link
                href="/restaurant/caisse/nouvelle"
                className="hidden h-9 shrink-0 items-center gap-1.5 rounded-full bg-emerald-600 px-3 text-sm font-semibold text-white sm:flex"
              >
                <Icon name="plus" className="h-4 w-4" />
                {t(shop ? "Vente comptoir" : "Vente au comptoir")}
              </Link>
            )}
            {/* Écran cuisine (tableau nouvelles / en cuisine / prêtes), comme le bouton de la tablette. */}
            {!shop && (
              <Link
                href="/restaurant/caisse?vue=tableau"
                className="hidden h-9 shrink-0 items-center gap-1.5 rounded-full border border-stone-300 bg-surface px-3 text-sm font-semibold sm:flex"
              >
                <Icon name="fire" className="h-4 w-4" />
                {t("Cuisine")}
              </Link>
            )}
            {!cashier && <OpenSwitch api={restaurantClient} state={status} onChange={loadStatus} />}
          </>
        )
      }
      overlay={
        ready && counts && !waiter ? (
          <OrderAlarm area="restaurant" pending={pending} label={(n) => (n > 1 ? t("{n} nouvelles commandes", { n }) : t("Nouvelle commande"))} onView={() => router.push("/restaurant/commandes")} quick={quickAccept} />
        ) : null
      }
    >
      {watch}
      {ready && <PushBanner api={restaurantClient} what="nouvelle commande" />}
      {ready && <TableCallsAlarm />}
      {ready && !waiter && <KitchenAutoPrint />}
      {ready && <IncomingCallBanner read={readRestaurantIncoming} />}
        {ready && <AppUpdate report={reportVersion} />}
      {ready && !cashierBlocked ? children : null}
    </Shell>
    </RestaurantRoleContext.Provider>
  );
}
