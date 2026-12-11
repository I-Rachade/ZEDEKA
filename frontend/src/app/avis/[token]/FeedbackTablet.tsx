"use client";

import { useEffect, useState } from "react";
import { field } from "@/components/ContactFields";
import { apiPost } from "@/lib/api";
import { useT } from "@/lib/i18n/client";

type Key = "taste" | "speed" | "welcome" | "cleanliness";
const QUESTIONS: { key: Key; label: string }[] = [
  { key: "taste", label: "Le goût" },
  { key: "speed", label: "La rapidité" },
  { key: "welcome", label: "L'accueil" },
  { key: "cleanliness", label: "La propreté" },
];
const FACES = ["😞", "🙁", "😐", "🙂", "😍"];
// Temps du « Merci » avant que la tablette se remette à zéro pour le client suivant.
export const FEEDBACK_RESET_SECONDS = 6;

// Écran de la tablette d'avis : quatre notes d'un toucher, un commentaire et un prénom facultatifs. Rien n'est gardé
// sur la tablette ; après l'envoi, « Merci » puis retour à zéro.
export default function FeedbackTablet({ token, name }: { token: string; name: string }) {
  const t = useT();
  const [scores, setScores] = useState<Partial<Record<Key, number>>>({});
  const [comment, setComment] = useState("");
  const [who, setWho] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [thanks, setThanks] = useState(false);

  useEffect(() => {
    if (!thanks) return;
    const id = setTimeout(() => {
      setThanks(false);
      setScores({});
      setComment("");
      setWho("");
    }, FEEDBACK_RESET_SECONDS * 1000);
    return () => clearTimeout(id);
  }, [thanks]);

  const complete = QUESTIONS.every((q) => scores[q.key]);

  async function send() {
    setSending(true);
    setError(null);
    try {
      await apiPost(`/api/avis/${encodeURIComponent(token)}`, { ...scores, comment: comment.trim() || undefined, name: who.trim() || undefined });
      setThanks(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  if (thanks)
    return (
      <div className="mx-auto max-w-lg space-y-3 rounded-[16px] bg-surface p-10 text-center">
        <p className="text-6xl">🙏</p>
        <p className="text-2xl font-bold">{t("Merci pour votre avis !")}</p>
        <p className="text-stone-600">{t("À bientôt chez {name}.", { name })}</p>
      </div>
    );

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="text-center text-2xl font-bold">{t("Comment c'était chez {name} ?", { name })}</h1>
      {QUESTIONS.map((q) => (
        <section key={q.key} className="rounded-[12px] bg-surface p-4">
          <h2 className="mb-3 text-lg font-semibold">{t(q.label)}</h2>
          <div className="flex justify-between gap-2">
            {FACES.map((face, i) => {
              const on = scores[q.key] === i + 1;
              return (
                <button
                  key={face}
                  onClick={() => setScores((s) => ({ ...s, [q.key]: i + 1 }))}
                  aria-pressed={on}
                  aria-label={t("{n} sur 5", { n: i + 1 })}
                  className={`grid h-16 flex-1 place-items-center rounded-2xl text-4xl transition ${on ? "scale-105 bg-emerald-100 ring-2 ring-emerald-600" : "bg-stone-100"}`}
                >
                  {face}
                </button>
              );
            })}
          </div>
        </section>
      ))}
      <section className="space-y-3 rounded-[12px] bg-surface p-4">
        <label className="block">
          <span className="mb-1 block font-medium">
            {t("Un mot pour le restaurant ?")} <span className="font-normal text-stone-500">({t("facultatif")})</span>
          </span>
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={500} rows={2} className={field} />
        </label>
        <label className="block">
          <span className="mb-1 block font-medium">
            {t("Votre prénom")} <span className="font-normal text-stone-500">({t("facultatif")})</span>
          </span>
          <input value={who} onChange={(e) => setWho(e.target.value)} maxLength={60} autoComplete="off" className={field} />
        </label>
      </section>
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-red-800">
          {error}
        </p>
      )}
      <button onClick={send} disabled={!complete || sending} className="block w-full rounded-2xl bg-emerald-600 px-4 py-5 text-xl font-semibold text-white disabled:bg-stone-300">
        {sending ? t("Envoi…") : complete ? t("Envoyer mon avis") : t("Touchez une note pour chaque question")}
      </button>
      <p className="text-center text-xs text-stone-500">{t("Votre avis est lu par le restaurant. Il n'est pas publié.")}</p>
    </div>
  );
}
