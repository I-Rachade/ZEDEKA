"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/app/admin/ui";
import { TeamChat } from "@/components/team/TeamChat";
import { officeFetch, officeFile } from "@/lib/office";

// Sur téléphone : fils en haut, comme chez les livreurs.
export default function OfficeMessagesPage() {
  const [phone, setPhone] = useState(false);
  useEffect(() => setPhone(window.matchMedia("(max-width: 1023px)").matches), []);
  return (
    <div className="space-y-4">
      <PageHeader icon="chat" title="Messages de l'équipe" description="Fil de toute l'équipe et fils des courses. Les changements de statut y arrivent tout seuls." />
      <TeamChat fetcher={officeFetch} fileUrl={officeFile} wide={!phone} />
    </div>
  );
}
