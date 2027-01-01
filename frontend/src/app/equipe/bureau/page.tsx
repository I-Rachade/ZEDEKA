"use client";

import { PageHeader } from "@/app/admin/ui";
import { TeamBoard } from "@/components/team/TeamBoard";
import { officeFetch } from "@/lib/office";

export default function OfficeBoardPage() {
  return (
    <div className="space-y-4">
      <PageHeader icon="team" title="Qui fait quoi" description="Livreurs et bureau en direct : statut, course en cours et livraisons du jour." />
      <TeamBoard fetcher={officeFetch} wide messagesHref="/equipe/bureau/messages" />
    </div>
  );
}
