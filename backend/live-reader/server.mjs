// Lecteur des commentaires d'un live TikTok pour la « Vente en live » de Zedeka. Un exemplaire par live, lancé dans
// Cloudflare Containers par le Worker zedeka-api (src/liveReader.ts). Il se connecte au live public du compte
// (bibliothèque tiktok-live-connector, sans identifiant TikTok) et garde les derniers commentaires en mémoire ;
// le Worker vient les chercher toutes les quelques secondes.
//
//   POST /start    { handle }   se connecter au live de @handle (rien à faire si déjà connecté au même compte)
//   GET  /comments ?after=N     commentaires reçus après le numéro N, et l'état de la connexion
//   POST /stop                  se déconnecter
//   GET  /health                le serveur répond
import http from "node:http";
import { TikTokLiveConnection, WebcastEvent, ControlEvent } from "tiktok-live-connector";

const PORT = 8080;
const KEEP = 3000; // commentaires gardés en mémoire
const MAX_PAGE = 300; // commentaires rendus par appel

let conn = null;
const state = { handle: null, status: "idle", error: null, roomId: null, startedAt: null };
let seq = 0;
let comments = [];

// Erreurs : le détail va dans les journaux du conteneur ; le panneau du vendeur ne reçoit qu'un message court.
const fail = (where, e, message) => {
  console.error("lecteur de live, %s :", where, e);
  return message;
};

const push = (user, nickname, text) => {
  if (!text) return;
  seq += 1;
  comments.push({ seq, user: String(user ?? "").slice(0, 60), nickname: String(nickname ?? "").slice(0, 60), text: String(text).slice(0, 500), at: Date.now() });
  if (comments.length > KEEP) comments = comments.slice(-KEEP);
};

async function stop() {
  const old = conn;
  conn = null;
  if (old) await old.disconnect().catch(() => {});
}

async function start(handle) {
  const clean = String(handle || "")
    .trim()
    .replace(/^https?:\/\/(www\.)?tiktok\.com\//, "")
    .replace(/^@/, "")
    .replace(/\/.*$/, "");
  if (!/^[A-Za-z0-9._]{2,40}$/.test(clean)) throw Object.assign(new Error("Compte TikTok invalide"), { status: 400 });
  if (conn && state.handle === clean && (state.status === "live" || state.status === "connecting")) return;
  await stop();
  state.handle = clean;
  state.status = "connecting";
  state.error = null;
  state.roomId = null;
  state.startedAt = Date.now();
  const apiKey = process.env.EULER_API_KEY || undefined;
  const c = new TikTokLiveConnection(clean, { ...(apiKey ? { apiKey } : {}), processInitialData: false, enableExtendedGiftInfo: false });
  conn = c;
  c.on(WebcastEvent.CHAT, (data) => {
    if (conn !== c) return;
    push(data?.user?.uniqueId, data?.user?.nickname, data?.comment);
  });
  c.on(WebcastEvent.STREAM_END, () => {
    if (conn !== c) return;
    state.status = "ended";
  });
  c.on(ControlEvent.DISCONNECTED, () => {
    if (conn !== c) return;
    if (state.status === "live" || state.status === "connecting") state.status = "disconnected";
  });
  c.on(ControlEvent.ERROR, (e) => {
    if (conn !== c) return;
    state.error = fail("erreur", e, "Erreur de connexion à TikTok");
  });
  try {
    const s = await c.connect();
    if (conn !== c) return;
    state.status = "live";
    state.roomId = s?.roomId ?? null;
  } catch (e) {
    if (conn !== c) return;
    const name = e?.constructor?.name ?? "";
    state.status = name === "UserOfflineError" ? "offline" : "error";
    state.error = fail("connexion", e, name === "UserOfflineError" ? "Le compte n'est pas en direct" : "Connexion au live TikTok impossible");
    conn = null;
  }
}

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const readBody = (req) =>
  new Promise((resolve) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 10_000) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });

http
  .createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://reader");
    try {
      if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { ok: true });
      if (req.method === "GET" && url.pathname === "/comments") {
        const after = Number(url.searchParams.get("after") ?? 0) || 0;
        // Lecteur redémarré (numéros repartis de zéro) : on renvoie tout depuis le début.
        const from = after > seq ? 0 : after;
        const page = comments.filter((c) => c.seq > from).slice(0, MAX_PAGE);
        return json(res, 200, { ...state, lastSeq: seq, restarted: after > seq, comments: page });
      }
      if (req.method === "POST" && url.pathname === "/start") {
        const body = await readBody(req);
        // La connexion peut prendre plusieurs secondes : on répond tout de suite, l'état suit dans /comments.
        start(body.handle).catch((e) => {
          state.status = "error";
          state.error = fail("démarrage", e, e?.status === 400 ? "Compte TikTok invalide" : "Connexion au live TikTok impossible");
        });
        return json(res, 202, { ...state, lastSeq: seq });
      }
      if (req.method === "POST" && url.pathname === "/stop") {
        await stop();
        state.status = "stopped";
        return json(res, 200, { ...state, lastSeq: seq });
      }
      json(res, 404, { error: "introuvable" });
    } catch (e) {
      json(res, 500, { error: fail("requête", e, "Erreur du lecteur de live") });
    }
  })
  .listen(PORT, () => console.log(`lecteur de live prêt sur ${PORT}`));

process.on("SIGTERM", async () => {
  await stop();
  process.exit(0);
});
