"use client";

import { useEffect, useState } from "react";
import { button, Card } from "@/components/panel/ui";
import { useT } from "@/lib/i18n/client";
import { isNativeApp } from "@/lib/native";

type BoxInfo = { box: true; name: string; version: string; addresses: string[] };

// Serveur local du commerce (serveur-local/README.md) : les applis Zedeka Restaurant et Zedeka Marchand peuvent passer
// par un ordinateur ou une caisse du commerce, qui marche sans Internet. Sur le serveur local, la carte montre son adresse ; dans l'appli,
// elle ouvre le réglage de l'appli (page de démarrage, https://localhost/#reglage).
export function LocalServerCard({ intro }: { intro: string }) {
  const t = useT();
  const [box, setBox] = useState<BoxInfo | null>(null);
  const [app, setApp] = useState(false);
  useEffect(() => {
    setApp(isNativeApp() || /; wv\)/.test(navigator.userAgent));
    fetch("/api/box/info", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<BoxInfo>) : null))
      .then((info) => setBox(info?.box ? info : null))
      .catch(() => setBox(null));
  }, []);
  if (!box && !app) return null;
  return (
    <div className="mt-4">
      <Card title="Serveur local" icon="globe">
        {box ? (
          <>
            <p className="mb-2 text-sm text-stone-600">{t("Vous êtes sur le serveur local « {name} ». Tout marche même sans Internet.", { name: box.name })}</p>
            {box.addresses.length > 0 && (
              <p className="mb-3 text-sm text-stone-600">
                {t("Adresse à saisir sur les autres appareils :")} <strong className="tabular-nums">{box.addresses.join(", ")}</strong>
              </p>
            )}
            <a href="/serveur-local" className={`${button} mb-2 mr-2`}>
              {t("Synchronisation avec Internet")}
            </a>
          </>
        ) : (
          <p className="mb-3 text-sm text-stone-600">{t(intro)}</p>
        )}
        {app && (
          <a href="https://localhost/#reglage" className={button}>
            {box ? t("Changer de serveur") : t("Configurer le serveur local")}
          </a>
        )}
      </Card>
    </div>
  );
}
