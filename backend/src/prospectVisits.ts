// Prospection du jour au backoffice. Chaque matin, la liste de prospection du jour (fichier Markdown
// « liste-du-jour/AAAA-MM-JJ.md ») donne les premières visites du commercial (Romeo) et les relances d'Emefa (J+3, J+7,
// J+14). Elle est importée dans l'admin (page Prospects) : une ligne par visite ou relance, qui garde le lien WhatsApp
// prêt, et où l'équipe note le résultat (intéressé, rendez-vous, pas intéressé, fermé, pas faite, envoyée...).
// L'import est idempotent : une même visite (jour, type, nom) n'est créée qu'une fois et son résultat n'est jamais
// écrasé.

export const VISIT_KINDS = ["VISIT", "FOLLOWUP"] as const;
export type VisitKind = (typeof VISIT_KINDS)[number];
// INTERESTED : intéressé · MEETING : rendez-vous pris (installation) · NO : pas intéressé · ABSENT : fermé ou gérant
// absent · NOT_DONE : visite pas faite · SENT : relance envoyée, sans réponse pour l'instant.
export const VISIT_RESULTS = ["INTERESTED", "MEETING", "NO", "ABSENT", "NOT_DONE", "SENT"] as const;
export type VisitResult = (typeof VISIT_RESULTS)[number];
// Résultats qui ouvrent (ou mettent à jour) une fiche prospect dans le suivi en 7 étapes.
export const LEAD_STATUS_FOR: Partial<Record<VisitResult, "VISITED" | "MEETING">> = { INTERESTED: "VISITED", MEETING: "MEETING" };

export type ParsedVisit = {
  day: string;
  kind: VisitKind;
  agent: string;
  position: number;
  name: string;
  category: string | null;
  area: string | null;
  address: string | null;
  phone: string | null;
  landline: boolean;
  reason: string | null;
  hook: string | null;
  whatsappUrl: string | null;
  note: string | null;
};

const MONTHS: Record<string, number> = {
  janvier: 1, janv: 1, février: 2, fevrier: 2, févr: 2, fevr: 2, mars: 3, avril: 4, avr: 4, mai: 5, juin: 6,
  juillet: 7, juil: 7, août: 8, aout: 8, septembre: 9, sept: 9, octobre: 10, oct: 10, novembre: 11, nov: 11,
  décembre: 12, decembre: 12, déc: 12, dec: 12,
};
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
export function addDaysIso(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00:00Z`).getTime()) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

// Jour de la liste, lu dans son titre (« liste de prospection du mercredi 9 décembre 2026 »).
export function listDay(markdown: string): string | null {
  const title = markdown.split("\n").find((l) => l.startsWith("# ")) ?? "";
  const m = title.toLowerCase().match(/(\d{1,2})(?:er)?\s+([a-zéû]+)\.?\s+(\d{4})/);
  if (!m || !MONTHS[m[2]]) return null;
  const day = iso(Number(m[3]), MONTHS[m[2]], Number(m[1]));
  return isDay(day) ? day : null;
}

// Jour d'une partie de la liste (« Visites de jeudi 10/12 », « jeudi 26 nov. », « aujourd'hui », « demain »), l'année
// déduite du jour de la liste (décembre puis janvier).
export function sectionDay(heading: string, base: string): string {
  const year = Number(base.slice(0, 4));
  const baseMonth = Number(base.slice(5, 7));
  const at = (d: number, m: number) => iso(m < baseMonth - 6 ? year + 1 : m > baseMonth + 6 ? year - 1 : year, m, d);
  const h = heading.toLowerCase();
  const num = h.match(/\b(\d{1,2})\/(\d{1,2})\b/);
  if (num) return at(Number(num[1]), Number(num[2]));
  const word = h.match(/\b(\d{1,2})(?:er)?\s+([a-zéû]+)\.?/);
  if (word && MONTHS[word[2]]) return at(Number(word[1]), MONTHS[word[2]]);
  if (h.includes("demain")) return addDaysIso(base, 1);
  return base;
}

const clean = (v: string | undefined | null) => {
  const s = (v ?? "").replace(/\*\*/g, "").trim();
  return s ? s : null;
};
const phoneOf = (text: string) => {
  const m = text.match(/\+?228[\s\d]{8,12}/);
  return m ? m[0].replace(/\s+/g, " ").trim() : null;
};
const waOf = (text: string) => text.match(/\((https:\/\/wa\.me\/[^)\s]+)\)/)?.[1] ?? null;

// Lit une liste du jour (visites et relances du jour de la liste). Premières visites : entrées « **1. NOM** » ou « ### 1. NOM » sous « ### A. Visites ... ».
// Relances : lignes « - **NOM** (Type, +228 ...) · [Relance J+7, message prêt](https://wa.me/...) » sous un titre
// « **Relances J+N (...)** ».
export function parseDailyList(markdown: string, fallbackDay?: string): { day: string; visits: ParsedVisit[] } {
  const day = listDay(markdown) ?? fallbackDay ?? null;
  if (!day) throw new Error("Jour de la liste introuvable : le titre doit être « # ... liste de prospection du <jour> <JJ> <mois> <AAAA> »");
  const visits: ParsedVisit[] = [];
  let mode: "none" | "visits" | "followups" = "none";
  let sectionDate = day;
  let followNote: string | null = null;
  let current: ParsedVisit | null = null;
  let position = 0;
  const flush = () => {
    if (current) visits.push(current);
    current = null;
  };
  for (const raw of markdown.split("\n")) {
    const line = raw.trim();
    // Partie de premières visites (A, B, C).
    const section = line.match(/^###\s+[A-Z]\.\s+(.*)$/);
    if (section) {
      flush();
      mode = /visite|rendez-vous|tourn/i.test(section[1]) ? "visits" : "none";
      sectionDate = sectionDay(section[1], day);
      continue;
    }
    if (/^##\s/.test(line)) {
      flush();
      mode = /romeo|visites/i.test(line) && !/script/i.test(line) ? "visits" : "none";
      sectionDate = day;
      continue;
    }
    const follow = line.match(/^\*\*Relances?\s+(J\+\d+)[^*]*\*\*/i);
    if (follow) {
      flush();
      mode = "followups";
      const from = line.match(/\(([^)]*)\)/)?.[1];
      followNote = `Relance ${follow[1]}${from ? ` (${from.replace(/\*\*/g, "")})` : ""}`;
      continue;
    }
    if (/^\*\*Relances?\b/i.test(line) || /^\*\*(Prochaines|Le travail)/i.test(line)) {
      flush();
      mode = "none";
      continue;
    }
    if (mode === "visits") {
      const entry = line.match(/^(?:\*\*|###\s+)(\d+)\.\s+(.+?)(?:\*\*)?$/);
      if (entry) {
        flush();
        current = {
          day: sectionDate,
          kind: "VISIT",
          agent: "Romeo",
          position: ++position,
          name: entry[2].replace(/\*\*/g, "").trim(),
          category: null,
          area: null,
          address: null,
          phone: null,
          landline: false,
          reason: null,
          hook: null,
          whatsappUrl: null,
          note: null,
        };
        continue;
      }
      if (!current || !line.startsWith("- ")) continue;
      const v: ParsedVisit = current;
      const body = line.slice(2);
      const field = body.match(/^([^:]+?)\s*:\s*(.*)$/);
      const key = field?.[1].toLowerCase() ?? "";
      if (key === "type") {
        const parts = body.replace(/^Type\s*:\s*/i, "").split(" · ");
        v.category = clean(parts[0]);
        v.area = clean(parts[1]?.replace(/^Quartier\s*:\s*/i, ""));
        v.address = clean(parts.slice(2).join(" · "));
      } else if (key.startsWith("téléphone") || key.startsWith("telephone")) v.phone = phoneOf(body) ?? clean(field?.[2]);
      else if (key.startsWith("pourquoi")) v.reason = clean(field?.[2]);
      else if (key.startsWith("accroche")) v.hook = clean(field?.[2]);
      else if (waOf(body)) v.whatsappUrl ??= waOf(body);
      else if (/fixe/i.test(body)) v.landline = true;
      continue;
    }
    if (mode === "followups") {
      const f = line.match(/^- \*\*(.+?)\*\*\s*(?:\(([^)]*)\))?(.*)$/);
      if (!f) continue;
      const info = f[2] ?? "";
      const parts = info.split(",").map((s) => s.trim());
      visits.push({
        day,
        kind: "FOLLOWUP",
        agent: "Emefa",
        position: ++position,
        name: f[1].trim(),
        category: parts[0] && !parts[0].startsWith("+") ? parts[0] : null,
        area: null,
        address: null,
        phone: phoneOf(info),
        landline: /fixe/i.test(info) || /appelle/i.test(f[3]),
        reason: null,
        hook: null,
        whatsappUrl: waOf(f[3]),
        note: followNote,
      });
    }
  }
  flush();
  // Seules les visites du jour de la liste sont gardées : celles des jours suivants y sont annoncées mais peuvent encore
  // changer, elles viendront avec la liste de leur jour. Un même commerce n'est gardé qu'une fois par jour et par type.
  const seen = new Set<string>();
  return {
    day,
    visits: visits.filter((v) => {
      if (v.day !== day) return false;
      const k = `${v.day}|${v.kind}|${v.name}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }),
  };
}

// État affiché : à faire, en retard (jour passé sans résultat) ou fait.
export function visitState(v: { day: string; result: string | null }, today: string): "TODO" | "LATE" | "DONE" {
  if (v.result) return "DONE";
  return v.day < today ? "LATE" : "TODO";
}

// Requêtes SQL d'import (pour la routine du matin, qui écrit dans la base D1 sans passer par l'admin). INSERT OR IGNORE :
// une visite déjà importée garde ses valeurs et son résultat.
const q = (v: string | number | boolean | null) => (v === null ? "NULL" : typeof v === "number" ? String(v) : typeof v === "boolean" ? (v ? "1" : "0") : `'${v.replace(/'/g, "''")}'`);
export function importSql(visits: ParsedVisit[], source: string, now = new Date()) {
  const created = now.toISOString().replace("Z", "+00:00");
  return visits.map((v, i) => {
    const id = `pv${now.getTime().toString(36)}${i.toString(36).padStart(3, "0")}${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
    const cols = ["id", "day", "kind", "agent", "position", "name", "category", "area", "address", "phone", "landline", "reason", "hook", "whatsappUrl", "note", "source", "createdAt"];
    const vals = [id, v.day, v.kind, v.agent, v.position, v.name, v.category, v.area, v.address, v.phone, v.landline, v.reason, v.hook, v.whatsappUrl, v.note, source, created];
    return `INSERT OR IGNORE INTO "ProspectVisit" (${cols.map((c) => `"${c}"`).join(", ")}) VALUES (${vals.map(q).join(", ")});`;
  });
}

// Position approchée d'un commerce : le centre de la zone de livraison (table Zone) de son quartier, reconnu dans
// l'adresse puis dans le quartier de la liste. Sert à trier les visites du plus proche au plus loin ; c'est une
// approximation au quartier près, pas la position exacte du commerce.
const ZONE_KEYWORDS: [string, string[]][] = [
  ["akodessewa", ["akodessewa", "akodésséwa", "adakpamé", "adakpame"]],
  ["djidjol", ["djidjol", "atikoum", "totsivi", "gakli", "batomé", "batome"]],
  ["hédzranawoé", ["nukafu", "noukafou", "hédzranawoé", "hedzranawoe", "lomé ii", "lome ii", "aéroport", "aeroport", "cerfer"]],
  ["kégué", ["adidoadin", "agbalépédogan", "agbalepedogan", "avédji", "avedji", "limousine", "kégué", "kegue", "attiégou", "attiegou", "vakpossito", "togo 2000"]],
  ["adidogom", ["adidogom", "sagbado"]],
  ["agoè", ["agoè", "agoe"]],
  ["baguida", ["baguida", "avépozo", "avepozo"]],
  ["centre-ville", ["nyékonakpoè", "nyekonakpoe", "kodjoviakop", "centre-ville", "grand marché"]],
  ["tokoin", ["tokoin", "wuiti", "novissi", "casablanca", "doulassamé", "doulassame", "séminaire", "seminaire", "ramco", "collège protestant", "forever", "for ever", "lomégan", "lomègan", "lomegan", "doumassess"]],
  ["bè", ["kpota", "klikam", "ablogam", "souza", "kpéhénou", "kpehenou", "bassadji", "ahligo", "hedje", "adidapé", "adidape", "savonnerie", "anfamé", "anfame", "amoutiv", " bè", " be ", " bè-", " be-"]],
];
export type ZonePoint = { name: string; latitude: number | null; longitude: number | null };
export function placeOf(v: { address: string | null; area: string | null }, zones: ZonePoint[]): { zone: string; latitude: number; longitude: number } | null {
  for (const text of [v.address, v.area]) {
    if (!text) continue;
    const t = ` ${text.toLowerCase()} `;
    for (const [zoneKey, words] of ZONE_KEYWORDS) {
      if (!words.some((w) => t.includes(w))) continue;
      const z = zones.find((x) => x.name.toLowerCase().includes(zoneKey) && x.latitude != null && x.longitude != null);
      if (z) return { zone: z.name, latitude: z.latitude!, longitude: z.longitude! };
    }
  }
  return null;
}
