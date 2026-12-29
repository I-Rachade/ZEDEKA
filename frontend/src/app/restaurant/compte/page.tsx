"use client";

import { useEffect, useState } from "react";
import { AccountPage } from "@/components/panel/PartnerAccount";
import { button, Card, ErrorNote, input, Loading } from "@/components/panel/ui";
import { restaurantClient } from "@/lib/partnerClients";
import { restaurantFetch, type Me } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";
import { isNativeApp } from "@/lib/native";
import { useRestaurant } from "../useRestaurant";

export default function RestaurantAccountPage() {
  const { data, error } = useRestaurant<Me>("/me");
  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;
  const owner = data.account.role === "OWNER";
  return (
    <>
      <AccountPage api={restaurantClient} name={owner ? data.name : `${data.account.name} · ${data.name}`} email={data.account.email} phone={data.phone} what="nouvelle commande" />
      {owner && <PinCard phone={data.phone} hasPin={!!data.hasPin} />}
      <LocalServerCard />
    </>
  );
}

// Code PIN du gérant : pour entrer avec le numéro du commerce, sans taper l'e-mail et le mot de passe.
function PinCard({ phone, hasPin }: { phone: string; hasPin: boolean }) {
  const [set, setSet] = useState(hasPin);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const t = useT();
  return (
    <div className="mt-4">
      <Card title="Code PIN" icon="lock">
        <p className="mb-3 text-sm text-stone-600">
          {set ? t("Vous pouvez vous connecter avec le numéro {phone} et votre code PIN.", { phone }) : t("Choisissez un code PIN pour vous connecter avec le numéro {phone}.", { phone })}
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const el = e.currentTarget;
            const f = new FormData(el);
            setBusy(true);
            setError(null);
            setDone(false);
            try {
              await restaurantFetch("/pin", { method: "PUT", body: { pin: String(f.get("pin") ?? ""), current: String(f.get("current") ?? "") } });
              setSet(true);
              setDone(true);
              el.reset();
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
          className="grid gap-2 sm:grid-cols-2"
        >
          <input name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required placeholder={t("Nouveau code PIN (4 chiffres)")} autoComplete="new-password" className={input} />
          <input name="current" type="password" required placeholder={set ? t("Mot de passe ou ancien PIN") : t("Mot de passe actuel")} autoComplete="current-password" className={input} />
          <div className="sm:col-span-2">
            <ErrorNote message={error} />
          </div>
          <button disabled={busy} className={`${button} sm:col-span-2`}>
            {set ? t("Changer le code PIN") : t("Créer le code PIN")}
          </button>
        </form>
        {done && <p className="mt-2 text-sm text-emerald-700">{t("Code PIN enregistré. Ne le donnez à personne.")}</p>}
      </Card>
    </div>
  );
}

type BoxInfo = { box: true; name: string; version: string; addresses: string[] };

// Serveur local du restaurant (serveur-local/README.md) : l'appli Zedeka Restaurant peut passer par un ordinateur ou une
// caisse du restaurant, qui marche sans Internet. Sur le serveur local, la carte montre son adresse ; dans l'appli,
// elle ouvre le réglage de l'appli (page de démarrage, https://localhost/#reglage).
function LocalServerCard() {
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
          <p className="mb-3 text-sm text-stone-600">{t("Si votre restaurant a un serveur local, l'appli peut passer par lui : elle marche alors sans Internet.")}</p>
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
