"use client";

import { TopBar } from "@/app/app/ui";
import { TeamChat } from "@/components/team/TeamChat";
import { driverFetch, driverImage } from "@/lib/driver";

// Appli d'équipe, étape 4 : messages de l'équipe pour les livreurs salariés (conversation partagée avec l'admin).
export default function MessagesPage() {
  return (
    <div>
      <TopBar title="Messages" />
      <div className="px-4 py-4">
        <TeamChat fetcher={driverFetch} fileUrl={driverImage} />
      </div>
    </div>
  );
}
