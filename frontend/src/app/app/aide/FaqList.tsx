"use client";

import { useState } from "react";
import { Icon } from "@/components/panel/icons";
import { useT } from "@/lib/i18n/client";

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Questions repliées avec une barre de recherche (écran validé le 25/12) : on ne lit que la question qui intéresse.
export default function FaqList({ items }: { items: { q: string; a: React.ReactNode; words: string }[] }) {
  const t = useT();
  const [text, setText] = useState("");
  const shown = text.trim() ? items.filter((i) => fold(`${i.q} ${i.words}`).includes(fold(text.trim()))) : items;
  return (
    <div className="not-prose space-y-3">
      <label className="relative block">
        <Icon name="search" className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-stone-500" />
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("Chercher une réponse")}
          aria-label={t("Chercher une réponse")}
          className="w-full rounded-2xl bg-surface py-3 pl-11 pr-3 text-[16px] outline-none ring-1 ring-stone-200 focus:ring-2 focus:ring-emerald-600/40"
        />
      </label>
      <div className="divide-y divide-stone-200 overflow-hidden rounded-2xl bg-surface ring-1 ring-stone-200">
        {shown.map((i) => (
          <details key={i.q} className="group px-4 py-3">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-semibold [&::-webkit-details-marker]:hidden">
              {i.q}
              <Icon name="chevron" className="h-4 w-4 shrink-0 rotate-90 text-stone-400 transition group-open:-rotate-90" />
            </summary>
            <p className="mt-2 text-[15px] text-stone-600">{i.a}</p>
          </details>
        ))}
        {shown.length === 0 && <p className="px-4 py-3 text-[15px] text-stone-500">{t("Aucune réponse. Écrivez-nous sur WhatsApp.")}</p>}
      </div>
    </div>
  );
}
