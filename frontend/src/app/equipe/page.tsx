"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { getToken as adminToken } from "@/lib/admin";
import { getDriverSession } from "@/lib/driver";
import { TEAM_TAB_KEY } from "@/lib/native";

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
    router.replace(adminToken() ? "/admin" : getDriverSession() ? "/livreur" : "/livreur/connexion");
  }, [router]);
  return <div className="min-h-screen bg-stone-50" />;
}
