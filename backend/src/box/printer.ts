import { connect } from "node:net";

// Envoi brut sur une imprimante réseau (port 9100, « RAW » / JetDirect), le mode de presque toutes les imprimantes
// thermiques Ethernet ou Wi-Fi.
export function sendToPrinter(host: string, port: number, data: Uint8Array, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    const fail = (e: Error) => {
      socket.destroy();
      reject(e);
    };
    socket.setTimeout(timeoutMs, () => fail(new Error(`Imprimante ${host}:${port} sans réponse`)));
    socket.once("error", fail);
    socket.once("connect", () => socket.end(Buffer.from(data), () => resolve()));
  });
}
