"use client";

import { isImageIcon, ServiceIcon } from "@/components/ServiceIcon";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { DialogBox } from "@/components/DialogBox";
import { Icon } from "@/components/panel/icons";
import { apiGet, apiPost, API_URL, type BellSize, type TableCall, type TableCallKind, type ZoneServiceInfo } from "@/lib/api";
import { useT } from "@/lib/i18n/client";

// Sonnerie de table : depuis le QR code, le client appelle le serveur, demande l'addition, un service de la zone
// (ex. Glaçons) ou écrit une demande. Le serveur de la table (ou de sa zone) sonne ; dès qu'il répond « J'arrive », le
// client le voit ici. Restaurant fermé ou zone hors service : pas d'appel.
// Deux affichages partagent le même appel : le bouton flottant (taille réglée par zone) et, dans une zone « Service »,
// le bloc en haut de la page avec le serveur et les services.

type State = { enabled: boolean; open?: boolean; reason?: string | null; call: TableCall | null };
type Step = { kind: "menu" } | { kind: "bill" } | { kind: "other" } | { kind: "service"; service: ZoneServiceInfo };
type Extra = { payment?: "CASH" | "MOBILE_MONEY"; note?: string; serviceId?: string };

// hasWaiter : la table a un serveur attitré (son nom n'est plus montré au client, 2 janv. 2027).
export type TableBellProps = { token: string; number: number; zone?: string; waiter?: string | null; hasWaiter?: boolean; services?: ZoneServiceInfo[]; size?: BellSize };

type Bell = TableBellProps & {
  state: State | null;
  call: TableCall | null;
  coming: boolean;
  what: string;
  closed: boolean;
  openSheet: (step?: Step) => void;
  heroVisible: boolean;
  setHeroVisible: (v: boolean) => void;
};

const BellContext = createContext<Bell | null>(null);

export function TableBellProvider({ children, ...props }: TableBellProps & { children: React.ReactNode }) {
  const t = useT();
  const { token, number, zone, waiter, services = [] } = props;
  const base = `/api/tables/${encodeURIComponent(token)}/call`;
  const [state, setState] = useState<State | null>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>({ kind: "menu" });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  // Bloc « Service » à l'écran : le bouton flottant se cache (il ferait doublon et couvrirait les services).
  const [heroVisible, setHeroVisible] = useState(false);

  const load = useCallback(() => apiGet<State>(base).then((s) => s && setState(s), () => {}), [base]);
  const call = state?.call ?? null;

  // Suivi : toutes les 5 s tant qu'un appel est en cours, sinon une fois à l'ouverture (et chaque minute, pour voir
  // la zone rouvrir ou fermer).
  useEffect(() => {
    load();
    const slow = setInterval(load, 60_000);
    return () => clearInterval(slow);
  }, [load]);
  useEffect(() => {
    if (!call) return;
    const poll = setInterval(load, 5000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [call, load]);

  const closed = state?.open === false;
  const coming = call?.status === "ACK";
  const what = call
    ? call.kind === "BILL"
      ? t("Addition demandée")
      : call.kind === "OTHER"
        ? t("Demande envoyée")
        : call.kind === "SERVICE"
          ? t("{service} demandé", { service: call.serviceName ?? t("Service") })
          : t("Serveur appelé")
    : "";

  const send = async (kind: TableCallKind, extra: Extra = {}) => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiPost<{ call: TableCall }>(base, { kind, ...extra });
      setState((s) => ({ enabled: true, open: s?.open, reason: s?.reason, call: res.call }));
      setStep({ kind: "menu" });
      setNote("");
      setOpen(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("L'envoi n'a pas abouti."));
      load();
    } finally {
      setBusy(false);
    }
  };
  const cancel = async () => {
    setBusy(true);
    await fetch(`${API_URL}${base}`, { method: "DELETE" }).catch(() => {});
    setState((s) => ({ enabled: true, open: s?.open, reason: s?.reason, call: null }));
    setBusy(false);
    setOpen(false);
  };
  const close = () => {
    setOpen(false);
    setStep({ kind: "menu" });
    setNote("");
    setError(null);
  };
  const openSheet = (next: Step = { kind: "menu" }) => {
    setStep(next);
    setError(null);
    setOpen(true);
  };

  const waitLeft = call ? Math.max(0, Math.ceil((Date.parse(call.canRingAgainAt) - now) / 1000)) : 0;
  const value: Bell = { ...props, state, call, coming, what, closed, openSheet, heroVisible, setHeroVisible };

  return (
    <BellContext.Provider value={value}>
      {children}
      {state?.enabled && open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={close}>
          <DialogBox onClose={close} aria-label={t("Sonner le serveur")} onClick={(e) => e.stopPropagation()} className="anim-slide-up w-full max-w-md rounded-t-[14px] bg-surface p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-2xl">
            <div className="mb-4 flex items-center gap-3">
              <span className="grid h-11 min-w-11 place-items-center rounded-xl bg-emerald-600 px-2 text-lg font-bold text-white">{number}</span>
              <div className="flex-1">
                <p className="text-lg font-bold text-ink">
                  {call ? what : step.kind === "service" ? step.service.name : waiter ? t("Besoin de {name} ?", { name: waiter }) : t("Besoin du serveur ?")}
                </p>
                <p className="text-sm text-stone-500">{zone ? t("Table {number} · {zone}", { number, zone }) : t("Table {number} · sur place", { number })}</p>
              </div>
              <button onClick={close} aria-label={t("Fermer")} className="grid h-9 w-9 place-items-center rounded-full bg-stone-100 text-stone-600">
                <Icon name="close" className="h-5 w-5" />
              </button>
            </div>

            {call ? (
              <div className="space-y-3">
                <p role="status" className={`rounded-xl p-4 text-[15px] ${coming ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>
                  {coming ? (
                    <strong>
                      {call.etaAt && new Date(call.etaAt).getTime() > Date.now()
                        ? t("{name} a vu votre appel et arrive dans {n} min.", {
                            name: call.ackBy || t("Votre serveur"),
                            n: Math.max(1, Math.ceil((new Date(call.etaAt).getTime() - Date.now()) / 60_000)),
                          })
                        : call.ackBy
                          ? t("{name} a vu votre appel et arrive.", { name: call.ackBy })
                          : t("Votre serveur a vu votre appel et arrive.")}
                    </strong>
                  ) : (
                    <>
                      <RelayNote call={call} waiter={waiter} />
                    </>
                  )}
                </p>
                {/* Un service se redemande depuis sa tuile ; les autres appels resonnent d'ici. */}
                {!coming && call.kind !== "SERVICE" && (
                  <button
                    disabled={busy || waitLeft > 0 || closed}
                    onClick={() => send(call.kind, { payment: call.payment ?? undefined, note: call.note ?? undefined })}
                    className="w-full rounded-2xl bg-sun px-4 py-3.5 font-semibold text-ink-deep disabled:opacity-50"
                  >
                    {waitLeft > 0 ? t("Sonner à nouveau dans {s} s", { s: waitLeft }) : t("Sonner à nouveau")}
                  </button>
                )}
                <button disabled={busy} onClick={cancel} className="w-full rounded-2xl border border-stone-300 px-4 py-3 font-medium text-stone-700">
                  {coming ? t("C'est réglé, merci") : t("Annuler l'appel")}
                </button>
              </div>
            ) : closed ? (
              <p role="status" className="rounded-xl bg-stone-100 p-4 text-[15px] text-stone-700">
                <strong>{t("Appel indisponible.")}</strong> {state?.reason}
              </p>
            ) : step.kind === "menu" ? (
              <div className="grid gap-2">
                <Choice icon="bell" title={waiter ? t("Appeler {name}", { name: waiter }) : t("Appeler le serveur")} hint={t("Commander, une question, un souci")} onClick={() => send("WAITER")} disabled={busy} />
                {services.map((s) => (
                  <Choice key={s.id} emoji={s.icon} icon="bell" title={s.name} hint={s.hint ?? undefined} onClick={() => setStep({ kind: "service", service: s })} disabled={busy} />
                ))}
                <Choice icon="receipt" title={t("Demander l'addition")} hint={t("Le serveur vous apporte la note")} onClick={() => setStep({ kind: "bill" })} disabled={busy} />
                <Choice icon="edit" title={t("Autre demande")} hint={t("De l'eau, des couverts, du piment…")} onClick={() => setStep({ kind: "other" })} disabled={busy} />
              </div>
            ) : step.kind === "bill" ? (
              <div className="grid gap-2">
                <p className="text-sm text-stone-600">{t("Comment allez-vous payer ?")}</p>
                <Choice icon="wallet" title={t("Espèces")} onClick={() => send("BILL", { payment: "CASH" })} disabled={busy} />
                <Choice icon="phone" title={t("Mobile money")} onClick={() => send("BILL", { payment: "MOBILE_MONEY" })} disabled={busy} />
                <button onClick={() => setStep({ kind: "menu" })} className="mt-1 text-sm font-medium text-stone-500">{t("Retour")}</button>
              </div>
            ) : (
              <form
                className="grid gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (step.kind === "service") send("SERVICE", { serviceId: step.service.id, note: note.trim() || undefined });
                  else send("OTHER", { note });
                }}
              >
                <label htmlFor="table-note" className="text-sm text-stone-600">
                  {step.kind === "service" ? (waiter ? t("Un mot pour {name} ? (facultatif)", { name: waiter }) : t("Un mot pour le serveur ? (facultatif)")) : t("Votre demande")}
                </label>
                <textarea
                  id="table-note"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={120}
                  rows={2}
                  placeholder={step.kind === "service" ? t("ex. pour 4 personnes") : t("ex. une bouteille d'eau, des serviettes")}
                  className="rounded-xl border border-stone-300 p-3 text-[16px]"
                />
                <button disabled={busy || (step.kind === "other" && !note.trim())} className="rounded-2xl bg-sun px-4 py-3.5 font-semibold text-ink-deep disabled:opacity-50">
                  {waiter ? t("Envoyer à {name}", { name: waiter }) : t("Sonner")}
                </button>
                <button type="button" onClick={() => setStep({ kind: "menu" })} className="text-sm font-medium text-stone-500">{t("Retour")}</button>
              </form>
            )}
            {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          </DialogBox>
        </div>
      )}
    </BellContext.Provider>
  );
}

const useBell = () => useContext(BellContext);

// Où en est l'appel sans réponse : le serveur est prévenu ; au bout de 2 min (relance), un collègue ; puis le
// responsable. Le client n'attend jamais sans nouvelles.
function RelayNote({ call, waiter }: { call: TableCall; waiter?: string | null }) {
  const t = useT();
  const mine = !!useBell()?.hasWaiter;
  if (call.escalated)
    return (
      <>
        <strong>{t("Le responsable est prévenu.")}</strong> {t("Quelqu'un arrive dans un instant.")}
      </>
    );
  if (call.reminded)
    return (
      <>
        <strong>{waiter ? t("{name} est occupé.", { name: waiter }) : mine ? t("Votre serveur est occupé.") : t("Toute l'équipe est prévenue.")}</strong> {waiter || mine ? t("Nous prévenons un autre serveur.") : null}{" "}
        {t("Quelqu'un arrive dans un instant.")}
      </>
    );
  return (
    <>
      <strong>{waiter ? t("{name} est prévenu.", { name: waiter }) : mine ? t("Votre serveur est prévenu.") : t("Le restaurant est prévenu.")}</strong> {t("Un serveur va répondre dans un instant.")}
    </>
  );
}

// Bouton flottant : petit (pastille), moyen (barre en bas, toute la largeur) ou grand (très visible), réglé par zone.
export default function TableBellButton({ lifted }: { lifted: boolean }) {
  const t = useT();
  const bell = useBell();
  if (!bell?.state?.enabled || bell.heroVisible) return null;
  const { call, coming, what, waiter, closed, size = "SMALL" } = bell;
  const label = coming
    ? call?.ackBy
      ? t("{name} arrive", { name: call.ackBy })
      : t("Votre serveur arrive")
    : call
      ? t("En attente…")
      : closed
        ? t("Appel indisponible")
        : waiter
          ? size === "MEDIUM"
            ? t("Appeler {name} · votre serveur", { name: waiter })
            : t("Appeler {name}", { name: waiter })
          : size === "SMALL"
            ? t("Sonner")
            : bell.hasWaiter
              ? t("Appeler votre serveur")
              : t("Appeler le serveur");
  const bottom = lifted ? "bottom-24" : "bottom-[calc(1rem+env(safe-area-inset-bottom))]";
  const shape =
    size === "LARGE"
      ? `inset-x-4 justify-center rounded-[22px] px-5 py-5 text-xl lg:inset-x-auto lg:right-6 lg:w-96`
      : size === "MEDIUM"
        ? `inset-x-4 justify-center rounded-2xl px-4 py-4 text-[17px] lg:inset-x-auto lg:right-6 lg:w-80`
        : "right-4 rounded-full px-4 py-3";
  const color = coming ? "bg-emerald-600 text-white" : closed ? "bg-stone-300 text-stone-600" : "bg-sun text-ink-deep";
  return (
    <button
      onClick={() => bell.openSheet()}
      aria-label={call ? what : t("Sonner le serveur")}
      data-size={size}
      className={`fixed z-40 flex items-center gap-2 font-semibold shadow-[0_8px_30px_rgb(0_0_0/0.25)] active:scale-95 lg:bottom-6 ${bottom} ${shape} ${color}`}
    >
      <span className={`relative grid place-items-center ${size === "LARGE" ? "h-8 w-8" : "h-7 w-7"}`}>
        {call && !coming && <span className="anim-wave absolute inset-0 rounded-full border-2 border-ink-deep/40" aria-hidden="true" />}
        <Icon name={coming ? "check" : "bell"} className={`${size === "LARGE" ? "h-7 w-7" : "h-6 w-6"} ${call && !coming ? "anim-shake" : ""}`} />
      </span>
      <span>{label}</span>
    </button>
  );
}

// Zone « Service » (ex. Piscine) : en haut de la page, le serveur de la zone, un grand bouton pour l'appeler et les
// services de la zone. La carte reste en dessous : le client peut toujours commander.
export function TableServiceHero({ onMenu }: { onMenu: () => void }) {
  const t = useT();
  const bell = useBell();
  const [node, setNode] = useState<HTMLElement | null>(null);
  const setHeroVisible = bell?.setHeroVisible;
  useEffect(() => {
    if (!node || !setHeroVisible || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setHeroVisible(e.isIntersecting), { threshold: 0.15 });
    io.observe(node);
    return () => {
      io.disconnect();
      setHeroVisible(false);
    };
  }, [node, setHeroVisible]);
  if (!bell) return null;
  const { call, coming, waiter, zone, services = [], closed, state } = bell;
  const enabled = state?.enabled !== false;
  const pending = (id: string) => call && call.kind === "SERVICE" && call.serviceName === services.find((s) => s.id === id)?.name;
  return (
    <section ref={setNode} aria-label={t("Service à table")} className="mx-4 mt-3 space-y-3 sm:mx-0">
      <div className="rounded-[18px] bg-ink-deep p-4 text-white">
        <p className="text-lg font-bold">{zone ? t("Bienvenue à la zone {zone}", { zone }) : t("Bienvenue")}</p>
        <p className="mt-0.5 text-sm font-semibold text-sun">{t("Table {number} · sur place", { number: bell.number })}</p>
        <p className="mt-0.5 text-sm opacity-80">{waiter || bell.hasWaiter ? t("Votre serveur s'occupe de vous.") : t("Un serveur s'occupe de vous.")}</p>
        {waiter && (
          <div className="mt-3 flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-full bg-sun text-lg font-extrabold text-ink-deep">{waiter.slice(0, 1).toUpperCase()}</span>
            <span>
              <strong className="block">{waiter}</strong>
              <span className="text-xs opacity-70">{zone ? t("Serveur de la zone {zone}", { zone }) : t("Votre serveur")}</span>
            </span>
          </div>
        )}
        {enabled && (
          <button
            onClick={() => bell.openSheet()}
            className={`mt-4 flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-4 text-[19px] font-extrabold active:scale-[0.98] ${coming ? "bg-emerald-500 text-white" : closed ? "bg-white/20 text-white/70" : "bg-sun text-ink-deep"}`}
          >
            <Icon name={coming ? "check" : "bell"} className="h-6 w-6" />
            {coming ? (call?.ackBy ? t("{name} arrive", { name: call.ackBy }) : t("Votre serveur arrive")) : call ? t("En attente…") : closed ? t("Appel indisponible") : waiter ? t("Appeler {name}", { name: waiter }) : t("Appeler le serveur")}
          </button>
        )}
        {closed && state?.reason && <p className="mt-2 text-sm opacity-80">{state.reason}</p>}
        {call && !coming && call.reminded && (
          <p role="status" className="mt-3 rounded-xl bg-white/10 p-3 text-[15px]">
            <RelayNote call={call} waiter={waiter} />
          </p>
        )}
      </div>
      {enabled && !closed && (
        <>
          <p className="px-1 text-xs font-bold uppercase tracking-wide text-stone-500">{t("Services de la zone")}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {services.map((s) => (
              <button key={s.id} onClick={() => bell.openSheet({ kind: "service", service: s })} className="rounded-2xl border border-stone-200 bg-surface p-3 text-left active:scale-[0.98]">
                <span className="mb-2 block">
                  <ServiceIcon icon={s.icon} size="h-10 w-10 rounded-xl text-xl" />
                </span>
                <span className="block font-semibold text-ink">{s.name}</span>
                <span className="block text-sm text-stone-500">{pending(s.id) ? (coming ? t("En route") : t("En cours…")) : s.hint}</span>
              </button>
            ))}
            <button onClick={() => bell.openSheet({ kind: "bill" })} className="rounded-2xl border border-stone-200 bg-surface p-3 text-left active:scale-[0.98]">
              <span className="mb-2 grid h-10 w-10 place-items-center rounded-xl bg-sun-soft text-ink-deep">
                <Icon name="receipt" className="h-5 w-5" />
              </span>
              <span className="block font-semibold text-ink">{t("L'addition")}</span>
              <span className="block text-sm text-stone-500">{t("Espèces ou mobile money")}</span>
            </button>
            <button onClick={() => bell.openSheet({ kind: "other" })} className="rounded-2xl border border-stone-200 bg-surface p-3 text-left active:scale-[0.98]">
              <span className="mb-2 grid h-10 w-10 place-items-center rounded-xl bg-sun-soft text-ink-deep">
                <Icon name="edit" className="h-5 w-5" />
              </span>
              <span className="block font-semibold text-ink">{t("Autre demande")}</span>
              <span className="block text-sm text-stone-500">{t("Écrire un mot")}</span>
            </button>
          </div>
        </>
      )}
      <button onClick={onMenu} className="w-full rounded-2xl border-[1.5px] border-emerald-600 px-4 py-3.5 text-center font-bold text-emerald-700 active:scale-[0.98]">
        {t("Voir la carte et commander")}
      </button>
    </section>
  );
}

function Choice({ icon, emoji, title, hint, onClick, disabled }: { icon: "bell" | "receipt" | "edit" | "wallet" | "phone"; emoji?: string | null; title: string; hint?: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-surface p-4 text-left active:scale-[0.98] disabled:opacity-50">
      {isImageIcon(emoji) ? (
        <ServiceIcon icon={emoji} size="h-11 w-11 rounded-xl" />
      ) : (
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-sun/30 text-xl text-ink-deep">{emoji ? emoji : <Icon name={icon} className="h-6 w-6" />}</span>
      )}
      <span>
        <span className="block font-semibold text-ink">{title}</span>
        {hint && <span className="block text-sm text-stone-500">{hint}</span>}
      </span>
    </button>
  );
}
