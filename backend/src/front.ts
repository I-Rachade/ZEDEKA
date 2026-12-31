import type { PrismaClient } from "@prisma/client";
import etag from "etag";
import fresh from "fresh";
import { Hono, type Context } from "hono";
import { COLD_PREFIX, firstRequestFlag, type FirstRequest, type Metrics } from "./apiMetrics.js";
import type { ErrorLog } from "./errorLog.js";
import { langOf, translateDeep } from "./i18n.js";
import { PUBLIC_SHORT_CACHE, publicReads } from "./routes/public.js";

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
  // Paiement mobile money branché (FedaPay) ; undefined : non précisé, comme dans src/app.ts.
  mobileMoneyReady?: boolean;
  metrics?: Metrics;
  errorLog?: ErrorLog;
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

type Handler = (c: Context) => Promise<unknown>;

export function createFront(prisma: PrismaClient, config: FrontConfig) {
  const app = new Hono();
  const firstRequest = config.firstRequest ?? firstRequestFlag();
  const reads = publicReads(prisma, { zedekaWhatsapp: config.zedekaWhatsapp, mobileMoneyReady: config.mobileMoneyReady });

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
  const get = (path: string, load: Handler, headers: Record<string, string> = {}) => {
    app.get(path, async (c) => {
      const start = Date.now();
      const first = config.metrics ? firstRequest() : false;
      let res: Response;
      let errorMessage: string | null = null;
      try {
        res = sendJson(c, 200, await load(c), headers);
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
  get("/api/health", async () => ({ ok: true }));
  get("/api/zones", () => reads.zones(), { "Cache-Control": PUBLIC_SHORT_CACHE });
  get("/api/policies", () => reads.policies(), { "Cache-Control": PUBLIC_SHORT_CACHE });
  get("/api/parcel-categories", () => reads.parcelCategories(), { "Cache-Control": PUBLIC_SHORT_CACHE });
  get("/api/promos", () => reads.homePromos());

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
