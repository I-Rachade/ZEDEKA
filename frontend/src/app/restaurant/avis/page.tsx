"use client";

import { useEffect, useState } from "react";
import { buttonGhost, ErrorNote, Loading, PageHeader } from "@/components/panel/ui";
import TabletApkDownload from "@/components/panel/TabletApkDownload";
import { restaurantFetch } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";
import { useRestaurant, useRestaurantAction } from "../useRestaurant";

type Summary = { count: number; overall: number | null; taste: number | null; speed: number | null; welcome: number | null; cleanliness: number | null };
type Feedback = { id: string; taste: number; speed: number; welcome: number; cleanliness: number; comment: string | null; name: string | null; createdAt: string };
type Data = { token: string | null; last30: Summary; last7: Summary; latest: Feedback[] };

const ROWS: { key: keyof Omit<Summary, "count">; label: string }[] = [
  { key: "overall", label: "Note globale" },
  { key: "taste", label: "Le goût" },
  { key: "speed", label: "La rapidité" },
  { key: "welcome", label: "L'accueil" },
  { key: "cleanliness", label: "La propreté" },
];

// Lomé vit à l'heure UTC : la date et l'heure se lisent en UTC.
const when = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 16)}`;

// Avis clients : le lien de la tablette d'avis posée au comptoir ou à la sortie, les moyennes des 7 et 30 derniers jours
// et les derniers commentaires. Ces avis restent privés : ils ne sont jamais publiés.
export default function FeedbackPage() {
  const { data, error, reload } = useRestaurant<Data>("/feedback");
  const action = useRestaurantAction();
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  const t = useT();
  useEffect(() => setOrigin(window.location.origin), []);

  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;

  const url = data.token && origin ? `${origin}/avis/${data.token}` : "";
  const call = (method: "POST" | "DELETE") =>
    action.run(async () => {
      await restaurantFetch("/feedback/link", { method });
      await reload();
    });
  const copy = async () => {
    await navigator.clipboard?.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const score = (v: number | null) => (v == null ? "–" : v.toFixed(1));

  return (
    <div className="space-y-4">
      <PageHeader
        icon="comment"
        title="Avis clients"
        description="Une tablette au comptoir ou à la sortie : le client note le goût, la rapidité, l'accueil et la propreté. Les avis restent privés, ils ne sont pas publiés."
      />
      <ErrorNote message={action.error} />

      <section className="space-y-3 rounded-2xl border border-stone-200 bg-surface p-4">
        <p className="font-semibold text-ink">{t("Tablette d'avis")}</p>
        <p className="text-sm text-stone-600">
          {data.token
            ? t("Ouvrez ce lien sur la tablette d'avis. Changer le lien coupe les tablettes ouvertes sur l'ancien.")
            : t("Créez le lien, puis ouvrez-le sur une tablette posée au comptoir ou à la sortie.")}
        </p>
        {data.token ? (
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg bg-stone-100 px-3 py-2 text-sm">{url}</code>
            <button onClick={copy} className={buttonGhost}>
              {copied ? t("Copié") : t("Copier")}
            </button>
            <a href={url} target="_blank" rel="noreferrer" className={buttonGhost}>
              {t("Ouvrir")}
            </a>
            <button onClick={() => call("POST")} className={buttonGhost}>
              {t("Changer le lien")}
            </button>
            <button onClick={() => call("DELETE")} className={buttonGhost}>
              {t("Arrêter la tablette d'avis")}
            </button>
          </div>
        ) : (
          <button onClick={() => call("POST")} className={buttonGhost}>
            {t("Créer le lien de la tablette d'avis")}
          </button>
        )}
        {/* Appli Android de la tablette d'avis : la page n'existe que si le module avis est allumé. */}
        <TabletApkDownload app="avis" />
      </section>

      <section className="overflow-x-auto rounded-2xl border border-stone-200 bg-surface">
        <table className="w-full text-sm">
          <thead className="text-left text-stone-500">
            <tr>
              <th className="p-3 font-medium">{t("Moyenne sur 5")}</th>
              <th className="p-3 font-medium">{t("7 derniers jours")}</th>
              <th className="p-3 font-medium">{t("30 derniers jours")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {ROWS.map((r) => (
              <tr key={r.key} className={r.key === "overall" ? "font-semibold" : ""}>
                <td className="p-3">{t(r.label)}</td>
                <td className="p-3 tabular-nums">{score(data.last7[r.key])}</td>
                <td className="p-3 tabular-nums">{score(data.last30[r.key])}</td>
              </tr>
            ))}
            <tr className="text-stone-500">
              <td className="p-3">{t("Nombre d'avis")}</td>
              <td className="p-3 tabular-nums">{data.last7.count}</td>
              <td className="p-3 tabular-nums">{data.last30.count}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold text-ink">{t("Derniers avis")}</h2>
        {data.latest.length === 0 ? (
          <p className="rounded-2xl bg-surface p-6 text-center text-stone-500">{t("Aucun avis pour le moment.")}</p>
        ) : (
          <ul className="divide-y divide-stone-100 rounded-2xl border border-stone-200 bg-surface">
            {data.latest.map((f) => (
              <li key={f.id} className="space-y-1 p-4">
                <p className="text-sm text-stone-500">
                  {when(f.createdAt)}
                  {f.name && <> · {f.name}</>}
                </p>
                <p className="text-sm tabular-nums">
                  {t("Goût {a} · Rapidité {b} · Accueil {c} · Propreté {d}", { a: f.taste, b: f.speed, c: f.welcome, d: f.cleanliness })}
                </p>
                {f.comment && <p className="text-ink">« {f.comment} »</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
