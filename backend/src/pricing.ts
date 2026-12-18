// choices : une valeur par groupe de choix du plat, dans l'ordre des groupes (ex. ["Arachide", "Piquant"]).
// note : instruction du client pour ce plat (« sans oignon », « bien cuit »), montrée à la cuisine avec le plat.
// units : plat à composer (MenuItem.unitName), nombre de pièces du plat (ex. 3 boules de khom).
export type CartLine = { menuItemId: string; quantity: number; variantId?: string; addonIds?: string[]; choices?: string[]; note?: string; units?: number };

// optional : le client peut ne rien choisir (absent : obligatoire, comme avant).
// multiple : le client peut cocher plusieurs réponses (absent : un seul choix) ; max : au plus tant de réponses.
// off : réponses épuisées pour le moment (ex. plus de khom blanc), retirées de values par optionGroups.
export type OptionGroup = { name: string; values: string[]; optional?: boolean; multiple?: boolean; max?: number; off?: string[] };

// Groupes de choix d'un plat, tels que gardés en base (JSON) : on ignore ce qui n'a pas la bonne forme.
// values ne garde que les réponses disponibles ; les réponses épuisées passent dans off (montrées grisées au client).
export function optionGroups(raw: unknown): OptionGroup[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((g) => {
    if (!g || typeof g !== "object") return [];
    const o = g as Record<string, unknown>;
    if (typeof o.name !== "string" || !Array.isArray(o.values)) return [];
    const max = o.multiple === true && typeof o.max === "number" && o.max >= 1 ? Math.floor(o.max) : undefined;
    const all = o.values.filter((v): v is string => typeof v === "string");
    const offList = Array.isArray(o.off) ? o.off.filter((v): v is string => typeof v === "string") : [];
    const off = all.filter((v) => offList.includes(v));
    return [
      {
        name: o.name,
        values: all.filter((v) => !off.includes(v)),
        ...(o.optional === true ? { optional: true } : {}),
        ...(o.multiple === true ? { multiple: true } : {}),
        ...(max ? { max } : {}),
        ...(off.length ? { off } : {}),
      },
    ];
  });
}

// Plusieurs réponses à une même question : envoyées dans une seule chaîne, séparées par des virgules
// (les réponses saisies par le restaurant n'en contiennent jamais, la saisie les sépare déjà ainsi).
export const joinChoice = (values: string[]) => values.join(", ");
export const splitChoice = (raw: string | undefined | null) => [...new Set((raw ?? "").split(",").map((v) => v.trim()).filter(Boolean))];

// Réponses du client à une question, vérifiées : null si elles ne respectent pas les règles du restaurant.
export function checkChoice(g: OptionGroup, raw: string | undefined | null): string[] | null {
  const picked = splitChoice(raw);
  if (picked.some((v) => !g.values.includes(v))) return null;
  if (!g.optional && picked.length === 0) return null;
  if (!g.multiple && picked.length > 1) return null;
  if (g.max && picked.length > g.max) return null;
  return picked;
}

// Message à montrer quand checkChoice refuse les réponses.
export function choiceError(g: OptionGroup, raw: string | undefined | null, itemName: string): string {
  const picked = splitChoice(raw);
  const n = picked.length;
  const gone = picked.find((v) => g.off?.includes(v));
  if (gone) return `« ${gone} » est épuisé pour « ${itemName} »`;
  if (!g.optional && g.values.length === 0) return `« ${g.name} » est épuisé pour « ${itemName} »`;
  if (n > 1 && !g.multiple) return `Un seul choix « ${g.name} » pour « ${itemName} »`;
  if (g.max && n > g.max) return `Au plus ${g.max} « ${g.name} » pour « ${itemName} »`;
  return `Choisissez « ${g.name} » pour « ${itemName} »`;
}

export function requiredGroupsOf(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((g): g is string => typeof g === "string" && g.trim() !== "").map((g) => g.trim()) : [];
}

// Nombre de choix permis dans une rubrique de suppléments d'un plat (ex. Accompagnements : au moins 2, au plus 6).
export type ChoiceLimit = { group: string; min: number; max: number | null };
export function choiceLimitsOf(raw: unknown): ChoiceLimit[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((l) => {
    const g = l && typeof l === "object" ? (l as Record<string, unknown>) : null;
    if (!g || typeof g.group !== "string" || !g.group.trim()) return [];
    const min = typeof g.min === "number" && g.min > 0 ? Math.floor(g.min) : 0;
    const max = typeof g.max === "number" && g.max > 0 ? Math.floor(g.max) : null;
    return min || max ? [{ group: g.group.trim(), min, max }] : [];
  });
}

export function photoList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((u): u is string => typeof u === "string") : [];
}

export type PricedItem = {
  id: string;
  name: string;
  price: number;
  variants: { id: string; name: string; price: number }[];
  addons: { id: string; name: string; price: number; group?: string | null }[];
  options?: unknown; // groupes de choix (JSON de la base)
  requiredGroups?: unknown; // rubriques de suppléments où il faut en choisir un (JSON de la base)
  choiceLimits?: unknown; // nombre de choix permis par rubrique (JSON de la base)
  unitName?: string | null; // plat à composer : pièce choisie en nombre (ex. « boule »), prix par pièce
  minUnits?: number; // nombre minimum de pièces
  stock?: number | null; // vide : illimité
};

export type PricedLine = {
  menuItemId: string;
  name: string;
  variantName: string | null;
  addons: { name: string; price: number }[];
  unitPrice: number;
  quantity: number;
};

export type PricedOrder = {
  lines: PricedLine[];
  subtotal: number;
  deliveryFee: number;
  total: number;
};

// Les prix viennent toujours de la base, jamais du client.
// names : noms des plats retirés de la carte, pour dire lequel au client (jamais l'identifiant technique, audit du
// 15 décembre 2026).
export function priceOrder(cart: CartLine[], items: PricedItem[], deliveryFee: number, names?: Map<string, string>): PricedOrder {
  const byId = new Map(items.map((i) => [i.id, i]));
  const merged = new Map<string, PricedLine>();

  for (const line of cart) {
    const item = byId.get(line.menuItemId);
    if (!item) throw new Error(`Article indisponible : ${names?.has(line.menuItemId) ? `« ${names.get(line.menuItemId)} »` : "un plat retiré de la carte"}`);

    let variant: PricedItem["variants"][number] | undefined;
    if (item.variants.length > 0) {
      variant = item.variants.find((v) => v.id === line.variantId);
      if (!variant) throw new Error(`Choisissez une variante pour « ${item.name} »`);
    }
    const addonIds = [...new Set(line.addonIds ?? [])].sort();
    const picked = addonIds.map((id) => {
      const addon = item.addons.find((a) => a.id === id);
      if (!addon) throw new Error(`Supplément indisponible pour « ${item.name} »`);
      return addon;
    });
    // Rubrique obligatoire pour ce plat (ex. Accompagnement) : un supplément et un seul, s'il y en a de proposés.
    for (const group of requiredGroupsOf(item.requiredGroups)) {
      const inGroup = (a: { group?: string | null }) => (a.group ?? "").trim() === group;
      if (!item.addons.some(inGroup)) continue;
      const n = picked.filter(inGroup).length;
      if (n !== 1) throw new Error(n ? `Un seul choix « ${group} » pour « ${item.name} »` : `Choisissez « ${group} » pour « ${item.name} »`);
    }
    // Nombre de choix fixé par le restaurant pour une rubrique : un minimum avant de pouvoir commander, un maximum.
    for (const { group, min, max } of choiceLimitsOf(item.choiceLimits)) {
      const inGroup = (a: { group?: string | null }) => (a.group ?? "").trim() === group;
      if (!item.addons.some(inGroup)) continue;
      const n = picked.filter(inGroup).length;
      if (n < min) throw new Error(`Choisissez au moins ${min} « ${group} » pour « ${item.name} »`);
      if (max !== null && n > max) throw new Error(`Au plus ${max} « ${group} » pour « ${item.name} »`);
    }
    const addons = picked.map((a) => ({ name: a.name, price: a.price }));

    // Réponses aux questions (sauce, cuisson…) : parmi les valeurs du restaurant, selon ses règles (obligatoire ou non,
    // un seul choix ou plusieurs).
    const groups = optionGroups(item.options);
    // Question facultative laissée vide : rien dans le libellé. Plusieurs réponses : « Garniture : Oignon, Piment ».
    const choices = groups.flatMap((g, i) => {
      const picked = checkChoice(g, line.choices?.[i]);
      if (!picked) throw new Error(choiceError(g, line.choices?.[i], item.name));
      return picked.length ? [`${g.name} : ${joinChoice(picked)}`] : [];
    });

    // Plat à composer (ex. khom) : nombre de pièces choisi par le client, au moins le minimum du restaurant (absent :
    // le minimum). Le prix d'une pièce est multiplié ; les suppléments restent comptés une fois par plat.
    const unitName = item.unitName?.trim() || null;
    const minUnits = Math.max(item.minUnits ?? 1, 1);
    const units = unitName ? (line.units ?? minUnits) : 1;
    if (unitName && units < minUnits) throw new Error(`Au moins ${minUnits} ${unitName} pour « ${item.name} »`);

    // Instruction du client : sur une seule ligne, sans le séparateur « · » du libellé.
    const note = (line.note ?? "").replace(/\s+/g, " ").replace(/·/g, "-").trim().slice(0, 140);
    const key = [item.id, variant?.id ?? "", ...addonIds, ...choices, note ? `note=${note}` : "", unitName ? `units=${units}` : ""].join("|");
    const existing = merged.get(key);
    if (existing) {
      existing.quantity += line.quantity;
      continue;
    }
    // Les choix suivent la variante dans le libellé : cuisine, livreur et reçu les voient sans autre changement.
    const label = [unitName ? `${units} × ${unitName}` : "", variant?.name, ...choices, note ? `Note : ${note}` : ""].filter(Boolean).join(" · ");
    merged.set(key, {
      menuItemId: item.id,
      name: item.name,
      variantName: label || null,
      addons,
      unitPrice: (variant?.price ?? item.price) * units + addons.reduce((s, a) => s + a.price, 0),
      quantity: line.quantity,
    });
  }

  const lines = [...merged.values()];
  // Stock limité : la quantité totale du plat (toutes variantes) ne peut pas le dépasser.
  for (const item of items) {
    if (item.stock == null) continue;
    const wanted = lines.filter((l) => l.menuItemId === item.id).reduce((s, l) => s + l.quantity, 0);
    if (wanted > item.stock) {
      throw new Error(item.stock > 0 ? `Plus que ${item.stock} « ${item.name} » disponible(s)` : `« ${item.name} » est épuisé`);
    }
  }
  const subtotal = lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
  return { lines, subtotal, deliveryFee, total: subtotal + deliveryFee };
}

export function formatFcfa(amount: number): string {
  return `${amount.toLocaleString("fr-FR").replace(/ | /g, " ")} FCFA`;
}

// Sans 0/O, 1/I/L : lisible à l'oral et au téléphone.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

// Tirage cryptographique : les codes servent à suivre une commande, ils ne doivent pas être prévisibles.
export const secureRandom = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;

// Code public d'une commande : préfixe + 8 caractères en deux groupes (ex. ZD-K7MQ-3XPA).
export function publicCode(prefix: string, random: () => number = secureRandom): string {
  let code = "";
  for (let i = 0; i < 8; i++) code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  return `${prefix}-${code.slice(0, 4)}-${code.slice(4)}`;
}

export function orderCode(random: () => number = secureRandom): string {
  return publicCode("ZD", random);
}

// Remet en forme un code saisi à la main (minuscules, espaces, tirets oubliés).
// Les anciens codes à 4 caractères (ZD-B4Q4) restent reconnus.
export function normalizeCode(input: string): string {
  const raw = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const m = /^(Z[A-Z])([A-Z0-9]{4})([A-Z0-9]{4})?$/.exec(raw);
  if (!m) return input.toUpperCase().replace(/\s/g, "");
  return m[3] ? `${m[1]}-${m[2]}-${m[3]}` : `${m[1]}-${m[2]}`;
}

export function lineLabel(l: { name: string; variantName?: string | null; addons?: { name: string }[] }): string {
  const extras = [l.variantName, ...(l.addons ?? []).map((a) => `+ ${a.name}`)].filter(Boolean);
  return extras.length ? `${l.name} (${extras.join(", ")})` : l.name;
}

type WhatsappOrder = {
  code: string;
  title: string; // « Restaurant : … » ou « Colis : … »
  zoneName: string;
  customerName: string;
  customerPhone: string;
  address: string;
  note?: string | null;
  paymentMethod: "CASH" | "MOBILE_MONEY";
  payer?: string; // colis : SENDER ou RECIPIENT
  details: string[];
  subtotal: number;
  deliveryFee: number;
  extraFee?: number;
  total: number;
};

export function whatsappMessage(o: WhatsappOrder): string {
  const lines = [
    `Nouvelle commande ${o.code}`,
    o.title,
    "",
    ...o.details,
    "",
    ...(o.subtotal ? [`Sous-total : ${formatFcfa(o.subtotal)}`] : []),
    `Livraison (${o.zoneName}) : ${formatFcfa(o.deliveryFee)}`,
    ...(o.extraFee ? [`Supplément : ${formatFcfa(o.extraFee)}`] : []),
    `Total : ${formatFcfa(o.total)}`,
    `Paiement : ${o.payer === "RECIPIENT" ? "par le destinataire, en espèces à la livraison" : o.paymentMethod === "CASH" ? "Espèces à la livraison" : "Mobile money"}`,
    "",
    `Client : ${o.customerName}, ${o.customerPhone}`,
    `Adresse : ${o.address}`,
  ];
  if (o.note) lines.push(`Note : ${o.note}`);
  return lines.join("\n");
}

export function foodDetails(lines: PricedLine[]): string[] {
  return lines.map((l) => `${l.quantity} x ${lineLabel(l)} (${formatFcfa(l.unitPrice * l.quantity)})`);
}

export function whatsappUrl(phone: string, message: string): string {
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}
