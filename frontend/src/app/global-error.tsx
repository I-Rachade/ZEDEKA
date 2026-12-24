"use client";

import { useEffect } from "react";
import { reportCrash } from "@/components/TechSignals";

// Dernier recours, quand la mise en page elle-même plante : ni styles, ni langue connue. Texte dans les deux langues.
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => reportCrash(error), [error]);
  return (
    <html lang="fr">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", background: "#f5f5f4", color: "#1c1917", fontFamily: "system-ui, sans-serif", textAlign: "center" }}>
        <main style={{ maxWidth: 360, padding: 24 }}>
          <h1 style={{ fontSize: 24 }}>La page n&apos;a pas pu s&apos;afficher</h1>
          <p lang="en">This page could not be displayed.</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{ marginTop: 16, minHeight: 48, width: "100%", border: 0, borderRadius: 16, background: "#0E7C4A", color: "#fff", fontSize: 16, fontWeight: 600 }}
          >
            Réessayer · <span lang="en">Try again</span>
          </button>
        </main>
      </body>
    </html>
  );
}
