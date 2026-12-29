"use client";

import { useState } from "react";
import { isImageIcon, ServiceIcon } from "@/components/ServiceIcon";
import { shrink, type Upload } from "@/components/panel/MenuEditor";
import { buttonGhost } from "@/components/panel/ui";
import { useT } from "@/lib/i18n/client";

// Icône d'un service de zone (29 décembre 2026) : on charge sa propre image, ou on touche une icône de la liste, ou on
// colle un autre emoji.
const ICON_SIDE = 256; // une icône s'affiche petit
const ICONS = [
  "🛎️", "🧊", "💧", "🥤", "🍹", "🍺", "🍷", "🍾", "☕", "🍽️", "🍴", "🥢", "🧂", "🌶️", "🍞", "🍰", "🎂", "🧻", "🧺", "🧼",
  "🧹", "🏖️", "⛱️", "🪑", "🛏️", "🏊", "🔥", "💨", "🚬", "🕯️", "💡", "❄️", "🎵", "🎤", "📺", "🔌", "📶", "🚕", "🅿️", "🔑",
  "👶", "🧸", "♿", "💊", "📸", "🎁", "💐", "🧥",
];

// Dernière vraie icône du texte saisi ou collé (une lettre seule ne compte pas).
function lastEmoji(text: string): string | null {
  const parts = Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment);
  return parts.filter((p) => p.length <= 16 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(p)).pop() ?? null;
}

export function ServiceIconPicker({ value, upload, onPick }: { value: string | null; upload: Upload; onPick: (icon: string) => void }) {
  const t = useT();
  const [invalid, setInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pickFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      onPick(await upload(await shrink(file, ICON_SIDE)));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Envoi impossible"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="w-full rounded-lg border border-stone-200 bg-stone-50 p-2">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        {isImageIcon(value) && <ServiceIcon icon={value} size="h-10 w-10 rounded-lg" />}
        <label className={`${buttonGhost} cursor-pointer ${busy ? "pointer-events-none opacity-60" : ""}`}>
          {busy ? t("Envoi…") : t("Charger mon image")}
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              void pickFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        <span className="text-xs text-stone-500">{t("Image carrée conseillée (PNG ou JPG), ou choisissez ci-dessous.")}</span>
        {error && <span role="alert" className="text-xs text-red-700">{error}</span>}
      </div>
      <div role="group" aria-label={t("Choisir une icône")} className="flex flex-wrap gap-1">
        {ICONS.map((icon) => (
          <button
            key={icon}
            type="button"
            aria-label={icon}
            aria-pressed={value === icon}
            onClick={() => onPick(icon)}
            className={`grid h-10 w-10 place-items-center rounded-lg border text-xl ${value === icon ? "border-emerald-600 bg-emerald-50" : "border-transparent hover:bg-surface"}`}
          >
            {icon}
          </button>
        ))}
      </div>
      <label className="mt-2 flex flex-wrap items-center gap-2 text-xs text-stone-500">
        {t("Autre icône : collez un emoji")}
        <input
          value=""
          onChange={(e) => {
            const icon = lastEmoji(e.target.value);
            setInvalid(!icon);
            if (icon) onPick(icon);
          }}
          className="h-9 w-16 rounded-lg border border-stone-300 bg-surface text-center text-base"
        />
        {invalid && <span role="alert" className="text-red-700">{t("Ce n'est pas un emoji.")}</span>}
      </label>
    </div>
  );
}
