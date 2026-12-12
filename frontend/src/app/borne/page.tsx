import type { Metadata } from "next";
import TabletSetup from "@/components/TabletSetup";

// Accueil de l'application tablette : rouvre le lien gardé, ou demande de coller celui de l'espace restaurant.
export const metadata: Metadata = { title: "Zedeka", robots: { index: false } };

export default function TabletHome() {
  return <TabletSetup kind="borne" />;
}
