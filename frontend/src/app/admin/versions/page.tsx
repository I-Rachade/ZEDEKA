"use client";

import { adminFetch, whatsappLink } from "@/lib/admin";
import { APP_NAME, LATEST_APK, type ApkApp, type UpdateLevel } from "@/lib/appVersion";
import { useI18n, useT } from "@/lib/i18n/client";
import { Card, DirectorEdits, Empty, ErrorNote, input, Loading, PageHeader } from "../ui";
import { useAction, useAdmin } from "../useAdmin";

// Versions des applis Android (écrans validés le 28 décembre 2026) : qui a encore une ancienne version, et quel
// message de mise à jour chaque appli montre. Chaque appli dit sa version à l'ouverture, quand la personne est
// connectée (src/appVersion.ts de l'API). La dernière version est celle de lib/appVersion.ts (LATEST_APK).

type AppCode = "CLIENT" | "DRIVER" | "RESTAURANT" | "MERCHANT" | "ADMIN";
type Install = { app: AppCode; personId: string; name: string; phone: string | null; version: string; build: number; platform: string; lastSeenAt: string };
type Report = { levels: Record<AppCode, UpdateLevel>; days: number; installs: Install[] };

const ROWS: { code: AppCode; apk: ApkApp; label: string; people: string }[] = [
  { code: "DRIVER", apk: "livreur", label: "Livreur", people: "Livreurs pas à jour" },
  { code: "RESTAURANT", apk: "restaurant", label: "Restaurant", people: "Restaurants pas à jour" },
  { code: "MERCHANT", apk: "marchand", label: "Marchand", people: "Marchands pas à jour" },
  { code: "CLIENT", apk: "client", label: "Client", people: "Clients pas à jour" },
  { code: "ADMIN", apk: "admin", label: "Admin", people: "Équipe pas à jour" },
];
const LEVEL_LABEL: Record<UpdateLevel, string> = { IMPORTANT: "Important", DISCRET: "Discret", AUCUN: "Aucun" };

const upToDate = (i: Install) => i.build >= LATEST_APK.build;

export default function VersionsPage() {
  const t = useT();
  const { locale } = useI18n();
  const { data, error, reload } = useAdmin<Report>("/settings/app-versions");
  const action = useAction();

  const setLevel = (app: AppCode, level: UpdateLevel) =>
    action.run(async () => {
      await adminFetch("/settings/app-versions", { method: "PUT", body: { app, level } });
      await reload();
    });

  const when = (iso: string) => new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lome" });

  return (
    <div className="space-y-4">
      <PageHeader icon="phone" title="Versions des applis" description={t("Dernière version : {v} du {d}. Elle suit chaque nouvel APK, rien à saisir.", { v: LATEST_APK.version, d: LATEST_APK.date })} />
      <ErrorNote message={error ?? action.error} />
      {!data ? (
        <Loading />
      ) : (
        <>
          <DirectorEdits>
            <Card title="Par appli" icon="phone">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-stone-500">
                      <th className="py-2 pr-3 font-semibold">{t("Appli")}</th>
                      <th className="py-2 pr-3 font-semibold">{t("À jour")}</th>
                      <th className="py-2 pr-3 font-semibold">{t("Anciennes")}</th>
                      <th className="py-2 font-semibold">{t("Message")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ROWS.map((r) => {
                      const rows = data.installs.filter((i) => i.app === r.code);
                      const ok = rows.filter(upToDate).length;
                      return (
                        <tr key={r.code} className="border-t border-stone-100">
                          <td className="py-2.5 pr-3">{t(r.label)}</td>
                          <td className="py-2.5 pr-3 font-bold text-emerald-700 tabular-nums">{ok}</td>
                          <td className={`py-2.5 pr-3 font-bold tabular-nums ${rows.length - ok ? "text-red-700" : "text-stone-400"}`}>{rows.length - ok}</td>
                          <td className="py-2.5">
                            <select aria-label={t("Message de {app}", { app: t(r.label) })} value={data.levels[r.code]} onChange={(e) => setLevel(r.code, e.target.value as UpdateLevel)} className={`${input} w-auto py-1`}>
                              {(Object.keys(LEVEL_LABEL) as UpdateLevel[]).map((l) => (
                                <option key={l} value={l}>
                                  {t(LEVEL_LABEL[l])}
                                </option>
                              ))}
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-xs text-stone-500">
                {t("Important : fenêtre à chaque ouverture de l'appli. Discret : petit bandeau, qui revient 3 jours après avoir été fermé. Aucun : pas de message.")}
              </p>
              <p className="mt-1 text-xs text-stone-500">{t("Comptés par téléphone, appli ouverte et connectée ces {n} derniers jours.", { n: data.days })}</p>
            </Card>
          </DirectorEdits>

          {ROWS.map((r) => {
            const late = data.installs.filter((i) => i.app === r.code && !upToDate(i));
            if (!late.length) return null;
            return (
              <Card key={r.code} title={r.people} icon="user" collapsible={r.code === "CLIENT" ? "versions-clients" : undefined}>
                <ul className="divide-y divide-stone-100">
                  {late.slice(0, 200).map((i) => (
                    <li key={`${i.personId}-${i.lastSeenAt}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
                      <span className="min-w-0 flex-1">
                        <span className="font-semibold">{i.name}</span>
                        <span className="text-stone-500">
                          {" · "}
                          {i.version}
                          {" · "}
                          {t("ouverte le {d}", { d: when(i.lastSeenAt) })}
                        </span>
                      </span>
                      {i.phone && (
                        <a
                          href={whatsappLink(i.phone, t("Bonjour {name}, une nouvelle version de l'appli {app} ({v}) est prête. Ouvrez l'appli et touchez « Mettre à jour maintenant ». Merci !", { name: i.name, app: APP_NAME[r.apk], v: LATEST_APK.version }))}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-full bg-brand px-3 py-1.5 text-xs font-bold text-white"
                        >
                          {t("Prévenir sur WhatsApp")}
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            );
          })}
          {data.installs.length === 0 && (
            <Card title="Pas encore de relevé" icon="clock">
              <Empty>Les applis se signalent à leur prochaine ouverture, une fois la personne connectée.</Empty>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
