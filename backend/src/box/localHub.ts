import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { PRESENCE_APPS, readLiveTicket } from "../live.js";

// Temps réel du serveur local : remplace le Durable Object « Live » (src/liveHub.ts) du cloud. Même contrat pour les
// écrans (frontend/src/lib/realtime.ts) : ticket signé dans ?t=, « ping » → « pong », message
// { t: "changed", c: <canal> } quand quelque chose change. Tout reste en mémoire : un écran qui se reconnecte relit
// simplement ses données.
export type LocalHub = {
  publish: (channels: string[]) => number;
  counts: () => Record<string, number>;
  handleUpgrade: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;
  close: () => void;
};

export function createLocalHub(secret: () => string): LocalHub {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const byChannel = new Map<string, Set<WebSocket>>();

  const join = (ws: WebSocket, channels: string[]) => {
    for (const c of channels) {
      let set = byChannel.get(c);
      if (!set) byChannel.set(c, (set = new Set()));
      set.add(ws);
    }
    ws.on("message", (data) => {
      if (data.toString() === "ping") ws.send("pong");
    });
    ws.on("close", () => {
      for (const c of channels) {
        const set = byChannel.get(c);
        set?.delete(ws);
        if (set && !set.size) byChannel.delete(c);
      }
    });
  };

  return {
    publish(channels) {
      const seen = new Set<WebSocket>();
      for (const channel of new Set(channels)) {
        for (const ws of byChannel.get(channel) ?? []) {
          if (seen.has(ws)) continue;
          seen.add(ws);
          try {
            ws.send(JSON.stringify({ t: "changed", c: channel }));
          } catch {
            // connexion déjà fermée
          }
        }
      }
      return seen.size;
    },
    counts() {
      const out: Record<string, number> = {};
      for (const app of PRESENCE_APPS) out[app] = byChannel.get(`presence:${app}`)?.size ?? 0;
      return out;
    },
    handleUpgrade(req, socket, head) {
      const url = new URL(req.url ?? "/", "http://box");
      const channels = readLiveTicket(url.searchParams.get("t") ?? "", secret());
      if (!channels) {
        socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => join(ws, channels));
    },
    close() {
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
