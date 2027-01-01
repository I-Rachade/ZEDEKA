"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

// Après « Déconnexion » dans l'onglet Bureau : retour à l'écran de connexion de l'appli Équipe.
export default function TeamLogin() {
  const router = useRouter();
  useEffect(() => router.replace("/equipe?bureau"), [router]);
  return <div className="min-h-screen bg-stone-50" />;
}
