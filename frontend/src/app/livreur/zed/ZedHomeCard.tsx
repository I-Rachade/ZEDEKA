"use client";

import Link from "next/link";
import { Icon } from "@/components/panel/icons";
import { useT } from "@/lib/i18n/client";
import { useDriver } from "../DriverShell";

// Mode Zed sur l'accueil : course en cours, ou état du dossier (le conducteur actif a son propre bloc sur l'accueil).
// part : « ride » (course en cours, en haut de l'accueil) ou « dossier » (état du dossier, ligne discrète plus bas, écran validé le 25/12).
export default function ZedHomeCard({ part }: { part?: "ride" | "dossier" }) {
  const { current } = useDriver();
  const t = useT();
  const zed = current?.zed;
  if (!zed) return null;

  // Course en cours, y compris celle enregistrée par un livreur qui n'est pas inscrit au mode Zed.
  if (zed.ride) {
    if (part === "dossier") return null;
    return (
      <Link href={`/livreur/zed/course/${zed.ride.id}`} className="flex items-center gap-3 rounded-2xl bg-sun p-4 text-ink-deep shadow">
        <Icon name="rider" className="h-8 w-8 shrink-0" />
        <span className="flex-1">
          <span className="block text-lg font-bold">{zed.ride.status === "ONBOARD" ? t("Client à bord") : t("Client à chercher")}</span>
          <span className="block text-sm">
            {t(zed.ride.source === "DRIVER" ? "Course {code} · touchez pour l'ouvrir" : "Course libre {code} · touchez pour l'ouvrir", {
              code: zed.ride.code,
            })}
          </span>
        </span>
        <Icon name="chevron" className="h-5 w-5" />
      </Link>
    );
  }
  if (part === "ride") return null;

  // Conducteur Zed actif : l'accueil montre lui-même le plan, l'interrupteur et les compteurs.
  if (zed.status === "ACTIVE" || (!zed.status && !zed.canApply)) return null;
  const text =
    zed.status === "PENDING"
      ? t("Dossier Zed en cours de vérification")
      : zed.status === "REJECTED"
        ? t("Dossier Zed non retenu")
        : zed.status === "SUSPENDED"
          ? t("Mode Zed suspendu")
          : t("Devenir conducteur Zed");
  return (
    <Link href="/livreur/zed" className="flex min-h-12 items-center gap-3 rounded-[14px] bg-surface px-4 py-3 text-[14px] ring-1 ring-stone-200">
      <span className="rounded-full bg-sun px-2 py-0.5 text-xs font-bold text-ink-deep">ZED</span>
      <span className="flex-1 font-medium">{text}</span>
      <Icon name="chevron" className="h-4 w-4 text-stone-400" />
    </Link>
  );
}
