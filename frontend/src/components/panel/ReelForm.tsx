"use client";

import { useEffect, useRef, useState } from "react";
import { fcfa } from "@/lib/api";
import { useT } from "@/lib/i18n/client";
import { useDebounced } from "@/lib/useDebounced";
import { button, buttonGhost, input } from "./ui";

// Formulaire d'une vidéo Nouveautés (5 à 7 s, verticale) : servi à l'admin et à l'espace restaurant. `api` dit où
// envoyer la vidéo et où chercher le plat relié ; `restaurant` : le restaurant publie pour lui-même (son plat, sans
// lien ni ordre d'affichage).

export type ReelOrder = { kind: "DISH" | "LINK"; href: string; price: number | null; seller: string | null; sellerHref?: string | null; available: boolean } | null;
export type ReelRow = {
  id: string;
  title: string;
  caption: string | null;
  videoUrl: string;
  posterUrl: string | null;
  menuItemId: string | null;
  linkUrl: string | null;
  position: number;
  active: boolean;
  startsAt: string | null;
  endsAt: string | null;
  likeCount: number;
  commentCount: number;
  targetName: string | null;
  author?: string | null; // restaurant qui a publié la vidéo (vide : l'équipe)
  order: ReelOrder;
};
type Target = { kind: "DISH"; id: string; name: string; price: number; seller: string; available: boolean };
export type ReelFormApi = {
  upload: (path: "/reels/videos" | "/reels/images", body: Blob) => Promise<string>;
  targets: (q: string) => Promise<{ dishes: Omit<Target, "kind">[] }>;
};

const MAX_VIDEO_MB = 20;
const LONGEST_S = 15;
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : "");
const startOf = (d: string) => (d ? new Date(`${d}T00:00:00Z`).toISOString() : null);
const endOf = (d: string) => (d ? new Date(new Date(`${d}T00:00:00Z`).getTime() + 86_400_000).toISOString() : null);
const endDay = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() - 86_400_000).toISOString().slice(0, 10) : "");

export function reelStatus(r: ReelRow, t: ReturnType<typeof useT>) {
  const now = Date.now();
  if (!r.active) return { label: t("Masquée"), tone: "bg-stone-200 text-stone-700" };
  if (r.startsAt && new Date(r.startsAt).getTime() > now) return { label: t("Programmée"), tone: "bg-amber-100 text-amber-900" };
  if (r.endsAt && new Date(r.endsAt).getTime() <= now) return { label: t("Terminée"), tone: "bg-stone-200 text-stone-700" };
  return { label: t("En ligne"), tone: "bg-emerald-100 text-emerald-800" };
}

// Durée, format et première image de la vidéo, lus sur l'appareil avant l'envoi.
async function inspect(file: File): Promise<{ duration: number; width: number; height: number; poster: Blob | null }> {
  const url = URL.createObjectURL(file);
  try {
    // Lien local « blob: » vers le fichier choisi, jamais du HTML : on refuse tout autre lien.
    const local = new URL(url);
    if (local.protocol !== "blob:") throw new Error("video");
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.src = local.href;
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("video"));
      setTimeout(() => reject(new Error("timeout")), 10_000);
    });
    const info = { duration: video.duration || 0, width: video.videoWidth, height: video.videoHeight };
    video.currentTime = Math.min(0.5, (video.duration || 1) / 2);
    await new Promise<void>((resolve) => {
      video.onseeked = () => resolve();
      setTimeout(resolve, 2000);
    });
    const scale = Math.min(1, 1080 / Math.max(video.videoWidth, video.videoHeight, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    let poster: Blob | null = null;
    if (canvas.width && canvas.height) {
      canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
      poster = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
    }
    return { ...info, poster };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function TargetPicker({ api, own, value, onChange }: { api: ReelFormApi; own: boolean; value: { kind: "DISH"; id: string; label: string } | null; onChange: (v: { kind: "DISH"; id: string; label: string } | null) => void }) {
  const t = useT();
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim(), 300);
  const [found, setFound] = useState<Target[] | null>(null);

  useEffect(() => {
    // Restaurant : ses plats s'affichent tout de suite ; admin : recherche à partir de 2 lettres.
    if (!own && query.length < 2) return setFound(null);
    let stale = false;
    api
      .targets(query)
      .then((r) => !stale && setFound(r.dishes.map((d) => ({ ...d, kind: "DISH" as const }))))
      .catch(() => !stale && setFound([]));
    return () => {
      stale = true;
    };
  }, [query, own, api]);

  if (value) {
    return (
      <div className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3">
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium">{value.kind === "DISH" ? t("Plat") : t("Produit")}</span> · {value.label}
        </span>
        <button type="button" onClick={() => onChange(null)} className={buttonGhost}>
          {t("Changer")}
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-2">
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={own ? t("Chercher un plat de votre carte") : t("Chercher un plat, un produit, un restaurant ou une boutique")} className={input} />
      {found && (
        <ul className="max-h-60 divide-y divide-stone-100 overflow-y-auto rounded-xl border border-stone-200">
          {found.length === 0 && <li className="p-3 text-stone-500">{t("Aucun résultat")}</li>}
          {found.map((f) => (
            <li key={`${f.kind}-${f.id}`}>
              <button
                type="button"
                onClick={() => {
                  onChange({ kind: f.kind, id: f.id, label: own ? f.name : `${f.name} (${f.seller})` });
                  setQ("");
                }}
                className="flex w-full items-center gap-2 p-3 text-left hover:bg-stone-50"
              >
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${f.kind === "DISH" ? "bg-amber-100 text-amber-900" : "bg-sky-100 text-sky-900"}`}>{f.kind === "DISH" ? t("Plat") : t("Produit")}</span>
                <span className="min-w-0 flex-1 truncate">
                  {f.name} {!own && <span className="text-stone-500">· {f.seller}</span>}
                </span>
                <span className="text-stone-600">{fcfa(f.price)}</span>
                {!f.available && <span className="text-xs text-red-700">{t("Indisponible")}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function ReelForm({ api, restaurant = false, reel, nextPosition, onSubmit, onCancel }: { api: ReelFormApi; restaurant?: boolean; reel?: ReelRow; nextPosition: number; onSubmit: (body: Partial<ReelRow>) => Promise<boolean>; onCancel?: () => void }) {
  const t = useT();
  const [videoUrl, setVideoUrl] = useState(reel?.videoUrl ?? "");
  const [posterUrl, setPosterUrl] = useState<string | null>(reel?.posterUrl ?? null);
  const [target, setTarget] = useState<{ kind: "DISH"; id: string; label: string } | null>(
    reel?.menuItemId ? { kind: "DISH", id: reel.menuItemId, label: restaurant ? (reel.targetName ?? "") : `${reel.targetName ?? ""} (${reel.order?.seller ?? ""})` } : null,
  );
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; warn: boolean } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    setNote(null);
    if (file.size > MAX_VIDEO_MB * 1024 * 1024) {
      setUploadError(t("Vidéo trop lourde : {n} Mo au plus. Raccourcissez-la ou réduisez sa qualité.", { n: MAX_VIDEO_MB }));
      return;
    }
    setBusy(true);
    try {
      const info = await inspect(file).catch(() => null);
      if (info && info.duration > LONGEST_S) {
        setUploadError(t("Vidéo trop longue ({s} s) : {max} secondes au plus, 5 à 7 secondes idéalement.", { s: Math.round(info.duration), max: LONGEST_S }));
        return;
      }
      // Vidéo d'iPhone (.mov) : même conteneur que le MP4, envoyée comme telle.
      const body = file.type === "video/mp4" || file.type === "video/webm" ? file : new Blob([file], { type: "video/mp4" });
      const url = await api.upload("/reels/videos", body);
      const poster = info?.poster ? await api.upload("/reels/images", info.poster).catch(() => null) : null;
      setVideoUrl(url);
      setPosterUrl(poster);
      if (info) {
        const portrait = info.height > info.width;
        const ideal = info.duration >= 4.5 && info.duration <= 7.5;
        setNote({
          text: `${t("Vidéo : {s} s, {w} × {h} px.", { s: String(Math.round(info.duration * 10) / 10).replace(".", ","), w: info.width, h: info.height })} ${!portrait ? t("Elle n'est pas verticale : les côtés seront coupés à l'écran.") : !ideal ? t("Idéalement 5 à 7 secondes.") : t("Format parfait.")}`,
          warn: !portrait || !ideal,
        });
      }
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : t("Envoi impossible"));
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const ok = await onSubmit({
          title: String(f.get("title")).trim(),
          caption: String(f.get("caption")).trim() || null,
          videoUrl,
          posterUrl,
          menuItemId: target?.kind === "DISH" ? target.id : null,
          ...(restaurant
            ? {}
            : {
                linkUrl: target ? null : String(f.get("linkUrl") ?? "").trim() || null,
                position: Number(f.get("position") || 0),
              }),
          startsAt: startOf(String(f.get("startsAt"))),
          endsAt: endOf(String(f.get("endsAt"))),
        });
        if (ok && !reel) {
          form.reset();
          setVideoUrl("");
          setPosterUrl(null);
          setTarget(null);
          setNote(null);
        }
      }}
      className="grid gap-4 text-sm sm:grid-cols-[180px_1fr]"
    >
      <div className="space-y-2">
        {videoUrl ? (
          <video src={videoUrl} poster={posterUrl ?? undefined} muted loop autoPlay playsInline className="aspect-[9/16] w-full rounded-xl bg-black object-cover" />
        ) : (
          <div className="grid aspect-[9/16] w-full place-items-center rounded-xl border border-dashed border-stone-300 bg-stone-50 px-4 text-center text-stone-500">
            {t("Vidéo verticale 9:16, 5 à 7 secondes")}
          </div>
        )}
        <label className={`${buttonGhost} block cursor-pointer text-center ${busy ? "pointer-events-none opacity-60" : ""}`}>
          {busy ? t("Envoi de la vidéo…") : videoUrl ? t("Changer la vidéo") : t("Choisir la vidéo")}
          <input ref={fileInput} type="file" accept="video/mp4,video/webm,video/quicktime" className="sr-only" disabled={busy} onChange={(e) => pick(e.target.files?.[0])} />
        </label>
      </div>
      <div className="space-y-3">
        {uploadError && <p className="text-red-700">{uploadError}</p>}
        {note && <p className={note.warn ? "font-medium text-amber-800" : "text-emerald-800"}>{note.text}</p>}
        <div className="space-y-1 rounded-xl bg-emerald-50 p-3 text-emerald-950">
          <p className="font-semibold">{t("Format idéal de la vidéo")}</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>{t("Verticale (1080 × 1920 px, comme une story), 5 à 7 secondes, MP4.")}</li>
            <li>{t("{n} Mo au plus. Le produit bien visible dès la première seconde.", { n: MAX_VIDEO_MB })}</li>
            <li>{t("Laissez le bas de l'image libre : le nom, le prix et « Commander » s'y affichent.")}</li>
          </ul>
        </div>
        <label className="block space-y-1">
          <span className="block text-stone-600">{t("Nom du produit (affiché sur la vidéo)")}</span>
          <input name="title" required minLength={2} maxLength={80} defaultValue={reel?.title} placeholder={t("ex. Poulet braisé")} className={input} />
        </label>
        <label className="block space-y-1">
          <span className="block text-stone-600">{t("Texte court (facultatif)")}</span>
          <input name="caption" maxLength={200} defaultValue={reel?.caption ?? ""} placeholder={t("ex. Nouveau ! Braisé au feu de bois, servi avec de l'alloco")} className={input} />
        </label>
        <div className="space-y-1">
          <span className="block text-stone-600">{restaurant ? t("« Commander » ouvre ce plat de votre carte") : t("« Commander » ouvre ce plat ou ce produit")}</span>
          <TargetPicker api={api} own={restaurant} value={target} onChange={setTarget} />
        </div>
        {!target && !restaurant && (
          <label className="block space-y-1">
            <span className="block text-stone-600">{t("ou un lien (facultatif)")}</span>
            <input name="linkUrl" defaultValue={reel?.linkUrl ?? ""} placeholder={t("/colis ou https://…")} className={input} />
          </label>
        )}
        <div className={`grid gap-2 ${restaurant ? "grid-cols-2" : "grid-cols-3"}`}>
          {!restaurant && (
            <label className="space-y-1">
              <span className="block text-stone-600">{t("Ordre")}</span>
              <input name="position" type="number" min={0} max={999} defaultValue={reel?.position ?? nextPosition} className={input} />
            </label>
          )}
          <label className="space-y-1">
            <span className="block text-stone-600">{t("Du (facultatif)")}</span>
            <input name="startsAt" type="date" defaultValue={day(reel?.startsAt ?? null)} className={input} />
          </label>
          <label className="space-y-1">
            <span className="block text-stone-600">{t("Au (inclus)")}</span>
            <input name="endsAt" type="date" defaultValue={endDay(reel?.endsAt ?? null)} className={input} />
          </label>
        </div>
        <div className="flex gap-2">
          <button className={button} disabled={busy || !videoUrl}>
            {reel ? t("Enregistrer") : t("Publier la vidéo")}
          </button>
          {onCancel && (
            <button type="button" onClick={onCancel} className={buttonGhost}>
              {t("Annuler")}
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
