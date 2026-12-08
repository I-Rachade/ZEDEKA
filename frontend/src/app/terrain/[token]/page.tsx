import type { Metadata } from "next";
import FieldApp from "./FieldApp";

// i18n-ignore-file : outil interne des prospecteurs de Zedeka à Lomé, en français seulement.

// Lien de prospection d'un prospecteur (créé dans l'admin, page Prospects) : pas indexé.
export const metadata: Metadata = { title: "Prospection – Zedeka", robots: { index: false, follow: false } };

export default async function FieldPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <FieldApp token={token} />;
}
