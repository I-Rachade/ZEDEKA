"use client";

import { askConfirm } from "@/components/AlertDialog";
import { useState } from "react";
import { ReelForm, reelStatus, type ReelFormApi, type ReelRow as Reel } from "@/components/panel/ReelForm";
import { fcfa } from "@/lib/api";
import { adminFetch, adminUploadImage } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import { buttonGhost, Card, Empty, ErrorNote, Loading, PageHeader } from "../ui";
import { useAction, useAdmin } from "../useAdmin";

// Nouveautés : courtes vidéos (5 à 7 s) des produits, dans l'onglet « Nouveautés » de l'appli client. Le client
// les fait défiler, les aime, les commente et commande directement le plat ou le produit relié. Les restaurants
// autorisés (fiche du commerce) publient aussi les leurs : elles apparaissent ici avec leur nom.

type AdminComment = { id: string; text: string; hidden: boolean; createdAt: string; author: string; phone: string | null };

const api: ReelFormApi = {
  upload: (path, body) => adminUploadImage(path, body),
  targets: (q) => adminFetch(`/reels/targets?q=${encodeURIComponent(q)}`),
};

function Comments({ reel, onChanged }: { reel: Reel; onChanged: () => void }) {
  const t = useT();
  const { data, error, reload } = useAdmin<AdminComment[]>(`/reels/${reel.id}/comments`);
  const action = useAction();
  return (
    <div className="space-y-2 rounded-xl bg-stone-50 p-3">
      <ErrorNote message={action.error ?? error} />
      {!data ? (
        <Loading />
      ) : data.length === 0 ? (
        <p className="text-stone-500">{t("Aucun commentaire")}</p>
      ) : (
        <ul className="divide-y divide-stone-200">
          {data.map((c) => (
            <li key={c.id} className={`flex flex-wrap items-start gap-2 py-2 ${c.hidden ? "opacity-50" : ""}`}>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-stone-500">
                  {c.author}
                  {c.phone ? ` · ${c.phone}` : ""} · {new Date(c.createdAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}
                  {c.hidden && ` · ${t("Masqué")}`}
                </p>
                <p className="break-words">{c.text}</p>
              </div>
              <button
                onClick={() =>
                  action.run(async () => {
                    await adminFetch(`/reels/${reel.id}/comments/${c.id}`, { method: "PATCH", body: { hidden: !c.hidden } });
                    await reload();
                    onChanged();
                  })
                }
                className={buttonGhost}
              >
                {c.hidden ? t("Afficher") : t("Masquer")}
              </button>
              <button
                onClick={async () =>
                  (await askConfirm(t("Supprimer ce commentaire ?"), t("Supprimer"), { destructive: true })) &&
                  action.run(async () => {
                    await adminFetch(`/reels/${reel.id}/comments/${c.id}`, { method: "DELETE" });
                    await reload();
                    onChanged();
                  })
                }
                className={`${buttonGhost} text-red-700`}
              >
                {t("Supprimer")}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ReelsAdminPage() {
  const { data, error, reload } = useAdmin<Reel[]>("/reels");
  const action = useAction();
  const [editing, setEditing] = useState<string | null>(null);
  const [comments, setComments] = useState<string | null>(null);
  const t = useT();
  const nextPosition = data?.length ? Math.max(...data.map((r) => r.position)) + 1 : 1;

  const save = (id: string, body: Partial<Reel>) =>
    action.run(async () => {
      await adminFetch(`/reels/${id}`, { method: "PATCH", body });
      await reload();
      setEditing(null);
    });

  return (
    <div className="space-y-4">
      <PageHeader
        icon="reel"
        title="Nouveautés"
        count={data?.length}
        description="Courtes vidéos des produits, dans l'onglet « Nouveautés » de l'appli client. Le client les fait défiler, les aime, les commente et commande directement le plat ou le produit relié."
      />
      <ErrorNote message={action.error ?? error} />
      {!data ? (
        <Loading />
      ) : (
        <>
          <Card title="Nouvelle vidéo">
            <ReelForm
              api={api}
              nextPosition={nextPosition}
              onSubmit={(body) =>
                action.run(async () => {
                  await adminFetch("/reels", { method: "POST", body });
                  await reload();
                })
              }
            />
          </Card>
          <Card title="Vidéos">
            {data.length === 0 ? (
              <Empty>Aucune vidéo pour le moment</Empty>
            ) : (
              <ul className="divide-y divide-stone-100">
                {data.map((r) => {
                  const s = reelStatus(r, t);
                  return editing === r.id ? (
                    <li key={r.id} className="py-3">
                      <ReelForm api={api} reel={r} nextPosition={nextPosition} onSubmit={(b) => save(r.id, b)} onCancel={() => setEditing(null)} />
                    </li>
                  ) : (
                    <li key={r.id} className="space-y-2 py-3">
                      <div className="flex flex-wrap items-center gap-3">
                        <video src={r.videoUrl} poster={r.posterUrl ?? undefined} muted playsInline preload="none" className={`aspect-[9/16] w-20 shrink-0 rounded-lg bg-black object-cover ${s.label === t("En ligne") ? "" : "opacity-50"}`} />
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="flex flex-wrap items-center gap-2 font-medium">
                            <span className="text-stone-400">#{r.position}</span> <span>{r.title}</span>
                            <span className={`rounded-full px-2 py-1 text-xs font-medium ${s.tone}`}>{s.label}</span>
                            {r.author && <span className="rounded-full bg-sky-100 px-2 py-1 text-xs font-medium text-sky-900">{t("Publiée par {name}", { name: r.author })}</span>}
                          </p>
                          <p className="truncate text-sm text-stone-500">
                            {r.order?.kind === "DISH" ? t("Plat") : r.order ? t("Lien") : t("Sans « Commander »")}
                            {r.order?.seller ? ` · ${r.targetName} (${r.order.seller})` : r.order?.kind === "LINK" ? ` · ${r.order.href}` : ""}
                            {r.order?.price != null ? ` · ${fcfa(r.order.price)}` : ""}
                            {r.order && !r.order.available && <span className="text-red-700"> · {t("indisponible")}</span>}
                          </p>
                          <p className="text-sm text-stone-600">
                            ♥ {r.likeCount} · 💬 {r.commentCount}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1">
                          <button onClick={() => setComments(comments === r.id ? null : r.id)} className={buttonGhost}>
                            {t("Commentaires")}
                          </button>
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
                                await adminFetch(`/reels/${r.id}`, { method: "DELETE" });
                                await reload();
                              })
                            }
                            className={`${buttonGhost} text-red-700`}
                          >
                            {t("Supprimer")}
                          </button>
                        </div>
                      </div>
                      {comments === r.id && <Comments reel={r} onChanged={reload} />}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
