// Horloge logique hybride (HLC) du serveur local et du cloud. Une heure murale seule ne suffit pas pour départager deux
// modifications : l'horloge d'une caisse peut avancer ou retarder de plusieurs minutes. L'HLC garde l'heure murale
// quand elle avance, et un compteur quand deux événements tombent dans la même milliseconde ou que l'horloge recule.
// Format texte triable : « 0001767000000000-0003-box_xxx » (millisecondes sur 16 chiffres, compteur, nœud).

export type Hlc = { ms: number; counter: number; node: string };

export function formatHlc(h: Hlc): string {
  return `${String(h.ms).padStart(16, "0")}-${String(h.counter).padStart(4, "0")}-${h.node}`;
}

export function parseHlc(s: string): Hlc {
  const [ms, counter, ...node] = s.split("-");
  const out = { ms: Number(ms), counter: Number(counter), node: node.join("-") };
  if (!Number.isFinite(out.ms) || !Number.isFinite(out.counter) || !out.node) throw new Error(`HLC invalide : ${s}`);
  return out;
}

export function compareHlc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// Horloge d'un nœud (« cloud » ou l'identifiant du serveur local). tick() pour un événement local, receive() quand un
// lot arrive de l'autre côté : l'horloge ne revient jamais en arrière.
export function createClock(node: string, now: () => number = Date.now) {
  let last: Hlc = { ms: 0, counter: 0, node };
  return {
    tick(): string {
      const wall = now();
      last = wall > last.ms ? { ms: wall, counter: 0, node } : { ms: last.ms, counter: last.counter + 1, node };
      return formatHlc(last);
    },
    receive(remote: string): string {
      const r = parseHlc(remote);
      const wall = now();
      const ms = Math.max(wall, last.ms, r.ms);
      const counter = ms === last.ms && ms === r.ms ? Math.max(last.counter, r.counter) + 1 : ms === last.ms ? last.counter + 1 : ms === r.ms ? r.counter + 1 : 0;
      last = { ms, counter, node };
      return formatHlc(last);
    },
  };
}
