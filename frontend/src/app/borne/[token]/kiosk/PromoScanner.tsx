"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/client";
import { promoFromQr } from "./suggest";

// Lecteur de QR code intégré au navigateur (Chrome et la WebView Android) : pas de bibliothèque à télécharger.
type Detector = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorClass = new (o: { formats: string[] }) => Detector;
const detectorClass = () => (typeof window !== "undefined" ? ((window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector ?? null) : null);

// Écran « Montrez votre promotion » : la caméra de la borne lit le QR code (téléphone, affiche, flyer) et renvoie le
// code. Sans caméra ou sans lecteur, le client tape le code.
export default function PromoScanner({ onCode, onType, onClose }: { onCode: (code: string) => void; onType: () => void; onClose: () => void }) {
  const t = useT();
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Dernière fonction reçue : la caméra ne redémarre pas à chaque affichage de l'écran parent.
  const found = useRef(onCode);
  useEffect(() => {
    found.current = onCode;
  }, [onCode]);

  useEffect(() => {
    const Klass = detectorClass();
    if (!Klass || !navigator.mediaDevices?.getUserMedia) {
      setProblem(t("Cette borne ne peut pas lire les QR codes. Tapez le code de la promotion."));
      return;
    }
    let stream: MediaStream | null = null;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const detector = new Klass({ formats: ["qr_code"] });
    const scan = async () => {
      if (stopped || !video.current) return;
      try {
        const codes = await detector.detect(video.current);
        const code = codes.length ? promoFromQr(codes[0].rawValue) : "";
        if (code) {
          if ("vibrate" in navigator) navigator.vibrate?.(40);
          found.current(code);
          return;
        }
      } catch {
        // Image pas encore prête : on réessaie.
      }
      timer = setTimeout(scan, 250);
    };
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "user" }, audio: false })
      .then(async (s) => {
        stream = s;
        if (stopped || !video.current) return s.getTracks().forEach((tr) => tr.stop());
        video.current.srcObject = s;
        await video.current.play().catch(() => {});
        scan();
      })
      .catch(() => setProblem(t("La caméra n'est pas disponible. Tapez le code de la promotion.")));
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [t]);

  return (
    <div role="dialog" aria-modal="true" aria-label={t("Scanner une promotion")} className="absolute inset-0 z-50 flex flex-col items-center bg-stone-950 px-8 py-10 text-center text-white">
      <h2 className="text-3xl font-bold">{t("Montrez votre promotion")}</h2>
      <p className="mt-2 max-w-md text-white/60">{t("QR code sur le téléphone, l'affiche ou le flyer, devant la caméra de la borne")}</p>
      <div className="relative mt-10 aspect-square w-full max-w-sm overflow-hidden rounded-3xl border-4 border-emerald-500 bg-black">
        {problem ? (
          <p className="grid h-full place-items-center p-6 text-lg text-white/80">{problem}</p>
        ) : (
          <>
            <video ref={video} muted playsInline className="h-full w-full -scale-x-100 object-cover" />
            <span aria-hidden className="kiosk-scan absolute inset-x-6 h-0.5 bg-emerald-400 shadow-[0_0_12px_rgb(52_211_153)]" />
          </>
        )}
      </div>
      <div className="mt-auto flex w-full max-w-md gap-3">
        <button type="button" onClick={onType} className="flex-1 rounded-2xl bg-white px-4 py-4 text-lg font-semibold text-stone-900">
          {t("Taper le code")}
        </button>
        <button type="button" onClick={onClose} className="flex-1 rounded-2xl border border-white/30 px-4 py-4 text-lg font-semibold">
          {t("Annuler")}
        </button>
      </div>
    </div>
  );
}
