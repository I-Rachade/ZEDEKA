"use client";

import { TopBar } from "@/app/app/ui";
import { TeamBoard } from "@/components/team/TeamBoard";
import { driverFetch } from "@/lib/driver";

// Appli d'équipe, étape 2 : onglet « Équipe » des livreurs salariés (tableau partagé avec l'admin).
export default function TeamPage() {
  return (
    <div>
      <TopBar title="Équipe" />
      <div className="px-4 py-4">
        <TeamBoard fetcher={driverFetch} messagesHref="/livreur/messages" />
      </div>
    </div>
  );
}
