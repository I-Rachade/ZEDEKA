import { notifyExpiringIds } from "./idExpiry.js";
import { env, waitUntil } from "cloudflare:workers";
import { httpServerHandler } from "cloudflare:node";
import { internalRequest } from "./internalRequest.js";
import { adminAccess } from "./access.js";
import { escalateUnanswered, watchStuckOrders } from "./alerts.js";
import { remindTableCalls } from "./tableCalls.js";
import { configureRoadPricing, createApp, type AppConfig } from "./app.js";
import { createFront } from "./front.js";
import { createPrisma } from "./db.js";
import { sweepLocationRequests } from "./locationRequest.js";
import { createFcmSender, parseServiceAccount } from "./fcm.js";
import { createNotifier } from "./notify.js";
import { cloudflareSender, type SendEmailBinding } from "./email.js";
import { diditVerifier } from "./otp.js";
import { autoOffline, expireAssignments } from "./routes/driverApp.js";
import { autoCloseDeliveries } from "./receipt.js";
import { autoDispatch } from "./autoDispatch.js";
import { favoriteDispatch } from "./favorites.js";
import { runScheduledPickups } from "./scheduledPickup.js";
import { backupDatabase, isBackupTime } from "./backup.js";
import { pruneSyncLog } from "./routes/localServer.js";
import { runPlannedMeals } from "./plannedMeals.js";
import { closeExpiredGroups } from "./routes/companyRoutes.js";
import { remindLeases } from "./lease.js";
import { remindCashRemit } from "./cashRemit.js";
import { chargeStorage } from "./logistics.js";
import { runSchoolTrips } from "./school.js";
import { purgeExpiredData } from "./retention.js";
import { createMetrics, firstRequestFlag } from "./apiMetrics.js";
import { checkPerfAlerts } from "./perfReport.js";
import { createErrorLog } from "./errorLog.js";
import { onlineCounter, sampleOnline, type OnlineCounter } from "./techSamples.js";
import { retryTransient } from "./retryTransient.js";
import { dispatchRepoReport, reportIsStale } from "./repoReport.js";
import { alertAnomalies, detectAnomalies, probeApi, sampleActivity } from "./techInsights.js";
import { alertAudit, runAudit, type AuditConfig } from "./securityAudit.js";
import { advanceAllRides } from "./zed.js";
import { r2Store } from "./storage.js";
import { Osrm, osrmPrimary } from "./osrm.js";
import { Live } from "./liveHub.js";
import { cloudflareIce } from "./voiceCall.js";
import { channelOf, readLiveTicket, withLive, type LivePublisher } from "./live.js";
import { DEFAULT_ROUTING_URL, withFallback } from "./routing.js";
import { isMapPath, serveMap, syncMap } from "./mapTiles.js";
import { runPartnerApi } from "./partnerApi.js";
import { fedapayProvider } from "./payments/fedapay.js";
import { sweepPayments } from "./payments/service.js";
import { getWalletConfig, reconcileWallets } from "./wallet.js";
import { sweepCustomerWallets } from "./walletCustomer.js";
import { birdSender, birdTemplateSender } from "./bird.js";
import { birdTemplates, DEFAULT_DAILY_LIMIT, runBroadcasts } from "./broadcasts.js";
import type { BroadcastConfig } from "./routes/adminBroadcasts.js";
import { syncOpenLives, type LiveInvite } from "./liveSale.js";
import { TiktokLive, tiktokReader } from "./liveReader.js";
import { claudeAnalyzer } from "./liveIntent.js";
import { parseBotMode } from "./routes/birdWebhook.js";
import { pointFromLink } from "./places.js";
import { sweepPayouts } from "./walletPayout.js";
import { sweepEarnings, sweepSplits } from "./walletSplit.js";
import { getSettings } from "./util.js";

// Classe du serveur d'itinéraires (Cloudflare Containers), déclarée dans wrangler.jsonc.
export { Osrm };
// Temps réel des écrans (WebSocket), déclaré dans wrangler.jsonc.
export { Live };
// Lecteur des commentaires d'un live TikTok (Vente en live, Cloudflare Containers), déclaré dans wrangler.jsonc.
export { TiktokLive };

// API Zedeka sur Cloudflare Workers : l'application Express tourne telle quelle grâce à nodejs_compat.
// Pas d'adresse publique : le site (zedeka.poinderecharge.com) lui passe /api/* par une liaison de service.

export type Env = {
  DB: D1Database;
  MEDIA: R2Bucket;
  FRONTEND_ORIGIN?: string;
  ZEDEKA_WHATSAPP?: string;
  ADMIN_PASSWORD?: string;
  // « off » : le mot de passe maître n'ouvre plus l'admin (comptes nominatifs seulement).
  ADMIN_MASTER_LOGIN?: string;
  ADMIN_SECRET?: string;
  OTP_DEV_CODES?: string;
  // « beta » sur Zedeka Beta (wrangler.jsonc > env.beta) ; absent en production.
  ZEDEKA_ENV?: string;
  // Version du Worker qui répond (wrangler.jsonc > version_metadata) : blue-green, savoir si c'est le bleu ou le vert.
  CF_VERSION_METADATA?: WorkerVersionMetadata;
  DIDIT_API_KEY?: string;
  // Canal des codes : « sms » pour forcer le SMS ; sinon WhatsApp d'abord, SMS en secours (Didit).
  DIDIT_CHANNEL?: string;
  // « off » : prix des livraisons à vol d'oiseau, sans serveur d'itinéraires (tests de bout en bout).
  ROAD_PRICING?: string;
  // E-mails des codes « PIN oublié » (Cloudflare Email Service) et adresse d'expédition, ex. « Zedeka <noreply@zedeka.poinderecharge.com> ».
  EMAIL?: SendEmailBinding;
  EMAIL_FROM?: string;
  // Appel dans l'appli client ↔ livreur : clé TURN de Cloudflare Realtime (tableau de bord > Realtime > TURN).
  // TURN_KEY_ID (variable) et TURN_KEY_API_TOKEN (secret). Absents : STUN seul, la voix ne passe pas sur certains réseaux.
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_CONTACT?: string;
  // JSON du compte de service Firebase : notifications des applications Android et iOS.
  FCM_SERVICE_ACCOUNT?: string;
  // Serveur d'itinéraires de Zedeka (OSRM du Togo dans Cloudflare Containers, src/osrm.ts).
  OSRM?: DurableObjectNamespace<Osrm>;
  LIVE?: DurableObjectNamespace<Live>;
  // Vente en live, étape 2 : lecteur des commentaires du live (src/liveReader.ts). EULER_API_KEY (secret, facultatif) :
  // clé Euler Stream pour la signature des connexions TikTok, si la limite gratuite ne suffit plus.
  TIKTOK_LIVE?: DurableObjectNamespace<TiktokLive>;
  EULER_API_KEY?: string;
  // Clé de l'API Claude (secret) : analyse des commentaires du live par l'IA. Absente : analyse par mots clés.
  ANTHROPIC_API_KEY?: string;
  // Autre serveur compatible OSRM, prioritaire sur le nôtre s'il est défini (ex. pour un essai).
  ROUTING_URL?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ADMIN_ACCESS_REQUIRED?: string;
  ADMIN_EMAILS?: string;
  // Parc mobile (MDM) : adresse de la console (Worker zedeka-mdm) et secret partagé, posé par le workflow « Déployer le parc mobile ».
  MDM_URL?: string;
  MDM_SSO_SECRET?: string;
  // Liaison de service vers zedeka-mdm (wrangler.jsonc > services) : départ d'un membre de l'équipe.
  MDM?: Fetcher;
  // Limites par adresse IP (wrangler.jsonc, « ratelimits »).
  LOGIN_LIMITER?: RateLimit;
  OTP_LIMITER?: RateLimit;
  LOOKUP_LIMITER?: RateLimit;
  FORMS_LIMITER?: RateLimit;
  APPLY_LIMITER?: RateLimit;
  IP_BURST_LIMITER?: RateLimit;
  PARTNER_LIMITER?: RateLimit;
  // Dépôt GitHub dont la branche « bilan » porte le rapport du workflow « Bilan quotidien » (défaut : I-Rachade/ZEDEKA).
  GITHUB_REPO?: string;
  // Jeton GitHub à grain fin (ce dépôt seulement, « Actions : lecture et écriture ») : lance le workflow « Bilan
  // quotidien » à 5 h 30, GitHub lançant le sien avec des heures de retard (src/repoReport.ts). Facultatif.
  GITHUB_DISPATCH_TOKEN?: string;
  // Paiement mobile money (src/payments) par FedaPay : clé secrète (sk_sandbox_… ou sk_live_…) et clé du webhook
  // (Workbench > Webhooks, adresse https://<site>/api/payments/webhook/fedapay). FEDAPAY_ENV=live pour l'argent réel.
  // Noms des réseaux chez FedaPay, à changer seulement si FedaPay les nomme autrement.
  FEDAPAY_SECRET_KEY?: string;
  FEDAPAY_WEBHOOK_SECRET?: string;
  FEDAPAY_ENV?: string;
  FEDAPAY_MODE_MIXX?: string;
  FEDAPAY_MODE_FLOOZ?: string;
  // Robot WhatsApp par Bird (src/whatsappBot.ts) : clé d'API (secret), secret du webhook (whsec_…, secret),
  // numéro d'envoi (+22878278744), région (us1 ou eu1, déduite de la clé sinon). BIRD_BOT : « off » (défaut, rien
  // n'est envoyé), « test » (seulement aux numéros de BIRD_BOT_TEST_NUMBERS, séparés par des virgules) ou « on ».
  BIRD_API_KEY?: string;
  BIRD_WEBHOOK_SECRET?: string;
  BIRD_WHATSAPP_FROM?: string;
  BIRD_REGION?: string;
  BIRD_BOT?: string;
  BIRD_BOT_TEST_NUMBERS?: string;
  // Vente en live : modèle WhatsApp approuvé par Meta (slug Bird, variables « boutique » et « code »). Vide : pas d'envoi.
  BIRD_LIVE_TEMPLATE?: string;
  // Envois groupés : personnes jointes au plus par 24 h (limite WhatsApp du numéro, 250 au départ).
  BIRD_DAILY_LIMIT?: string;
};

const config = env as unknown as Env;
// Signal « commande changée » vers les écrans ouverts (src/live.ts), envoyé en arrière-plan.
const publish: LivePublisher = (channels) => {
  if (!config.LIVE || !channels.length) return;
  waitUntil(config.LIVE.getByName("hub").publish(channels).catch((e) => console.error("temps réel", e)));
};
const prisma = withLive(createPrisma(config.DB), publish, (p) => waitUntil(p));
const vapid =
  config.VAPID_PUBLIC_KEY && config.VAPID_PRIVATE_KEY
    ? { publicKey: config.VAPID_PUBLIC_KEY, privateKey: config.VAPID_PRIVATE_KEY, contact: config.VAPID_CONTACT ?? "mailto:contact@zedeka.tg" }
    : null;
const fcmAccount = parseServiceAccount(config.FCM_SERVICE_ACCOUNT);
const baseNotifier = createNotifier(prisma, { vapid, fcm: fcmAccount ? createFcmSender(fcmAccount) : null });
// Les notifications partent souvent sans être attendues (`void notifier.push(...)`) pour ne pas retarder la réponse.
// Sur Workers, un travail non attendu peut être coupé dès la réponse envoyée : waitUntil le garde en vie jusqu'au bout,
// sinon le client ne reçoit l'étape (commande acceptée, livreur en route, livrée) qu'à son prochain rechargement.
const keepAlive = <T>(p: Promise<T>): Promise<T> => {
  waitUntil(p.catch(() => {}));
  return p;
};
const notifier: typeof baseNotifier = {
  ...baseNotifier,
  // Une notification réveille aussi les écrans ouverts du destinataire, même sans abonnement aux notifications.
  push: (role, subject, payload) => {
    const channel = channelOf(role, subject);
    if (channel) publish([channel]);
    return keepAlive(baseNotifier.push(role, subject, payload));
  },
  // Deux signaux : tout de suite (écrans de commande, de liste), puis une fois la notification écrite en base, pour que
  // la cloche de l'admin, qui ne se relit plus qu'une fois par minute quand le temps réel est ouvert, la voie aussitôt.
  staff: (category, payload) => {
    publish(["admin"]);
    return keepAlive(baseNotifier.staff(category, payload).finally(() => publish(["admin"])));
  },
  sms: (phone, text) => keepAlive(baseNotifier.sms(phone, text)),
};

const files = r2Store(config.MEDIA);
// Performance de l'API (page « Performance » de l'admin) : compteurs en mémoire, ajoutés dans D1 en arrière-plan.
const metrics = createMetrics(prisma, { background: (p) => waitUntil(p) });
// Journal des erreurs de l'écran technique : chaque nouvelle erreur réveille l'écran (canal « tech »).
const errorLog = createErrorLog(prisma, { background: (p) => waitUntil(p), onWritten: () => publish(["tech"]) });
// Utilisateurs en ligne (écran technique) : comptes connectés au Durable Object Live et livreurs en service.
const online: OnlineCounter | undefined = config.LIVE ? onlineCounter(prisma, () => config.LIVE!.getByName("hub").online()) : undefined;
// Erreur d'une tâche du cron : journal de la console et journal des erreurs de l'écran technique.
const cronFailed = (task: string) => (e: unknown) => {
  console.error(task, e);
  errorLog.record({ source: "cron", route: task, status: 0, message: e instanceof Error ? `${e.name}: ${e.message}` : String(e) });
};

// Battement du cron (une fois par minute) : la base répond-elle, et en combien de temps. Sert à la disponibilité.
async function heartbeat() {
  const t0 = Date.now();
  const ok = await prisma.$queryRawUnsafe("SELECT 1").then(
    () => true,
    () => false,
  );
  await metrics.heartbeat(ok, Date.now() - t0);
  await Promise.all([metrics.flush(), errorLog.flush()]);
}

// Bilan quotidien de sécurité et d'état (src/securityAudit.ts) : à 6 h (heure de Lomé, UTC) et depuis l'admin.
const audit: AuditConfig = {
  origin: config.FRONTEND_ORIGIN ?? "https://zedeka.poinderecharge.com",
  ciReportUrl: `https://raw.githubusercontent.com/${config.GITHUB_REPO ?? "I-Rachade/ZEDEKA"}/bilan/bilan.json`,
  limiters: {
    connexion: Boolean(config.LOGIN_LIMITER),
    "codes SMS": Boolean(config.OTP_LIMITER),
    recherches: Boolean(config.LOOKUP_LIMITER),
    formulaires: Boolean(config.FORMS_LIMITER),
    candidatures: Boolean(config.APPLY_LIMITER),
    rafales: Boolean(config.IP_BURST_LIMITER),
    "API partenaires": Boolean(config.PARTNER_LIMITER),
  },
};
// Toutes les 5 minutes : tests de santé de l'API, relevés d'activité, puis anomalies (alerte si grave).
async function healthRound(at: number) {
  await Promise.all([probeApi(prisma, { origin: audit.origin, errorLog }, at), sampleActivity(prisma, at)]);
  const anomalies = await detectAnomalies(prisma, new Date(at));
  if (anomalies.length) publish(["tech"]);
  await alertAnomalies(prisma, notifier, anomalies, new Date(at));
}

// 7 h : si le rapport du dépôt manquait au bilan de 6 h ou datait de la veille (workflow GitHub en retard), on refait
// le bilan du jour.
async function retryAuditWithoutReport() {
  const now = new Date();
  const today = await prisma.securityAudit.findUnique({ where: { day: now.toISOString().slice(0, 10) }, select: { ci: true } });
  if (!today || !reportIsStale(today.ci, now)) return;
  // Sans jeton, le rapport du jour n'arrive que l'après-midi : refaire le bilan relirait celui de la veille.
  if (today.ci && !config.GITHUB_DISPATCH_TOKEN) return;
  await dailyAudit();
}

// 5 h 30 : lance le workflow du dépôt, pour que son rapport soit prêt au bilan de 6 h.
async function dispatchReport() {
  if (!config.GITHUB_DISPATCH_TOKEN) return;
  const refused = await dispatchRepoReport(config.GITHUB_DISPATCH_TOKEN, config.GITHUB_REPO ?? "I-Rachade/ZEDEKA");
  if (refused) throw new Error(`GitHub a refusé de lancer le bilan du dépôt : ${refused}`);
}

// 6 h 30 : le bilan de 6 h a lu un rapport de la veille (lancement de 5 h 30 refusé ou workflow en retard) ? On relance
// le workflow une fois, pour que le bilan refait à 7 h ait le rapport du jour.
async function redispatchStaleReport() {
  if (!config.GITHUB_DISPATCH_TOKEN) return;
  const now = new Date();
  const today = await prisma.securityAudit.findUnique({ where: { day: now.toISOString().slice(0, 10) }, select: { ci: true } });
  if (today && reportIsStale(today.ci, now)) await dispatchReport();
}

async function dailyAudit() {
  const result = await runAudit(prisma, audit);
  await alertAudit(prisma, notifier, result);
}

// Sans les deux secrets FedaPay, le paiement mobile money reste coupé (rien n'est proposé au client).
const payments =
  config.FEDAPAY_SECRET_KEY && config.FEDAPAY_WEBHOOK_SECRET
    ? fedapayProvider({
        secretKey: config.FEDAPAY_SECRET_KEY,
        webhookSecret: config.FEDAPAY_WEBHOOK_SECRET,
        live: config.FEDAPAY_ENV === "live",
        modes: { ...(config.FEDAPAY_MODE_MIXX ? { MIXX: config.FEDAPAY_MODE_MIXX } : {}), ...(config.FEDAPAY_MODE_FLOOZ ? { FLOOZ: config.FEDAPAY_MODE_FLOOZ } : {}) },
      })
    : null;

const PORT = 8080;
// Vente en live : code envoyé à l'acheteur qui a laissé son numéro, avec le modèle Meta, selon le réglage du robot.
const liveInvite: LiveInvite | null = (() => {
  const mode = parseBotMode(config.BIRD_BOT);
  if (!config.BIRD_LIVE_TEMPLATE || !config.BIRD_API_KEY || !config.BIRD_WHATSAPP_FROM || mode === "off") return null;
  const send = birdTemplateSender({ apiKey: config.BIRD_API_KEY, from: config.BIRD_WHATSAPP_FROM, region: config.BIRD_REGION });
  const tests = (config.BIRD_BOT_TEST_NUMBERS ?? "").split(",").map((n) => n.replace(/\D/g, "")).filter(Boolean);
  const slug = config.BIRD_LIVE_TEMPLATE;
  return async (phone, vars) => {
    if (mode === "test" && !tests.includes(phone.replace(/\D/g, ""))) throw new Error("Robot en mode test : numéro hors de la liste d'essai");
    await send(phone, slug, vars);
  };
})();
// Envois groupés WhatsApp (src/broadcasts.ts) : modèles lus dans Bird, envoi par le cron après validation du directeur.
const broadcasts: BroadcastConfig | null = config.BIRD_API_KEY
  ? {
      templates: birdTemplates({ apiKey: config.BIRD_API_KEY, region: config.BIRD_REGION }),
      send: config.BIRD_WHATSAPP_FROM
        ? (to, slug, language, params) => birdTemplateSender({ apiKey: config.BIRD_API_KEY!, from: config.BIRD_WHATSAPP_FROM!, region: config.BIRD_REGION, language })(to, slug, params)
        : null,
      mode: parseBotMode(config.BIRD_BOT),
      testNumbers: (config.BIRD_BOT_TEST_NUMBERS ?? "").split(",").map((n) => n.trim()).filter(Boolean),
      dailyLimit: Number(config.BIRD_DAILY_LIMIT) > 0 ? Number(config.BIRD_DAILY_LIMIT) : DEFAULT_DAILY_LIMIT,
    }
  : null;
const liveOpts = {
  invite: liveInvite,
  reader: config.TIKTOK_LIVE ? tiktokReader(config.TIKTOK_LIVE) : null,
  analyzer: config.ANTHROPIC_API_KEY ? claudeAnalyzer(config.ANTHROPIC_API_KEY) : null,
};
const appConfig: AppConfig = {
  calls: { publish, ice: config.TURN_KEY_ID && config.TURN_KEY_API_TOKEN ? cloudflareIce(config.TURN_KEY_ID, config.TURN_KEY_API_TOKEN) : undefined },
  payments,
  liveInvite,
  broadcasts,
  liveReader: liveOpts.reader,
  liveAnalyzer: liveOpts.analyzer,
  ...(config.BIRD_WEBHOOK_SECRET
    ? {
        whatsappBot: {
          webhookSecret: config.BIRD_WEBHOOK_SECRET,
          send: config.BIRD_API_KEY && config.BIRD_WHATSAPP_FROM ? birdSender({ apiKey: config.BIRD_API_KEY, from: config.BIRD_WHATSAPP_FROM, region: config.BIRD_REGION }) : null,
          mode: parseBotMode(config.BIRD_BOT),
          testNumbers: (config.BIRD_BOT_TEST_NUMBERS ?? "").split(",").map((n) => n.trim()).filter(Boolean),
          resolvePoint: (text: string) => pointFromLink(text),
          postOrder: postOrderInside,
        },
      }
    : {}),
  metrics,
  errorLog,
  online,
  audit,
  notifier,
  frontendOrigin: config.FRONTEND_ORIGIN ?? "https://zedeka.poinderecharge.com",
  zedekaWhatsapp: config.ZEDEKA_WHATSAPP ?? "",
  adminPassword: config.ADMIN_PASSWORD ?? "",
  adminMasterLogin: config.ADMIN_MASTER_LOGIN !== "off",
  adminSecret: config.ADMIN_SECRET ?? "",
  files,
  access: adminAccess(config),
  mdm: {
    url: config.MDM_URL ?? "https://zedeka-mdm.poinderecharge.com",
    ssoSecret: config.MDM_SSO_SECRET ?? "",
    fetcher: config.MDM ? (url, init) => config.MDM!.fetch(url, init) : undefined,
  },
  // Codes de connexion via Didit (secret DIDIT_API_KEY) : WhatsApp d'abord, SMS en secours ; DIDIT_CHANNEL=sms pour le SMS seul.
  phoneVerifier: config.DIDIT_API_KEY ? diditVerifier(config.DIDIT_API_KEY, undefined, config.DIDIT_CHANNEL === "sms" ? "sms" : "whatsapp") : undefined,
  // Codes affichés à l'écran tant qu'aucun fournisseur SMS n'est branché : seulement si OTP_DEV_CODES=true.
  otpDevCodes: config.OTP_DEV_CODES === "true",
  roadPricing: config.ROAD_PRICING !== "off",
  // Accueil et carte des restaurants gardés 20 s en mémoire (vidé à chaque modification reçue par cette instance).
  catalogCacheMs: 20_000,
  // Itinéraires : ROUTING_URL s'il est défini, sinon notre serveur OSRM (secours : serveur public de démonstration).
  ...(config.ROUTING_URL
    ? { routingUrl: config.ROUTING_URL }
    : config.OSRM
      ? { routingUrl: "http://osrm", routeFetcher: withFallback(osrmPrimary(config.OSRM), DEFAULT_ROUTING_URL), routeTimeoutMs: 40_000 }
      : {}),
  emailSender: config.EMAIL && config.EMAIL_FROM ? cloudflareSender(config.EMAIL, config.EMAIL_FROM, config.FRONTEND_ORIGIN) : undefined,
  limiters: {
    login: config.LOGIN_LIMITER,
    otp: config.OTP_LIMITER,
    lookup: config.LOOKUP_LIMITER,
    forms: config.FORMS_LIMITER,
    applications: config.APPLY_LIMITER,
    ipBurst: config.IP_BURST_LIMITER,
    partner: config.PARTNER_LIMITER,
  },
};
// Le cron calcule aussi des distances par la route : réglé dès le démarrage, même sans Express.
configureRoadPricing(appConfig);
// Un seul drapeau « première réponse de l'instance » pour Hono et Express (mesure des démarrages, src/apiMetrics.ts).
const firstRequest = firstRequestFlag();

// Express n'est construit qu'à la première requête qu'il doit servir (src/front.ts) : les routes déjà passées à
// Hono répondent sans attendre la construction de ses ~70 routeurs.
let expressHandler: ReturnType<typeof httpServerHandler> | null = null;
function express(): ReturnType<typeof httpServerHandler> {
  if (!expressHandler) {
    // Le serveur est passé directement (et non par son port) : il répond dès cette requête, sans attendre son écoute.
    // (Types de Node et de Workers légèrement différents pour address() : même objet.)
    expressHandler = httpServerHandler(createApp(prisma, { ...appConfig, firstRequest }).listen(PORT) as never);
  }
  return expressHandler;
}
const noCtx = { waitUntil: () => {}, passThroughOnException: () => {} };

// Repas et colis du robot WhatsApp : passés par les routes publiques POST /api/orders et /api/parcels de ce même Worker (mêmes
// contrôles que l'appli), sans sortir sur le réseau. Plafond des formulaires compté par numéro de client.
let lastCtx: ExecutionContext | null = null;
async function postOrderInside(body: unknown, phone: string, path: "/api/orders" | "/api/parcels" = "/api/orders"): Promise<{ status: number; json: Record<string, unknown> }> {
  const origin = config.FRONTEND_ORIGIN ?? "https://zedeka.poinderecharge.com";
  const request = internalRequest(origin, path, body, phone);
  const res = await express().fetch!(request as never, env as never, (lastCtx ?? noCtx) as never);
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

// Connexion temps réel d'un écran : ticket signé obtenu juste avant par une route de l'API (src/live.ts).
function connectLive(request: Request, url: URL): Promise<Response> | Response {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response("WebSocket attendu", { status: 426 });
  if (!config.LIVE) return new Response("Temps réel indisponible", { status: 503 });
  const channels = readLiveTicket(url.searchParams.get("t") ?? "", config.ADMIN_SECRET ?? "");
  if (!channels) return new Response("Ticket invalide", { status: 401 });
  const headers = new Headers({ Upgrade: "websocket", "x-live-channels": channels.join(",") });
  return config.LIVE.getByName("hub").fetch("http://live/", { headers });
}

// Santé de l'API, avec la version qui répond et l'environnement (blue-green : DEPLOIEMENT.md, « Retour arrière »).
function health(): Response {
  const v = config.CF_VERSION_METADATA;
  return Response.json(
    { ok: true, env: config.ZEDEKA_ENV ?? "production", version: v ? { id: v.id, tag: v.tag || null, timestamp: v.timestamp } : null },
    { headers: { "Cache-Control": "no-store" } },
  );
}

// Porte d'entrée Hono : routes migrées servies directement, le reste passé à Express.
const front = createFront(prisma, {
  frontendOrigin: appConfig.frontendOrigin,
  zedekaWhatsapp: appConfig.zedekaWhatsapp,
  secret: appConfig.adminSecret ?? "",
  catalogCacheMs: appConfig.catalogCacheMs,
  limiters: appConfig.limiters,
  notifier,
  mobileMoneyReady: appConfig.payments === undefined ? undefined : !!appConfig.payments,
  metrics,
  errorLog,
  firstRequest,
  fallback: (request, ctx) => express().fetch!(request as never, env as never, (ctx ?? lastCtx ?? noCtx) as never),
});

export default {
  // Tuiles du fond de carte lues directement dans R2 (lectures par plages d'octets), sans passer par Express.
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if ((request.method === "GET" || request.method === "HEAD") && isMapPath(url.pathname)) return serveMap(request, config.MEDIA);
    if (url.pathname === "/api/live") return connectLive(request, url);
    if (url.pathname === "/api/health" && (request.method === "GET" || request.method === "HEAD")) return health();
    lastCtx = ctx;
    return front.fetch(request, env, ctx);
  },
  // Chaque minute (wrangler.jsonc) : relances des restaurants, propositions expirées, attribution automatique, livreurs inactifs,
  // liens de position échus, positions de destinataires à effacer et livraisons sans réponse du client ; une fois
  // par heure, les données dont la durée de conservation est écoulée (src/retention.ts).
  async scheduled(controller: ScheduledController) {
    const minute = new Date(controller.scheduledTime).getUTCMinutes();
    await Promise.allSettled([
      // Battement (disponibilité) puis, toutes les 5 minutes, alertes de performance à l'équipe (catégorie TECH).
      heartbeat()
        .catch(cronFailed("battement"))
        .then(() => (minute % 5 === 3 ? checkPerfAlerts(prisma, notifier) : null))
        .catch(cronFailed("alertes de performance")),
      // Toutes les 5 minutes : utilisateurs en ligne par appli (écran technique).
      minute % 5 === 4 ? retryTransient(() => sampleOnline(prisma, online, controller.scheduledTime)).catch(cronFailed("utilisateurs en ligne")) : null,
      minute % 5 === 1 ? healthRound(controller.scheduledTime).catch(cronFailed("santé de l'API")) : null,
      // Chaque jour à 6 h (heure de Lomé, UTC) : bilan de sécurité et d'état.
      new Date(controller.scheduledTime).getUTCHours() === 6 && minute === 0 ? dailyAudit().catch(cronFailed("bilan quotidien")) : null,
      // Chaque jour à 4 h 10 : journal de synchronisation des serveurs locaux élagué (plus de 30 jours).
      new Date(controller.scheduledTime).getUTCHours() === 4 && minute === 10 ? pruneSyncLog(prisma).catch(cronFailed("serveurs locaux")) : null,
      new Date(controller.scheduledTime).getUTCHours() === 7 && minute === 0 ? retryAuditWithoutReport().catch(cronFailed("bilan quotidien")) : null,
      new Date(controller.scheduledTime).getUTCHours() === 5 && minute === 30 ? dispatchReport().catch(cronFailed("rapport du dépôt")) : null,
      new Date(controller.scheduledTime).getUTCHours() === 6 && minute === 30 ? redispatchStaleReport().catch(cronFailed("rapport du dépôt")) : null,
      escalateUnanswered(prisma, notifier).catch(cronFailed("alertes")),
      // Commandes bloquées (cuisine, sans livreur, pas remise) et repas jamais acceptés annulés (src/alerts.ts).
      watchStuckOrders(prisma, notifier).catch(cronFailed("commandes bloquées")),
      // Paiements mobile money en attente vérifiés ; commandes non payées après 15 min repassées en espèces.
      payments ? sweepPayments(prisma, payments, notifier).catch(cronFailed("paiements mobile money")) : null,
      // Solde client : recharges en attente, crédits manqués, commandes payées au solde annulées ou modifiées.
      // Puis la part des restaurants et marchands (après les remboursements, dont elle dépend) : crédit, ajustement,
      // déblocage à la livraison, annulation (PORTEFEUILLE.md §8, §9).
      sweepCustomerWallets(prisma, payments, notifier)
        .catch(cronFailed("portefeuille clients"))
        .then(() => getWalletConfig(prisma))
        .then(async (s) => {
          await sweepSplits(prisma, notifier, s);
          // Gains des livreurs indépendants sur leur solde, à la livraison.
          await sweepEarnings(prisma, s);
        })
        .catch(cronFailed("part des pros au solde")),
      // Retraits des pros en cours : relus chez le fournisseur, échecs recrédités.
      sweepPayouts(prisma, payments, notifier).catch(cronFailed("retraits du solde")),
      // Rapprochement des soldes avec leur journal, chaque heure (PORTEFEUILLE.md §13).
      minute === 15 ? reconcileWallets(prisma, notifier).catch(cronFailed("rapprochement des soldes")) : null,
      remindTableCalls(prisma, notifier).catch(cronFailed("sonnerie de table")),
      // Propositions expirées d'abord, puis attribution automatique (si activée) des courses revenues.
      // Retraits réservés (rappel 45 min avant, début ou retrait 30 min avant) avant l'attribution, pour qu'une course
      // retirée reparte dans la même minute.
      expireAssignments(prisma, notifier)
        .catch(cronFailed("affectations"))
        .then(() => runScheduledPickups(prisma, notifier))
        .catch(cronFailed("créneaux"))
        // Livreurs favoris des restaurants et marchands d'abord (même si l'attribution automatique est coupée).
        .then(() => favoriteDispatch(prisma, notifier))
        .catch(cronFailed("livreurs favoris"))
        .then(() => autoDispatch(prisma, notifier))
        .catch(cronFailed("attribution automatique")),
      retryTransient(() => autoOffline(prisma)).catch(cronFailed("hors ligne")),
      // Repas planifiés et formule cantine : commandes créées 60 min avant l'heure (src/plannedMeals.ts).
      runPlannedMeals(prisma, notifier).catch(cronFailed("repas planifiés")),
      closeExpiredGroups(prisma, notifier).catch(cronFailed("commandes groupées")),
      advanceAllRides(prisma, notifier).catch(cronFailed("zed")),
      retryTransient(() => sweepLocationRequests(prisma)).catch(cronFailed("positions")),
      autoCloseDeliveries(prisma, notifier).catch(cronFailed("clôtures")),
      // Partenaires API (Asigame Live) : courses rendues, statuts envoyés, courses proposées (src/partnerApi.ts).
      runPartnerApi(prisma, notifier).catch(cronFailed("partenaires API")),
      // Une fois par heure : rappels d'expiration des pièces d'identité des livreurs.
      new Date(controller.scheduledTime).getUTCMinutes() === 5 ? notifyExpiringIds(prisma, notifier).catch(cronFailed("pièces d'identité")) : null,
      // Une fois par heure : leasing de motos (rappels aux livreurs à partir de 7 h, retards signalés à l'équipe).
      // Toutes les 5 minutes : trajets scolaires du jour créés, et trajet pas commencé signalé à l'équipe.
      new Date(controller.scheduledTime).getUTCMinutes() % 5 === 2 ? runSchoolTrips(prisma, notifier).catch(cronFailed("transport scolaire")) : null,
      // Chaque minute : lives TikTok en lecture automatique lus en arrière-plan (onglet Live fermé ou non).
      syncOpenLives(prisma, liveOpts).catch(cronFailed("vente en live")),
      // Chaque minute : envois groupés WhatsApp validés par le directeur, par paquets (src/broadcasts.ts).
      broadcasts ? runBroadcasts(prisma, broadcasts).catch(cronFailed("envois groupés")) : null,
      new Date(controller.scheduledTime).getUTCMinutes() === 10 ? remindLeases(prisma, notifier).catch(cronFailed("leasing")) : null,
      new Date(controller.scheduledTime).getUTCMinutes() === 20 ? remindCashRemit(prisma, notifier).catch(cronFailed("remise des espèces")) : null,
      // Le 1er du mois, une fois par heure (sans double facture) : frais de stockage du mois écoulé à l'entrepôt.
      new Date(controller.scheduledTime).getUTCMinutes() === 20 ? chargeStorage(prisma, new Date(controller.scheduledTime)).catch(cronFailed("stockage")) : null,
      new Date(controller.scheduledTime).getUTCMinutes() === 0 ? purgeExpiredData(prisma, files).catch(cronFailed("conservation")) : null,
      // Dimanche 2 h 40 : toute la base en SQL dans R2 (dossier sauvegardes/), 8 semaines gardées (src/backup.ts).
      isBackupTime(new Date(controller.scheduledTime))
        ? backupDatabase((sql, params = []) => config.DB.prepare(sql).bind(...params).all().then((r) => r.results as Record<string, unknown>[]), config.MEDIA)
            .then((r) => console.log("sauvegarde de la base", r))
            .catch(cronFailed("sauvegarde de la base"))
        : null,
      // Fond de carte : nouvelle version publiée par le workflow « Carte du Togo » recopiée dans R2.
      new Date(controller.scheduledTime).getUTCMinutes() === 30
        ? syncMap(config.MEDIA).then((r) => r === "copiée" && console.log("carte du Togo copiée dans R2")).catch(cronFailed("carte"))
        : null,
    ]);
  },
} satisfies ExportedHandler;
