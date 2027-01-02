"use client";

import { useState } from "react";
import { adminFetch, ROLE_LABEL, useStaff, type TeamMember, type TeamRole } from "@/lib/admin";
import { DirectorEdits, button, buttonGhost, Card, ErrorNote, input, Loading, PageHeader } from "../ui";
import { Field, FormSheet, SheetActions, SheetSection } from "@/components/panel/ui";
import { Icon } from "@/components/panel/icons";
import { input as appInput, primary } from "@/app/app/ui";
import { useAction, useAdmin } from "../useAdmin";
import { ConfirmDelete } from "../ConfirmDelete";
import { currentLang, dateLocale, type T } from "@/lib/i18n";
import { useT } from "@/lib/i18n/client";

const ROLE_HINT: Record<TeamRole, string> = {
  DIRECTOR: "Tout l'admin : finances, rapport, réglages, restaurants et équipe. Seul à créer des comptes et attribuer les rôles.",
  DEPUTY: "Tout le travail courant : commandes, répartition, demandes, restaurants et boutiques, livreurs, candidatures. Voit finances, rapport, réglages et équipe sans les modifier. Ne crée pas de comptes et n'attribue pas de rôles.",
  MANAGER: "Commandes, répartition, attribution automatique, demandes des clients et partenaires, appels et WhatsApp. Annule et accorde des remises, sans changer les frais de livraison. Ni finances, ni réglages, ni candidatures.",
  DISPATCHER: "Commandes, répartition et disponibilité des livreurs. Ni montants, ni salaires, ni réglages.",
  HR: "Ressources humaines seulement : fiches des employés, contrats, postes, salaires, congés et absences, documents, et préparation de la paie. Ni commandes, ni finances, ni réglages.",
  SECRETARY: "Secrétariat : demandes des clients (appels, WhatsApp), suivi CRM, commandes en lecture, et l'équipe (qui fait quoi). Ni répartition, ni finances, ni réglages.",
  FIELD: "Terrain : prospects, visites et suivi CRM, et l'équipe (qui fait quoi). Ni commandes, ni finances, ni réglages.",
  VIDEO: "Vidéaste : l'équipe (qui fait quoi) pour l'instant. Les contenus viendront dans l'appli d'équipe.",
  ACCOUNTANT: "Comptabilité seulement : journal des recettes et dépenses, comptes, paiement des salaires validés par les RH, exports ; finances, rapport et leasing des motos. Ni commandes, ni fiches des employés, ni réglages.",
};

const lastLogin = (d: string | null, t: T) =>
  d
    ? t("Dernière connexion le {date}", {
        date: new Date(d).toLocaleString(dateLocale(currentLang()), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" }),
      })
    : t("Jamais connecté");

// Comptes de l'équipe Zedeka : chacun se connecte avec son adresse, et chaque course attribuée porte son nom.
export default function TeamPage() {
  const { data, error, reload } = useAdmin<TeamMember[]>("/team");
  const me = useStaff();
  const action = useAction();
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [removing, setRemoving] = useState<TeamMember | null>(null);
  const [adding, setAdding] = useState(false);
  const t = useT();

  const patch = (id: string, body: Partial<TeamMember> & { password?: string }) =>
    action.run(async () => {
      await adminFetch(`/team/${id}`, { method: "PATCH", body });
      await reload();
    });

  const create = (body: { name: string; email: string; password: string; role: TeamRole }) =>
    action.run(async () => {
      await adminFetch("/team", { method: "POST", body });
      await reload();
      setAdding(false);
    });

  return (
    <DirectorEdits>
      <PageHeader
        icon="user"
        title="Équipe"
        description="Un compte par personne de l'équipe Zedeka, avec son rôle. Le nom du membre apparaît sur chaque course qu'il attribue."
        actions={
          <button onClick={() => setAdding(true)} className={button}>
            <Icon name="plus" className="h-4 w-4" /> {t("Ajouter un membre")}
          </button>
        }
      />
      <ErrorNote message={action.error ?? error} />
      {removing && (
        <ConfirmDelete
          title={t("Supprimer {name} ?", { name: removing.name })}
          error={action.error}
          onClose={() => setRemoving(null)}
          onConfirm={() =>
            action.run(async () => {
              await adminFetch(`/team/${removing.id}`, { method: "DELETE" });
              await reload();
            })
          }
        >
          <p>{t("Son compte et ses réglages sont effacés et il ne pourra plus se connecter. Son nom reste sur les courses et les demandes qu'il a traitées. Cette action est définitive.")}</p>
        </ConfirmDelete>
      )}
      {!data ? (
        <Loading />
      ) : (
        <>
          <Card title="Membres">
            {data.length === 0 && <p className="text-sm text-stone-500">{t("Aucun compte pour l'instant : l'admin s'ouvre seulement avec le mot de passe du directeur.")}</p>}
            <ul className="divide-y divide-stone-100">
              {data.map((m) => (
                <li key={m.id} className={`space-y-2 py-3 ${m.active ? "" : "opacity-60"}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-medium">
                        {m.name}
                        <span className={`ml-2 rounded-full px-2 py-1 text-xs font-medium ${m.role === "DIRECTOR" ? "bg-emerald-50 text-emerald-800" : m.role === "DEPUTY" ? "bg-violet-50 text-violet-800" : m.role === "MANAGER" ? "bg-sky-50 text-sky-800" : m.role === "HR" ? "bg-rose-50 text-rose-800" : m.role === "ACCOUNTANT" ? "bg-amber-50 text-amber-800" : "bg-stone-100 text-stone-600"}`}>
                          {t(ROLE_LABEL[m.role])}
                        </span>
                        {!m.active && <span className="ml-1 text-xs text-stone-500">{t("désactivé")}</span>}
                      </p>
                      <p className="text-sm text-stone-500">
                        {m.email} · {lastLogin(m.lastLoginAt, t)}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <select
                        aria-label={t("Rôle de {name}", { name: m.name })}
                        value={m.role}
                        disabled={m.id === me?.id}
                        onChange={(e) => patch(m.id, { role: e.target.value as TeamRole })}
                        className={`${input} w-auto`}
                      >
                        {Object.entries(ROLE_LABEL).map(([v, label]) => (
                          <option key={v} value={v}>
                            {t(label)}
                          </option>
                        ))}
                      </select>
                      <button onClick={() => setResetFor(resetFor === m.id ? null : m.id)} className={buttonGhost}>
                        {t("Mot de passe")}
                      </button>
                      <button onClick={() => patch(m.id, { active: !m.active })} disabled={m.id === me?.id} className={buttonGhost}>
                        {m.active ? t("Désactiver") : t("Réactiver")}
                      </button>
                      {m.id !== me?.id && (
                        <button onClick={() => setRemoving(m)} className={`${buttonGhost} text-red-700`}>
                          {t("Supprimer")}
                        </button>
                      )}
                    </div>
                  </div>
                  {resetFor === m.id && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const password = String(new FormData(e.currentTarget).get("password") ?? "");
                        if (await patch(m.id, { password })) setResetFor(null);
                      }}
                      className="flex gap-2"
                    >
                      <input name="password" type="password" autoComplete="new-password" required minLength={10} placeholder={t("Nouveau mot de passe (10 caractères minimum)")} aria-label={t("Nouveau mot de passe de {name}", { name: m.name })} className={input} />
                      <button className={button}>{t("Enregistrer")}</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          </Card>

          {adding && <NewMemberSheet onClose={() => setAdding(false)} onCreate={create} />}
        </>
      )}
    </DirectorEdits>
  );
}

// Rôles les plus courants en premier ; les autres s'affichent avec « Voir les autres rôles ».
const FIRST_ROLES: TeamRole[] = ["DISPATCHER", "SECRETARY", "MANAGER"];

// Mot de passe proposé : 12 caractères lisibles (sans 0/O ni 1/l), tirés au hasard par le navigateur.
function newPassword() {
  const chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  // On rejette les octets au-delà du plus grand multiple de la taille de l'alphabet, pour que chaque caractère
  // ait exactement la même chance (un simple modulo favoriserait les premiers caractères).
  const limit = 256 - (256 % chars.length);
  let out = "";
  while (out.length < 12) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < limit && out.length < 12) out += chars[b % chars.length];
    }
  }
  return out;
}

// Nouveau membre (refonte du 02/01) : fenêtre qui monte du bas, champs avec leur titre, rôles en cartes à cocher avec
// ce que chacun peut faire. Mêmes champs qu'avant : nom, adresse, mot de passe (10 caractères minimum) et rôle.
function NewMemberSheet({ onClose, onCreate }: { onClose: () => void; onCreate: (body: { name: string; email: string; password: string; role: TeamRole }) => Promise<unknown> }) {
  const t = useT();
  const [role, setRole] = useState<TeamRole>("DISPATCHER");
  const [all, setAll] = useState(false);
  const [password, setPassword] = useState("");
  const [shown, setShown] = useState(false);
  const roles = Object.keys(ROLE_LABEL) as TeamRole[];
  const visible = all ? [...FIRST_ROLES, ...roles.filter((r) => !FIRST_ROLES.includes(r))] : FIRST_ROLES.includes(role) ? FIRST_ROLES : [...FIRST_ROLES, role];
  return (
    <FormSheet title="Nouveau membre" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void onCreate({ name: String(f.get("name") ?? "").trim(), email: String(f.get("email") ?? "").trim(), password, role });
        }}
        className="space-y-6"
      >
        <SheetSection title="1 · Identité">
          <Field label="Nom">
            <input name="name" required minLength={2} autoFocus className={appInput} />
          </Field>
          <Field label="Adresse e-mail">
            <input name="email" type="email" autoComplete="off" required placeholder="nom@zedeka.tg" className={appInput} />
          </Field>
          <Field label="Mot de passe" hint="10 caractères minimum. Donnez-le au membre : il pourra le changer avec « Mot de passe oublié ? ».">
            <span className="flex gap-2">
              <input
                name="password"
                type={shown ? "text" : "password"}
                autoComplete="new-password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={appInput}
              />
              <button
                type="button"
                onClick={() => {
                  setPassword(newPassword());
                  setShown(true);
                }}
                className="shrink-0 rounded-xl bg-emerald-50 px-3 text-sm font-semibold text-emerald-700"
              >
                {t("Générer")}
              </button>
            </span>
          </Field>
        </SheetSection>
        <SheetSection title="2 · Rôle">
          <div role="radiogroup" aria-label={t("Rôle")} className="space-y-2">
            {visible.map((r) => (
              <label
                key={r}
                className={`flex cursor-pointer items-start gap-3 rounded-2xl border-[1.5px] p-3 transition ${role === r ? "border-emerald-600 bg-emerald-50" : "border-stone-200 bg-surface"}`}
              >
                <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} className="mt-1 h-5 w-5 shrink-0 accent-emerald-600" />
                <span className="min-w-0">
                  <span className="block font-semibold">{t(ROLE_LABEL[r])}</span>
                  <span className="block text-[13px] leading-snug text-stone-600">{t(ROLE_HINT[r])}</span>
                </span>
              </label>
            ))}
          </div>
          {!all && (
            <button type="button" onClick={() => setAll(true)} className="hit w-full text-center text-sm font-semibold text-emerald-700">
              {t("Voir les {n} autres rôles", { n: roles.length - visible.length })}
            </button>
          )}
        </SheetSection>
        <p className="text-xs text-stone-500">{t("En ligne, l'adresse doit aussi être autorisée dans Cloudflare Access (voir le guide de déploiement).")}</p>
        <SheetActions>
          <button className={primary}>{t("Créer le compte")}</button>
        </SheetActions>
      </form>
    </FormSheet>
  );
}
