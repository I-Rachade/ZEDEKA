import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { certSha256, loadOrCreateTls } from "./tls.js";

describe("https du serveur local", () => {
  it("crée son certificat une fois, le garde, et sert en https", async () => {
    const dir = mkdtempSync(join(tmpdir(), "zedeka-tls-"));
    try {
      const a = await loadOrCreateTls(dir, ["192.168.1.10"]);
      expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(certSha256(a.cert)).toBe(a.sha256);
      const b = await loadOrCreateTls(dir, ["192.168.1.20"]);
      expect(b.sha256).toBe(a.sha256);
      const server = createServer({ key: a.key, cert: a.cert }, (_req, res) => res.end("ok"));
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      const port = (server.address() as { port: number }).port;
      const { request } = await import("node:https");
      const body = await new Promise<string>((resolve, reject) => {
        request({ host: "127.0.0.1", port, path: "/", rejectUnauthorized: false }, (res) => {
          let s = "";
          res.on("data", (d) => (s += d));
          res.on("end", () => resolve(s));
        })
          .on("error", reject)
          .end();
      });
      server.close();
      expect(body).toBe("ok");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
