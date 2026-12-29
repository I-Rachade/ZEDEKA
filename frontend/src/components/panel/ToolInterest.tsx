"use client";

import { useCallback, useEffect, useState } from "react";
import { Icon } from "./icons";
import { useT } from "@/lib/i18n/client";

// Outils annoncés « Bientôt » (mêmes codes que backend/src/toolInterest.ts).
export type ToolCode = "LIVE" | "WAREHOUSE" | "WALLET" | "FEEDBACK" | "RESERVATIONS" | "REELS" | "SHOPS" | "CHALLENGES" | "MISSIONS" | "STOCK" | "KITCHEN_STOCK";
type Fetcher = <T>(path: string, init?: { method?: string; body?: unknown }) => Promise<T>;

// Outils déjà demandés par ce commerce, et la demande d'un nouvel outil. L'équipe Zedeka voit la liste dans l'admin.
export function useToolInterests(fetcher: Fetcher) {
  const [tools, setTools] = useState<ToolCode[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetcher<{ tools: ToolCode[] }>("/interests").then((r) => setTools(r.tools), () => {});
  }, [fetcher]);
  const ask = useCallback(
    async (tool: ToolCode) => {
      setError(null);
      try {
        setTools((await fetcher<{ tools: ToolCode[] }>("/interests", { method: "POST", body: { tool } })).tools);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [fetcher],
  );
  return { tools, ask, error };
}

// Bouton « Me prévenir » : une fois touché, il devient « C'est noté » et ne se retouche plus.
export function InterestButton({ tool, asked, onAsk, label = "Me prévenir", className = "" }: { tool: ToolCode; asked: boolean; onAsk: (t: ToolCode) => Promise<void>; label?: string; className?: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  if (asked)
    return (
      <span className={`inline-flex items-center justify-center gap-1 text-[14px] font-semibold text-stone-500 ${className}`} role="status">
        <Icon name="check" className="h-4 w-4" />
        {t("C'est noté")}
      </span>
    );
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await onAsk(tool);
        setBusy(false);
      }}
      className={`text-[14px] font-semibold text-emerald-700 disabled:opacity-60 ${className}`}
    >
      {t(label)}
    </button>
  );
}
