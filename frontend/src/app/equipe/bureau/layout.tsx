"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Shell, { type NavGroup } from "@/components/panel/Shell";
import { ROLE_LABEL } from "@/lib/admin";
import { TEAM_TAB_KEY } from "@/lib/native";
import { getOfficeSession, officeFetch, officeLogout, type OfficeSession } from "@/lib/office";
import { ticketFrom, useRealtime } from "@/lib/realtime";

// Appli Zedeka Équipe, onglet Bureau : Qui fait quoi, messages et appels, sans Cloudflare Access. Le reste du
// back-office reste dans l'appli Admin.
const NAV: NavGroup[] = [
  {
    title: "Équipe",
    items: [
      { href: "/equipe/bureau", label: "Qui fait quoi", icon: "team" },
      { href: "/equipe/bureau/messages", label: "Messages de l'équipe", icon: "chat" },
      { href: "/equipe/bureau/appels", label: "Appels", icon: "phone" },
    ],
  },
];

export default function OfficeLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [session, setSession] = useState<OfficeSession | null>(null);
  useEffect(() => {
    try {
      sessionStorage.setItem(TEAM_TAB_KEY, "1");
    } catch {
      /* navigation privée stricte */
    }
    const s = getOfficeSession();
    if (s) setSession(s);
    else router.replace("/equipe?bureau");
  }, [router]);
  // En ligne sur l'écran technique tant que l'onglet Bureau est ouvert.
  useRealtime(session ? ticketFrom(officeFetch, "/equipe/realtime") : null, session?.token ?? null);
  if (!session) return <div className="min-h-screen bg-stone-50" />;
  return (
    <Shell
      area="Équipe"
      nav={NAV}
      mobileNav={NAV[0].items.map((i) => i.href)}
      userName={session.name}
      userRole={ROLE_LABEL[session.role] ?? ""}
      onLogout={officeLogout}
    >
      {children}
    </Shell>
  );
}
