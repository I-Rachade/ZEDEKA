"use client";

import { askConfirm } from "@/components/AlertDialog";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { InstallPrompt } from "@/components/AppRuntime";
import PinField from "@/components/PinField";
import { Icon } from "@/components/panel/icons";
import { usePush } from "@/components/panel/partner";
import { card, primary, secondary, Skeleton, TopBar } from "@/app/app/ui";
import { driverFetch, driverLogout, setDriverPin, tel, type DriverKit, type DriverProfile } from "@/lib/driver";
import { DriverPapers, useProfilePhoto } from "./Pieces";
import { driverClient } from "../client";
import { LanguageSwitch, useI18n } from "@/lib/i18n/client";
import { useDriver } from "../DriverShell";

const VEHICLE = { MOTO: "Moto", VELO: "Vélo", VOITURE: "Voiture" };

// Profil (identité en lecture seule : les changements passent par la répartition), pièces et moto, code PIN, aide,
// alertes, déconnexion.
export default function DriverProfilePage() {
  const router = useRouter();
  const push = usePush(driverClient);
  const [me, setMe] = useState<DriverProfile | null>(null);
  const zedActive = useDriver().current?.zed?.status === "ACTIVE";
  const [test, setTest] = useState<string | null>(null);
  const { t, locale } = useI18n();
  const [kit, setKit] = useState<DriverKit | null>(null);
  const photo = useProfilePhoto(kit);
  useEffect(() => {
    driverFetch<DriverProfile>("/me").then(setMe, () => {});
    driverFetch<DriverKit>("/kit").then(setKit, () => {});
  }, []);

  const wa = me?.dispatchPhone ? `https://wa.me/${me.dispatchPhone.replace(/\D/g, "")}` : null;

  return (
    <div>
      <TopBar title="Profil" />
      <div className="space-y-4 px-4 py-4">
        {!me ? (
          <Skeleton rows={2} />
        ) : (
          <section className={`${card} p-4`}>
            <div className="flex items-center gap-3">
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photo} alt="" className="h-14 w-14 rounded-full object-cover" />
              ) : (
                <span className="grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-xl font-bold text-emerald-800">{me.name.charAt(0)}</span>
              )}
              <div>
                <p className="text-lg font-semibold">{me.name}</p>
                <p className="text-sm text-stone-500">{me.phone}</p>
                <p className="text-xs font-medium text-emerald-700">{me.employment === "STAFF" ? t("Salarié Zedeka") : t("Livreur indépendant")}</p>
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-3 gap-2 text-center text-sm">
              <div className="rounded-xl bg-stone-50 p-2">
                <dt className="text-xs text-stone-500">{t("Véhicule")}</dt>
                <dd className="font-semibold">{t(VEHICLE[me.vehicle])}</dd>
              </div>
              <div className="rounded-xl bg-stone-50 p-2">
                <dt className="text-xs text-stone-500">{t("Zone")}</dt>
                <dd className="font-semibold">{me.zone?.name.split(" – ")[0] ?? t("Toutes")}</dd>
              </div>
              <div className="rounded-xl bg-stone-50 p-2">
                <dt className="text-xs text-stone-500">{t("Livraisons")}</dt>
                <dd className="font-semibold">{me.delivered}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-stone-500">{t("Livreur depuis le {date}. Pour changer ces informations, appelez la répartition.", { date: new Date(me.createdAt).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }) })}</p>
          </section>
        )}

        {me && <DeliveryRadius me={me} onSaved={(km) => setMe({ ...me, deliveryRadiusKm: km })} />}

        <DriverPapers kit={kit} setKit={setKit} />

        <section className={`${card} space-y-3 p-4`}>
          <h2 className="font-semibold">{t("Aide")}</h2>
          <p className="text-sm text-stone-600">{t("Un souci avec une course, un client ou votre compte ? La répartition répond pendant les heures de service.")}</p>
          {me?.dispatchPhone ? (
            <div className="grid grid-cols-2 gap-2">
              <a href={tel(me.dispatchPhone.startsWith("+") ? me.dispatchPhone : `+${me.dispatchPhone}`)} className={secondary}>
                <Icon name="phone" className="h-5 w-5" /> {t("Appeler")}
              </a>
              {wa && (
                <a href={wa} target="_blank" rel="noreferrer" className={secondary}>
                  WhatsApp
                </a>
              )}
            </div>
          ) : (
            <p className="text-sm text-stone-500">{t("Numéro de la répartition pas encore configuré.")}</p>
          )}
        </section>

        <ChangePin hasPin={me?.hasPin ?? true} />

        {zedActive && (
          <Link href="/livreur/ecole" className={`${card} flex items-center justify-between gap-3 p-4`}>
            <span className="flex items-center gap-2 font-semibold">
              <span aria-hidden="true">🎒</span> {t("Transport scolaire")}
            </span>
            <span className="font-bold">›</span>
          </Link>
        )}
        <Link href="/livreur/moto" className={`${card} flex items-center justify-between gap-3 p-4`}>
          <span className="flex items-center gap-2 font-semibold">
            <Icon name="rider" className="h-5 w-5" /> {me?.employment === "STAFF" ? t("Ma moto du jour") : t("Ma moto (leasing)")}
          </span>
          <span className="font-bold">›</span>
        </Link>

        <Link href="/livreur/defis" className={`${card} flex items-center justify-between gap-3 p-4`}>
          <span className="flex items-center gap-2 font-semibold">
            <Icon name="chart" className="h-5 w-5" /> {t("Mes défis")}
          </span>
          <span className="font-bold">›</span>
        </Link>

        <Link href="/livreur/assurance" className={`${card} flex items-center justify-between gap-3 p-4`}>
          <span className="flex items-center gap-2 font-semibold">
            <Icon name="shield" className="h-5 w-5" /> {t("Assurance et crédit")}
          </span>
          <span className="font-bold">›</span>
        </Link>

        <Link href="/recharge" className={`${card} flex items-center justify-between gap-3 p-4`}>
          <span className="flex items-center gap-2 font-semibold">
            <Icon name="fire" className="h-5 w-5" /> {t("Recharge et échange de batterie")}
          </span>
          <span className="font-bold">›</span>
        </Link>

        <Link href="/livreur/favoris" className={`${card} flex items-center justify-between gap-3 p-4`}>
          <span className="flex items-center gap-2 font-semibold">
            <Icon name="heart" className="h-5 w-5" /> {t("Livreur favori")}
          </span>
          <span className="font-bold">›</span>
        </Link>

        <section className={`${card} flex items-center justify-between gap-3 p-4`}>
          <h2 className="flex items-center gap-2 font-semibold">
            <Icon name="globe" className="h-5 w-5" /> {t("Langue")}
          </h2>
          <LanguageSwitch />
        </section>

        <section className={`${card} space-y-3 p-4`}>
          <h2 className="font-semibold">{t("Alertes")}</h2>
          <p className="text-sm text-stone-600">
            {t("Sur ce téléphone :")}{" "}
            <strong>{push.state === "on" ? t("activées") : push.state === "denied" ? t("bloquées par le navigateur") : push.state === "unsupported" ? t("non prises en charge") : push.state === "loading" ? "…" : t("désactivées")}</strong>
          </p>
          {push.state === "off" && (
            <button onClick={push.enable} className={secondary}>
              {t("Activer les alertes")}
            </button>
          )}
          {push.state === "on" && (
            <button onClick={() => push.test().then((r) => setTest(r.sent ? t("Notification envoyée.") : t("Aucun appareil n'a reçu la notification.")), (e: Error) => setTest(e.message))} className={secondary}>
              {t("Envoyer un test")}
            </button>
          )}
          {test && <p className="text-sm text-stone-600">{test}</p>}
          <InstallPrompt always />
        </section>

        <button
          onClick={() => {
            driverLogout();
            router.replace("/livreur/connexion");
          }}
          className={`${secondary} text-red-700`}
        >
          <Icon name="logout" className="h-5 w-5" /> {t("Se déconnecter")}
        </button>
        <button
          onClick={async () => {
            if (!(await askConfirm(t("Vous serez déconnecté sur tous les téléphones où vous êtes connecté, celui-ci compris. Continuer ?"), t("Se déconnecter")))) return;
            try {
              await driverFetch("/sessions/logout-all", { method: "POST" });
              driverLogout();
              router.replace("/livreur/connexion");
            } catch (e) {
              setTest((e as Error).message);
            }
          }}
          className="w-full py-2 text-sm text-stone-600"
        >
          {t("Se déconnecter de tous les appareils")}
        </button>
        <button
          onClick={async () => {
            if (
              !(await askConfirm(
                t("Supprimer votre compte livreur ? Votre numéro, votre e-mail, votre PIN, vos positions et les photos de votre dossier Zed seront effacés. Vos courses passées restent dans la comptabilité de Zedeka, sans vos coordonnées. C'est définitif."),
                t("Supprimer"),
                { destructive: true },
              ))
            )
              return;
            try {
              await driverFetch("/me", { method: "DELETE" });
              driverLogout();
              router.replace("/livreur/connexion");
            } catch (e) {
              setTest((e as Error).message);
            }
          }}
          className="flex w-full items-center justify-center gap-2 py-2 text-sm text-red-700"
        >
          <Icon name="trash" className="h-4 w-4" /> {t("Supprimer mon compte")}
        </button>
      </div>
    </div>
  );
}

// Rayon de livraison : l'indépendant choisit jusqu'où il veut aller depuis sa position ; l'attribution automatique
// ne lui propose que les courses dont le retrait et l'adresse du client sont dans ce rayon. Celui d'un salarié est
// réglé par la répartition (affiché ici en lecture).
const RADIUS_CHOICES = [null, 2, 3, 5, 8, 10, 15] as const;

function DeliveryRadius({ me, onSaved }: { me: DriverProfile; onSaved: (km: number | null) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const label = (km: number | null) => (km == null ? t("Sans limite") : t("{km} km", { km }));
  const staff = me.employment === "STAFF";
  const save = async (km: number | null) => {
    if (km === me.deliveryRadiusKm) return;
    setBusy(true);
    setNote(null);
    try {
      await driverFetch("/me/radius", { method: "PUT", body: { km } });
      onSaved(km);
      setNote({ ok: true, text: t("Rayon enregistré.") });
    } catch (e) {
      setNote({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={`${card} space-y-3 p-4`}>
      <h2 className="flex items-center gap-2 font-semibold">
        <Icon name="pin" className="h-5 w-5" /> {t("Rayon de livraison")}
      </h2>
      {staff ? (
        <p className="text-sm text-stone-600">
          {me.deliveryRadiusKm == null
            ? t("Pas de rayon réglé : vous recevez les courses de toute la ville. Votre rayon est réglé par la répartition.")
            : t("Vous recevez les courses à {km} km au plus de votre position. Votre rayon est réglé par la répartition.", { km: me.deliveryRadiusKm })}
        </p>
      ) : (
        <>
          <p className="text-sm text-stone-600">{t("Choisissez jusqu'où vous voulez aller. On vous propose seulement les courses dont le retrait et le client sont dans ce rayon autour de vous. Gardez la localisation activée.")}</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("Rayon de livraison")}>
            {RADIUS_CHOICES.map((km) => {
              const on = (me.deliveryRadiusKm ?? null) === km;
              return (
                <button
                  key={km ?? "none"}
                  role="radio"
                  aria-checked={on}
                  disabled={busy}
                  onClick={() => save(km)}
                  className={`rounded-full border px-3 py-1.5 text-sm font-medium ${on ? "border-emerald-600 bg-emerald-600 text-white" : "border-stone-300 bg-white text-stone-700"}`}
                >
                  {label(km)}
                </button>
              );
            })}
          </div>
          {me.deliveryRadiusKm != null && !RADIUS_CHOICES.includes(me.deliveryRadiusKm as (typeof RADIUS_CHOICES)[number]) && (
            <p className="text-xs text-stone-500">{t("Rayon actuel : {km} km.", { km: me.deliveryRadiusKm })}</p>
          )}
        </>
      )}
      {note && <p className={`text-sm ${note.ok ? "text-emerald-700" : "text-red-700"}`}>{note.text}</p>}
    </section>
  );
}

// Changer son code PIN de connexion : l'ancien est demandé.
function ChangePin({ hasPin }: { hasPin: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <section className={`${card} space-y-3 p-4`}>
      <h2 className="font-semibold">{t("Code PIN")}</h2>
      {!open ? (
        <>
          {note && <p className={`text-sm ${note.ok ? "text-emerald-700" : "text-red-700"}`}>{note.text}</p>}
          <button onClick={() => (setOpen(true), setNote(null))} className={secondary}>
            {hasPin ? t("Changer mon code PIN") : t("Créer mon code PIN")}
          </button>
        </>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            if (f.get("pin") !== f.get("pin2")) return setNote({ ok: false, text: t("Les deux codes PIN ne sont pas identiques") });
            setBusy(true);
            try {
              await setDriverPin(f.get("pin"), f.get("currentPin") ?? undefined);
              setOpen(false);
              setNote({ ok: true, text: t("Code PIN enregistré.") });
            } catch (err) {
              setNote({ ok: false, text: (err as Error).message });
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-3"
        >
          {hasPin && <PinField name="currentPin" label={t("Code PIN actuel")} autoFocus />}
          <PinField name="pin" label={t("Nouveau code PIN")} hint={t("4 chiffres")} autoFocus={!hasPin} />
          <PinField name="pin2" label={t("Confirmez le code PIN")} />
          {note && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{note.text}</p>}
          <button disabled={busy} className={primary}>
            {busy ? t("Enregistrement…") : t("Enregistrer")}
          </button>
          <button type="button" onClick={() => (setOpen(false), setNote(null))} className="w-full text-center text-sm text-stone-600">
            {t("Annuler")}
          </button>
        </form>
      )}
    </section>
  );
}
