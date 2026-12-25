"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/lib/i18n/client";
import { Icon } from "./icons";
import type { NavGroup } from "./Shell";

// « Aller à… » (Ctrl K ou ⌘ K) : trouver une page du menu en tapant quelques lettres, sans parcourir les dizaines de
// liens du menu de gauche (plus de 50 dans l'admin). Accents et majuscules ne comptent pas.
const fold = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function GoToButton({ nav }: { nav: NavGroup[] }) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const entries = useMemo(
    () =>
      nav.flatMap((g) =>
        g.items.map((i) => ({
          href: i.href,
          label: t(i.label),
          group: g.title ? t(g.title) : "",
          icon: i.icon,
        })),
      ),
    [nav, t],
  );
  const found = useMemo(() => {
    const words = fold(q).split(/\s+/).filter(Boolean);
    return entries
      .filter((e) =>
        words.every((w) => fold(`${e.label} ${e.group}`).includes(w)),
      )
      .slice(0, 8);
  }, [entries, q]);

  const show = () => {
    setQ("");
    setIndex(0);
    setOpen(true);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        show();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <>
      <button
        type="button"
        onClick={show}
        className="mx-2 mb-3 flex w-[calc(100%-1rem)] items-center gap-2 rounded-lg border border-stone-200 px-3 py-2 text-sm text-stone-500 hover:bg-stone-50"
      >
        <Icon name="search" className="h-4 w-4" />
        <span className="flex-1 text-left">{t("Aller à…")}</span>
        <kbd className="rounded bg-stone-100 px-1.5 py-0.5 text-[11px] font-semibold text-stone-600">
          Ctrl K
        </kbd>
      </button>
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] flex items-start justify-center bg-black/30 p-4 pt-[12vh]"
            onClick={() => setOpen(false)}
          >
            <div
              role="dialog"
              aria-label={t("Aller à…")}
              className="w-full max-w-lg overflow-hidden rounded-2xl bg-surface shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-2 border-b border-stone-200 px-4 py-3">
                <Icon name="search" className="h-5 w-5 text-stone-500" />
                <input
                  ref={input}
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    setIndex(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setOpen(false);
                    else if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setIndex((i) =>
                        Math.min(i + 1, Math.max(0, found.length - 1)),
                      );
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setIndex((i) => Math.max(0, i - 1));
                    } else if (e.key === "Enter" && found[index])
                      go(found[index].href);
                  }}
                  placeholder={t("Une page : commandes, livreurs, réglages…")}
                  aria-label={t("Aller à…")}
                  className="flex-1 bg-transparent text-[15px] outline-none"
                />
              </div>
              <ul className="max-h-[50vh] overflow-y-auto p-2">
                {found.length === 0 && (
                  <li className="px-3 py-4 text-sm text-stone-500">
                    {t("Aucune page ne correspond.")}
                  </li>
                )}
                {found.map((e, i) => (
                  <li key={e.href}>
                    <button
                      type="button"
                      onMouseEnter={() => setIndex(i)}
                      onClick={() => go(e.href)}
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm ${i === index ? "bg-emerald-50 text-emerald-900" : ""}`}
                    >
                      <Icon
                        name={e.icon}
                        className="h-4 w-4 shrink-0 text-stone-500"
                      />
                      <span className="flex-1 font-medium">{e.label}</span>
                      {e.group && (
                        <span className="text-xs text-stone-400">
                          {e.group}
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
