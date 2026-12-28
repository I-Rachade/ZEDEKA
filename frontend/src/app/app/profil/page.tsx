"use client";

import { askConfirm } from "@/components/AlertDialog";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Icon, type IconName } from "@/components/panel/icons";
import { customerFetch, getSession, logout, saveSession, useSession, type PlusState } from "@/lib/customer";
import { useHydrated } from "@/lib/device";
import { LanguageSwitch, useT } from "@/lib/i18n/client";
import { card, input, primary, TopBar } from "../ui";
import { CustomerPushRow } from "@/components/CustomerPush";
import Security from "./Security";
import { useCustomerWallet } from "@/lib/wallet";

const INFO: { href: string; label: string; icon: IconName }[] = [
  { href: "/app/aide", label: "Aide et contact", icon: "help" },
  { href: "/app/annulation", label: "Annulation et remboursement", icon: "clock" },
  { href: "/app/conditions", label: "Conditions générales", icon: "doc" },
  { href: "/app/confidentialite", label: "Confidentialité", icon: "shield" },
  { href: "/app/cookies", label: "Cookies", icon: "settings" },
  { href: "/app/mentions-legales", label: "Mentions légales", icon: "doc" },
  { href: "/suppression-donnees", label: "Supprimer mes données", icon: "trash" },
];

function Row({ href, label, icon, badge = 0 }: { href: string; label: string; icon: IconName; badge?: number }) {
  const t = useT();
  return (
    <li>
      <Link href={href} className="flex items-center gap-3 px-4 py-4">
        <Icon name={icon} className="h-5 w-5 text-stone-600" />
        <span className="flex-1">{t(label)}</span>
        {badge > 0 && (
          <span className="grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-[11px] font-bold text-white" aria-label={t("{n} message(s) non lu(s)", { n: badge })}>
            {badge}
          </span>
        )}
        <Icon name="chevron" className="h-4 w-4 text-stone-500" />
      </Link>
    </li>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  const t = useT();
  return (
    <section className="space-y-2">
      <h2 className="px-1 text-[12px] font-semibold uppercase tracking-wide text-stone-500">{t(title)}</h2>
      <ul className={`${card} divide-y divide-stone-100`}>{children}</ul>
    </section>
  );
}

// Points, amis invités et Zedeka+ d'un coup d'œil (écran validé le 25/12) ; un toucher ouvre la page Fidélité.
function Stats() {
  const t = useT();
  const [s, setS] = useState<{ points: number | null; invited: number | null; plus: PlusState | null }>({ points: null, invited: null, plus: null });
  useEffect(() => {
    customerFetch<{ points: { points: number }; plus: PlusState }>("/loyalty").then((l) => setS((x) => ({ ...x, points: l.points.points, plus: l.plus })), () => {});
    customerFetch<{ invited: number }>("/referral").then((r) => setS((x) => ({ ...x, invited: r.invited })), () => {});
  }, []);
  const tiles = [
    { value: s.points === null ? "–" : String(s.points), label: "points" },
    { value: s.invited === null ? "–" : String(s.invited), label: "amis invités" },
    { value: s.plus?.active ? t("Actif") : "—", label: "Zedeka+" },
  ];
  return (
    <Link href="/app/fidelite" className="grid grid-cols-3 gap-2" aria-label={t("Fidélité, parrainage et Zedeka+")}>
      {tiles.map((x) => (
        <span key={x.label} className={`${card} px-2 py-3 text-center`}>
          <span className="block text-[20px] font-bold tabular-nums">{x.value}</span>
          <span className="block text-[12px] text-stone-500">{t(x.label)}</span>
        </span>
      ))}
    </Link>
  );
}

const pretty = (phone: string) => phone.replace(/^\+228(\d{2})(\d{2})(\d{2})(\d{2})$/, "+228 $1 $2 $3 $4");

export default function ProfilePage() {
  const router = useRouter();
  const hydrated = useHydrated();
  const session = useSession();
  const wallet = useCustomerWallet();
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function rename(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    try {
      const p = await customerFetch<{ name: string }>("/me", { method: "PATCH", body: { name: String(new FormData(e.currentTarget).get("name") ?? "") } });
      const s = getSession();
      if (s) saveSession({ ...s, name: p.name });
      setEditing(false);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  // Téléphone perdu ou prêté : le serveur refuse ensuite tous les jetons de ce compte.
  async function logoutEverywhere() {
    if (!(await askConfirm(t("Vous serez déconnecté sur tous les téléphones où vous êtes connecté, celui-ci compris. Continuer ?"), t("Se déconnecter")))) return;
    try {
      await customerFetch("/sessions/logout-all", { method: "POST" });
      logout();
      router.replace("/app");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove() {
    if (!(await askConfirm(t("Supprimer votre compte ? Vos adresses sont effacées ; vos commandes passées restent dans la comptabilité de Zedeka, sans votre nom, votre numéro ni votre adresse. C'est définitif."), t("Supprimer"), { destructive: true }))) return;
    try {
      await customerFetch("/me", { method: "DELETE" });
      logout();
      router.replace("/app");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div>
      <TopBar title="Profil" />
      <div className="space-y-4 px-4 py-4">
        {!hydrated ? null : session ? (
          <section className={`${card} p-4`}>
            {editing ? (
              <form onSubmit={rename} className="space-y-3">
                <input name="name" defaultValue={session.name ?? ""} required minLength={2} aria-label={t("Votre nom")} className={input} autoFocus />
                <div className="flex gap-2">
                  <button className={primary}>{t("Enregistrer")}</button>
                  <button type="button" onClick={() => setEditing(false)} className="rounded-xl px-4 text-stone-600">
                    {t("Annuler")}
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex items-center gap-3">
                <span className="grid h-14 w-14 place-items-center rounded-full bg-emerald-100 text-xl font-bold text-emerald-700">
                  {(session.name ?? "?").slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-lg font-semibold">{session.name ?? t("Sans nom")}</p>
                  <p className="text-sm text-stone-600">{pretty(session.phone)}</p>
                </div>
                <button onClick={() => setEditing(true)} aria-label={t("Modifier mon nom")} className="grid h-10 w-10 place-items-center rounded-full hover:bg-stone-100">
                  <Icon name="edit" />
                </button>
              </div>
            )}
            {error && <p className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          </section>
        ) : (
          <section className={`${card} space-y-3 p-4`}>
            <p className="font-semibold">{t("Retrouvez vos commandes et vos adresses")}</p>
            <p className="text-sm text-stone-600">{t("Connectez-vous avec votre numéro ou votre e-mail et votre code PIN.")}</p>
            <Link href="/app/connexion?suite=/app/profil" className={primary}>
              {t("Se connecter")}
            </Link>
          </section>
        )}

        {session && <Stats />}

        {/* Rangé en 3 groupes (écran validé le 25/12) : Mon compte, Réglages, Aide. « Mes commandes » et « Messages »
            sont déjà dans l'onglet Commandes du menu du bas ; fidélité et parrainage tiennent sur une ligne. */}
        {session && (
          <Group title="Mon compte">
            <Row href="/app/adresses" label="Mes adresses" icon="pin" />
            <Row href="/app/fidelite" label="Fidélité, parrainage et Zedeka+" icon="tag" />
            {wallet?.enabled && <Row href="/app/solde" label="Mon solde Zedeka" icon="wallet" />}
            <Row href="/app/repas-planifies" label="Repas planifiés et formule cantine" icon="clock" />
            <Row href="/app/ecole" label="Transport scolaire" icon="rider" />
          </Group>
        )}

        <Group title="Réglages">
          <li className="flex items-center gap-3 px-4 py-3">
            <Icon name="globe" className="h-5 w-5 text-stone-600" />
            <span className="flex-1">{t("Langue")}</span>
            <LanguageSwitch />
          </li>
          {session && <CustomerPushRow />}
          <Row href="/app/profil/economie" label="Économie de données" icon="settings" />
        </Group>
        {session && <Security />}

        <Group title="Aide">
          {INFO.map((i) => (
            <Row key={i.href} {...i} />
          ))}
        </Group>

        {session && (
          <div className="space-y-2 pt-2">
            <button
              onClick={() => {
                logout();
                router.replace("/app");
              }}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-surface py-3 font-medium ring-1 ring-stone-200"
            >
              <Icon name="logout" className="h-5 w-5" /> {t("Se déconnecter")}
            </button>
            <button onClick={logoutEverywhere} className="flex w-full items-center justify-center gap-2 py-3 text-sm text-stone-600">
              {t("Se déconnecter de tous les appareils")}
            </button>
            <button onClick={remove} className="flex w-full items-center justify-center gap-2 py-3 text-sm text-red-700">
              <Icon name="trash" className="h-4 w-4" /> {t("Supprimer mon compte")}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
