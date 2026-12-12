// Lecture automatique d'un live TikTok (module « Vente en live », étape 2) dans Cloudflare Containers : image
// live-reader/Dockerfile. Un exemplaire par live (nommé par l'identifiant du live), démarré quand le vendeur lance la
// lecture et arrêté après 10 min sans demande (le panneau du vendeur le sollicite toutes les quelques secondes).
import { DurableObject } from "cloudflare:workers";
import type { LiveReaderClient, LiveReaderPoll } from "./liveSale.js";

const PORT = 8080;
const INACTIVITY_TIMEOUT_MS = 10 * 60 * 1000;

export class TiktokLive extends DurableObject<{ EULER_API_KEY?: string }> {
  private starting: Promise<void> | undefined;

  constructor(ctx: DurableObjectState, env: { EULER_API_KEY?: string }) {
    super(ctx, env);
    const container = ctx.container;
    if (container?.running) void ctx.blockConcurrencyWhile(() => container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS));
  }

  async fetch(request: Request): Promise<Response> {
    const container = this.ctx.container;
    if (!container) return new Response(JSON.stringify({ error: "Lecteur de live non configuré" }), { status: 503 });
    this.starting ??= this.startAndWait(container).finally(() => {
      this.starting = undefined;
    });
    await this.starting;
    const url = new URL(request.url);
    return container.getTcpPort(PORT).fetch(`http://reader${url.pathname}${url.search}`, {
      method: request.method,
      headers: { "content-type": "application/json" },
      body: request.method === "POST" ? await request.text() : undefined,
    });
  }

  private async startAndWait(container: Container) {
    if (!container.running) {
      const key = this.env.EULER_API_KEY;
      container.start({ enableInternet: true, ...(key ? { env: { EULER_API_KEY: key } } : {}) });
    }
    await container.setInactivityTimeout(INACTIVITY_TIMEOUT_MS);
    const port = container.getTcpPort(PORT);
    let lastError: unknown;
    for (let attempt = 0; attempt < 120; attempt++) {
      try {
        const res = await port.fetch("http://reader/health", { signal: AbortSignal.timeout(1000) });
        await res.body?.cancel();
        if (res.ok) return;
        lastError = new Error(`lecteur ${res.status}`);
      } catch (e) {
        lastError = e;
      }
      await scheduler.wait(250);
    }
    throw new Error("Le lecteur de live n'a pas démarré", { cause: lastError });
  }
}

// Client du lecteur pour un live donné.
export const tiktokReader =
  (ns: DurableObjectNamespace<TiktokLive>) =>
  (sessionId: string): LiveReaderClient => {
    const stub = () => ns.getByName(sessionId);
    const call = async (path: string, init?: RequestInit): Promise<LiveReaderPoll> => {
      const res = await stub().fetch(`http://reader${path}`, { ...init, signal: AbortSignal.timeout(20_000) });
      const body = (await res.json().catch(() => ({}))) as LiveReaderPoll & { error?: string };
      if (!res.ok && res.status !== 202) throw new Error(body.error || `Lecteur de live : erreur ${res.status}`);
      return { status: body.status, error: body.error ?? null, lastSeq: body.lastSeq ?? 0, restarted: !!body.restarted, comments: body.comments ?? [] };
    };
    return {
      start: (handle) => call("/start", { method: "POST", body: JSON.stringify({ handle }) }).then(() => undefined),
      poll: (after) => call(`/comments?after=${after}`),
      stop: () => call("/stop", { method: "POST", body: "{}" }).then(() => undefined),
    };
  };
