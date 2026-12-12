"use client";

import { useState } from "react";

// Code PIN à 4 cases (clients et livreurs) : un seul champ invisible par-dessus, pour garder le clavier numérique et le collage.
// autoSubmit : le formulaire part tout seul au 4e chiffre (écran de connexion).
export default function PinField({ name, label, hint, autoFocus, autoSubmit }: { name: string; label: string; hint?: string; autoFocus?: boolean; autoSubmit?: boolean }) {
  const [value, setValue] = useState("");
  const [focused, setFocused] = useState(false);
  return (
    <div>
      <p className="mb-2 flex justify-between text-[13px] font-medium text-stone-600">
        <span>{label}</span>
        {hint && <span className="font-normal text-stone-500">{hint}</span>}
      </p>
      <div className="relative">
        <input
          name={name}
          value={value}
          onChange={(e) => {
            const next = e.target.value.replace(/\D/g, "").slice(0, 4);
            const form = e.currentTarget.form;
            setValue(next);
            if (autoSubmit && next.length === 4 && value.length < 4) setTimeout(() => form?.requestSubmit(), 0);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          inputMode="numeric"
          autoComplete="off"
          pattern="\d{4}"
          required
          autoFocus={autoFocus}
          aria-label={label}
          className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
        />
        <div className="grid grid-cols-4 gap-3" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className={`grid h-14 place-items-center rounded-xl border transition ${
                focused && i === Math.min(value.length, 3) ? "border-emerald-600/40 bg-surface ring-4 ring-emerald-600/10" : "border-transparent bg-stone-100"
              }`}
            >
              {i < value.length && <span className="h-3 w-3 rounded-full bg-ink-deep" />}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
