"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { getDriverSession } from "@/lib/driver";
import { TEAM_TAB_KEY } from "@/lib/native";
import { getOfficeSession } from "@/lib/office";

// Lien web de l'appli Zedeka Équipe : l'onglet passe en vue « Équipe » (comme l'appli installée), puis va à l'accueil
// de la personne déjà connectée, ou à l'écran de connexion Livreur / Bureau.
export default function TeamWebEntry() {
  const router = useRouter();
  useEffect(() => {
    try {
      sessionStorage.setItem(TEAM_TAB_KEY, "1");
    } catch {
      /* navigation privée stricte : la connexion marche quand même */
    }
    const bureau = new URLSearchParams(window.location.search).has("bureau");
    router.replace(getOfficeSession() ? "/equipe/bureau" : getDriverSession() ? "/livreur" : bureau ? "/livreur/connexion?bureau" : "/livreur/connexion");
  }, [router]);
  return <div className="min-h-screen bg-stone-50" />;
}
