import { ImageResponse } from "next/og";
import { appIconDataUri, BRAND } from "@/lib/appIcon";
import { SPLASH_SCREENS, splashName } from "@/lib/splash";

// Écran de démarrage de l'appli installée sur iPhone : fond vert Zedeka, logo au centre, nom et promesse dessous.
// Affiché par iOS dès l'ouverture, à la place de la page blanche, jusqu'à ce que la page soit prête.
// Images fabriquées une fois à la construction du site (une par taille d'écran).

export function generateStaticParams() {
  return SPLASH_SCREENS.map((s) => ({ size: splashName(s) }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ size: string }> }) {
  const { size } = await params;
  const screen = SPLASH_SCREENS.find((s) => splashName(s) === size) ?? SPLASH_SCREENS[9];
  const width = screen.w * screen.dpr;
  const height = screen.h * screen.dpr;
  const u = screen.dpr; // 1 point CSS
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: BRAND.green }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- rendu par ImageResponse */}
        <img src={appIconDataUri()} width={Math.round(150 * u)} height={Math.round(150 * u)} alt="" />
        <div style={{ marginTop: 8 * u, fontSize: 40 * u, fontWeight: 700, color: "#fff", letterSpacing: -0.5 * u }}>Zedeka</div>
        <div style={{ marginTop: 6 * u, fontSize: 16 * u, color: "rgba(255,255,255,0.85)" }}>Commandé, livré. En un clic.</div>
      </div>
    ),
    { width, height },
  );
}
