// Textes et liens des pages « introuvable » et « problème » (src/components/Fallback.tsx), selon l'adresse.
// Sans import : testé tel quel par e2e/tests/pages-erreur-logique.spec.ts.

type Translate = (fr: string) => string;
export type Target = { href: string; label: string };

// Espaces de l'équipe et des partenaires : on y revient, pas vers l'appli client.
const SPACES = ["admin", "restaurant", "livreur", "marchand", "ecran"];
// Appareils posés chez un partenaire (borne, tablette d'avis) ou lien personnel (prospecteur) : pas de sortie.
const CLOSED = ["borne", "avis", "terrain"];

// Premier morceau de l'adresse : « /r/chez-ama » donne « r ».
export const sectionOf = (path: string) => path.split("/")[1] ?? "";

// Accueil de l'espace où se trouve la personne : un livreur ne retombe pas sur l'accueil client.
export function homeOf(path: string, t: Translate): Target | null {
  const space = sectionOf(path);
  if (CLOSED.includes(space)) return null;
  return SPACES.includes(space) ? { href: `/${space}`, label: t("Retour à mon espace") } : { href: "/app", label: t("Voir les restaurants") };
}

export function missing(path: string, t: Translate): { title: string; text: string; more?: Target } {
  const section = sectionOf(path);
  if (section === "t" || section === "borne")
    return { title: t("Ce QR code n'est plus valable"), text: t("Demandez à l'équipe du restaurant : elle prendra votre commande ou vous donnera le bon QR code.") };
  // Tablette d'avis posée à la sortie : le client donne son avis, il ne commande rien.
  if (section === "avis") return { title: t("Cette tablette d'avis n'est plus reliée"), text: t("Prévenez l'équipe du restaurant : elle reliera de nouveau la tablette depuis son espace.") };
  if (section === "terrain") return { title: t("Ce lien de prospection n'est plus valable"), text: t("Demandez un nouveau lien à l'équipe Zedeka.") };
  if (section === "commande" || section === "suivi")
    return {
      title: t("Commande introuvable"),
      text: t("Vérifiez le code reçu (ex. ZD-K7MQ-3XPA). Pour suivre une commande, il faut ce code et le téléphone utilisé pour commander."),
      more: { href: "/suivi", label: t("Suivre une commande") },
    };
  // Lien mort ou faute de frappe : on ne sait pas si le commerce a quitté Zedeka.
  if (section === "r") return { title: t("Commerce introuvable"), text: t("Le lien est peut-être ancien ou mal recopié.") };
  return { title: t("Cette page n'existe pas"), text: t("Le lien est peut-être ancien ou mal recopié.") };
}
