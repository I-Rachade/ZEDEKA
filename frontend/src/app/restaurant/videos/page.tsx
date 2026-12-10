"use client";

import { useState } from "react";
import { askConfirm } from "@/components/AlertDialog";
import { ReelForm, reelStatus, type ReelFormApi, type ReelRow } from "@/components/panel/ReelForm";
import { buttonGhost, Card, Empty, ErrorNote, Loading, PageHeader } from "@/components/panel/ui";
import { fcfa } from "@/lib/api";
import { useT } from "@/lib/i18n/client";
import { restaurantFetch, restaurantUploadImage } from "@/lib/restaurant";
import { useRestaurant, useRestaurantAction } from "../useRestaurant";

// Vidéos Nouveautés du restaurant : il publie lui-même ses courtes vidéos de plats (10 au plus), que les clients
// voient dans l'onglet « Nouveautés » de l'appli. Ouvert seulement si l'équipe Zedeka l'a activé pour lui.

const api: ReelFormApi = {
  upload: (path, body) => restaurantUploadImage(path, body),
  targets: (q) => restaurantFetch(`/reels/targets?q=${encodeURIComponent(q)}`),
};

export default function RestaurantVideosPage() {
  const { data, error, reload } = useRestaurant<{ max: number; reels: ReelRow[] }>("/reels");
  const action = useRestaurantAction();
  const [editing, setEditing] = useState<string | null>(null);
  const t = useT();

  const save = (id: string, body: Partial<ReelRow>) =>
    action.run(async () => {
      await restaurantFetch(`/reels/${id}`, { method: "PATCH", body });
      await reload();
      setEditing(null);
    });

  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;
  const full = data.reels.length >= data.max;

  return (
    <div className="space-y-4">
      <PageHeader
        icon="reel"
        title="Vidéos Nouveautés"
        count={data.reels.length}
        description={t("Courtes vidéos de vos plats, dans l'onglet « Nouveautés » de l'appli Zedeka. Le client les fait défiler, les aime et commande directement. {max} vidéos au plus.", { max: data.max })}
      />
      <ErrorNote message={action.error} />
      <Card title={t("Nouvelle vidéo ({n}/{max})", { n: data.reels.length, max: data.max })}>
        {full ? (
          <p className="text-sm text-stone-600">{t("Vous avez atteint {max} vidéos. Supprimez-en une pour en publier une nouvelle.", { max: data.max })}</p>
        ) : (
          <ReelForm
            api={api}
            restaurant
            nextPosition={0}
            onSubmit={(body) =>
              action.run(async () => {
                await restaurantFetch("/reels", { method: "POST", body });
                await reload();
              })
            }
          />
        )}
      </Card>
      <Card title="Mes vidéos">
        {data.reels.length === 0 ? (
          <Empty>Aucune vidéo pour le moment</Empty>
        ) : (
          <ul className="divide-y divide-stone-100">
            {data.reels.map((r) => {
              const s = reelStatus(r, t);
              return editing === r.id ? (
                <li key={r.id} className="py-3">
                  <ReelForm api={api} restaurant reel={r} nextPosition={0} onSubmit={(b) => save(r.id, b)} onCancel={() => setEditing(null)} />
                </li>
              ) : (
                <li key={r.id} className="flex flex-wrap items-center gap-3 py-3">
                  <video src={r.videoUrl} poster={r.posterUrl ?? undefined} muted playsInline preload="none" className={`aspect-[9/16] w-20 shrink-0 rounded-lg bg-black object-cover ${r.active ? "" : "opacity-50"}`} />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      <span>{r.title}</span>
                      <span className={`rounded-full px-2 py-1 text-xs font-medium ${s.tone}`}>{s.label}</span>
                    </p>
                    <p className="truncate text-sm text-stone-500">
                      {r.targetName ? `${r.targetName}${r.order?.price != null ? ` · ${fcfa(r.order.price)}` : ""}` : t("Sans « Commander »")}
                      {r.order && !r.order.available && <span className="text-red-700"> · {t("indisponible")}</span>}
                    </p>
                    <p className="text-sm text-stone-600">
                      ♥ {r.likeCount} · 💬 {r.commentCount}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <button onClick={() => setEditing(r.id)} className={buttonGhost}>
                      {t("Modifier")}
                    </button>
                    <button onClick={() => save(r.id, { active: !r.active })} className={buttonGhost}>
                      {r.active ? t("Masquer") : t("Afficher")}
                    </button>
                    <button
                      onClick={async () =>
                        (await askConfirm(t("Supprimer la vidéo « {title} » ? Ses « j'aime » et commentaires seront effacés.", { title: r.title }), t("Supprimer"), { destructive: true })) &&
                        action.run(async () => {
                          await restaurantFetch(`/reels/${r.id}`, { method: "DELETE" });
                          await reload();
                        })
                      }
                      className={`${buttonGhost} text-red-700`}
                    >
                      {t("Supprimer")}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
