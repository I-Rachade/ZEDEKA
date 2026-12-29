"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n/client";
import { canPrintDirect, loadPrinters, sendTo, type SavedPrinter } from "@/lib/printing/printers";
import { kitchenTicket } from "@/lib/printing/tickets";
import { restaurantFetch, type RestaurantOrder } from "@/lib/restaurant";

// Ticket cuisine automatique depuis la tablette du restaurant (appli Android 2.3.0 et plus) : chaque commande
// acceptée sort une fois sur l'imprimante réglée « chaque commande acceptée ». Même règle que le serveur local
// (backend/src/box/kitchenPrint.ts) : imprimante éteinte ou sans papier, la commande repart au tour suivant.
const DONE_KEY = "zedeka-kitchen-printed";
const EVERY_MS = 10_000;
const WINDOW_MS = 2 * 60 * 60_000;

function readDone(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(DONE_KEY) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function writeDone(done: Record<string, number>) {
  const cutoff = Date.now() - 2 * WINDOW_MS;
  localStorage.setItem(DONE_KEY, JSON.stringify(Object.fromEntries(Object.entries(done).filter(([, at]) => at > cutoff))));
}

export default function KitchenAutoPrint() {
  const t = useT();
  const [printers, setPrinters] = useState<SavedPrinter[]>([]);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    const load = () => setPrinters(canPrintDirect() ? loadPrinters().filter((p) => p.auto && p.roles.includes("cuisine")) : []);
    load();
    window.addEventListener("zedeka:printers", load);
    return () => window.removeEventListener("zedeka:printers", load);
  }, []);

  useEffect(() => {
    if (!printers.length) return;
    let stopped = false;
    let running = false;
    async function tick() {
      if (running || stopped) return;
      running = true;
      try {
        const orders = await restaurantFetch<RestaurantOrder[]>("/orders?active=1");
        const done = readDone();
        const now = Date.now();
        let error: string | null = null;
        for (const o of orders.slice().reverse()) {
          if (o.status !== "CONFIRMED" && o.status !== "PREPARING") continue;
          const accepted = Date.parse(o.confirmedAt ?? o.createdAt);
          if (done[o.id] || now - accepted > WINDOW_MS) continue;
          const targets = printers.filter((p) => !p.autoSince || accepted >= Date.parse(p.autoSince));
          if (!targets.length) continue;
          try {
            for (const p of targets) await sendTo(p, kitchenTicket(o, p.width));
            done[o.id] = now;
            writeDone(done);
          } catch (e) {
            error = (e as Error).message;
            break;
          }
        }
        if (!stopped) setFailure(error);
      } catch {
        // Réseau coupé : on réessaie au tour suivant.
      } finally {
        running = false;
      }
    }
    tick();
    const id = setInterval(tick, EVERY_MS);
    window.addEventListener("zedeka:orders-changed", tick);
    return () => {
      stopped = true;
      clearInterval(id);
      window.removeEventListener("zedeka:orders-changed", tick);
    };
  }, [printers]);

  if (!failure) return null;
  return (
    <p role="alert" className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-800 print:hidden">
      {t("Ticket cuisine non imprimé : {error}", { error: failure })} {t("Il repartira tout seul dès que l'imprimante répond.")}
    </p>
  );
}
