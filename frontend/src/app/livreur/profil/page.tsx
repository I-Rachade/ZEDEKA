"use client";

import { askConfirm } from "@/components/AlertDialog";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { InstallPrompt } from "@/components/AppRuntime";
import PinField from "@/components/PinField";
import { Icon, type IconName } from "@/components/panel/icons";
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
  const driver = useDriver().current;
  const zedActive = driver?.zed?.status === "ACTIVE";
  const noPhoto = !!driver?.missingDocuments?.includes("SELFIE");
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
              <div className="min-w-0">
                <p className="truncate text-lg font-semibold">{me.name}</p>
                {/* Une ligne de résumé et ce qui manque, dit en haut (écran validé le 25/12). */}
                <p className="text-[13px] text-stone-500">
                  {[t(VEHICLE[me.vehicle]), me.zone?.name.split(" – ")[0] ?? t("Toutes zones"), t("{n} livraison(s)", { n: me.delivered })].join(" · ")}
                </p>
                <p className="text-[13px] text-stone-500">
                  {me.phone} · <span className="font-medium text-emerald-700">{me.employment === "STAFF" ? t("Salarié Zedeka") : t("Livreur indépendant")}</span>
                </p>
                {noPhoto && <span className="mt-1 inline-block rounded-full bg-red-50 px-2 py-0.5 text-[12px] font-semibold text-red-700">{t("Photo manquante")}</span>}
              </div>
            </div>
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

        {/* Pages secondaires regroupées dans « Plus » (écran validé le 25/12). */}
        <section>
          <h2 className="px-1 pb-2 text-[12px] font-semibold uppercase tracking-wide text-stone-500">{t("Plus")}</h2>
          <ul className={`${card} divide-y divide-stone-100`}>
            {(
              [
                zedActive ? ["/livreur/ecole", "user", t("Transport scolaire")] : null,
                ["/livreur/moto", "rider", me?.employment === "STAFF" ? t("Ma moto du jour") : t("Ma moto (leasing)")],
                ["/livreur/defis", "chart", t("Mes défis")],
                ["/livreur/assurance", "shield", t("Assurance et crédit")],
                ["/recharge", "fire", t("Recharge et échange de batterie")],
                ["/livreur/favoris", "heart", t("Livreur favori")],
              ].filter(Boolean) as [string, IconName, string][]
            ).map(([href, icon, label]) => (
              <li key={href}>
                <Link href={href} className="flex min-h-14 items-center gap-3 px-4 py-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
                    <Icon name={icon} className="h-5 w-5" />
                  </span>
                  <span className="flex-1 font-medium">{label}</span>
                  <Icon name="chevron" className="h-4 w-4 text-stone-400" />
                </Link>
              </li>
            ))}
          </ul>
        </section>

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
const RADIUS_CHOICES = [2, 3, 5, 8, 10, 15, null] as const;

function DeliveryRadius({ me, onSaved }: { me: DriverProfile; onSaved: (km: number | null) => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const label = (km: number | null) => (km == null ? t("Sans limite") : t("{km} km", { km }));
  const at = RADIUS_CHOICES.indexOf((me.deliveryRadiusKm ?? null) as (typeof RADIUS_CHOICES)[number]);
  const [pos, setPos] = useState(at >= 0 ? at : RADIUS_CHOICES.length - 1);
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
        <Icon name="pin" className="h-5 w-5" /> {t("Jusqu'où j'accepte d'aller")}
      </h2>
      {staff ? (
        <p className="text-sm text-stone-600">
          {me.deliveryRadiusKm == null
            ? t("Pas de rayon réglé : vous recevez les courses de toute la ville. Votre rayon est réglé par la répartition.")
            : t("Vous recevez les courses à {km} km au plus de votre position. Votre rayon est réglé par la répartition.", { km: me.deliveryRadiusKm })}
        </p>
      ) : (
        <>
          {/* Curseur au lieu de 7 boutons : de 2 km à « Sans limite » (écran validé le 25/12). */}
          <div className="flex items-baseline justify-between">
            <p className="text-[20px] font-bold">{label(RADIUS_CHOICES[pos])}</p>
            <p className="text-[12px] text-stone-500">{t("Sans limite")}</p>
          </div>
          <input
            type="range"
            min={0}
            max={RADIUS_CHOICES.length - 1}
            step={1}
            value={pos}
            disabled={busy}
            aria-label={t("Rayon de livraison")}
            aria-valuetext={label(RADIUS_CHOICES[pos])}
            onChange={(e) => setPos(Number(e.target.value))}
            onPointerUp={() => save(RADIUS_CHOICES[pos])}
            onKeyUp={() => save(RADIUS_CHOICES[pos])}
            className="w-full accent-emerald-600"
          />
          <p className="text-[13px] text-stone-500">{t("Vous recevez seulement les courses dont le retrait et le client sont dans ce rayon. Gardez la localisation activée.")}</p>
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
