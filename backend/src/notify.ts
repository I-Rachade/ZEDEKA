import type { PrismaClient } from "@prisma/client";
import type { FcmSender } from "./fcm.js";
import { sendWebPush, type VapidKeys } from "./webPush.js";
import { MASTER, notificationCategoriesFor, type NotificationCategory } from "./team.js";

// Notifications vers les partenaires et l'admin : Web Push sur les navigateurs abonnés, Firebase (FCM) sur les
// applications Android et iOS, SMS si un fournisseur est branché (sinon le message est seulement journalisé).

// expiresIn (secondes) : notification inutile après ce délai (offre de course), gardée moins longtemps par Firebase.
// call : appel entrant qui sonne (« ring », jusqu'à until, en ms) ou qui s'arrête (« end » : manqué, annulé, pris par un
// collègue). La nouvelle application Android (ringer) fait sonner l'appel comme un vrai appel, le navigateur répète
// l'alerte jusqu'à until ; « end » remplace la notification qui sonne par une notification muette.
export type CallPush = { call?: "ring" | "end"; until?: number };
export type PushPayload = { title: string; body: string; url: string; tag?: string; alarm?: boolean; id?: string; expiresIn?: number } & CallPush;
export type SmsSender = (phone: string, text: string) => Promise<void>;

export type Notifier = {
  publicKey: string;
  push: (role: string, subject: string, payload: PushPayload) => Promise<number>;
  // Appareils d'un seul compte d'un restaurant (member : id du membre, ou « owner » pour le gérant) : appels et talkie
  // entre équipiers (src/directCall.ts, src/teamVoice.ts).
  pushMember?: (role: string, subject: string, member: string, payload: PushPayload) => Promise<number>;
  // Événement pour l'équipe de l'admin : écrit dans le fil, puis envoyé aux navigateurs des membres dont le rôle
  // reçoit cette catégorie et qui ne l'ont pas coupée.
  staff: (category: NotificationCategory, payload: PushPayload) => Promise<number>;
  sms: (phone: string, text: string) => Promise<void>;
};

// Le serveur envoie une requête à l'adresse de l'abonnement : on n'accepte que les services push des navigateurs,
// sinon un compte pourrait faire appeler par l'API une adresse de son choix (SSRF).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /\.notify\.windows\.com$/, /\.push\.apple\.com$/];

export function isPushService(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && !url.port && PUSH_HOSTS.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

// Les applications Android et iOS s'abonnent avec leur jeton Firebase, enregistré avec ce préfixe à la place de l'adresse.
export const NATIVE_PREFIX = "fcm:";

type Sub = { id: string; endpoint: string; p256dh: string; auth: string; ringer?: boolean };

// Clés VAPID dans les secrets du Worker (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY), compte de service Firebase dans FCM_SERVICE_ACCOUNT.
export function createNotifier(prisma: PrismaClient, opts: { vapid: VapidKeys | null; fcm?: FcmSender | null; sendSms?: SmsSender; silent?: boolean }): Notifier {
  const keys = opts.vapid;
  const fcm = opts.fcm ?? null;

  function send(s: Sub) {
    if (s.endpoint.startsWith(NATIVE_PREFIX)) return (payload: PushPayload) => fcm!(s.endpoint.slice(NATIVE_PREFIX.length), payload, { ringer: Boolean(s.ringer) });
    return (payload: PushPayload) => sendWebPush(keys!, { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(payload));
  }

  // Les anciens abonnements vers une autre adresse sont ignorés, comme ceux dont le service n'est pas configuré.
  // Fin d'un appel : pas pour les anciennes applications (sans sonnerie d'appel), où elle ferait sonner une alerte de plus.
  async function deliver(all: Sub[], payload: PushPayload) {
    const subs = all.filter((s) => (s.endpoint.startsWith(NATIVE_PREFIX) ? Boolean(fcm) && (payload.call !== "end" || Boolean(s.ringer)) : Boolean(keys) && isPushService(s.endpoint)));
    let sent = 0;
    await Promise.all(
      subs.map(async (s) => {
        const result = await send(s)(payload).catch((e) => {
          if (!opts.silent) console.error("push", e);
          return "failed" as const;
        });
        if (result === "sent") sent++;
        // Abonnement expiré ou retiré par le navigateur.
        else if (result === "gone") await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => {});
      }),
    );
    return sent;
  }

  return {
    publicKey: keys?.publicKey ?? "",
    async push(role, subject, payload) {
      if (!keys && !fcm) return 0;
      return deliver(await prisma.pushSubscription.findMany({ where: { role, subject } }), payload);
    },
    async pushMember(role, subject, member, payload) {
      if (!keys && !fcm) return 0;
      return deliver(await prisma.pushSubscription.findMany({ where: { role, subject, member } }), payload);
    },
    async staff(category, payload) {
      const row = await prisma.staffNotification
        .create({ data: { category, title: payload.title, body: payload.body, url: payload.url, alarm: Boolean(payload.alarm) }, select: { id: true } })
        .catch((e) => {
          if (!opts.silent) console.error("notification équipe", e);
          return null;
        });
      if (!keys && !fcm) return 0;
      const subs = await prisma.pushSubscription.findMany({ where: { role: "admin" } });
      const subjects = [...new Set(subs.map((s) => s.subject))];
      if (!subjects.length) return 0;
      const [members, prefs] = await Promise.all([
        prisma.teamMember.findMany({ where: { id: { in: subjects }, active: true }, select: { id: true, role: true } }),
        prisma.staffNotificationPrefs.findMany({ where: { subject: { in: subjects } } }),
      ]);
      const roles = new Map<string, string>(members.map((m) => [m.id, m.role]));
      roles.set("admin", MASTER.role);
      const muted = new Map(prefs.map((p) => [p.subject, parseMuted(p.muted)]));
      // Compte désactivé ou supprimé : plus rien.
      const allowed = (subject: string) => {
        const role = roles.get(subject);
        return Boolean(role) && notificationCategoriesFor(role!).includes(category) && !muted.get(subject)?.includes(category);
      };
      return deliver(
        subs.filter((s) => allowed(s.subject) && (!s.alarmOnly || isCritical(category, payload))),
        { ...payload, tag: payload.tag ?? category, id: row?.id },
      );
    },
    async sms(phone, text) {
      if (opts.sendSms) await opts.sendSms(phone, text);
      // Jamais le texte dans les journaux : il peut contenir un code de connexion ou de mot de passe.
      else if (!opts.silent) console.warn(`[SMS non envoyé, aucun fournisseur] …${phone.slice(-2)}`);
    },
  };
}

// Alerte critique : urgente (alarme) ou technique (panne, anomalie, faille). Seules celles-ci partent vers un appareil
// réglé sur « alertes critiques seulement ».
export function isCritical(category: NotificationCategory, payload: Pick<PushPayload, "alarm">): boolean {
  return Boolean(payload.alarm) || category === "TECH";
}

// Pour les tests : ne fait rien.
export const silentNotifier: Notifier = { publicKey: "", push: async () => 0, staff: async () => 0, sms: async () => {} };

// Catégories coupées par un membre, enregistrées en JSON.
export function parseMuted(text: string | null | undefined): string[] {
  try {
    const value = JSON.parse(text ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}
