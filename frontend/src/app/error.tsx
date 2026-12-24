"use client";

import { useEffect } from "react";
import { CrashView } from "@/components/Fallback";
import { reportCrash } from "@/components/TechSignals";

// Page qui plante, côté serveur ou dans le navigateur : signalée à l'écran technique, puis une suite pour la personne.
export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => reportCrash(error), [error]);
  return <CrashView />;
}
