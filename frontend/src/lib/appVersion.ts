"use client";

import { registerPlugin } from "@capacitor/core";
import { isNativeApp, nativePlatform } from "./native";

import { APP_NAME, apkUrl, APP_OF_PACKAGE, FIRST_SIGNED_BUILD, LATEST_APK, type ApkApp } from "./appRelease";

export { APP_NAME, apkUrl, APP_OF_PACKAGE, FIRST_SIGNED_BUILD, LATEST_APK, type ApkApp };

export type Installed = { app: ApkApp; version: string; build: number };

interface AppPlugin {
  getInfo(): Promise<{ id: string; version: string; build: string }>;
}
const App = registerPlugin<AppPlugin>("App");

// L'appli Android installée (plugin App de Capacitor, dans toutes les versions depuis la 1.0.0). Hors appli, sur
// iPhone (pas d'APK) ou pour la borne et la tablette d'avis : rien.
export async function readInstalled(): Promise<Installed | null> {
  if (!isNativeApp() || nativePlatform() !== "android") return null;
  try {
    const info = await App.getInfo();
    const app = APP_OF_PACKAGE[info.id];
    const build = Number.parseInt(info.build, 10);
    if (!app || !Number.isFinite(build)) return null;
    return { app, version: info.version, build };
  } catch {
    return null;
  }
}

export const isOutdated = (i: Installed) => i.build < LATEST_APK.build;
export const needsReinstall = (i: Installed) => i.build < FIRST_SIGNED_BUILD;

// Identifiant de ce téléphone pour la page Versions des applis (une ligne par appli et par téléphone).
const DEVICE_KEY = "zedeka-device-id";
export function deviceId(): string {
  try {
    let id = window.localStorage.getItem(DEVICE_KEY);
    if (!id || !/^[\w-]{8,64}$/.test(id)) {
      id = typeof crypto.randomUUID === "function" ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
      window.localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return "sans-stockage";
  }
}

export type UpdateLevel = "IMPORTANT" | "DISCRET" | "AUCUN";
export type VersionReport = { deviceId: string; version: string; build: number; platform: "android" };
