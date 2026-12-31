"use client";

import { TeamBoard } from "@/components/team/TeamBoard";
import { adminFetch } from "@/lib/admin";
import { PageHeader } from "../ui";

// Appli d'équipe, étape 3 (31 décembre 2026) : tableau « Qui fait quoi » de l'admin, ouvert à tous les rôles.
// Chacun choisit son statut ; la répartition et la direction corrigent celui d'un livreur (nom gardé).
export default function WhoDoesWhatPage() {
  return (
    <div className="space-y-4">
      <PageHeader icon="team" title="Qui fait quoi" description="Livreurs et bureau en direct : statut, course en cours et livraisons du jour." />
      <TeamBoard fetcher={adminFetch} wide messagesHref="/admin/messages-equipe" />
    </div>
  );
}
