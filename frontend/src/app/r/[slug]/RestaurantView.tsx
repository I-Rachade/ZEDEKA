"use client";

import { DialogBox } from "@/components/DialogBox";
import TableBellButton, { TableBellProvider, TableServiceHero } from "./TableBell";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { rememberVia } from "@/lib/directVia";
import { Icon } from "@/components/panel/icons";
import { daySummary, WEEK } from "@/components/panel/OpeningHoursEditor";
import { DAYS } from "@/lib/restaurant";
import { fcfa, offLabel, soldOut, type BellSize, type MenuItem, type ParcelPricing, type Restaurant, type ZoneServiceInfo } from "@/lib/api";
import { useDeliveryFee } from "@/lib/deliveryQuote";
import { distanceKm, km, restorePosition, usePosition, useSession } from "@/lib/customer";
import { publicAddress } from "@/lib/address";
import { useT } from "@/lib/i18n/client";
import { FAVORITES_KEY, useStored, writeStored } from "@/lib/device";
import { dishArt } from "@/lib/pattern";
import ItemDialog from "./ItemDialog";
import { describe, fromPrice, unitPrice, useRestaurantCart } from "./useRestaurantCart";
import { THUMB_SIDE, thumbOf } from "@/lib/media";
import { CategoryThumb, CategoryTiles, DishCard, PromoTicket, StatsRow } from "./MenuParts";

type Cart = ReturnType<typeof useRestaurantCart>;

const slugOf = (c: string) =>
  `cat-${c
    .toLowerCase()
    .normalize("NFD")
    .replace(/[^a-z0-9]+/g, "-")}`;

// Horaires de la semaine, repliés : la ligne du jour reste visible. Lomé est à UTC+0, le jour UTC est le jour local.
function WeekHours({ hours }: { hours: { day: number; open: string; close: string }[] }) {
  const t = useT();
  const [today, setToday] = useState<number | null>(null);
  useEffect(() => setToday(new Date().getUTCDay()), []);
  if (hours.length === 0) return null;
  const line = (day: number) => daySummary(hours, day) || t("Fermé");
  return (
    <details className="group mt-3 rounded-xl bg-stone-50 px-3 py-2 text-sm text-stone-700">
      <summary className="flex cursor-pointer list-none items-center gap-2 font-medium">
        <Icon name="clock" className="h-4 w-4" />
        {today === null ? t("Horaires d'ouverture") : t("Aujourd'hui : {hours}", { hours: line(today) })}
        <span className="ml-auto text-xs text-emerald-700 group-open:hidden">{t("Voir la semaine")}</span>
      </summary>
      <ul className="mt-2 space-y-1">
        {WEEK.map((day) => (
          <li key={day} className={`flex justify-between gap-3 ${day === today ? "font-semibold text-ink" : ""}`}>
            <span>{t(DAYS[day])}</span>
            <span className="text-right">{line(day)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

// Page d'un restaurant : en-tête, onglets de catégories qui suivent le défilement, plats en grille,
// panier fixe à droite sur grand écran et barre en bas sur téléphone.
// table : carte ouverte depuis le QR code d'une table (commande sur place, servie à table), ou depuis la borne de
// commande du restaurant (kiosk : le client commande seul et paie au comptoir ; number vaut 0).
// focus, bellSize, waiter, services : réglages de la zone de la table (mise en avant du service, taille du bouton
// « Appeler », prénom du serveur, services proposés).
export type TableContext = {
  number: number;
  zone?: string;
  token: string;
  calls?: boolean;
  kiosk?: boolean;
  focus?: "MENU" | "SERVICE";
  bellSize?: BellSize;
  waiter?: string | null;
  hasWaiter?: boolean;
  services?: ZoneServiceInfo[];
};

// pricing : tarif des repas (réglages), pour l'aperçu du prix de la livraison selon la distance du client.
export default function RestaurantView({
  restaurant,
  table,
  pricing = null,
}: {
  restaurant: Restaurant;
  table?: TableContext;
  pricing?: ParcelPricing | null;
}) {
  const cart = useRestaurantCart(restaurant);
  const position = usePosition();
  // Position du client relevée dès l'ouverture de la page (le téléphone demande son accord la première fois) : le prix de
  // la livraison s'affiche tout de suite pour sa distance au restaurant. Refus ou GPS éteint : dernière position connue,
  // sinon « dès » le minimum. À table, rien à livrer.
  useEffect(() => {
    if (!table) void restorePosition();
  }, [table]);
  // Arrivé par l'affiche QR ou le lien du commerce (kit « Commandez chez nous ») : l'origine suit la commande.
  useEffect(() => {
    if (!table) rememberVia(restaurant.slug, window.location.search);
  }, [table, restaurant.slug]);
  const distance = position ? distanceKm(position, restaurant) : null;
  // Prix de la livraison : les frais exacts pour la distance entre la position du client et le restaurant, comme à la
  // caisse (pas de zone). Sans position : « dès » la 1re tranche.
  const { fee, from: feeFrom, tooFar } = useDeliveryFee(restaurant.slug, table ? null : position, restaurant, pricing);
  // Recherche dans la carte, et rubriques dépliées (« → » : tous les plats en grille au lieu du carrousel).
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string[]>([]);
  const [opened, setOpened] = useState<MenuItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const open = restaurant.availability.open;
  // Partenaire « sur place seulement » : la carte se consulte, mais on ne commande que depuis le QR d'une table ou la borne.
  const onSiteOnly = !table && restaurant.onlineOrders === false;
  const canOrder = open && !onSiteOnly;
  // Commerce de type Boutique : mêmes écrans, avec les mots d'une boutique (article au lieu de plat).
  const shop = restaurant.kind === "SHOP";
  const t = useT();
  const router = useRouter();
  const favorites = useStored<string[]>(FAVORITES_KEY) ?? [];
  const favorite = favorites.includes(restaurant.slug);
  const toggleFavorite = () => writeStored(FAVORITES_KEY, favorite ? favorites.filter((s) => s !== restaurant.slug) : [restaurant.slug, ...favorites]);
  // La première bannière image du commerce sert de couverture, en entier sur toute la largeur (le serveur la met dans coverUrl).
  const allBanners = restaurant.banners ?? [];
  const coverBanner = allBanners.find((b) => b.kind === "IMAGE") ?? null;
  // Sans photo : l'illustration de sa cuisine, d'après ses rubriques (écran validé le 25/12 : toujours une couverture).
  const cover = coverBanner?.url ?? restaurant.coverUrl ?? dishArt(restaurant.name, ...restaurant.menuItems.slice(0, 6).map((m) => m.category));
  // Les autres bannières restent dans le carrousel sous la fiche, sans répéter celle du haut.
  const banners = coverBanner ? allBanners.filter((b) => b.id !== coverBanner.id) : allBanners;
  // Pourcentage sur toute la carte, sans minimum : prix remisés, l'ancien barré (le serveur applique la remise).
  // Seulement pour qui peut l'avoir (audit du 15 décembre 2026) : code épuisé, ou réservé aux comptes pour un
  // visiteur sans compte : prix normaux.
  const session = useSession();
  const promoUsable = !!restaurant.promo && !restaurant.promo.maxUsesReached && !((restaurant.promo.perCustomer ?? 0) > 0 && !session);
  const pct = promoUsable && restaurant.promo?.kind === "PERCENT" && !restaurant.promo.minSubtotal && !restaurant.promo.maxDiscount ? restaurant.promo.value : 0;
  const struck = pct > 0;
  const reduced = (price: number) => (pct ? Math.round((price * (100 - pct)) / 100) : price);
  const facts = [restaurant.zone ? restaurant.zone.name.split(" (")[0] : null, distance !== null ? t("à {km} de vous", { km: km(distance) }) : null].filter(Boolean);

  const categories = useMemo(() => {
    const groups = new Map<string, MenuItem[]>();
    for (const item of restaurant.menuItems) groups.set(item.category, [...(groups.get(item.category) ?? []), item]);
    // Plats les plus commandés ces 60 derniers jours (calculés par l'API) : rubrique en tête, ils restent aussi dans
    // leur propre rubrique.
    const byId = new Map(restaurant.menuItems.map((m) => [m.id, m]));
    const popular = (restaurant.popularIds ?? []).map((id) => byId.get(id)).filter((m): m is MenuItem => !!m);
    // Plat du jour (menu du jour) servi aujourd'hui : rubrique tout en haut, il reste aussi dans sa rubrique.
    const today = new Date().getUTCDay();
    const ofDay = restaurant.menuItems.filter((m) => m.dishOfDay && (!m.serveDays || m.serveDays.split(",").map(Number).includes(today)));
    const head: [string, MenuItem[]][] = [
      ...(ofDay.length ? [[t("Plat du jour"), ofDay] as [string, MenuItem[]]] : []),
      ...(popular.length ? [[t("Les plus commandés"), popular] as [string, MenuItem[]]] : []),
    ];
    return [...head, ...groups];
  }, [restaurant.menuItems, restaurant.popularIds, t]);
  const fold = (v: string) => v.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const searching = query.trim() !== "";
  const found = searching ? restaurant.menuItems.filter((m) => fold(`${m.name} ${m.description ?? ""} ${m.category}`).includes(fold(query.trim()))) : null;
  const goTo = (c: string) => {
    setActive(c);
    document.getElementById(slugOf(c))?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const priceOf = (item: MenuItem) => (item.variants.length ? t("dès {price}", { price: fcfa(reduced(fromPrice(item))) }) : fcfa(reduced(item.price)));
  const struckOf = (item: MenuItem) => (struck ? fcfa(item.variants.length ? fromPrice(item) : item.price) : null);

  // Onglet actif = la catégorie en haut de l'écran.
  const [active, setActive] = useState(categories[0]?.[0] ?? "");
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.getAttribute("data-category") ?? "");
      },
      { rootMargin: "-120px 0px -60% 0px" },
    );
    document.querySelectorAll("[data-category]").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [categories, searching]);
  useEffect(() => {
    // Défilement horizontal des onglets seulement : scrollIntoView ferait aussi descendre la page jusqu'aux onglets.
    const bar = tabs.current;
    const tab = bar?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(active)}"]`);
    if (bar && tab) bar.scrollTo({ left: tab.offsetLeft - (bar.clientWidth - tab.offsetWidth) / 2, behavior: "smooth" });
  }, [active]);

  useEffect(() => {
    if (!added) return;
    const timer = setTimeout(() => setAdded(null), 1800);
    return () => clearTimeout(timer);
  }, [added]);

  // Lien direct vers un plat (?plat=<id>, depuis une vidéo « Nouveautés ») : sa fiche s'ouvre tout de suite.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("plat");
    const item = wanted ? restaurant.menuItems.find((m) => m.id === wanted) : undefined;
    if (item) setOpened(item);
  }, [restaurant.menuItems]);

  // « + » ajoute en un geste : taille la moins chère (la plus courante), sans supplément, choix uniques déjà faits.
  // La fiche ne s'ouvre que s'il reste une vraie question (choix à plusieurs réponses) ou un plat épuisé ; toucher le
  // nom ou la photo l'ouvre toujours pour changer la taille ou ajouter un supplément.
  function quickAdd(item: MenuItem) {
    const groups = item.options ?? [];
    // Choix à faire (sauce, accompagnement obligatoire…) : on ouvre la fiche du plat.
    const mustPick =
      (item.requiredGroups ?? []).some((r) => item.addons.some((a) => a.group?.trim() === r)) ||
      (item.choiceLimits ?? []).some((l) => l.min > 0 && item.addons.some((a) => a.group?.trim() === l.group)) ||
      !!item.unitName;
    // Une seule réponse encore disponible : prise d'office ; aucune (toutes épuisées) : la fiche le montre.
    if (soldOut(item) || mustPick || groups.some((g) => g.values.length !== 1)) return setOpened(item);
    const variant = item.variants.length ? item.variants.reduce((a, v) => (v.price < a.price ? v : a)) : undefined;
    const label = variant && item.variants.length > 1 ? `${item.name} (${variant.name})` : item.name;
    if (cart.add(item, variant?.id, [], 1, groups.map((g) => g.values[0]))) {
      setAdded(label);
      if ("vibrate" in navigator) navigator.vibrate?.(15);
    }
  }

  // Plat en ligne (rubrique dépliée, résultats de recherche) : nom, description et prix à gauche, photo et « + » à droite.
  const row = (item: MenuItem) => {
                  const n = cart.countFor(item.id);
                  return (
                    <li key={item.id} className="flex gap-3 py-4 lg:border-b lg:border-stone-200/80">
                      <button type="button" onClick={() => setOpened(item)} className="min-w-0 flex-1 text-left" aria-label={t("Voir {name}", { name: item.name })}>
                        <span className="block text-[17px] font-semibold leading-snug">{item.name}</span>
                        {item.description && <span className="line-clamp-2 block text-[14px] text-stone-500">{item.description}</span>}
                        {soldOut(item) && <span className="mt-1 inline-block rounded-full bg-stone-200 px-2 py-0.5 text-[12px] font-semibold text-stone-600">{t(offLabel(item))}</span>}
                        {item.onSiteOnly && table?.kiosk && <span className="mt-1 inline-block rounded-full bg-violet-100 px-2 py-0.5 text-[12px] font-semibold text-violet-800">{t("Sur place uniquement")}</span>}
                        <span className="mt-2 block text-[16px] font-bold">
                          {item.variants.length ? t("dès {price}", { price: fcfa(reduced(fromPrice(item))) }) : fcfa(reduced(item.price))}
                          {struck && <s className="ml-2 text-[13px] font-normal text-stone-400">{fcfa(item.variants.length ? fromPrice(item) : item.price)}</s>}
                        </span>
                      </button>
                      <span className="relative shrink-0">
                        {item.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element -- photos fournies par les restaurants ; décorative : le bouton porte déjà le nom du plat
                          <img src={thumbOf(item.imageUrl)} alt="" loading="lazy" decoding="async" width={THUMB_SIDE} height={THUMB_SIDE} onClick={() => setOpened(item)} className="h-[104px] w-[104px] cursor-pointer rounded-2xl object-cover" />
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element -- illustration Zedeka de la catégorie (plat sans photo)
                          <img src={dishArt(item.name, item.category)} alt="" loading="lazy" decoding="async" width={THUMB_SIDE} height={THUMB_SIDE} onClick={() => setOpened(item)} className="h-[104px] w-[104px] cursor-pointer rounded-2xl object-cover opacity-90" />
                        )}
                        {canOrder && !soldOut(item) && (
                          <button
                            type="button"
                            onClick={() => quickAdd(item)}
                            aria-label={n > 0 ? t("Ajouter encore {name} ({n} dans le panier)", { name: item.name, n }) : t("Ajouter {name}", { name: item.name })}
                            className={`hit absolute -bottom-1.5 right-1 grid h-10 min-w-10 place-items-center rounded-full px-2 font-semibold shadow-md ring-2 ring-white transition active:scale-90 ${n > 0 ? "bg-emerald-600 text-white" : "bg-surface text-emerald-700"}`}
                          >
                            {n > 0 ? (
                              <span key={n} className="anim-bump text-sm">
                                {n}
                              </span>
                            ) : (
                              <Icon name="plus" className="h-5 w-5" />
                            )}
                          </button>
                        )}
                      </span>
                    </li>
                  );
  };

  // Client à table (QR code) ou borne : il reste sur ce restaurant, sans lien vers l'accueil (ni fil d'Ariane, ni retour,
  // ni favori). Sur la borne, un retour menait à l'appli client (accueil, profil) au lieu de rester sur la carte.
  const seated = !!table && !table.kiosk;
  const locked = !!table;
  const bell = seated && table.calls !== false;
  const page = (
    <div className={table ? (table.bellSize && table.bellSize !== "SMALL" ? "pb-32 lg:pb-0" : "pb-24 lg:pb-0") : "pb-28 lg:pb-0"}>
      <nav aria-label={t("Fil d'Ariane")} className={`mb-3 hidden text-sm text-stone-500 ${locked ? "" : "sm:block"}`}>
        <Link href="/app" className="hover:underline">
          {t("Accueil")}
        </Link>{" "}
        ›{" "}
        <Link href={shop ? "/app/boutiques" : "/app/recherche"} className="hover:underline">
          {shop ? t("Boutiques") : t("Restaurants")}
        </Link>{" "}
        › <span className="text-stone-700">{restaurant.name}</span>
      </nav>

      <div className="lg:grid lg:grid-cols-[1fr_340px] lg:gap-6">
        <div className="min-w-0">
          {/* Photo de couverture, boutons ronds par-dessus, puis la carte d'identité qui la chevauche. */}
          <header className="-mx-4 sm:mx-0">
            <div
              className={`relative overflow-hidden sm:rounded-[12px] ${coverBanner ? "aspect-[16/9]" : "h-56 sm:h-64"} bg-stone-200 ${open ? "" : "grayscale"}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- bannière, photo d'un plat du restaurant ou illustration Zedeka */}
              <img src={cover} alt={coverBanner?.title ?? ""} decoding="async" fetchPriority="high" className="h-full w-full object-cover" />
              <div className="absolute inset-x-0 top-0 flex justify-between px-4 pt-[calc(0.75rem+env(safe-area-inset-top))]">
                {!locked && (
                  <button
                    type="button"
                    onClick={() => (window.history.length > 1 ? router.back() : router.push("/app"))}
                    aria-label={t("Retour")}
                    className="grid h-11 w-11 place-items-center rounded-full bg-surface text-stone-800 shadow-md sm:hidden"
                  >
                    <Icon name="back" className="h-5 w-5" />
                  </button>
                )}
                <button
                  type="button"
                  hidden={locked}
                  onClick={toggleFavorite}
                  aria-pressed={favorite}
                  aria-label={favorite ? t("Retirer des favoris") : t("Ajouter aux favoris")}
                  className={`ml-auto grid h-11 w-11 place-items-center rounded-full bg-surface text-[20px] shadow-md ${favorite ? "text-red-500" : "text-stone-700"}`}
                >
                  {favorite ? "♥" : "♡"}
                </button>
              </div>
            </div>
            {/* Avec une bannière, la fiche passe dessous pour ne rien cacher (logo, plats) ; sinon elle chevauche la photo. */}
            <div className={`relative mx-4 ${coverBanner ? "mt-3 sm:mx-0" : "-mt-16"} card-gloss rounded-[12px] bg-surface/95 p-4 backdrop-blur`}>
              <div className="flex items-start gap-3">
                {restaurant.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- logo fourni par le restaurant
                  <img src={restaurant.logoUrl} alt={t("Logo de {name}", { name: restaurant.name })} decoding="async" className={`h-14 w-14 shrink-0 rounded-2xl object-cover ring-1 ring-stone-200 ${open ? "" : "grayscale"}`} />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element -- illustration Zedeka d'après la cuisine (pas de logo)
                  <img src={dishArt(restaurant.name, ...restaurant.menuItems.slice(0, 6).map((m) => m.category))} alt="" decoding="async" className={`h-14 w-14 shrink-0 rounded-2xl object-cover ring-1 ring-stone-200 ${open ? "" : "grayscale"}`} />
                )}
                <div className="min-w-0 flex-1">
                  <h1 className="text-[22px] font-bold leading-tight">{restaurant.name}</h1>
                  <p className="text-[14px] text-stone-500">{[publicAddress(restaurant.address), ...facts].filter(Boolean).join(" · ")}</p>
                </div>
                <span className={`shrink-0 rounded-full px-3 py-1 text-[12px] font-semibold ${open ? "bg-emerald-100 text-emerald-800" : "bg-stone-200 text-stone-600"}`}>{open ? t("Ouvert") : t("Fermé")}</span>
              </div>
              <StatsRow restaurant={restaurant} fee={fee} feeFrom={feeFrom} table={!!table || onSiteOnly} />
              <WeekHours hours={restaurant.openingHours ?? []} />
              {tooFar && !table && !onSiteOnly && (
                <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  <strong>{t("Trop loin pour la livraison")}</strong> {t("Vous pouvez commander à emporter.")}
                </p>
              )}
              {onSiteOnly && (
                <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
                  <strong>{t("Sur place seulement.")}</strong> {t("Ce restaurant ne livre pas. Pour commander, scannez le QR code de votre table.")}
                </p>
              )}
              {!open && (
                <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
                  <strong>{t("Fermé pour le moment.")}</strong> {restaurant.availability.reason} {t("Vous pouvez consulter la carte, mais pas commander.")}
                </p>
              )}
              {table?.kiosk && (
                <p className="mt-3 flex items-center gap-3 rounded-xl bg-emerald-50 p-4 text-base text-emerald-900">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-emerald-600 text-white">
                    <Icon name="receipt" className="h-6 w-6" />
                  </span>
                  <span>
                    <strong>{t("Commandez ici, payez au comptoir")}</strong>
                    <br />
                    {t("Touchez un plat pour l'ajouter. Vous recevez un numéro : on l'appelle quand c'est prêt.")}
                  </span>
                </p>
              )}
              {table && !table.kiosk && !(bell && table.focus === "SERVICE") && (
                <p className="mt-3 flex items-center gap-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">
                  <span className="grid h-11 min-w-11 shrink-0 place-items-center rounded-xl bg-emerald-600 px-2 text-lg font-bold text-white">{table.number}</span>
                  <span>
                    <strong>{table.zone ? t("Table {number} · {zone} · sur place", { number: table.number, zone: table.zone }) : t("Table {number} · sur place", { number: table.number })}</strong>
                    <br />
                    {t("Commandez ici, le restaurant vous apporte votre commande à table.")}
                  </span>
                </p>
              )}
            </div>
            {!table && !onSiteOnly && (
              <div className="mx-4 sm:mx-0">
                <PromoTicket restaurant={restaurant} subtotal={cart.subtotal} deliveryFee={fee ?? 0} />
              </div>
            )}
            {banners.length > 0 && (
              // Bannières du commerce : images ou vidéos à faire défiler ; une bannière liée ouvre son article.
              <div className="mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 [scrollbar-width:none] sm:px-0 [&::-webkit-scrollbar]:hidden" data-noswipe>
                {banners.map((b) => {
                  const item = b.menuItemId ? restaurant.menuItems.find((m) => m.id === b.menuItemId) : undefined;
                  const media =
                    b.kind === "VIDEO" ? (
                      <video src={b.url} poster={b.posterUrl ?? undefined} controls playsInline preload="none" className="h-full w-full object-cover" />
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element -- bannière envoyée par le commerce
                      <img src={b.url} alt={b.title} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                    );
                  return (
                    <div key={b.id} className="relative aspect-[16/9] w-[85%] max-w-md shrink-0 snap-center overflow-hidden rounded-[12px] bg-stone-100">
                      {item && b.kind === "IMAGE" ? (
                        <button type="button" onClick={() => setOpened(item)} className="block h-full w-full" aria-label={t("Voir {name}", { name: item.name })}>
                          {media}
                        </button>
                      ) : (
                        media
                      )}
                      {b.title && <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent p-3 text-[15px] font-semibold text-white">{b.title}</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </header>

          {/* Zone « Service » : le serveur et les services d'abord, la carte en dessous. */}
          {bell && table.focus === "SERVICE" && <TableServiceHero onMenu={() => document.getElementById("carte")?.scrollIntoView({ behavior: "smooth", block: "start" })} />}
          <span id="carte" className="block scroll-mt-4" aria-hidden="true" />

          {cart.otherCart && (
            <p className="mt-3 rounded-xl bg-stone-100 p-3 text-sm text-stone-700">
              {shop ? t("Votre panier contient des articles de") : t("Votre panier contient des plats de")}{" "}
              {locked ? (
                <strong>{cart.otherCart.name}</strong>
              ) : (
                <Link href={`/r/${cart.otherCart.slug}`} className="font-medium text-emerald-700 underline">
                  {cart.otherCart.name}
                </Link>
              )}
              . {shop ? t("Un panier ne peut contenir qu'un seul commerce.") : t("Un panier ne peut contenir qu'un seul restaurant.")}
            </p>
          )}

          <CategoryTiles categories={categories} onPick={goTo} />

          {/* Recherche dans la carte : à sa place, sous les rubriques. Elle ne flotte plus en bas de l'écran sur
              téléphone, où elle cachait les cartes du menu. */}
          <div className="mt-4">
            <label className="mx-auto flex max-w-2xl items-center gap-3 rounded-full bg-surface px-5 py-3 ring-1 ring-stone-200/80 lg:max-w-none">
              <Icon name="search" className="h-5 w-5 shrink-0 text-stone-600" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("Rechercher dans {name}", { name: restaurant.name })}
                aria-label={t("Rechercher dans {name}", { name: restaurant.name })}
                className="min-w-0 flex-1 bg-transparent text-[16px] outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label={t("Effacer la recherche")} className="hit grid h-7 w-7 shrink-0 place-items-center rounded-full bg-stone-200 text-stone-600">
                  <Icon name="close" className="h-4 w-4" />
                </button>
              )}
            </label>
          </div>

          <div
            ref={tabs}
            role="tablist"
            aria-label={t("Catégories de la carte")}
            className={`${found ? "hidden" : "flex"} sticky top-0 z-20 -mx-4 mt-4 gap-6 overflow-x-auto border-b border-stone-200 glass px-4 [scrollbar-width:none] sm:top-[52px] [&::-webkit-scrollbar]:hidden`}
          >
            {/* Onglets soulignés : la rubrique visible est en vert. */}
            {categories.map(([c]) => (
              <a
                key={c}
                href={`#${slugOf(c)}`}
                data-tab={c}
                role="tab"
                aria-selected={active === c}
                onClick={() => setActive(c)}
                className={`-mb-px min-w-11 shrink-0 border-b-[3px] py-3 text-center text-[15px] font-semibold transition ${active === c ? "border-emerald-600 text-emerald-700" : "border-transparent text-stone-500"}`}
              >
                {c}
              </a>
            ))}
          </div>

          {found ? (
            <section className="pt-5" aria-live="polite">
              <h2 className="text-[20px] font-bold">{t("{n} résultat(s) pour « {q} »", { n: found.length, q: query.trim() })}</h2>
              {found.length === 0 ? (
                <p className="py-8 text-center text-stone-500">{shop ? t("Aucun article ne correspond.") : t("Aucun plat ne correspond.")}</p>
              ) : (
                <ul className="divide-y divide-stone-200/80 lg:grid lg:grid-cols-2 lg:gap-x-8 lg:divide-y-0">{found.map(row)}</ul>
              )}
            </section>
          ) : (
            categories.map(([category, items]) => {
              const all = expanded.includes(category) || items.length <= 2;
              const cheapest = Math.min(...items.map((m) => reduced(m.variants.length ? fromPrice(m) : m.price)));
              return (
                <section key={category} id={slugOf(category)} data-category={category} className="scroll-mt-16 pt-6 sm:scroll-mt-28">
                  {/* En-tête de rubrique : photo, nom, nombre de plats ; « → » montre toute la rubrique en grille. */}
                  <div className="mb-3 flex items-center gap-3">
                    <CategoryThumb name={category} items={items} size="h-11 w-11" />
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate text-[20px] font-bold leading-tight">{category}</h2>
                      <p className="text-[13px] text-stone-500">
                        {shop ? t("{n} article(s)", { n: items.length }) : t("{n} plat(s)", { n: items.length })} · {t("dès {price}", { price: fcfa(cheapest) })}
                      </p>
                    </div>
                    {items.length > 2 && (
                      <button
                        type="button"
                        onClick={() => setExpanded((e) => (e.includes(category) ? e.filter((c) => c !== category) : [...e, category]))}
                        aria-expanded={all}
                        aria-label={all ? t("Replier {name}", { name: category }) : t("Tout voir : {name}", { name: category })}
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-surface text-emerald-700 shadow-[0_2px_10px_rgb(0_0_0/0.08)] ring-1 ring-stone-200/70"
                      >
                        <Icon name="arrow" className={`h-5 w-5 transition ${all ? "rotate-90" : ""}`} />
                      </button>
                    )}
                  </div>
                  {/* Aperçu en carrousel de photos ; « → » (ou une petite rubrique) : la liste complète avec les descriptions. */}
                  {all ? (
                    <ul className="divide-y divide-stone-200/80 lg:grid lg:grid-cols-2 lg:gap-x-8 lg:divide-y-0">{items.map(row)}</ul>
                  ) : (
                    <ul
                      className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden"
                      data-noswipe
                    >
                      {items.map((item) => (
                        <DishCard
                          key={item.id}
                          item={item}
                          price={priceOf(item)}
                          struck={struckOf(item)}
                          count={cart.countFor(item.id)}
                          canAdd={canOrder && !soldOut(item)}
                          onOpen={() => setOpened(item)}
                          onAdd={() => quickAdd(item)}
                          onSiteBadge={!!table?.kiosk}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })
          )}
        </div>

        <aside className="hidden lg:block">
          <div className="sticky top-4">
            <CartPanel restaurant={restaurant} table={table} cart={cart} />
          </div>
        </aside>
      </div>

      {added && (
        // Sur téléphone, la barre du panier qui s'anime suffit : le message passerait sur les plats.
        <p role="status" className="fixed inset-x-0 bottom-20 z-40 mx-auto w-max rounded-full max-lg:sr-only bg-night px-4 py-2 text-sm text-white shadow-lg lg:bottom-6">
          {t("{name} ajouté au panier", { name: added })}
        </p>
      )}

      {/* Sonnerie de table : appeler le serveur ou demander l'addition depuis le QR code. */}
      {bell && <TableBellButton lifted={cart.count > 0} />}

      {cart.count > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:hidden">
          {/* Hors table, carte ouverte et minimum atteint : la barre mène droit à la caisse (le panier s'y modifie).
              Sinon elle ouvre le panier, qui explique ce qui manque. */}
          {!table && open && cart.subtotal >= restaurant.minOrderAmount ? (
            <Link
              href={`/r/${restaurant.slug}/commande`}
              className="anim-slide-up sheen mx-auto flex w-full max-w-2xl items-center justify-between gap-2 rounded-2xl bg-[#0a6a3f] px-5 py-4 text-[17px] font-semibold text-white shadow-[0_8px_30px_rgb(4_120_87/0.35)] active:scale-[0.98]"
            >
              <span key={cart.count} className="anim-bump">
                {t("Commander · {n} article(s)", { n: cart.count })}
              </span>
              <span>{fcfa(cart.subtotal)}</span>
            </Link>
          ) : (
            <button onClick={() => setCartOpen(true)} className="anim-slide-up sheen mx-auto flex w-full max-w-2xl items-center justify-center gap-2 rounded-2xl bg-[#0a6a3f] px-5 py-4 text-[17px] font-semibold text-white shadow-[0_8px_30px_rgb(4_120_87/0.35)] active:scale-[0.98]">
              <span key={cart.count} className="anim-bump">
                {t("Voir le panier · {n} article(s) · {total}", { n: cart.count, total: fcfa(cart.subtotal) })}
              </span>
            </button>
          )}
        </div>
      )}

      {cartOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/40 lg:hidden" onClick={() => setCartOpen(false)}>
          <DialogBox onClose={() => setCartOpen(false)} aria-label={t("Panier")} onClick={(e) => e.stopPropagation()} className="anim-slide-up max-h-[85vh] w-full overflow-y-auto rounded-t-[14px] bg-surface pt-2">
            <div className="mx-auto h-[5px] w-9 rounded-full bg-stone-300" aria-hidden="true" />
            <CartPanel restaurant={restaurant} table={table} cart={cart} onClose={() => setCartOpen(false)} />
          </DialogBox>
        </div>
      )}

      {opened && (
        <ItemDialog
          key={opened.id}
          item={opened}
          open={canOrder}
          closedText={onSiteOnly ? t("Sur place seulement") : undefined}
          shop={shop}
          onClose={() => setOpened(null)}
          onAdd={(variantId, addonIds, quantity, choices, note, units) => {
            if (cart.add(opened, variantId, addonIds, quantity, choices, note, units)) setAdded(opened.name);
            setOpened(null);
          }}
        />
      )}
    </div>
  );
  return bell ? (
    <TableBellProvider token={table.token} number={table.number} zone={table.zone} waiter={table.waiter} hasWaiter={table.hasWaiter} services={table.services} size={table.bellSize}>
      {page}
    </TableBellProvider>
  ) : (
    page
  );
}

function CartPanel({ restaurant, table, cart, onClose }: { restaurant: Restaurant; table?: TableContext; cart: Cart; onClose?: () => void }) {
  // À table, pas de minimum de commande.
  const missing = table ? 0 : restaurant.minOrderAmount - cart.subtotal;
  const t = useT();
  const shop = restaurant.kind === "SHOP";
  return (
    <section className="rounded-[12px] bg-surface p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[22px] font-bold">{t("Panier")}</h2>
        {onClose && (
          <button onClick={onClose} aria-label={t("Fermer le panier")} className="grid h-8 w-8 place-items-center rounded-full bg-stone-100 text-stone-500">
            <Icon name="close" className="h-5 w-5" />
          </button>
        )}
      </div>
      {cart.count === 0 ? (
        <>
          <p className="py-6 text-center text-sm text-stone-500">{shop ? t("Votre panier est vide. Touchez « + » sur un article pour l'ajouter.") : t("Votre panier est vide. Touchez « + » sur un plat pour l'ajouter.")}</p>
          {!table && !shop && (
            <Link href={`/r/${restaurant.slug}/groupe`} className="block text-center text-[14px] font-semibold text-emerald-700">
              👥 {t("Commande groupée (bureau, école)")}
            </Link>
          )}
        </>
      ) : (
        <>
          <ul className="divide-y divide-stone-100 text-sm">
            {cart.lines.map((l) => (
              <li key={l.key} className="py-2">
                <div className="flex justify-between gap-2">
                  <span>{describe(l)}</span>
                  <span className="shrink-0 font-medium">{fcfa(unitPrice(l.item, l.variantId, l.addonIds, l.units) * l.quantity)}</span>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <button onClick={() => cart.change(l.key, -1)} aria-label={t("Retirer {name}", { name: describe(l) })} className="hit grid h-7 w-7 place-items-center rounded-full bg-stone-100 text-stone-700">
                    −
                  </button>
                  <span className="w-5 text-center">{l.quantity}</span>
                  <button onClick={() => cart.change(l.key, 1)} aria-label={t("Ajouter encore {name}", { name: describe(l) })} className="hit grid h-7 w-7 place-items-center rounded-full bg-stone-100 text-stone-700">
                    +
                  </button>
                  <button onClick={() => cart.remove(l.key)} aria-label={t("Supprimer {label}", { label: describe(l) })} className="ml-auto text-stone-500 hover:text-red-600">
                    <Icon name="trash" className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-between border-t border-stone-100 pt-3 font-semibold">
            <span>{t("Sous-total")}</span>
            <span>{fcfa(cart.subtotal)}</span>
          </div>
          <p className="mt-1 text-xs text-stone-500">{table?.kiosk ? t("À payer au comptoir, sans frais de livraison.") : table ? t("Servi à votre table, sans frais de livraison.") : t("Frais de livraison calculés à l'étape suivante.")}</p>
          {missing > 0 && (
            <p className="mt-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">
              {t("Encore {amount} pour atteindre le minimum de {min}.", { amount: fcfa(missing), min: fcfa(restaurant.minOrderAmount) })}
            </p>
          )}
          {restaurant.availability.open && missing <= 0 ? (
            <Link href={table?.kiosk ? `/borne/${table.token}/commande` : table ? `/t/${table.token}/commande` : `/r/${restaurant.slug}/commande`} className="mt-4 block rounded-2xl bg-emerald-600 px-4 py-4 text-center text-[17px] font-semibold text-white active:scale-[0.98]">
              {t("Commander")}
            </Link>
          ) : (
            <button disabled className="mt-4 w-full rounded-2xl bg-stone-200 px-4 py-4 text-[17px] font-semibold text-stone-500">
              {restaurant.availability.open ? t("Minimum {amount}", { amount: fcfa(restaurant.minOrderAmount) }) : shop ? t("Boutique fermée") : t("Restaurant fermé")}
            </button>
          )}
          {!table && !shop && missing <= 0 && (
            <Link href={`/r/${restaurant.slug}/planifier`} className="mt-2 block rounded-2xl border border-emerald-600 px-4 py-3 text-center text-[15px] font-semibold text-emerald-700 active:scale-[0.98]">
              🕒 {t("Planifier pour plus tard ou formule cantine")}
            </Link>
          )}
          {!table && !shop && (
            <Link href={`/r/${restaurant.slug}/groupe`} className="mt-2 block text-center text-[14px] font-semibold text-emerald-700">
              👥 {t("Commande groupée (bureau, école)")}
            </Link>
          )}
        </>
      )}
    </section>
  );
}
