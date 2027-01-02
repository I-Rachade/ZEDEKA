"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/client";
import { Icon, type IconName } from "./icons";
import { DialogBox } from "@/components/DialogBox";

// Les textes passés en français (titres, libellés, explications) sont traduits ici dans la langue choisie.

export const input = "w-full rounded-lg border border-stone-300 bg-surface px-3 py-2 text-sm pointer-coarse:min-h-11 placeholder:text-stone-500 focus:border-emerald-600 focus:outline-none";
export const button = "inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold pointer-coarse:min-h-11 text-white hover:bg-[#0a6a3f] disabled:opacity-60";
export const buttonGhost = "inline-flex items-center justify-center gap-2 rounded-lg border border-stone-300 bg-surface px-3 py-2 text-sm hover:bg-stone-50 disabled:opacity-60";
export const buttonDanger = "inline-flex items-center justify-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-[#b91c1c]";

// En-tête de page : icône, titre, compteur, phrase d'explication et actions.
export function PageHeader({
  icon,
  title,
  count,
  description,
  actions,
}: {
  icon: IconName;
  title: string;
  count?: number;
  description?: string;
  actions?: React.ReactNode;
}) {
  const t = useT();
  const [more, setMore] = useState(false);
  const text = description ? t(description) : "";
  // Téléphone (refonte du 02/01) : grand titre sans icône, aide sur 2 lignes au plus, « Plus » pour la lire en entier.
  const long = text.length > 90;
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3 print:hidden">
      <div className="flex min-w-0 items-start gap-3">
        <span className="hidden h-10 w-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700 sm:grid">
          <Icon name={icon} />
        </span>
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-[26px] font-bold leading-tight tracking-tight sm:text-xl sm:tracking-normal">
            {t(title)}
            {count !== undefined && <span className="rounded-full bg-stone-200 px-2 text-sm font-medium tracking-normal text-stone-700">{count}</span>}
          </h1>
          {text && (
            <p className="mt-0.5 text-sm text-stone-600">
              <span className={long && !more ? "max-sm:line-clamp-2" : undefined}>{text}</span>
              {long && (
                <button type="button" onClick={() => setMore(!more)} aria-expanded={more} className="font-semibold text-emerald-700 sm:hidden">
                  {more ? t("Moins") : t("Plus")}
                </button>
              )}
            </p>
          )}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// collapsible : clé de mémoire (localStorage). Le bloc peut alors être fermé en entier d'un clic sur son titre
// ou sur « Fermer », et reste fermé au prochain passage.
export function Card({
  title,
  icon,
  children,
  action,
  className = "",
  collapsible,
}: {
  title?: string;
  icon?: IconName;
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  collapsible?: string;
}) {
  const t = useT();
  const storageKey = collapsible ? `zedeka.card.${collapsible}` : null;
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!storageKey) return;
    try {
      setClosed(localStorage.getItem(storageKey) === "closed");
    } catch {}
  }, [storageKey]);
  const toggle = () => {
    const next = !closed;
    setClosed(next);
    try {
      if (storageKey) localStorage.setItem(storageKey, next ? "closed" : "open");
    } catch {}
  };
  const heading = title && (
    <h2 className="flex items-center gap-2 font-semibold">
      {collapsible && <Icon name="chevron" className={`h-4 w-4 text-stone-500 transition-transform ${closed ? "" : "rotate-90"}`} />}
      {icon && <Icon name={icon} className="h-4 w-4 text-stone-500" />}
      {t(title)}
    </h2>
  );
  return (
    <section className={`rounded-xl border border-stone-200 bg-surface p-4 ${className}`}>
      {(title || action || collapsible) && (
        <div className={`${closed ? "" : "mb-3"} flex items-center justify-between gap-2`}>
          {collapsible ? (
            <button type="button" onClick={toggle} aria-expanded={!closed} className="min-w-0 text-left">
              {heading}
            </button>
          ) : (
            heading
          )}
          <div className="flex items-center gap-2">
            {!closed && action}
            {collapsible && (
              <button type="button" onClick={toggle} aria-expanded={!closed} className="rounded-lg border border-stone-300 px-3 py-1 text-sm text-stone-600 hover:bg-stone-50">
                {closed ? t("Ouvrir") : t("Fermer")}
              </button>
            )}
          </div>
        </div>
      )}
      {!closed && children}
    </section>
  );
}

export function StatTile({ label, value, hint, icon, href }: { label: string; value: string | number; hint?: string; icon?: IconName; href?: string }) {
  const t = useT();
  const body = (
    <div className="flex items-start justify-between gap-2 rounded-xl border border-stone-200 bg-surface p-4">
      <div>
        <p className="text-sm text-stone-600">{t(label)}</p>
        <p className="text-2xl font-bold">{value}</p>
        {hint && <p className="text-xs text-stone-500">{t(hint)}</p>}
      </div>
      {icon && <Icon name={icon} className="h-5 w-5 text-stone-500" />}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

// Barre d'actions collée en bas d'un formulaire.
export function StickyActions({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky bottom-16 z-20 -mx-4 mt-4 flex justify-end gap-2 border-t border-stone-200 bg-surface/95 px-4 py-3 backdrop-blur lg:bottom-0">
      {children}
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const tr = useT();
  return (
    <div className="-mx-4 mb-3 flex gap-1 overflow-x-auto border-b border-stone-200 px-4">
      {tabs.map((t) => (
        <button
          key={t.value}
          onClick={() => onChange(t.value)}
          className={`-mb-px flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 py-2 text-sm ${value === t.value ? "border-emerald-600 font-semibold text-emerald-700" : "border-transparent text-stone-600"}`}
        >
          {tr(t.label)}
          {t.count !== undefined && (
            <span className={`rounded-full px-2 text-xs ${value === t.value ? "bg-emerald-100" : "bg-stone-200"}`}>{t.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function ErrorNote({ message }: { message: string | null | undefined }) {
  const t = useT();
  if (!message) return null;
  return <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{t(message)}</p>;
}

export function Loading() {
  const t = useT();
  return (
    <div className="space-y-3" aria-busy="true">
      <span className="sr-only">{t("Chargement…")}</span>
      <span className="skeleton block h-8 w-1/3 rounded-lg" />
      <span className="grid grid-cols-2 gap-3">
        <span className="skeleton block h-20 rounded-xl" />
        <span className="skeleton block h-20 rounded-xl" />
      </span>
      <span className="skeleton block h-32 rounded-xl" />
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  const t = useT();
  return <p className="py-6 text-center text-sm text-stone-500">{typeof children === "string" ? t(children) : children}</p>;
}

// Formulaire « Ajouter… » dans une fenêtre (refonte du 02/01) : elle monte du bas sur téléphone, au centre sur
// ordinateur. Titre et « Annuler » en haut, le formulaire défile dessous ; le bouton d'envoi reste dans le formulaire
// (souvent collé en bas avec SheetActions). Échap ou un toucher sur le fond la ferme.
export function FormSheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const t = useT();
  return (
    <div className="fixed inset-x-0 top-0 z-50 flex h-dvh items-end justify-center sm:items-center sm:p-6 print:hidden">
      <button type="button" aria-label={t("Fermer")} onClick={onClose} className="absolute inset-0 bg-black/40" />
      <DialogBox
        onClose={onClose}
        aria-label={t(title)}
        className="anim-slide-up relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-t-[22px] bg-surface shadow-2xl sm:rounded-[22px]"
      >
        <div className="shrink-0 border-b border-stone-100 px-4 pb-3 pt-2">
          <span aria-hidden className="mx-auto mb-2 block h-1.5 w-10 rounded-full bg-stone-300 sm:hidden" />
          <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <button type="button" onClick={onClose} className="hit justify-self-start text-[15px] text-emerald-700">
              {t("Annuler")}
            </button>
            <h2 className="text-[17px] font-semibold">{t(title)}</h2>
            <span />
          </div>
        </div>
        <div className="overflow-y-auto px-4 pt-4">{children}</div>
      </DialogBox>
    </div>
  );
}

// Titre d'une partie d'un formulaire en fenêtre : « 1 · IDENTITÉ ».
export function SheetSection({ title, children }: { title: string; children: React.ReactNode }) {
  const t = useT();
  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-xs font-bold uppercase tracking-wide text-stone-500">{t(title)}</legend>
      {children}
    </fieldset>
  );
}

// Bouton d'envoi collé en bas de la fenêtre, toujours visible même quand le formulaire défile.
export function SheetActions({ children }: { children: React.ReactNode }) {
  return <div className="sticky bottom-0 -mx-4 mt-5 border-t border-stone-100 bg-surface px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">{children}</div>;
}

// Champ avec son titre au-dessus (au lieu d'un texte dans la case qui disparaît dès qu'on tape).
export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  const t = useT();
  return (
    <label className="block">
      <span className="mb-1 block text-[13px] font-semibold text-stone-700">{t(label)}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-stone-500">{t(hint)}</span>}
    </label>
  );
}

// Sommaire collé sous l'en-tête pour les longues pages (refonte du 02/01) : une pastille par partie,
// celle qu'on lit est en vert. Toucher une pastille descend jusqu'à la partie. Rien n'est caché :
// un seul formulaire peut continuer à tout enregistrer d'un coup.
export function SectionNav({ sections }: { sections: { id: string; label: string }[] }) {
  const t = useT();
  const [active, setActive] = useState(sections[0]?.id);
  useEffect(() => {
    const els = sections.map((s) => document.getElementById(s.id)).filter((el): el is HTMLElement => !!el);
    if (!els.length || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "-150px 0px -55% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [sections]);
  return (
    <nav aria-label={t("Parties de la page")} className="sticky top-[68px] z-20 -mx-4 border-b border-stone-200 bg-surface/95 px-4 py-2 backdrop-blur">
      <div className="flex gap-2 overflow-x-auto">
        {sections.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            onClick={() => setActive(s.id)}
            aria-current={active === s.id ? "true" : undefined}
            className={`flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-medium ${active === s.id ? "bg-emerald-600 text-white" : "bg-stone-100 text-stone-700"}`}
          >
            {t(s.label)}
          </a>
        ))}
      </div>
    </nav>
  );
}
