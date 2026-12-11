import type { Metadata } from "next";
import MenuEditApp from "./MenuEditApp";

// i18n-ignore-file : outil interne de l'équipe Zedeka (opérateurs, secrétaires), en français seulement.

// Lien d'édition de la carte d'un restaurant (créé dans l'admin, fiche du restaurant) : pas indexé.
export const metadata: Metadata = { title: "Édition des plats – Zedeka", robots: { index: false, follow: false } };

export default async function MenuEditPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <MenuEditApp token={token} />;
}
