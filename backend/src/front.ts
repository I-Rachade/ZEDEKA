import type { PrismaClient } from "@prisma/client";
import etag from "etag";
import fresh from "fresh";
import { Hono, type Context } from "hono";
import { COLD_PREFIX, firstRequestFlag, routeName, type FirstRequest, type Metrics } from "./apiMetrics.js";
import type { ErrorLog } from "./errorLog.js";
import { langOf, translateDeep } from "./i18n.js";
import { parse as parseQuery } from "node:querystring";
import { catalogCache } from "./catalogCache.js";
import { RECEIPT_KEY_HEADER } from "./receipt.js";
import type { Limiter, Limiters } from "./rateLimit.js";
import { silentNotifier, type Notifier } from "./notify.js";
import { customerAccountReads } from "./routes/customer.js";
import { driverAccountReads } from "./routes/driverApp.js";
import { restaurantPanelReads } from "./routes/restaurantPanel.js";
import { orderCreation, orderTrackReads, PUBLIC_SHORT_CACHE, publicReads, restaurantReads, type Reply } from "./routes/public.js";

// Porte d'entrée Hono de l'API (migration d'Express vers Hono, route par route).
// Hono répond lui-même aux routes déjà migrées ; toute autre requête (autres routes, autres méthodes, OPTIONS) est
// passée telle quelle à Express par `fallback`. Le Worker ne construit donc l'application Express qu'à la première
// requête qui en a besoin : un client qui ouvre l'accueil après un temps calme n'attend plus sa construction.
//
// Une route migrée doit répondre exactement comme sous Express (src/app.ts) : mêmes en-têtes de sécurité, même CORS,
// même JSON (traduit en anglais si demandé), même ETag et même 304, même erreur 500, mêmes compteurs de performance.
// front.test.ts compare les deux réponses route par route.

export type FrontConfig = {
  frontendOrigin: string;
  zedekaWhatsapp: string;
  // Clé des jetons (client connecté sur la carte d'un restaurant).
  secret: string;
  // Durée du cache des lectures publiques, comme catalogCacheMs de src/app.ts. 0 ou absent : pas de cache.
  catalogCacheMs?: number;
  // Paiement mobile money branché (FedaPay) ; undefined : non précisé, comme dans src/app.ts.
  mobileMoneyReady?: boolean;
  metrics?: Metrics;
  errorLog?: ErrorLog;
  // Notifications (restaurant, équipe) des nouvelles commandes. Absent : aucune (tests).
  notifier?: Notifier;
  // Limites par adresse IP (mêmes liaisons qu'Express). Absentes dans les tests.
  limiters?: Limiters;
  // Drapeau « première réponse de l'instance », partagé avec Express (src/apiMetrics.ts).
  firstRequest?: FirstRequest;
  // Express, pour tout ce que Hono ne sert pas encore.
  fallback: (request: Request, ctx: unknown) => Response | Promise<Response>;
};

const SECURITY_HEADERS = { "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" } as const;

// ETag faible et fraîcheur (If-None-Match, Cache-Control: no-cache) calculés par les mêmes paquets qu'Express
// (« etag » et « fresh ») : un téléphone qui a gardé l'ETag d'une réponse Express reçoit toujours un 304 après le
// passage à Hono. Cet ETag sert au cache, pas à la sécurité.
export function weakEtag(body: string): string {
  return etag(body, { weak: true });
}

function isFresh(request: Request, tag: string): boolean {
  return fresh({ "if-none-match": request.headers.get("if-none-match") ?? undefined, "cache-control": request.headers.get("cache-control") ?? undefined }, { etag: tag });
}

type Handler = (c: Context) => Promise<Reply>;
type BodyHandler = (c: Context, body: unknown) => Promise<Reply>;

// Corps JSON lu comme express.json({ limit: "100kb" }) (body-parser, mode strict). Les cas rares qu'on ne refait pas
// à l'identique (autre type que application/json, corps compressé, autre jeu de caractères que UTF-8) passent à Express.
const JSON_LIMIT = 100 * 1024;
export function bodyNeedsExpress(request: Request): boolean {
  const type = (request.headers.get("content-type") ?? "").toLowerCase();
  const [mime, ...params] = type.split(";").map((part) => part.trim());
  if (mime !== "application/json") return true;
  const charset = params.find((part) => part.startsWith("charset="))?.slice(8).replace(/"/g, "");
  if (charset && charset !== "utf-8") return true;
  const encoding = (request.headers.get("content-encoding") ?? "identity").toLowerCase();
  return encoding !== "identity";
}
type ParsedBody = { ok: true; body: unknown } | { ok: false; reply: Reply };
async function readJson(request: Request): Promise<ParsedBody> {
  // Pas de corps annoncé : Express laisse req.body vide (undefined).
  if (!request.body && request.headers.get("content-length") === null) return { ok: true, body: undefined };
  const declared = Number(request.headers.get("content-length"));
  const tooBig: ParsedBody = { ok: false, reply: { status: 413, body: { error: "Envoi trop volumineux" } } };
  if (declared > JSON_LIMIT) return tooBig;
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > JSON_LIMIT) return tooBig;
  const invalid: ParsedBody = { ok: false, reply: { status: 400, body: { error: "Requête invalide" } } };
  // Octets invalides remplacés et BOM retiré, comme iconv-lite dans body-parser.
  const text = new TextDecoder("utf-8").decode(bytes);
  if (text.length === 0) return { ok: true, body: {} };
  // Mode strict : seulement un objet ou un tableau.
  if (!/^[\x20\x09\x0a\x0d]*[{[]/.test(text)) return invalid;
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return invalid;
  }
}

// Paramètres d'adresse lus comme Express 5 (analyseur « simple » : querystring de Node, clé répétée = tableau).
function queryOf(c: Context): Record<string, unknown> {
  const search = new URL(c.req.url).search;
  return { ...parseQuery(search.startsWith("?") ? search.slice(1) : search) };
}

const ok = (body: unknown): Reply => ({ status: 200, body });

function decodable(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return true;
  } catch {
    return false;
  }
}

// Contexte d'exécution du Worker (absent dans les tests, où Hono lève une erreur si on le lit).
function executionCtxOf(c: Context): unknown {
  try {
    return c.executionCtx;
  } catch {
    return undefined;
  }
}

// Adresse du visiteur, posée par Cloudflare (src/rateLimit.ts, clientIp).
const clientIp = (c: Context) => c.req.header("cf-connecting-ip") || "?";

// Même règle que limitFor d'Express : 429 si la limite est atteinte, la requête passe si le service de limites échoue.
// Seule la méthode visée est comptée (limitFor(["GET"], …) laisse passer HEAD, par exemple).
async function limited(limiter: Limiter | undefined, c: Context, method: string): Promise<boolean> {
  if (!limiter || c.req.method !== method) return false;
  try {
    return !(await limiter.limit({ key: clientIp(c) })).success;
  } catch (e) {
    console.error("rate limit", e);
    return false;
  }
}
const TOO_MANY: Reply = { status: 429, body: { error: "Trop de tentatives. Réessayez dans une minute.", retryIn: 60 }, headers: { "Retry-After": "60" } };

export function createFront(prisma: PrismaClient, config: FrontConfig) {
  const app = new Hono();
  const firstRequest = config.firstRequest ?? firstRequestFlag();
  const reads = publicReads(prisma, { zedekaWhatsapp: config.zedekaWhatsapp, mobileMoneyReady: config.mobileMoneyReady });
  // Même cache qu'Express : rangé par objet prisma, vidé par toute écriture de l'admin ou d'un restaurant.
  const restaurants = restaurantReads(prisma, { secret: config.secret, catalog: catalogCache(prisma, config.catalogCacheMs ?? 0) });

  // Réponse JSON comme `res.json` d'Express : traduction, en-têtes, ETag, 304 et corps vide pour HEAD (géré par Hono).
  const sendJson = (c: Context, status: number, body: unknown, extra: Record<string, string>): Response => {
    const lang = langOf({ get: (name: string) => c.req.header(name) } as never);
    const text = JSON.stringify(lang === "fr" ? body : translateDeep(body, lang)) ?? "";
    const tag = weakEtag(text);
    const headers: Record<string, string> = { ...SECURITY_HEADERS, "Access-Control-Allow-Origin": config.frontendOrigin, Vary: "Origin", ...extra };
    if (status >= 200 && status < 300 && isFresh(c.req.raw, tag)) return new Response(null, { status: 304, headers: { ...headers, ETag: tag } });
    return new Response(text, { status, headers: { ...headers, "Content-Type": "application/json; charset=utf-8", "Content-Length": String(Buffer.byteLength(text, "utf8")), ETag: tag } });
  };

  // Enregistre une lecture publique : mesure (même nom de route qu'Express), journal des erreurs, réponse JSON.
  // Le chronomètre part à l'entrée de la route, comme dans metricsMiddleware d'Express.
  const orders = orderTrackReads(prisma, { secret: config.secret });
  const creation = orderCreation(prisma, { zedekaWhatsapp: config.zedekaWhatsapp, secret: config.secret, notifier: config.notifier ?? silentNotifier, frontendOrigin: config.frontendOrigin, mobileMoneyReady: config.mobileMoneyReady });
  const orderHeaders = (c: Context) => ({ authorization: c.req.header("authorization"), receiptKey: c.req.header(RECEIPT_KEY_HEADER) });

  // Une route migrée : limite par adresse, mesure (même nom de route qu'Express), journal des erreurs, réponse JSON.
  // Le chronomètre part à l'entrée de la route, comme dans metricsMiddleware d'Express.
  const unrouted = new WeakSet<Request>();
  // En-têtes posés par le contrôle d'accès avant la route (session prolongée de l'espace restaurant) : comme sous
  // Express (res.set avant la route), ils partent avec toute réponse qui suit, erreur 500 comprise.
  const presetHeaders = new WeakMap<Request, Record<string, string>>();
  const route = (method: "GET" | "POST", path: string, load: Handler, headers: Record<string, string> = {}, limiter?: Limiter) => {
    app.on(method, path, async (c) => {
      // Paramètre mal encodé (« %E0%A4%A ») : Express répond 400 « Requête invalide » par son propre chemin d'erreur.
      if (!decodable(new URL(c.req.url).pathname)) return config.fallback(c.req.raw, executionCtxOf(c));
      const start = Date.now();
      const first = config.metrics ? firstRequest() : false;
      let res: Response;
      let errorMessage: string | null = null;
      try {
        const reply = method === "GET" && (await limited(limiter, c, method)) ? TOO_MANY : await load(c);
        res = sendJson(c, reply.status, reply.body, { ...headers, ...presetHeaders.get(c.req.raw), ...reply.headers });
      } catch (err) {
        console.error(err);
        errorMessage = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        res = sendJson(c, 500, { error: "Erreur interne" }, { ...presetHeaders.get(c.req.raw) });
      }
      // Requête arrêtée avant la route (connexion refusée par le contrôle commun du routeur) : Express ne connaît pas
      // encore le motif de la route et la compte sous « … (sans route) ».
      const name = unrouted.has(c.req.raw) ? routeName({ method: c.req.method, baseUrl: "", originalUrl: new URL(c.req.url).pathname }) : `${c.req.method.toUpperCase()} ${path}`.slice(0, 120);
      try {
        const ms = Date.now() - start;
        config.metrics?.record(name, res.status, ms);
        if (first) config.metrics?.record(`${COLD_PREFIX}${name}`.slice(0, 120), res.status, ms);
        if (res.status >= 500) config.errorLog?.record({ source: "api", route: name, status: res.status, message: errorMessage ?? `Réponse ${res.status}` });
      } catch {
        // La mesure ne doit jamais gêner la réponse.
      }
      return res;
    });
  };
  const get = (path: string, load: Handler, headers: Record<string, string> = {}, limiter?: Limiter) => route("GET", path, load, headers, limiter);
  // POST avec corps JSON : comme sous Express, le corps est lu avant la limite par adresse (express.json passe avant
  // limitFor). Un corps que Hono ne lit pas à l'identique part tel quel vers Express.
  const post = (path: string, load: BodyHandler, limiter?: Limiter) => {
    app.post(path, async (c, next) => {
      if (bodyNeedsExpress(c.req.raw)) return config.fallback(c.req.raw, executionCtxOf(c));
      await next();
    });
    route("POST", path, async (c) => {
      const parsed = await readJson(c.req.raw);
      if (!parsed.ok) return parsed.reply;
      if (await limited(limiter, c, "POST")) return TOO_MANY;
      return load(c, parsed.body);
    });
  };

  // Routes migrées (groupe 1 : accueil de l'appli client, sans paramètre).
  get("/api/health", async () => ok({ ok: true }));
  get("/api/zones", async () => ok(await reads.zones()), { "Cache-Control": PUBLIC_SHORT_CACHE });
  get("/api/policies", async () => ok(await reads.policies()), { "Cache-Control": PUBLIC_SHORT_CACHE });
  get("/api/parcel-categories", async () => ok(await reads.parcelCategories()), { "Cache-Control": PUBLIC_SHORT_CACHE });
  get("/api/promos", async () => ok(await reads.homePromos()));

  // Groupe 2 : liste des restaurants, frais de livraison jusqu'au client, carte d'un restaurant.
  get("/api/restaurants", async (c) => ok(await restaurants.list(queryOf(c))));
  get("/api/restaurants/:slug/delivery-fee", (c) => restaurants.deliveryFee(c.req.param("slug") ?? "", queryOf(c)));
  get("/api/restaurants/:slug", (c) => restaurants.page(c.req.param("slug") ?? "", queryOf(c), { authorization: c.req.header("authorization") }));

  // Groupe 3 : suivi d'une commande (lecture seule). Comme sous Express, GET /api/orders/* est limité par adresse.
  const lookup = config.limiters?.lookup;
  get("/api/orders/summaries", async (c) => orders.summaries(queryOf(c)), {}, lookup);
  get("/api/orders/:code", (c) => orders.track(c.req.param("code") ?? ""), {}, lookup);
  get("/api/orders/:code/realtime", (c) => orders.realtime(c.req.param("code") ?? ""), {}, lookup);
  get("/api/orders/:code/details", (c) => orders.details(c.req.param("code") ?? "", orderHeaders(c)), {}, lookup);
  get("/api/orders/:code/live", (c) => orders.live(c.req.param("code") ?? ""), {}, lookup);
  get("/api/orders/:code/receipt", (c) => orders.receipt(c.req.param("code") ?? "", orderHeaders(c)), {}, lookup);

  // Groupe 4 : création d'une commande de repas et d'un colis. Même limite des formulaires qu'Express (POST).
  const forms = config.limiters?.forms;
  post("/api/orders", (c, body) => creation.food(body, orderHeaders(c)), forms);
  post("/api/parcels", (c, body) => creation.parcel(body, orderHeaders(c)), forms);

  // Groupe 5 : lectures du compte client connecté. Même contrôle que le routeur Express (jeton client, compte ni
  // supprimé ni déconnecté partout) : 401 « Connexion requise » sinon, compté comme Express hors de la route.
  const account = customerAccountReads(prisma, { secret: config.secret });
  const customerGet = (path: string, load: (customerId: string, c: Context) => Promise<Reply>) =>
    get(`/api/customer${path}`, async (c) => {
      let customerId: string | null;
      try {
        customerId = await account.gate({ headers: { authorization: c.req.header("authorization") } });
      } catch (err) {
        unrouted.add(c.req.raw);
        throw err;
      }
      if (!customerId) {
        unrouted.add(c.req.raw);
        return { status: 401, body: { error: "Connexion requise" } };
      }
      return load(customerId, c);
    });
  customerGet("/me", (id) => account.me(id));
  customerGet("/interests", (id) => account.interests(id));
  customerGet("/referral", (id) => account.referral(id));
  customerGet("/addresses", (id) => account.addresses(id));
  customerGet("/recipients/:phone", (id, c) => account.recipient(id, c.req.param("phone") ?? ""));
  customerGet("/messages", (id) => account.messages(id));
  customerGet("/orders", (id) => account.orders(id));

  // Groupe 6 : lectures de l'appli livreur. Même contrôle que le routeur Express (jeton livreur, compte validé et
  // actif, session non révoquée, signe de vie) : son 401 sinon, compté comme Express hors de la route.
  const driver = driverAccountReads(prisma, { secret: config.secret, notifier: config.notifier ?? silentNotifier, dispatchPhone: config.zedekaWhatsapp });
  const driverGet = (path: string, load: (driverId: string) => Promise<Reply>) =>
    get(`/api/livreur${path}`, async (c) => {
      let gate: Awaited<ReturnType<typeof driver.gate>>;
      try {
        gate = await driver.gate({ headers: { authorization: c.req.header("authorization") } });
      } catch (err) {
        unrouted.add(c.req.raw);
        throw err;
      }
      if ("status" in gate) {
        unrouted.add(c.req.raw);
        return gate;
      }
      return load(gate.driverId);
    });
  driverGet("/me", (id) => driver.me(id));
  driverGet("/interests", (id) => driver.interests(id));
  driverGet("/current", (id) => driver.current(id));
  driverGet("/today", (id) => driver.today(id));
  driverGet("/cash", (id) => driver.cash(id));
  driverGet("/earnings", (id) => driver.earnings(id));
  driverGet("/history", (id) => driver.history(id));

  // Groupe 7 : lectures de l'espace restaurant. Même contrôle que le routeur Express (jeton, session du gérant ou du
  // membre, droits du rôle sur ce chemin, prolongation de la session) : son 401 ou 403 sinon, compté hors de la route.
  const panel = restaurantPanelReads(prisma, { secret: config.secret });
  type PanelLoad = (session: Parameters<typeof panel.me>[0], c: Context) => Promise<Reply>;
  const restaurantGet = (path: string, load: PanelLoad) =>
    get(`/api/restaurant${path}`, async (c) => {
      let gate: Awaited<ReturnType<typeof panel.gate>>;
      try {
        // Chemin sous /api/restaurant tel que le voit le routeur Express (req.path, non décodé).
        const sub = new URL(c.req.url).pathname.slice("/api/restaurant".length);
        gate = await panel.gate({ headers: { authorization: c.req.header("authorization") }, method: c.req.method, path: sub });
      } catch (err) {
        unrouted.add(c.req.raw);
        throw err;
      }
      if ("status" in gate) {
        unrouted.add(c.req.raw);
        return gate;
      }
      presetHeaders.set(c.req.raw, gate.headers);
      return load(gate, c);
    });
  restaurantGet("/me", (s) => panel.me(s));
  restaurantGet("/pulse", (s) => panel.pulse(s));
  restaurantGet("/orders", (s, c) => panel.orders(s, queryOf(c)));
  restaurantGet("/orders/counts", (s, c) => panel.orderCounts(s, queryOf(c)));
  restaurantGet("/my-tables", (s) => panel.myTables(s));
  restaurantGet("/dashboard", (s) => panel.dashboard(s));
  restaurantGet("/interests", (s) => panel.interests(s));
  restaurantGet("/banners", (s) => panel.banners(s));

  // Tout le reste : Express, sans rien changer à la requête.
  app.notFound((c) => config.fallback(c.req.raw, executionCtxOf(c)));

  return app;
}
