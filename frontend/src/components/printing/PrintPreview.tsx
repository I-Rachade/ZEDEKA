"use client";

import { useMemo, useState } from "react";
import { DialogBox } from "@/components/DialogBox";
import { button, buttonGhost, ErrorNote } from "@/components/panel/ui";
import { useT } from "@/lib/i18n/client";
import { previewLines, type PaperWidth } from "@/lib/printing/escpos";
import { canPrintDirect, LINK_LABEL, loadPrinters, sendTo, type Role, type SavedPrinter } from "@/lib/printing/printers";

// Aperçu d'un ticket avant l'impression : le ticket tel qu'il sortira, puis Imprimer ou Annuler. Il part sur les
// imprimantes réglées pour ce ticket (sinon la première imprimante de l'appareil). Sans imprimante de tickets (navigateur, ordinateur), le bouton imprime la page avec l'imprimante du système.
export function PrintPreview({
  title,
  role,
  make,
  onClose,
}: {
  title: string;
  role: Role;
  make: (width: PaperWidth) => Uint8Array;
  onClose: () => void;
}) {
  const t = useT();
  const printers = useMemo<SavedPrinter[]>(() => (canPrintDirect() ? loadPrinters() : []), []);
  const targets = useMemo(() => {
    const forRole = printers.filter((p) => p.roles.includes(role));
    return forRole.length ? forRole : printers.slice(0, 1);
  }, [printers, role]);
  const printer = targets[0];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const width: PaperWidth = printer?.width ?? 32;
  const lines = useMemo(() => previewLines(make(width)), [make, width]);

  const print = async () => {
    setError(null);
    if (!printer) {
      onClose();
      setTimeout(() => window.print(), 50);
      return;
    }
    setBusy(true);
    try {
      for (const p of targets) await sendTo(p, make(p.width));
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <DialogBox
      onClose={onClose}
      aria-label={t(title)}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4 print:hidden"
    >
      <div className="flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-surface shadow-xl sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
          <h2 className="text-base font-bold">{t(title)}</h2>
          <button onClick={onClose} className="text-sm text-stone-500 hover:text-stone-800">
            {t("Fermer")}
          </button>
        </div>
        <div className="flex-1 overflow-y-auto bg-stone-100 px-4 py-4">
          <div
            className="mx-auto bg-white px-3 py-4 font-mono text-[12px] leading-[1.35] text-black shadow-sm"
            style={{ width: `${width + 2}ch` }}
          >
            {lines.map((l, i) =>
              "cut" in l ? (
                <div key={i} className="my-2 border-t border-dashed border-stone-400" />
              ) : (
                <div
                  key={i}
                  className={`whitespace-pre ${l.center ? "text-center" : ""} ${l.bold ? "font-bold" : ""} ${l.big ? "text-[22px] leading-tight font-bold" : ""}`}
                >
                  {l.text || " "}
                </div>
              ),
            )}
          </div>
        </div>
        <div className="space-y-3 border-t border-stone-200 px-4 py-3">
          <p className="text-xs text-stone-500">
            {printer
              ? t("Imprimante : {names}", { names: targets.map((p) => `${p.name} (${t(LINK_LABEL[p.link])})`).join(", ") })
              : t("Aucune imprimante de tickets sur cet appareil : le bouton utilise l'imprimante du système.")}
          </p>
          <ErrorNote message={error} />
          <div className="flex gap-2">
            <button onClick={onClose} className={`${buttonGhost} flex-1`}>
              {t("Annuler")}
            </button>
            <button onClick={print} disabled={busy} className={`${button} flex-1`}>
              {busy ? t("Impression…") : t("Imprimer")}
            </button>
          </div>
        </div>
      </div>
    </DialogBox>
  );
}
