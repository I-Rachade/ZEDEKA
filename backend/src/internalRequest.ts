// Requête interne du robot WhatsApp vers sa propre API (POST /api/orders ou /api/parcels), dans le même Worker.
// Content-Length est obligatoire : sans lui, le pont node:http de Cloudflare transmet la requête sans longueur ni
// « chunked », express.json() croit qu'il n'y a pas de corps et la validation échoue (« Champ manquant : » vide,
// colis du 11/12/2026 à 21 h 06).
export function internalRequest(origin: string, path: string, body: unknown, phone: string): Request {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  return new Request(`${origin.replace(/\/$/, "")}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": String(bytes.byteLength),
      "cf-connecting-ip": `whatsapp:${phone.replace(/\D/g, "")}`,
    },
    body: bytes,
  });
}
