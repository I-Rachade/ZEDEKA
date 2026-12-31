import type { PrismaClient } from "@prisma/client";
import etag from "etag";
import fresh from "fresh";
import { Hono, type Context } from "hono";
import { COLD_PREFIX, firstRequestFlag, type FirstRequest, type Metrics } from "./apiMetrics.js";
import type { ErrorLog } from "./errorLog.js";
import { langOf, translateDeep } from "./i18n.js";
import { parse as parseQuery } from "node:querystring";
import { catalogCache } from "./catalogCache.js";
import { RECEIPT_KEY_HEADER } from "./receipt.js";
import type { Limiter, Limiters } from "./rateLimit.js";
import { orderTrackReads, PUBLIC_SHORT_CACHE, publicReads, restaurantReads, type Reply } from "./routes/public.js";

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

// Paramètres d'adresse lus comme Express 5 (analyseur « simple » : querystring de Node, clé répétée = tableau).
function queryOf(c: Context): Record<string, unknown> {
  const search = new URL(c.req.url).search;
  return { ...parseQuery(search.startsWith("?") ? search.slice(1) : search) };
}

const ok = (body: unknown): Reply => ({ status: 200, body });

// Adresse du visiteur, posée par Cloudflare (src/rateLimit.ts, clientIp).
const clientIp = (c: Context) => c.req.header("cf-connecting-ip") || "?";

// Même règle que limitFor d'Express : 429 si la limite est atteinte, la requête passe si le service de limites échoue.
async function limited(limiter: Limiter | undefined, c: Context): Promise<boolean> {
  // Express ne limite que GET sur ces routes (limitFor(["GET"], …)) : HEAD passe.
  if (!limiter || c.req.method !== "GET") return false;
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
  const orderHeaders = (c: Context) => ({ authorization: c.req.header("authorization"), receiptKey: c.req.header(RECEIPT_KEY_HEADER) });

  const get = (path: string, load: Handler, headers: Record<string, string> = {}, limiter?: Limiter) => {
    app.get(path, async (c) => {
      const start = Date.now();
      const first = config.metrics ? firstRequest() : false;
      let res: Response;
      let errorMessage: string | null = null;
      try {
        const reply = (await limited(limiter, c)) ? TOO_MANY : await load(c);
        res = sendJson(c, reply.status, reply.body, { ...headers, ...reply.headers });
      } catch (err) {
        console.error(err);
        errorMessage = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        res = sendJson(c, 500, { error: "Erreur interne" }, {});
      }
      const route = `${c.req.method.toUpperCase()} ${path}`.slice(0, 120);
      try {
        const ms = Date.now() - start;
        config.metrics?.record(route, res.status, ms);
        if (first) config.metrics?.record(`${COLD_PREFIX}${route}`.slice(0, 120), res.status, ms);
        if (res.status >= 500) config.errorLog?.record({ source: "api", route, status: res.status, message: errorMessage ?? `Réponse ${res.status}` });
      } catch {
        // La mesure ne doit jamais gêner la réponse.
      }
      return res;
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

  // Tout le reste : Express, sans rien changer à la requête.
  app.notFound((c) => {
    let ctx: unknown;
    try {
      ctx = c.executionCtx;
    } catch {
      ctx = undefined;
    }
    return config.fallback(c.req.raw, ctx);
  });

  return app;
}
