"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { button, buttonGhost, ErrorNote, Loading, PageHeader } from "@/components/panel/ui";
import { Icon } from "@/components/panel/icons";
import { fcfa } from "@/lib/api";
import { directLink } from "@/lib/directVia";
import type { Me } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";
import { useRestaurant } from "../useRestaurant";

type DirectStats = { days: number; qr: number; link: number; other: number; directSales: number };

// Kit « Commandez chez nous » (plan 2027, phase 1, module F) : le commerce affiche un QR code chez lui et partage son
// lien sur WhatsApp ; ses clients commandent directement sur sa page. Les commandes venues du kit sont comptées ici.
export default function DirectOrderKitPage() {
  const me = useRestaurant<Me>("/me");
  const stats = useRestaurant<DirectStats>("/direct-orders");
  const [origin, setOrigin] = useState("");
  const [png, setPng] = useState("");
  const [copied, setCopied] = useState(false);
  const t = useT();
  useEffect(() => setOrigin(window.location.origin), []);

  const slug = me.data?.slug;
  const name = me.data?.name ?? "";
  const qrUrl = slug && origin ? directLink(origin, slug, "QR") : "";
  const shareUrl = slug && origin ? directLink(origin, slug, "LIEN") : "";
  useEffect(() => {
    if (qrUrl) QRCode.toDataURL(qrUrl, { width: 800, margin: 2 }).then(setPng);
  }, [qrUrl]);

  if (me.error) return <ErrorNote message={me.error} />;
  if (!me.data) return <Loading />;

  const message = t("Commandez chez {name} directement ici : {url}", { name, url: shareUrl });
  const copy = async () => {
    await navigator.clipboard?.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  const s = stats.data;

  return (
    <div className="space-y-4">
      <div className="print:hidden">
        <PageHeader
          icon="qr"
          title="Commandez chez nous"
          description="Votre lien et votre QR code mènent vos clients droit à votre page. Affichez le QR au comptoir, partagez le lien sur WhatsApp : les commandes arrivent ici comme les autres."
          actions={
            png && (
              <button onClick={() => window.print()} className={buttonGhost}>
                <Icon name="print" className="h-4 w-4" /> {t("Imprimer l'affiche")}
              </button>
            )
          }
        />
      </div>

      {s && (
        <section className="grid grid-cols-3 gap-2 print:hidden" aria-label={t("Commandes venues du kit, {days} derniers jours", { days: s.days })}>
          <Tile label={t("Par le QR code")} value={String(s.qr)} />
          <Tile label={t("Par votre lien")} value={String(s.link)} />
          <Tile label={t("Ventes directes")} value={fcfa(s.directSales)} />
          <p className="col-span-3 text-xs text-stone-500">{t("Commandes non annulées des {days} derniers jours.", { days: s.days })}</p>
        </section>
      )}

      <section className="space-y-3 rounded-2xl border border-stone-200 bg-surface p-4 print:hidden">
        <p className="font-semibold text-ink">{t("Votre lien à partager")}</p>
        <p className="break-all rounded-lg bg-stone-50 px-3 py-2 text-sm text-stone-700">{shareUrl}</p>
        <div className="flex flex-wrap gap-2">
          <button onClick={copy} className={buttonGhost}>
            {copied ? t("Lien copié") : t("Copier le lien")}
          </button>
          <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer" className={button}>
            {t("Partager sur WhatsApp")}
          </a>
        </div>
        <p className="text-xs text-stone-500">{t("Mettez-le dans votre statut WhatsApp, votre bio Facebook ou Instagram, et dans vos réponses aux clients.")}</p>
      </section>

      {/* Affiche A5 : seule partie imprimée. */}
      <section className="mx-auto max-w-sm rounded-3xl border-2 border-emerald-600 bg-white p-6 text-center print:max-w-none print:border-4 print:p-10">
        <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">{t("Commandez chez nous")}</p>
        <h2 className="mt-1 text-2xl font-bold text-stone-900">{name}</h2>
        {/* eslint-disable-next-line @next/next/no-img-element -- image générée localement (data URL) */}
        {png ? <img src={png} alt={t("QR code de {name}", { name })} className="mx-auto my-4 h-56 w-56 print:h-80 print:w-80" /> : <div className="mx-auto my-4 h-56 w-56 animate-pulse rounded bg-stone-100" />}
        <p className="text-base font-medium text-stone-800">{t("Scannez, choisissez, on vous prépare tout.")}</p>
        <p className="mt-1 text-sm text-stone-600">{t("Livraison ou à emporter, avec Zedeka.")}</p>
      </section>

      {png && (
        <div className="flex justify-center print:hidden">
          <a href={png} download={`qr-commandez-chez-nous-${slug}.png`} className={buttonGhost}>
            {t("Télécharger le QR code")}
          </a>
        </div>
      )}
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-stone-200 bg-surface p-3">
      <p className="text-xs text-stone-500">{label}</p>
      <p className="text-lg font-semibold tabular-nums text-ink">{value}</p>
    </div>
  );
}
