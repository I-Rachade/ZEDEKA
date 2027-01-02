// Faux serveur Zedeka pour les captures d'écran de la montre (workflow « Montre : captures d'écran »).
// Répond comme /api/montre avec des données d'exemple ; GET /__scene/<nom> change ce que voit la montre.
// Noms, tables et chiffres pour l'exemple seulement. Aucun lien avec la vraie base.
import http from "node:http";

let scene = "calme";
const ago = (s) => new Date(Date.now() - s * 1000).toISOString();
const call = (id, tableNumber, label, secs, extra = {}) => ({ id, tableNumber, label, status: "OPEN", ackBy: null, mine: true, ring: false, help: false, waiterName: "Kossi Agbeko", rungAt: ago(secs), waitingSince: ago(secs), ...extra });

function calls() {
  switch (scene) {
    case "appel":
      return [call("c7", 7, "Appel serveur", 70), call("c3", 3, "Addition", 40)];
    case "renfort":
      return [call("c2", 2, "Appel serveur", 190, { help: true, mine: false, waiterName: "Ama Dzifa" })];
    case "plat":
      return [call("c5", 5, "Plat prêt à servir", 20)];
    case "en-route":
      return [call("c4", 4, "Appel serveur", 90, { status: "ACK", ackBy: "Kossi" })];
    default:
      return [];
  }
}

const routes = {
  "GET /api/montre/me": () => ({ watchName: "N° 1", watchNumber: 1, restaurantName: "Restaurant d'exemple", waiterName: "Kossi Agbeko" }),
  "GET /api/montre/calls": () => ({ calls: calls(), assigned: true }),
  "GET /api/montre/ringing": () => ({ call: scene === "collegue" ? { id: "v1", name: "Gérant", peer: "owner" } : null }),
  "GET /api/montre/realtime": () => ({ ticket: null }),
  "GET /api/montre/summary": () => ({ answered: 12, avgResponseSec: 45 }),
  "GET /api/montre/talkie/contacts": () => ({
    contacts: [{ key: "all", name: "Toute la salle" }, { key: "desk", name: "Caisse" }, { key: "owner", name: "Gérant" }],
    quick: ["J'arrive", "Besoin d'aide", "Table libre"],
  }),
  "GET /api/montre/talkie": () => ({
    notes: [
      { id: "n1", from: { name: "Gérant" }, to: { name: "Kossi" }, mine: false, text: "Viens en cuisine", hasAudio: false, durationMs: 0, at: ago(60) },
      { id: "n2", from: { name: "Caisse" }, to: { name: "Toute la salle" }, mine: false, text: null, hasAudio: true, durationMs: 5000, at: ago(1500) },
    ],
  }),
  "GET /api/montre/voice/calls/contacts": () => [
    { key: "owner", name: "Gérant" },
    { key: "kitchen", name: "Cuisine" },
    { key: "ama", name: "Ama Dzifa" },
  ],
};

http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname.startsWith("/__scene/")) {
      scene = url.pathname.slice("/__scene/".length);
      console.log("scène :", scene);
      res.end("ok");
      return;
    }
    const key = `${req.method} ${url.pathname}`;
    const handler = routes[key] ?? (req.method === "POST" ? () => ({ ok: true }) : null);
    res.setHeader("content-type", "application/json");
    if (!handler) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: "Introuvable" }));
      return;
    }
    if (req.headers["x-watch-battery"]) console.log(key, "batterie", req.headers["x-watch-battery"], req.headers["x-watch-charging"] ? "en charge" : "");
    res.end(JSON.stringify(handler()));
  })
  .listen(8787, () => console.log("faux serveur prêt sur 8787"));
