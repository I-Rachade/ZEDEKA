"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiGet } from "@/lib/api";
import { useT } from "@/lib/i18n/client";

// Tablettes du restaurant (applications « Zedeka Borne » et « Zedeka Avis ») : elles s'ouvrent sur /borne ou /avis.
// La première fois, on colle le lien donné par l'espace restaurant ; il est gardé sur la tablette, qui rouvre ensuite
// directement la borne ou la tablette d'avis. Un lien changé ou arrêté par le restaurant ramène à cet écran.
export type TabletKind = "borne" | "avis";
const storeKey = (kind: TabletKind) => `zedeka.tablette.${kind}`;

export function rememberTablet(kind: TabletKind, token: string) {
  try {
    localStorage.setItem(storeKey(kind), token);
  } catch {}
}

// Garde le lien de la page ouverte : la tablette s'y rouvrira toute seule.
export function RememberTablet({ kind, token }: { kind: TabletKind; token: string }) {
  useEffect(() => rememberTablet(kind, token), [kind, token]);
  return null;
}

// Lien complet (…/borne/kAbc…) ou code seul : on garde le dernier morceau, lettres, chiffres, « - » et « _ ».
export function tokenFrom(text: string, kind: TabletKind) {
  const clean = text.trim();
  const at = clean.lastIndexOf(`/${kind}/`);
  const tail = (at >= 0 ? clean.slice(at + kind.length + 2) : clean).split(/[/?#\s]/)[0];
  for (const c of tail) if (!/[A-Za-z0-9_-]/.test(c)) return "";
  return tail.length >= 8 && tail.length <= 64 ? tail : "";
}

const check = (kind: TabletKind, token: string) => apiGet<unknown>(`/api/${kind}/${encodeURIComponent(token)}`).then((r) => !!r, () => false);

export default function TabletSetup({ kind }: { kind: TabletKind }) {
  const t = useT();
  const [ready, setReady] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const title = kind === "borne" ? t("Borne de commande") : t("Tablette d'avis");

  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = new URLSearchParams(location.search).has("changer") ? null : localStorage.getItem(storeKey(kind));
    } catch {}
    if (!saved) return setReady(true);
    void check(kind, saved).then((ok) => {
      if (ok) location.replace(`/${kind}/${encodeURIComponent(saved)}`);
      else {
        try {
          localStorage.removeItem(storeKey(kind));
        } catch {}
        setError(t("L'ancien lien n'est plus actif. Collez le nouveau lien donné par l'espace restaurant."));
        setReady(true);
      }
    });
  }, [kind, t]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = tokenFrom(text, kind);
    if (!token) return setError(t("Ce lien n'est pas reconnu. Copiez-le depuis l'espace restaurant."));
    setBusy(true);
    setError(null);
    if (await check(kind, token)) {
      rememberTablet(kind, token);
      location.replace(`/${kind}/${encodeURIComponent(token)}`);
    } else {
      setBusy(false);
      setError(t("Ce lien n'est pas actif. Vérifiez qu'il n'a pas été changé ou arrêté."));
    }
  };

  if (!ready) return <div className="min-h-dvh bg-surface" />;
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center gap-5 p-6">
      <h1 className="text-3xl font-bold text-ink">{title}</h1>
      <p className="text-stone-600">
        {kind === "borne"
          ? t("Dans l'espace restaurant, ouvrez « Tables et QR codes », créez le lien de la borne, puis collez-le ici.")
          : t("Dans l'espace restaurant, ouvrez « Avis clients », créez le lien de la tablette d'avis, puis collez-le ici.")}
      </p>
      <form onSubmit={submit} className="space-y-3">
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t("Lien ou code")}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          className="w-full rounded-xl border border-stone-300 bg-surface px-4 py-3 text-lg"
        />
        {error && <p className="text-sm text-red-700">{error}</p>}
        <button disabled={busy || !text.trim()} className="w-full rounded-xl bg-emerald-600 py-3 text-lg font-semibold text-white disabled:opacity-50">
          {busy ? t("Vérification…") : t("Ouvrir sur cette tablette")}
        </button>
      </form>
      <p className="text-sm text-stone-500">{t("Le lien reste gardé sur la tablette : elle se rouvrira toute seule.")}</p>
      {kind === "borne" && (
        <Link href="/borne/imprimante" className="text-center font-semibold text-emerald-700 underline">
          {t("Régler l'imprimante de tickets")}
        </Link>
      )}
    </main>
  );
}
