import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { tr } from "@/lib/i18n";

// Applications Android et iOS (coques Capacitor de mobile/) : le site y tourne tel quel, et y trouve en plus
// les notifications Firebase (plugin @capacitor-firebase/messaging installé dans l'application).

export const isNativeApp = () => typeof window !== "undefined" && Capacitor.isNativePlatform();
export const nativePlatform = () => Capacitor.getPlatform() as "android" | "ios" | "web";
// Appli Zedeka Équipe (mobile/equipe, livreurs salariés) : même site /livreur que l'appli Zedeka Livreur, reconnue
// à la fin de son agent utilisateur (appendUserAgent de capacitor.config.json).
// Vue « Équipe » : dans l'appli Zedeka Équipe, ou dans un onglet du navigateur ouvert par le lien web /equipe
// (marque gardée pour l'onglet seulement : l'Admin complet reste intact dans les autres onglets).
export const TEAM_TAB_KEY = "zedeka.teamApp";
export const inTeamApp = () => {
  if (typeof navigator === "undefined") return false;
  if (navigator.userAgent.includes("ZedekaEquipe")) return true;
  try {
    return sessionStorage.getItem(TEAM_TAB_KEY) === "1";
  } catch {
    return false;
  }
};

// Modules natifs que l'appli a annoncés à la page (pont Capacitor, window.Capacitor.PluginHeaders). Liste vide dans
// l'appli : la page n'a pas reçu le pont, les plugins (imprimante, alertes, version) sont alors introuvables.
type CapWindow = Window & { Capacitor?: { PluginHeaders?: { name: string }[] } };
export const nativePluginNames = (): string[] =>
  typeof window === "undefined" ? [] : ((window as CapWindow).Capacitor?.PluginHeaders ?? []).map((h) => h.name);

type Permission = { receive: "granted" | "denied" | "prompt" | "prompt-with-rationale" };
type Notification = { data?: { url?: string } };

interface FirebaseMessagingPlugin {
  checkPermissions(): Promise<Permission>;
  requestPermissions(): Promise<Permission>;
  getToken(): Promise<{ token: string }>;
  deleteToken(): Promise<void>;
  createChannel(channel: { id: string; name: string; description?: string; importance?: 1 | 2 | 3 | 4 | 5; vibration?: boolean; visibility?: -1 | 0 | 1 }): Promise<void>;
  addListener(event: "notificationActionPerformed", fn: (e: { notification: Notification }) => void): Promise<PluginListenerHandle>;
  addListener(event: "notificationReceived", fn: (e: { notification: Notification }) => void): Promise<PluginListenerHandle>;
  addListener(event: "tokenReceived", fn: (e: { token: string }) => void): Promise<PluginListenerHandle>;
}

export const FirebaseMessaging = registerPlugin<FirebaseMessagingPlugin>("FirebaseMessaging");

// Appli installée sans le module des notifications (ancienne version) : aucune alerte ne peut arriver sur cet
// appareil. Vu le 30 décembre 2026 sur une tablette restaurant (« FirebaseMessaging plugin is not implemented »).
export const nativeAlertsMissing = () => isNativeApp() && !Capacitor.isPluginAvailable("FirebaseMessaging");

// Application Android 2.1 et plus : elle fait sonner les appels entrants elle-même (sonnerie du téléphone répétée,
// écran d'appel par-dessus l'écran verrouillé), même fermée. Le dire au serveur avec le jeton Firebase (ringer).
export const hasCallRinger = () => isNativeApp() && nativePlatform() === "android" && Capacitor.isPluginAvailable("ZedekaRinger");

// Le canal des alertes, au même nom que dans l'API (backend/src/fcm.ts) : son, vibration, visible écran verrouillé.
export async function createAlertChannel() {
  if (nativePlatform() !== "android") return;
  await FirebaseMessaging.createChannel({ id: "alertes", name: tr("Alertes Zedeka"), description: tr("Commandes, courses et suivi de livraison"), importance: 5, vibration: true, visibility: 1 });
}

// Toucher une notification ouvre la page qu'elle désigne (sur le même site seulement).
export function openNotificationTarget() {
  if (!isNativeApp() || nativeAlertsMissing()) return () => {};
  const handle = FirebaseMessaging.addListener("notificationActionPerformed", ({ notification }) => {
    const url = notification.data?.url;
    if (url && url.startsWith("/") && !url.startsWith("//")) window.location.assign(url);
  });
  return () => {
    handle.then((h) => h.remove()).catch(() => {});
  };
}

// Notification reçue alors que l'application est au premier plan : l'écran ouvert se met à jour tout de suite.
export function onForegroundNotification(fn: (url: string | undefined) => void) {
  if (!isNativeApp() || nativeAlertsMissing()) return () => {};
  let handle: Promise<PluginListenerHandle | null>;
  try {
    handle = FirebaseMessaging.addListener("notificationReceived", ({ notification }) => fn(notification.data?.url)).catch(() => null);
  } catch {
    return () => {};
  }
  return () => {
    handle.then((h) => h?.remove()).catch(() => {});
  };
}
