"use client";

import { Capacitor, registerPlugin } from "@capacitor/core";
import { isNativeApp, nativePlatform } from "@/lib/native";
import { toBase64, type PaperWidth } from "./escpos";

// Imprimantes de tickets réglées sur CET appareil (téléphone, tablette, borne) : une imprimante Bluetooth est
// appairée à un appareil, une imprimante USB y est branchée, donc le réglage reste sur l'appareil (localStorage).
// L'envoi passe par le plugin natif ZedekaPrinter des applis Android Restaurant, Marchand et Borne (2.3.0 et plus).
// Hors appli (navigateur d'un PC), on garde l'impression du navigateur (imprimante installée sur le PC).

export type Link = "network" | "bluetooth" | "usb";
// cuisine : ticket cuisine sans prix ; recu : bon de commande, reçu de caisse, ticket de la borne.
export type Role = "cuisine" | "recu";

export type SavedPrinter = {
  id: string;
  name: string;
  link: Link;
  address: string; // IP (réseau), adresse MAC (Bluetooth) ou « fabricant:produit » (USB)
  port: number;
  width: PaperWidth;
  roles: Role[];
  copies: number;
  // Restaurant : chaque commande acceptée sort toute seule sur cette imprimante (rôle cuisine).
  auto?: boolean;
  autoSince?: string; // seules les commandes acceptées après ce moment sortent seules (pas l'arriéré)
  // Caisse : ouvre le tiroir-caisse branché sur l'imprimante à chaque vente en espèces.
  drawer?: boolean;
};

export type FoundDevice = { name: string; address: string };

interface PrinterPlugin {
  info(): Promise<{ version: number; bluetooth: boolean; usb: boolean }>;
  listBluetooth(): Promise<{ devices: FoundDevice[] }>;
  listUsb(): Promise<{ devices: FoundDevice[] }>;
  print(o: { kind: Link; address: string; port?: number; data: string }): Promise<void>;
}

const Plugin = registerPlugin<PrinterPlugin>("ZedekaPrinter");

export const LINK_LABEL: Record<Link, string> = { network: "Wi-Fi ou Ethernet", bluetooth: "Bluetooth", usb: "USB" };

// L'appli installée sait-elle imprimer elle-même ? (Android 2.3.0 et plus, Restaurant, Marchand, Borne.)
export const canPrintDirect = () => isNativeApp() && nativePlatform() === "android" && Capacitor.isPluginAvailable("ZedekaPrinter");

const KEY = "zedeka-printers";

export function loadPrinters(): SavedPrinter[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? (list as SavedPrinter[]).filter((p) => p && p.id && p.link && p.address) : [];
  } catch {
    return [];
  }
}

export function savePrinters(list: SavedPrinter[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
  window.dispatchEvent(new Event("zedeka:printers"));
}

export const printersFor = (role: Role) => (canPrintDirect() ? loadPrinters().filter((p) => p.roles.includes(role)) : []);
export const hasPrinterFor = (role: Role) => printersFor(role).length > 0;

export const listBluetooth = () => Plugin.listBluetooth().then((r) => r.devices);
export const listUsb = () => Plugin.listUsb().then((r) => r.devices);

export async function sendTo(p: SavedPrinter, bytes: Uint8Array) {
  const data = toBase64(bytes);
  for (let i = 0; i < Math.max(1, Math.min(p.copies || 1, 5)); i++) await Plugin.print({ kind: p.link, address: p.address, port: p.port, data });
}

// Imprime sur toutes les imprimantes de ce rôle ; le ticket est fait pour la largeur de chacune.
// Renvoie false s'il n'y en a aucune (l'écran garde alors l'impression du navigateur).
export async function printRole(role: Role, make: (p: SavedPrinter) => Uint8Array): Promise<boolean> {
  const targets = printersFor(role);
  if (!targets.length) return false;
  const errors: string[] = [];
  for (const p of targets) {
    try {
      await sendTo(p, make(p));
    } catch (e) {
      errors.push(`${p.name} : ${(e as Error).message}`);
    }
  }
  if (errors.length) throw new Error(errors.join("\n"));
  return true;
}

// Bouton « Imprimer » : imprimante de tickets si l'appareil en a une, sinon impression du navigateur.
export async function printOrBrowser(role: Role, make: (p: SavedPrinter) => Uint8Array) {
  if (!(await printRole(role, make))) window.print();
}

export const newPrinterId = () => [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");
