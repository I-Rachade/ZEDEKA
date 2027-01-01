import { teamOfficeRouter } from "./teamOffice.js";
import type { LiveInvite, LiveReaderFactory } from "./liveSale.js";
import type { LiveAnalyzer } from "./liveIntent.js";
import { configureRoadDistance } from "./roadDistance.js";
import { catalogCache, invalidateCatalog } from "./catalogCache.js";
import { screenRouter } from "./routes/screen.js";
import { vitalsRouter } from "./routes/vitals.js";
import { metricsMiddleware, type FirstRequest, type Metrics } from "./apiMetrics.js";
import { getSettings } from "./util.js";
import "./zodFr.js";
import cors from "cors";
import { readDriverPhotoToken } from "./driverDocuments.js";
import express, { type NextFunction, type Request, type Response } from "express";
import type { PrismaClient } from "@prisma/client";
import { adminRouter } from "./routes/admin.js";
import { localServerRouter } from "./routes/localServer.js";
import type { BroadcastConfig } from "./routes/adminBroadcasts.js";
import { customerRouter } from "./routes/customer.js";
import { groupOrderPublicRouter } from "./routes/companyRoutes.js";
import type { EmailSender } from "./email.js";
import type { PhoneVerifier } from "./otp.js";
import { publicRouter } from "./routes/public.js";
import { feedbackPublicRouter } from "./feedback.js";
import { paymentsRouter } from "./routes/payments.js";
import { walletRouter } from "./routes/wallet.js";
import { birdWebhookRouter, type BirdBotConfig } from "./routes/birdWebhook.js";
import type { PaymentProvider } from "./payments/provider.js";
import { fieldLinkRouter } from "./routes/fieldLinks.js";
import { menuEditPublicRouter } from "./menuEdits.js";
import { chargingPublicRouter } from "./routes/chargingPublic.js";
import { tableCallPublicRouter } from "./tableCalls.js";
import { positionRouter } from "./routes/position.js";
import { driverAppRouter } from "./routes/driverApp.js";
import { restaurantPanelRouter } from "./routes/restaurantPanel.js";
import { merchantAppRouter } from "./routes/merchantApp.js";
import { partnerLogoRouter } from "./routes/adminVendors.js";
import { partnerApiRouter } from "./routes/partnerApi.js";
import { mediaRouter } from "./routes/menuImages.js";
import { photoLibraryMediaRouter, photoLibrarySyncRouter } from "./photoLibrary.js";
import { publicAdsRouter } from "./routes/ads.js";
import { publicReelsRouter } from "./routes/reels.js";
import { silentNotifier, type Notifier } from "./notify.js";
import { memoryStore, type FileStore } from "./storage.js";
import type { AdminAccess } from "./access.js";
import { shopPublicRouter } from "./routes/shopPublic.js";
import { customerChatRouter } from "./chat.js";
import { type CallConfig, customerCallRouter } from "./voiceCall.js";
import { ipAndAccount, limitFor, type Limiters } from "./rateLimit.js";
import { i18nResponses } from "./i18n.js";
import { publicServices } from "./services.js";
import type { RouteFetcher } from "./routing.js";
import { mdmHooksRouter, type MdmConfig } from "./routes/adminMdm.js";
import { errorCapture, type ErrorLog } from "./errorLog.js";
import { techSignalsRouter } from "./routes/techSignals.js";
import type { OnlineCounter } from "./techSamples.js";
import type { AuditConfig } from "./securityAudit.js";
import { watchDeviceRouter } from "./watches.js";

type Config = {
  frontendOrigin: string;
  zedekaWhatsapp: string;
  adminPassword?: string;
  // false : mot de passe maître ADMIN_PASSWORD fermé (voir routes/admin.ts).
  adminMasterLogin?: boolean;
  adminSecret?: string;
  files?: FileStore;
  access?: AdminAccess;
  // Fournisseur des codes par SMS (Didit). Sans lui, renvoyer le code dans la réponse (développement et tests uniquement).
  phoneVerifier?: PhoneVerifier;
  otpDevCodes?: boolean;
  // Envoi des codes par e-mail (PIN oublié des clients). Sans lui, PIN oublié par SMS seulement.
  emailSender?: EmailSender;
  notifier?: Notifier;
  // Limites par adresse IP (liaisons Rate Limiting du Worker). Absentes dans les tests.
  limiters?: Limiters;
  // Durée du cache en mémoire des lectures publiques (accueil, carte d'un restaurant). 0 ou absent : pas de cache.
  catalogCacheMs?: number;
  // Service d'itinéraire compatible OSRM (écran « Naviguer » des livreurs). Absent : serveur de démonstration OSRM.
  routingUrl?: string;
  routeFetcher?: RouteFetcher;
  // Délai d'attente d'un itinéraire : plus long avec notre serveur, qui peut être en train de démarrer.
  routeTimeoutMs?: number;
  // Prix des livraisons par la route (src/roadDistance.ts). false : ligne droite (tests de bout en bout, sans réseau).
  roadPricing?: boolean;
  // Parc mobile (MDM, Worker zedeka-mdm) : adresse de la console et secret partagé pour l'ouvrir depuis l'admin.
  mdm?: MdmConfig;
  // Mesure de la performance de l'API (src/apiMetrics.ts). Absente dans les tests.
  metrics?: Metrics;
  // Drapeau « première réponse de l'instance », partagé avec la porte d'entrée Hono (src/front.ts).
  firstRequest?: FirstRequest;
  // Journal des erreurs de l'écran technique (src/errorLog.ts) et compte des utilisateurs en ligne. Absents dans les tests.
  errorLog?: ErrorLog;
  online?: OnlineCounter;
  // Bilan quotidien de sécurité et d'état (src/securityAudit.ts), relançable depuis l'admin. Absent dans les tests.
  audit?: AuditConfig;
  // Paiement mobile money (src/payments) : FedaPay tant que l'API directe de Yas n'est pas ouverte. Absent : désactivé.
  payments?: PaymentProvider | null;
  // Robot WhatsApp (Bird) : notifications reçues sur /api/whatsapp/bird. Absent : la route n'existe pas.
  whatsappBot?: BirdBotConfig;
  // Vente en live : code envoyé sur WhatsApp à l'acheteur qui a laissé son numéro (modèle Meta). Absent : rien.
  liveInvite?: LiveInvite | null;
  // Envois groupés WhatsApp par Bird (page « Envois groupés » de l'admin, src/broadcasts.ts).
  broadcasts?: BroadcastConfig | null;
  // Vente en live, étape 2 : lecteur des commentaires du live (conteneur) et analyse par Claude. Absents : saisie à
  // la main seulement, et analyse par mots clés.
  liveReader?: LiveReaderFactory | null;
  liveAnalyzer?: LiveAnalyzer | null;
  // Appel dans l'appli client ↔ livreur (src/voiceCall.ts) : réveil des écrans et relais TURN. Absent : STUN seul.
  calls?: CallConfig;
};

// Prix des livraisons à la distance par la route (src/roadDistance.ts) quand un serveur d'itinéraires est configuré.
// Appelé aussi par le Worker dès son démarrage : le cron en a besoin même quand Express n'est pas encore construit.
export function configureRoadPricing(config: Pick<Config, "roadPricing" | "routingUrl" | "routeFetcher" | "routeTimeoutMs">) {
  configureRoadDistance(config.roadPricing !== false && (config.routingUrl || config.routeFetcher) ? { routingUrl: config.routingUrl, routeFetcher: config.routeFetcher, timeoutMs: config.routeTimeoutMs } : null);
}

export type AppConfig = Config;

export function createApp(prisma: PrismaClient, config: Config) {
  configureRoadPricing(config);
  const app = express();
  app.disable("x-powered-by");
  // Temps de réponse et erreurs de chaque route, pour la page « Performance » de l'admin.
  app.use("/api", metricsMiddleware(config.metrics, config.firstRequest));
  app.use("/api", errorCapture(config.errorLog));
  app.use((_req, res, next) => {
    res.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" });
    next();
  });
  app.use(cors({ origin: config.frontendOrigin }));
  // Inscription au mode Zed : photos du dossier (réduites sur le téléphone) dans la requête.
  app.use(["/api/livreur/zed/signup", "/api/livreur/zed/apply"], express.json({ limit: "6mb" }));
  // Une pièce du livreur, ou la photo d'une moto du parc (admin).
  app.use(["/api/livreur/documents", "/api/admin/fleet", "/api/admin/drivers/:id/documents"], express.json({ limit: "2500kb" }));
  // Documents des employés (PDF ou photo de 3 Mo au plus, en data URL).
  app.use("/api/admin/hr/employees/:id/documents", express.json({ limit: "4500kb" }));
  // Notifications du fournisseur de paiement : corps brut, pour vérifier la signature.
  app.use("/api/payments/webhook", express.text({ type: "*/*", limit: "100kb" }));
  // Notifications WhatsApp de Bird : corps brut aussi, pour la signature.
  app.use("/api/whatsapp/bird", express.text({ type: "*/*", limit: "200kb" }));
  // Serveur local d'un restaurant : lots de 100 changements (lignes complètes de commandes, de plats…).
  app.use("/api/sync/push", express.json({ limit: "3mb" }));
  // Talkie de l'équipe d'un restaurant (src/teamVoice.ts) : message vocal de 15 s au plus (WAV en base64).
  app.use(["/api/restaurant/talkie", "/api/montre/talkie"], express.json({ limit: "700kb" }));
  // Conversation de l'équipe (src/teamChat.ts) : photo de 2 Mo ou message vocal en base64.
  app.use(["/api/admin/equipe/messages", "/api/livreur/equipe/messages"], express.json({ limit: "2800kb" }));
  app.use(express.json({ limit: "100kb" }));
  app.use(i18nResponses);

  const limits = config.limiters ?? {};
  // Mots de passe (admin, restaurants) et codes de réinitialisation.
  // Comptées par adresse ET compte (téléphone ou e-mail) : les clients qui partagent l'adresse de leur opérateur ne se
  // bloquent plus entre eux. Le plafond large par adresse seule (ipBurst) freine qui essaie beaucoup de comptes.
  const loginRoutes = ["/api/admin/login", "/api/bureau/login", "/api/admin/password", "/api/restaurant/login", "/api/restaurant/password", "/api/restaurant/pin/login", "/api/customer/pin", "/api/livreur/pin"];
  // Codes SMS des clients et des livreurs (les limites par numéro de otp.ts s'ajoutent à celle-ci).
  const otpRoutes = ["/api/customer/otp", "/api/customer/email", "/api/livreur/otp", "/api/livreur/email"];
  app.use([...loginRoutes, ...otpRoutes], limitFor(["POST"], limits.ipBurst));
  app.use(loginRoutes, limitFor(["POST"], limits.login, ipAndAccount));
  app.use(otpRoutes, limitFor(["POST"], limits.otp, ipAndAccount));
  // Inscriptions en ligne des livreurs indépendants et des conducteurs Zed : code SMS puis dossier, mêmes limites.
  const signupRoutes = ["/api/livreur/signup", "/api/livreur/zed/signup"];
  app.use(signupRoutes, limitFor(["POST"], limits.ipBurst), limitFor(["POST"], limits.otp, ipAndAccount));
  // Suivi par code : empêche de parcourir les codes de commande.
  // Écran du bureau : un code d'appairage demandé par une adresse, en rafale au plus.
  app.use("/api/screen/pair", limitFor(["POST"], limits.ipBurst));
  app.use("/api/sync/pair", limitFor(["POST"], limits.ipBurst));
  // Montres des serveurs : un code à 6 chiffres, valable 15 min. Rafales et essais répétés limités par adresse.
  app.use("/api/montre/pair", limitFor(["POST"], limits.ipBurst), limitFor(["POST"], limits.login));
  app.use("/api/orders", limitFor(["GET"], limits.lookup));
  app.use("/api/track", limitFor(["POST"], limits.lookup));
  // Aperçu d'un code promo : sans limite, on pouvait essayer les codes un par un (audit du 15 décembre 2026).
  app.use("/api/promos/check", limitFor(["POST"], limits.lookup));
  app.use("/api/places", limitFor(["GET"], limits.lookup));
  // Liens de position envoyés aux destinataires de colis.
  app.use(["/api/position", "/api/location-requests"], limitFor(["GET", "POST"], limits.lookup));
  // Formulaires publics : commandes et colis. Les restaurants ne s'inscrivent plus en ligne : leurs comptes sont
  // créés dans l'admin. Les livreurs s'inscrivent en ligne (limites ci-dessus).
  app.use(["/api/orders", "/api/parcels", "/api/maps-link"], limitFor(["POST"], limits.forms));
  app.use("/api/shops", limitFor(["POST"], limits.forms));
  app.use("/api/wallet", limitFor(["POST"], limits.forms), limitFor(["GET"], limits.lookup));
  // Retraits des pros : même limite que les formulaires, en plus du compteur de PIN du compte.
  app.use(["/api/restaurant/wallet", "/api/marchand/wallet", "/api/livreur/wallet"], limitFor(["POST"], limits.forms));
  // Liens de prospection (/terrain/<jeton>) : fiches et comptes créés sur le terrain.
  app.use("/api/terrain", limitFor(["POST", "PATCH"], limits.forms), limitFor(["GET"], limits.lookup));
  // Liens d'édition de la carte (/edition-plats/<jeton>) : un opérateur enregistre plat après plat et envoie ses photos,
  // d'où le plafond large (le jeton de 24 caractères ne se devine pas).
  app.use("/api/plats-edition", limitFor(["GET", "PUT", "POST", "DELETE"], limits.ipBurst));
  app.use("/api/group-orders", limitFor(["POST", "DELETE"], limits.forms));
  app.use("/api/group-orders", limitFor(["GET"], limits.lookup));
  // Recharge ouverte : réservations (formulaire) et tickets (code + numéro).
  app.use("/api/recharge", limitFor(["POST"], limits.forms), limitFor(["GET"], limits.lookup));
  // Commentaires des vidéos « Nouveautés » ; les « j'aime » comme les lectures.
  app.use("/api/reels/:id/comments", limitFor(["POST", "DELETE"], limits.forms));
  app.use("/api/reels/:id/like", limitFor(["PUT", "DELETE"], limits.lookup));
  // Sonnerie de table (en plus du délai de 30 s entre deux sonneries d'une même table).
  app.use("/api/tables", limitFor(["POST"], limits.forms));
  app.use("/api/avis", limitFor(["POST"], limits.forms));
  // Alertes poussées par le parc mobile (jeton signé, mais limité comme tout point d'entrée public).
  app.use("/api/mdm/alerts", limitFor(["POST"], limits.forms));
  // Codes de remise du transport scolaire : pas d'essais en rafale (5 codes faux au plus par trajet en plus).
  app.use("/api/livreur/school/trips/:id/drop", limitFor(["POST"], limits.login));
  // Appli marchand : la création d'un envoi (jusqu'à 50 colis à la fois), pas le devis qui suit la saisie.
  const merchantSends = limitFor(["POST"], limits.forms);
  app.use("/api/marchand/parcels", (req, res, next) => (req.path === "/" ? merchantSends(req, res, next) : next()));

  // Le service Zed est-il ouvert aux clients (tuile de l'accueil) ?
  app.get("/api/zed/config", async (_req, res) => {
    const s = await getSettings(prisma);
    res.json({ enabled: s.zedEnabled, color: s.zedButtonColor });
  });

  // Modules du bouton « Services » (feuille de l'appli client). Lu à chaque ouverture de l'appli : réponse servie
  // depuis un cache en mémoire (30 s) et 304 sans corps si le téléphone a déjà la même version (no-cache + ETag :
  // un changement dans l'admin se voit au lancement suivant). Une seule petite lecture de la base par isolat et par demi-minute, quel que soit le trafic.
  app.get("/api/services", async (req, res) => {
    const { value, etag } = await publicServices(prisma);
    res.set({ ETag: etag, "Cache-Control": "no-cache" });
    if (req.headers["if-none-match"] === etag) {
      res.status(304).end();
      return;
    }
    res.json(value);
  });

  // Vitesse réelle des pages (Core Web Vitals), envoyée par les téléphones.
  app.use("/api/vitals", limitFor(["POST"], limits.lookup));
  app.use("/api", vitalsRouter(prisma));
  // Écran technique : présence des applis (utilisateurs en ligne, actifs du jour) et plantages d'écran.
  app.use(["/api/presence", "/api/client-errors"], limitFor(["GET", "POST"], limits.lookup));
  app.use("/api", techSignalsRouter(prisma, { secret: config.adminSecret ?? "", errorLog: config.errorLog }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  const secret = config.adminSecret ?? "";
  const notifier = config.notifier ?? silentNotifier;
  const devCodes = config.otpDevCodes ?? false;
  const files = config.files ?? memoryStore();
  app.use("/api", tableCallPublicRouter(prisma, notifier));
  // Photo de profil du livreur sur la page de suivi et l'écran Zed du client : lien signé, valable quelques heures.
  app.get("/api/driver-photo/:token", async (req, res) => {
    const driverId = readDriverPhotoToken(secret, String(req.params.token));
    const doc = driverId ? await prisma.zedDocument.findUnique({ where: { driverId_kind: { driverId, kind: "SELFIE" } }, select: { fileKey: true } }) : null;
    const file = doc ? await files.get(doc.fileKey) : null;
    if (!file) {
      res.status(404).json({ error: "Photo introuvable" });
      return;
    }
    res.set({ "Content-Type": file.contentType, "Cache-Control": "private, max-age=3600" });
    res.end(Buffer.from(file.body instanceof Uint8Array ? file.body : new Uint8Array(file.body)));
  });
  // Toute écriture de l'admin ou d'un restaurant (carte, horaires, fermeture, promotions…) vide le cache des lectures
  // publiques de cette instance : le client voit le changement tout de suite.
  app.use(["/api/admin", "/api/restaurant"], (req, res, next) => {
    if (req.method !== "GET") res.on("finish", invalidateCatalog);
    next();
  });
  const catalog = catalogCache(prisma, config.catalogCacheMs ?? 0);
  // Écran du bureau (Raspberry Pi) : lecture seule avec la clé de l'écran, hors de Cloudflare Access.
  app.use("/api/screen", screenRouter(prisma, { secret, online: config.online }));
  // Montres des serveurs (src/watches.ts) : appels des tables au poignet, par le jeton de la montre.
  app.use("/api/montre", watchDeviceRouter(prisma, notifier, Date.now, config.calls?.publish, config.calls ?? {}, config.adminSecret ?? ""));
  // Serveurs locaux des restaurants (hors ligne) : appairage et synchronisation avec le cloud, par leur jeton.
  app.use("/api", localServerRouter(prisma, { publish: config.calls?.publish, limiter: limits.partner ?? limits.ipBurst }));
  app.use("/api", chargingPublicRouter(prisma, { notifier }));
  app.use("/api", feedbackPublicRouter(prisma));
  app.use("/api", publicRouter(prisma, { zedekaWhatsapp: config.zedekaWhatsapp, secret, notifier, frontendOrigin: config.frontendOrigin, catalog, mobileMoneyReady: config.payments === undefined ? undefined : !!config.payments }));
  app.use("/api", paymentsRouter(prisma, { secret, notifier, provider: config.payments ?? null }));
  // Solde client (PORTEFEUILLE.md) : recharge, paiement d'une commande avec PIN. Coupé tant que walletEnabled est faux.
  app.use("/api", walletRouter(prisma, { secret, notifier, provider: config.payments ?? null }));
  if (config.whatsappBot) {
    // Limité par adresse IP (Cloudflare) : toutes les notifications viennent des serveurs de Bird, d'où le plafond
    // large des serveurs partenaires (600 par minute) plutôt que celui des visiteurs.
    app.use("/api/whatsapp/bird", limitFor(["POST"], limits.partner));
    app.use("/api", birdWebhookRouter(prisma, notifier, config.whatsappBot, undefined, config.frontendOrigin, { routingUrl: config.routingUrl, routeFetcher: config.routeFetcher, routeTimeoutMs: config.routeTimeoutMs }));
  }
  app.use("/api", shopPublicRouter(prisma));
  app.use("/api", fieldLinkRouter(prisma, { notifier, frontendOrigin: config.frontendOrigin }));
  app.use("/api", menuEditPublicRouter(prisma, { files, frontendOrigin: config.frontendOrigin }));
  // Commandes groupées : lien partagé /groupe/<code> (src/routes/companyRoutes.ts).
  app.use("/api", groupOrderPublicRouter(prisma, { secret }));
  // Messagerie client ↔ livreur depuis la page de suivi (compte ou appareil qui a commandé).
  app.use("/api", customerChatRouter(prisma, { secret, notifier }));
  app.use("/api", customerCallRouter(prisma, { ...config.calls, secret, notifier }));
  app.use("/api", positionRouter(prisma, { secret, notifier, frontendOrigin: config.frontendOrigin }));
  app.use("/api/customer", customerRouter(prisma, {
      secret,
      calls: config.calls,
      verifier: config.phoneVerifier,
      devCodes,
      email: config.emailSender,
      notifier,
      routing: { routingUrl: config.routingUrl, routeFetcher: config.routeFetcher, routeTimeoutMs: config.routeTimeoutMs },
    }));
  app.use("/api/livreur", driverAppRouter(prisma, { secret, notifier, calls: config.calls, payments: config.payments ?? null, verifier: config.phoneVerifier, devCodes, dispatchPhone: config.zedekaWhatsapp ?? "", frontendOrigin: config.frontendOrigin, email: config.emailSender, files, routingUrl: config.routingUrl, routeFetcher: config.routeFetcher, routeTimeoutMs: config.routeTimeoutMs }));

  // API des partenaires (Asigame Live) : clé secrète dans l'en-tête Authorization (src/routes/partnerApi.ts).
  app.use("/api/partenaires/v1", limitFor(["GET", "POST"], limits.partner ?? limits.lookup), partnerApiRouter(prisma, { notifier, secret }));
  app.use("/api", partnerLogoRouter(prisma, { files }));
  app.use("/api", mediaRouter({ files }));
  // Bibliothèque photos des plats : fichiers, et synchronisation avec le dossier du PC (clé tirée d'ADMIN_SECRET).
  app.use("/api", photoLibraryMediaRouter({ files }));
  app.use("/api", photoLibrarySyncRouter(prisma, { files, adminSecret: config.adminSecret ?? "" }));
  app.use("/api", publicAdsRouter(prisma));
  app.use("/api", publicReelsRouter(prisma, { secret }));
  // Alertes graves du parc mobile (jeton signé par la console MDM), notifiées au directeur et à l'adjoint.
  app.use("/api", mdmHooksRouter(notifier, config.mdm));
  // Appli Zedeka Équipe, onglet Bureau (src/teamOffice.ts) : Qui fait quoi, messages et appels, hors de Cloudflare Access.
  app.use("/api/bureau", teamOfficeRouter(prisma, { secret: config.adminSecret ?? "", files, notifier, calls: config.calls }));
  app.use(
    "/api/admin",
    adminRouter(prisma, { calls: config.calls, adminPassword: config.adminPassword ?? "", masterLogin: config.adminMasterLogin, adminSecret: config.adminSecret ?? "", files, notifier, access: config.access ?? { config: null, required: false, emails: [] }, frontendOrigin: config.frontendOrigin, mdm: config.mdm, email: config.emailSender, devCodes, online: config.online, audit: config.audit, payments: config.payments ?? null, broadcasts: config.broadcasts ?? null, routing: { routingUrl: config.routingUrl, routeFetcher: config.routeFetcher, routeTimeoutMs: config.routeTimeoutMs } }),
  );

  app.use("/api/marchand", merchantAppRouter(prisma, {
    calls: config.calls,
    payments: config.payments ?? null,
      secret,
      notifier,
      frontendOrigin: config.frontendOrigin,
      files,
      zedekaWhatsapp: config.zedekaWhatsapp,
      liveInvite: config.liveInvite ?? null,
      liveReader: config.liveReader ?? null,
      liveAnalyzer: config.liveAnalyzer ?? null,
    }));

  app.use("/api/restaurant", restaurantPanelRouter(prisma, { calls: config.calls, secret, notifier, payments: config.payments ?? null, devCodes, files, frontendOrigin: config.frontendOrigin, email: config.emailSender, zedekaWhatsapp: config.zedekaWhatsapp, liveInvite: config.liveInvite ?? null, liveReader: config.liveReader ?? null, liveAnalyzer: config.liveAnalyzer ?? null }));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    // Envoi refusé avant la route (JSON illisible, corps trop gros) : réponse 4xx sans détail, ce n'est pas une panne.
    const status = typeof (err as { status?: unknown })?.status === "number" ? (err as { status: number }).status : 0;
    if (status >= 400 && status < 500) {
      res.status(status).json({ error: status === 413 ? "Envoi trop volumineux" : "Requête invalide" });
      return;
    }
    console.error(err);
    // Message gardé pour le journal des erreurs (raccourci et nettoyé par src/errorLog.ts).
    res.locals.errorMessage = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    res.status(500).json({ error: "Erreur interne" });
  });

  return app;
}
