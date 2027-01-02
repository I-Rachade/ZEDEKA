"use client";

import ConnectionBanner from "./ConnectionBanner";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Logo, { LogoMark } from "@/components/Logo";
import { LanguageSwitch, useT } from "@/lib/i18n/client";
import { GoToButton } from "./GoTo";
import { Icon, type IconName } from "./icons";

// Pastille chiffrée à droite d'une entrée du menu. « green » : disponible, ouvert ; « grey » : occupé, en cours ;
// « red » : fermé, urgent, problème ; « amber » : en attente d'une action. « title » : phrase en français avec {n}.
export type NavBadge = { value?: number; tone: "green" | "grey" | "red" | "amber"; title: string; showZero?: boolean };
export type NavItem = { href: string; label: string; icon: IconName; count?: number; badges?: NavBadge[]; exact?: boolean };
export type NavGroup = { title?: string; items: NavItem[] };

type Props = {
  area: string; // ex. « Admin », « Restaurant »
  nav: NavGroup[];
  mobileNav: string[]; // hrefs affichés dans la barre du bas (4 au plus)
  userName: string;
  userRole: string;
  onLogout: () => void;
  searchPlaceholder?: string;
  onSearch?: (q: string) => void;
  headerActions?: React.ReactNode;
  accountHref?: string;
  overlay?: React.ReactNode;
  // Groupes du menu repliables (titre cliquable, choix gardé dans le navigateur).
  collapsible?: boolean;
  children: React.ReactNode;
};

function isActive(pathname: string, item: NavItem) {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function Count({ value, active }: { value?: number; active?: boolean }) {
  if (!value) return null;
  return (
    <span className={`ml-auto rounded-full px-2 text-xs font-semibold ${active ? "bg-white/20 text-white" : "bg-emerald-100 text-emerald-800"}`}>
      {value}
    </span>
  );
}

const TONE: Record<NavBadge["tone"], string> = {
  green: "bg-emerald-100 text-emerald-800",
  grey: "bg-stone-200 text-stone-700",
  red: "bg-red-100 text-red-700",
  amber: "bg-amber-100 text-amber-800",
};
const TONE_ACTIVE: Record<NavBadge["tone"], string> = {
  green: "bg-surface text-emerald-700",
  grey: "bg-white/25 text-white",
  red: "bg-surface text-red-600",
  amber: "bg-surface text-amber-700",
};

// Plusieurs chiffres colorés côte à côte (ex. livreurs libres en vert, en course en gris) ; le détail au survol.
function Badges({ badges, active }: { badges: NavBadge[]; active?: boolean }) {
  const t = useT();
  const shown = badges.filter((b) => b.value !== undefined && (b.value > 0 || b.showZero));
  if (!shown.length) return null;
  return (
    <span className="ml-auto flex shrink-0 items-center gap-1">
      {shown.map((b, i) => {
        const label = t(b.title, { n: b.value ?? 0 });
        return (
          <span key={i} title={label} className={`min-w-5 rounded-full px-2 text-center text-xs font-semibold tabular-nums ${(active ? TONE_ACTIVE : TONE)[b.tone]}`}>
            <span aria-hidden>{b.value}</span>
            <span className="sr-only">{label}</span>
          </span>
        );
      })}
    </span>
  );
}

// Total des pastilles d'un groupe replié, par couleur : rien d'urgent ne disparaît quand on replie.
// Les compteurs d'état (ouverts, fermés, libres : « showZero ») ne sont pas des actions et restent hors du total.
function GroupSummary({ items }: { items: NavItem[] }) {
  const t = useT();
  const sum = (tone: NavBadge["tone"]) => items.reduce((n, i) => n + (i.badges ?? []).filter((b) => b.tone === tone && !b.showZero).reduce((m, b) => m + (b.value ?? 0), 0), 0);
  const red = sum("red");
  const amber = sum("amber") + items.reduce((n, i) => n + (i.badges ? 0 : (i.count ?? 0)), 0);
  if (!red && !amber) return null;
  return (
    <span className="ml-auto flex items-center gap-1 normal-case tracking-normal">
      {red > 0 && <span title={t("{n} urgence(s) dans ce groupe", { n: red })} className={`min-w-5 rounded-full px-2 text-center text-xs font-semibold tabular-nums ${TONE.red}`}>{red}</span>}
      {amber > 0 && <span title={t("{n} action(s) en attente dans ce groupe", { n: amber })} className={`min-w-5 rounded-full px-2 text-center text-xs font-semibold tabular-nums ${TONE.amber}`}>{amber}</span>}
    </span>
  );
}

const groupKey = (group: NavGroup, i: number) => group.title ?? `#${i}`;

// Groupes repliés, gardés dans le navigateur (un choix par espace : admin, restaurant…).
function useClosedGroups(area: string, nav: NavGroup[], pathname: string) {
  const storage = `zedeka:menu-replie:${area}`;
  const [closed, setClosed] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(storage) ?? "[]");
      if (Array.isArray(saved)) setClosed(saved.filter((x): x is string => typeof x === "string"));
    } catch {}
  }, [storage]);
  const save = (next: string[]) => {
    setClosed(next);
    try {
      localStorage.setItem(storage, JSON.stringify(next));
    } catch {}
  };
  // La page ouverte reste visible : son groupe se déplie tout seul.
  const activeKey = nav.map((g, i) => [g, i] as const).find(([g]) => g.items.some((item) => isActive(pathname, item)));
  const activeGroup = activeKey ? groupKey(activeKey[0], activeKey[1]) : null;
  useEffect(() => {
    if (activeGroup) setClosed((c) => (c.includes(activeGroup) ? c.filter((k) => k !== activeGroup) : c));
  }, [activeGroup, pathname]);
  return { closed, save };
}

// Libellés du menu, titres et rôle arrivent en français : traduits ici.
function NavList({ nav, pathname, area, collapsible, onNavigate }: { nav: NavGroup[]; pathname: string; area: string; collapsible?: boolean; onNavigate?: () => void }) {
  const t = useT();
  const { closed, save } = useClosedGroups(area, nav, pathname);
  const titled = nav.map((g, i) => groupKey(g, i)).filter((_, i) => nav[i].title);
  const allClosed = titled.length > 0 && titled.every((k) => closed.includes(k));
  // Une seule entrée en surbrillance : la plus précise (Prospects plutôt que Suivi CRM sur /admin/crm/prospects).
  const current = nav.flatMap((g) => g.items).filter((item) => isActive(pathname, item)).sort((a, b) => b.href.length - a.href.length)[0];
  return (
    <div className="space-y-4">
      {collapsible && titled.length > 1 && (
        <div className="flex justify-end px-3">
          <button type="button" onClick={() => save(allClosed ? [] : titled)} className="text-xs font-medium text-emerald-700 hover:underline">
            {allClosed ? t("Tout déplier") : t("Tout replier")}
          </button>
        </div>
      )}
      {nav.map((group, i) => {
        const key = groupKey(group, i);
        const isClosed = Boolean(collapsible && group.title && closed.includes(key));
        const listId = `menu-groupe-${i}`;
        return (
          <div key={key}>
            {group.title &&
              (collapsible ? (
                <button
                  type="button"
                  aria-expanded={!isClosed}
                  aria-controls={listId}
                  onClick={() => save(isClosed ? closed.filter((k) => k !== key) : [...closed, key])}
                  className="mb-1 flex w-full items-center gap-2 rounded-md px-3 py-1 text-left text-xs font-semibold uppercase tracking-wide text-stone-500 hover:bg-stone-100 hover:text-stone-700"
                >
                  <Icon name="chevron" className={`h-3.5 w-3.5 shrink-0 transition-transform ${isClosed ? "" : "rotate-90"}`} />
                  <span className="min-w-0 truncate">{t(group.title)}</span>
                  {isClosed ? <GroupSummary items={group.items} /> : <span className="ml-auto text-[11px] font-normal normal-case tracking-normal text-stone-400">{group.items.length}</span>}
                </button>
              ) : (
                <p className="mb-1 px-3 text-xs font-semibold uppercase tracking-wide text-stone-500">{t(group.title)}</p>
              ))}
            {!isClosed && (
              <ul id={listId} className="space-y-1">
                {group.items.map((item) => {
                  const active = item === current;
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        onClick={onNavigate}
                        className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${active ? "bg-emerald-600 text-white" : "text-stone-700 hover:bg-stone-100"}`}
                      >
                        <Icon name={item.icon} />
                        <span className="min-w-0 truncate">{t(item.label)}</span>
                        {item.badges ? <Badges badges={item.badges} active={active} /> : <Count value={item.count} active={active} />}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

// Cadre commun de l'admin et de l'espace restaurant : menu latéral, en-tête, barre mobile.
export default function Shell({ area, nav, mobileNav, userName, userRole, onLogout, searchPlaceholder, onSearch, headerActions, accountHref, overlay, collapsible, children }: Props) {
  const pathname = usePathname();
  const router = useRouter();
  const t = useT();
  const [drawer, setDrawer] = useState(false);
  const [profile, setProfile] = useState(false);
  const [q, setQ] = useState("");

  useEffect(() => {
    setDrawer(false);
    setProfile(false);
  }, [pathname]);

  const items = nav.flatMap((g) => g.items);
  const current = items.filter((i) => isActive(pathname, i)).sort((a, b) => b.href.length - a.href.length)[0];
  const home = items[0];
  const bottom = mobileNav.map((href) => items.find((i) => i.href === href)).filter((i): i is NavItem => Boolean(i));

  return (
    <div className="min-h-screen bg-stone-100 lg:pl-64 print:bg-surface print:pl-0">
      {/* Menu latéral (grand écran) */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-stone-200 bg-surface lg:flex print:hidden">
        <Link href={home?.href ?? "/"} className="flex items-center gap-2 px-5 py-4">
          <Logo size="sm" />
          <span className="rounded bg-stone-100 px-2 py-1 text-xs text-stone-600">{t(area)}</span>
        </Link>
        {/* Menu long (admin) : « Aller à… » pour trouver une page en tapant. */}
        {items.length > 12 && <GoToButton nav={nav} />}
        <nav className="flex-1 overflow-y-auto px-3 pb-4">
          <NavList nav={nav} pathname={pathname} area={area} collapsible={collapsible} />
        </nav>
      </aside>

      {/* Tiroir (mobile) */}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button aria-label={t("Fermer le menu")} onClick={() => setDrawer(false)} className="absolute inset-0 bg-black/30" />
          <nav className="absolute inset-y-0 left-0 w-72 overflow-y-auto bg-surface p-3 shadow-xl">
            <div className="mb-3 flex items-center justify-between px-2">
              <span className="flex items-center gap-2 font-bold"><LogoMark className="h-7 w-7" />{t(area)}</span>
              <button onClick={() => setDrawer(false)} aria-label={t("Fermer")}>
                <Icon name="close" />
              </button>
            </div>
            <div className="mb-3 flex items-center justify-between rounded-xl bg-stone-100 px-3 py-2 text-sm">
              <span className="text-stone-600">{t("Langue")}</span>
              <LanguageSwitch />
            </div>
            <NavList nav={nav} pathname={pathname} area={area} collapsible={collapsible} onNavigate={() => setDrawer(false)} />
          </nav>
        </div>
      )}

      {/* En-tête */}
      <header className="sticky top-0 z-30 border-b border-stone-200 bg-surface/95 backdrop-blur">
        <div className="flex items-center gap-3 px-4 py-3">
          <button className="shrink-0 lg:hidden" onClick={() => setDrawer(true)} aria-label={t("Ouvrir le menu")}>
            <Icon name="more" />
          </button>
          <LogoMark className="hidden h-7 w-7 shrink-0 sm:block lg:hidden" />
          <nav aria-label={t("Fil d'Ariane")} className="hidden items-center gap-1 text-sm text-stone-500 sm:flex">
            <Link href={home?.href ?? "/"}>{t(area)}</Link>
            {current && current !== home && (
              <>
                <Icon name="chevron" className="h-4 w-4" />
                <Link href={current.href} className="text-stone-800">
                  {t(current.label)}
                </Link>
              </>
            )}
          </nav>
          {onSearch && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (q.trim()) onSearch(q.trim());
              }}
              className="ml-auto hidden items-center gap-2 rounded-lg bg-stone-100 px-3 py-2 md:flex"
            >
              <Icon name="search" className="h-4 w-4 text-stone-500" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={searchPlaceholder && t(searchPlaceholder)}
                className="w-64 bg-transparent text-sm outline-none placeholder:text-stone-500"
              />
            </form>
          )}
          <div className={`order-2 ml-auto flex shrink-0 items-center gap-2 ${onSearch ? "md:ml-0" : ""}`}>
            {headerActions}
            {/* FR / EN : dans le menu « Plus » et le menu du compte sur téléphone, ici sur grand écran. */}
            <span className="hidden sm:block">
              <LanguageSwitch />
            </span>
          </div>
          <div className="relative order-3 shrink-0">
            <button onClick={() => setProfile((p) => !p)} aria-label={t("Mon compte")} className="flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-stone-100 sm:px-2">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-emerald-100 text-sm font-semibold text-emerald-800">
                {userName.slice(0, 1).toUpperCase()}
              </span>
              <span className="hidden text-left text-sm leading-tight sm:block">
                <span className="block font-medium">{userName}</span>
                <span className="block text-xs text-stone-500">{t(userRole)}</span>
              </span>
            </button>
            {profile && (
              <div className="absolute right-0 mt-1 w-56 rounded-lg border border-stone-200 bg-surface p-1 shadow-lg">
                <div className="flex items-center justify-between px-3 py-2 text-sm sm:hidden">
                  <span className="text-stone-600">{t("Langue")}</span>
                  <LanguageSwitch />
                </div>
                {accountHref && (
                  <Link href={accountHref} className="flex w-full items-center gap-2 rounded px-3 py-2 text-sm hover:bg-stone-100">
                    <Icon name="user" className="h-4 w-4" />
                    {t("Mon compte")}
                  </Link>
                )}
                <button
                  onClick={() => {
                    onLogout();
                    router.replace(`/${pathname.split("/")[1]}/connexion`);
                  }}
                  className="flex w-full items-center gap-2 rounded px-3 py-2 text-sm hover:bg-stone-100"
                >
                  <Icon name="logout" className="h-4 w-4" />
                  {t("Déconnexion")}
                </button>
              </div>
            )}
          </div>
          {/* Téléphone : le nom en entier (commerce ou membre) et son rôle ; le titre de la page est déjà en grand
              dans la page (refonte du 02/01, au lieu de « C… » ou « Comman… » coupés). Placé après le compte dans la page (le rôle du
              menu du compte reste le premier trouvé), affiché juste après le bouton du menu. */}
          <span className="order-1 min-w-0 flex-1 leading-tight sm:hidden">
            <span className="block truncate text-[15px] font-semibold">{userName}</span>
            <span className="block truncate text-xs text-stone-500">{t(userRole)}</span>
          </span>
        </div>
      </header>

      <ConnectionBanner />
      <main id="contenu" className="mx-auto max-w-6xl px-4 py-5 pb-24 lg:pb-8">{children}</main>

      {/* Barre du bas (mobile) */}
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-stone-200 bg-surface lg:hidden print:hidden">
        {bottom.map((item) => {
          const active = isActive(pathname, item);
          return (
            <Link key={item.href} href={item.href} className={`relative flex flex-col items-center gap-1 py-2 text-[11px] ${active ? "text-emerald-700" : "text-stone-500"}`}>
              <Icon name={item.icon} />
              {t(item.label).split(" ")[0]}
              {item.count ? (
                <span className="absolute right-[22%] top-1 rounded-full bg-emerald-600 px-1 text-[11px] font-semibold text-white">{item.count}</span>
              ) : null}
            </Link>
          );
        })}
        <button onClick={() => setDrawer(true)} className="flex flex-col items-center gap-1 py-2 text-[11px] text-stone-500">
          <Icon name="more" />
          {t("Plus")}
        </button>
      </nav>
      {overlay}
    </div>
  );
}
