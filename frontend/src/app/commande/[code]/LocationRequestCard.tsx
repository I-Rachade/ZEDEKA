"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { secondary } from "@/app/app/ui";
import LocationLinkCard from "@/components/LocationLinkCard";
import MapPicker, { type Point } from "@/components/MapPicker";
import { Icon } from "@/components/panel/icons";
import { placedHere, requestLocationLink, setDeliveryPoint, type LocationLink, type LocationStatus } from "@/lib/api";
import { useT } from "@/lib/i18n/client";

const STATE: Record<LocationStatus, { title: string; sub: string }> = {
  PENDING: { title: "En attente de la position du destinataire", sub: "Le prix sera fixé et un livreur partira dès sa réponse." },
  SHARED: { title: "Position du destinataire reçue", sub: "Le livreur ira directement à ce point." },
  DECLINED: { title: "Le destinataire n'a pas partagé sa position", sub: "Placez le point de livraison vous-même pour que le colis parte." },
  EXPIRED: { title: "Lien de position expiré", sub: "Envoyez un nouveau lien, ou placez le point vous-même." },
};

type Action = "link" | "point";

// Suivi d'un colis : état de la position demandée au destinataire. Tant qu'aucun livreur n'est parti, l'expéditeur
// peut renvoyer un lien (l'ancien cesse de marcher) ou placer lui-même le point de livraison. Seulement depuis le
// compte ou le téléphone qui a envoyé le colis (clé du reçu) : le numéro seul ne suffit plus (audit du 15 décembre 2026).
export default function LocationRequestCard({ code, status, open }: { code: string; status: LocationStatus; open: boolean }) {
  const router = useRouter();
  const t = useT();
  const [action, setAction] = useState<Action | null>(null);
  const [link, setLink] = useState<LocationLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mine, setMine] = useState(false);
  useEffect(() => setMine(placedHere(code)), [code]);

  async function run(a: Action, p: Point | null) {
    setBusy(true);
    setError(null);
    try {
      if (a === "link") setLink(await requestLocationLink(code));
      else if (p) {
        await setDeliveryPoint(code, p);
        router.refresh();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (link) return <LocationLinkCard link={link} />;

  const s = STATE[status];
  return (
    <section className="space-y-3 rounded-[12px] bg-surface p-4">
      <div className="flex items-start gap-3">
        <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${status === "SHARED" ? "bg-emerald-600/10 text-emerald-600" : "bg-amber-50 text-amber-600"}`}>
          <Icon name={status === "SHARED" ? "check" : "pin"} className="h-5 w-5" />
        </span>
        <span className="flex-1">
          <span className="block font-semibold">{t(s.title)}</span>
          <span className="block text-sm text-stone-500">{t(s.sub)}</span>
        </span>
      </div>
      {open && status !== "SHARED" && mine && (
        <div className="space-y-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setAction("link");
              run("link", null);
            }}
            className={secondary}
          >
            {busy && action === "link" ? "…" : t("Renvoyer le lien")}
          </button>
          <button type="button" disabled={busy} onClick={() => setAction("point")} className={secondary}>
            {busy && action === "point" ? "…" : t("Placer le point moi-même")}
          </button>
        </div>
      )}
      {open && status !== "SHARED" && !mine && <p className="text-sm text-stone-500">{t("Agissez depuis le compte ou le téléphone qui a envoyé le colis.")}</p>}
      {error && <p className="text-sm text-red-700">{error}</p>}
      {action === "point" && !busy && (
        <MapPicker
          title="Point de livraison"
          onClose={() => setAction(null)}
          onPick={(p) => {
            setAction(null);
            run("point", p);
          }}
        />
      )}
    </section>
  );
}
