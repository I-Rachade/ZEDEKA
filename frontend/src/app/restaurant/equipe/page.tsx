"use client";

import { askConfirm } from "@/components/AlertDialog";
import { useState } from "react";
import { button, buttonGhost, Card, Empty, ErrorNote, Field, FormSheet, input, Loading, PageHeader, SheetActions } from "@/components/panel/ui";
import { input as appInput, primary } from "@/app/app/ui";
import { Icon } from "@/components/panel/icons";
import { formatTime } from "@/lib/admin";
import { restaurantFetch, ROLE_LABEL, type TeamMember } from "@/lib/restaurant";
import { useT } from "@/lib/i18n/client";
import { useRestaurant, useRestaurantAction } from "../useRestaurant";
import { useRestaurantRole } from "../RestaurantRole";

const ROLE_HELP: Record<TeamMember["role"], string> = {
  CASHIER: "Voit les commandes qui arrivent et en cours, les accepte, encaisse au comptoir et prévient le livreur. Pas de carte, de réglages, de relevés ni d'équipe.",
  MANAGER: "Gère le restaurant comme le gérant (commandes, carte, tables, horaires, relevés) et les caissières. Ne change pas le numéro, l'adresse ni le logo du restaurant.",
  WAITER: "Reçoit les appels et les demandes de ses tables et zones (attribuées dans Tables et QR codes). Voit les commandes de ses tables et les marque « Servie ». Ni caisse, ni carte, ni réglages.",
};

// Équipe du restaurant : le gérant ajoute caissières et manageuses, la manageuse ajoute des caissières.
export default function RestaurantTeamPage() {
  const { data, error, reload } = useRestaurant<TeamMember[]>("/team");
  const action = useRestaurantAction();
  const role = useRestaurantRole();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const t = useT();

  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;

  const owner = role === "OWNER";
  const canManage = (m: TeamMember) => owner || m.role === "CASHIER" || m.role === "WAITER";
  const roles: TeamMember["role"][] = owner ? ["CASHIER", "WAITER", "MANAGER"] : ["CASHIER", "WAITER"];

  const save = (id: string | null, body: Record<string, unknown>) =>
    action.run(async () => {
      await restaurantFetch(id ? `/team/${id}` : "/team", { method: id ? "PATCH" : "POST", body });
      setAdding(false);
      setEditing(null);
      await reload();
    });
  const remove = async (m: TeamMember) => {
    if (!(await askConfirm(t("Supprimer le compte de {name} ?", { name: m.name }), t("Supprimer"), { destructive: true }))) return;
    action.run(async () => {
      await restaurantFetch(`/team/${m.id}`, { method: "DELETE" });
      await reload();
    });
  };

  // Formulaire d'un membre : nouveau (dans la fenêtre du bas, refonte du 02/01) ou modification (dans sa carte).
  // Titre au-dessus de chaque champ, et ce que peut faire le rôle choisi juste sous la liste des rôles.
  const form = (m: TeamMember | null) => <MemberForm key={m?.id ?? "new"} member={m} roles={roles} onSave={save} onCancel={() => (m ? setEditing(null) : setAdding(false))} />;

  return (
    <div className="space-y-4">
      <PageHeader
        icon="team"
        title="Équipe"
        count={data.length}
        description="Chaque membre se connecte à l'espace restaurant avec son e-mail et son mot de passe. Vous gardez seul l'accès complet du gérant."
        actions={
          !adding && (
            <button onClick={() => setAdding(true)} className={button}>
              <Icon name="plus" className="h-4 w-4" /> {t("Ajouter un membre")}
            </button>
          )
        }
      />
      <ErrorNote message={action.error} />

      {adding && (
        <FormSheet title="Nouveau membre" onClose={() => setAdding(false)}>
          {form(null)}
        </FormSheet>
      )}

      {data.length === 0 ? (
        <Empty>{t("Aucun membre pour l'instant. Ajoutez vos caissières, vos serveurs et votre manageuse.")}</Empty>
      ) : (
        <div className="space-y-2">
          {data.map((m) => (
            <Card key={m.id}>
              {editing === m.id ? (
                form(m)
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {m.name}{" "}
                      <span className="ml-1 rounded-full bg-stone-100 px-2 py-1 text-xs text-stone-700">{t(ROLE_LABEL[m.role])}</span>
                      {!m.active && <span className="ml-1 rounded-full bg-amber-100 px-2 py-1 text-xs text-amber-900">{t("Désactivé")}</span>}
                    </p>
                    <p className="truncate text-sm text-stone-600">{m.email}</p>
                    {m.role === "WAITER" && (
                      <p className="text-sm text-emerald-800">
                        {m.zones?.length || m.tables?.length
                          ? [
                              ...(m.zones ?? []).map((z) => t("Zone {name}", { name: z.name })),
                              ...(m.tables?.length ? [t("table(s) {list}", { list: m.tables.map((x) => x.number).join(", ") })] : []),
                            ].join(" · ")
                          : t("Aucune table attribuée : attribuez-lui une zone ou des tables dans Tables et QR codes.")}
                      </p>
                    )}
                    <p className="text-xs text-stone-500">{m.lastLoginAt ? t("Dernière connexion : {date}", { date: formatTime(m.lastLoginAt) }) : t("Jamais connecté")}</p>
                  </div>
                  {canManage(m) && (
                    <div className="flex flex-wrap gap-2">
                      <button onClick={() => setEditing(m.id)} className={buttonGhost}>
                        <Icon name="edit" className="h-4 w-4" /> {t("Modifier")}
                      </button>
                      <button onClick={() => save(m.id, { active: !m.active })} className={buttonGhost}>
                        {m.active ? t("Désactiver") : t("Réactiver")}
                      </button>
                      <button onClick={() => remove(m)} className={buttonGhost} aria-label={t("Supprimer")}>
                        <Icon name="trash" className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function MemberForm({
  member: m,
  roles,
  onSave,
  onCancel,
}: {
  member: TeamMember | null;
  roles: TeamMember["role"][];
  onSave: (id: string | null, body: Record<string, unknown>) => unknown;
  onCancel: () => void;
}) {
  const t = useT();
  const [role, setRole] = useState<TeamMember["role"]>(m?.role ?? "CASHIER");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const password = String(f.get("password") ?? "");
        onSave(m?.id ?? null, {
          name: String(f.get("name")).trim(),
          email: String(f.get("email")).trim(),
          role: String(f.get("role")),
          ...(password || !m ? { password } : {}),
        });
      }}
      className={m ? "grid gap-3 sm:grid-cols-2" : "space-y-4"}
    >
      <Field label="Nom">
        <input name="name" required minLength={2} defaultValue={m?.name} autoFocus={!m} className={m ? input : appInput} />
      </Field>
      <Field label="E-mail de connexion">
        <input name="email" type="email" required defaultValue={m?.email} className={m ? input : appInput} />
      </Field>
      <Field label={m ? "Nouveau mot de passe (facultatif)" : "Mot de passe"} hint="8 caractères minimum, avec au moins une lettre et un chiffre.">
        <input name="password" type="password" required={!m} minLength={8} autoComplete="new-password" className={m ? input : appInput} />
      </Field>
      <Field label="Rôle" hint={ROLE_HELP[role]}>
        <select name="role" value={role} onChange={(e) => setRole(e.target.value as TeamMember["role"])} className={m ? input : appInput}>
          {roles.map((r) => (
            <option key={r} value={r}>
              {t(ROLE_LABEL[r])}
            </option>
          ))}
        </select>
      </Field>
      {m ? (
        <div className="flex gap-2 sm:col-span-2">
          <button className={button}>{t("Enregistrer")}</button>
          <button type="button" onClick={onCancel} className={buttonGhost}>
            {t("Annuler")}
          </button>
        </div>
      ) : (
        <SheetActions>
          <button className={primary}>{t("Ajouter")}</button>
        </SheetActions>
      )}
    </form>
  );
}
