"use client";

import { useEffect, useState } from "react";
import { TeamChat } from "@/components/team/TeamChat";
import { inTeamApp } from "@/lib/native";
import { adminFetch, adminImage } from "@/lib/admin";
import { PageHeader } from "../ui";

// Appli d'équipe, étape 4 (31 décembre 2026) : conversation de l'équipe dans l'admin, ouverte à tous les rôles.
// Dans l'appli Zedeka Équipe (téléphone) : fils en haut, comme chez les livreurs.
export default function TeamMessagesPage() {
  const [phone, setPhone] = useState(false);
  useEffect(() => setPhone(inTeamApp() && window.matchMedia("(max-width: 1023px)").matches), []);
  return (
    <div className="space-y-4">
      <PageHeader icon="chat" title="Messages de l'équipe" description="Fil de toute l'équipe et fils des courses. Les changements de statut y arrivent tout seuls." />
      <TeamChat fetcher={adminFetch} fileUrl={adminImage} wide={!phone} />
    </div>
  );
}
