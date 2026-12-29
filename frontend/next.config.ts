import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";

const dev = process.env.NODE_ENV === "development";
// Construction pour le serveur local d'un restaurant (serveur-local/README.md) : site autonome lancé par Node.js
// (`ZEDEKA_BOX=1 npm run build`, puis `node .next/standalone/server.js`), sans Cloudflare.
const box = process.env.ZEDEKA_BOX === "1";

// Politique de contenu : scripts, styles et appels réseau du site seulement (l'API est sur le même domaine).
// 'unsafe-inline' reste nécessaire aux scripts d'amorçage de Next.js ; les images des partenaires sont en https.
// Cloudflare Web Analytics est autorisé au cas où il serait activé sur le domaine.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  // Vidéos (Nouveautés, bannières des boutiques) : servies par le site ; blob: pour lire la vidéo choisie avant l'envoi.
  "media-src 'self' blob:",
  "font-src 'self'",
  `connect-src 'self' https://cloudflareinsights.com${dev ? " ws:" : ""}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

// En production, /api/* est servi par le même domaine (worker.ts). Avec `next dev`, on renvoie
// ces appels vers l'API locale (`wrangler dev` dans backend/).
const nextConfig: NextConfig = {
  ...(box ? { output: "standalone" as const } : {}),
  // En-têtes de sécurité : pas d'affichage dans un cadre d'un autre site (clickjacking), pas de devinette du type,
  // HTTPS imposé au navigateur.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Micro : appel dans l'appli entre le client et le livreur (lib/voiceCall.ts), sur ce site seulement.
          { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(self)" },
          ...(dev || box ? [] : [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]),
        ],
      },
      // Le jeton du lien de position ne doit sortir vers aucun autre site, ni être indexé.
      {
        source: "/position/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },
  // Les commerces et les livreurs ne s'inscrivent plus en ligne : leurs comptes sont créés dans l'admin.
  // Les anciens liens (QR codes, partages) mènent à la connexion de leur espace.
  async redirects() {
    return [
      { source: "/devenir-partenaire", destination: "/restaurant/connexion", permanent: false },
      { source: "/devenir-livreur", destination: "/livreur/inscription", permanent: false },
    ];
  },
  async rewrites() {
    if (process.env.NODE_ENV !== "development") return [];
    return [{ source: "/api/:path*", destination: `${process.env.API_ORIGIN ?? "http://localhost:8787"}/api/:path*` }];
  },
};

export default nextConfig;

if (!box) initOpenNextCloudflareForDev();
