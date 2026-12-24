import type { Metadata, Viewport } from "next";
import { I18nProvider } from "@/lib/i18n/client";
import { dictFor, getLang, getT } from "@/lib/i18n/server";
import { Poppins } from "next/font/google";
import AppRuntime from "@/components/AppRuntime";
import InstallGate from "@/components/InstallGate";
import WebVitals from "@/components/WebVitals";
import TechSignals from "@/components/TechSignals";
import CookieNotice from "@/components/legal/CookieNotice";
import PublicChrome from "@/components/PublicChrome";
import { SITE_URL } from "@/lib/site";
import { splashLinks } from "@/lib/splash";
import "./globals.css";

// Une seule famille téléchargée, pour les titres, servie par le site lui-même et mise en cache.
const poppins = Poppins({ subsets: ["latin"], weight: ["600", "800"], display: "swap", variable: "--font-poppins" });

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  const lang = await getLang();
  return {
    metadataBase: new URL(SITE_URL),
    title: t("Zedeka – Livraison et repas à Lomé"),
    description: t("Commandé, livré. En un clic."),
    applicationName: "Zedeka",
    // Manifeste de l'appli client ; les espaces restaurant, livreur, marchand et admin mobile déclarent le leur.
    manifest: "/manifest.webmanifest",
    openGraph: { type: "website", siteName: "Zedeka", locale: lang === "en" ? "en_GB" : "fr_FR" },
    // startupImage : écran vert avec le logo à l'ouverture sur iPhone, au lieu d'une page blanche.
    appleWebApp: { capable: true, title: "Zedeka", statusBarStyle: "default", startupImage: splashLinks() },
    // Next 15 n'écrit plus que « mobile-web-app-capable » ; Safari sur iPhone lit encore l'ancienne balise pour
    // afficher l'écran de démarrage (apple-touch-startup-image). Sans elle, l'iPhone garde la page blanche.
    other: { "apple-mobile-web-app-capable": "yes" },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0E7C4A",
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const lang = await getLang();
  const t = await getT();
  return (
    <html lang={lang} className={poppins.variable}>
      <body className="app-bg min-h-screen text-stone-900 antialiased">
        <I18nProvider lang={lang} dict={dictFor(lang)}>
          {/* Premier arrêt de la touche Tab : sauter l'en-tête et aller au contenu. */}
          <a href="#contenu" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[70] focus:rounded-xl focus:bg-surface focus:px-4 focus:py-2 focus:font-semibold focus:text-emerald-800 focus:shadow-lg">
            {t("Aller au contenu")}
          </a>
          <AppRuntime />
          <WebVitals />
          <TechSignals />
          <PublicChrome>{children}</PublicChrome>
          <CookieNotice />
          <InstallGate />
        </I18nProvider>
      </body>
    </html>
  );
}
