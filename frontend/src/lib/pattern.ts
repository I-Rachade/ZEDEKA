// Motif de remplacement (classes pat-0 à pat-5 de globals.css) choisi d'après un nom : toujours le même pour un plat ou un restaurant.
export function patternClass(key: string): string {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `pat-${h % 6}`;
}

// Initiales courtes pour un restaurant sans logo : « Chez Tante Ama » → « CTA ».
export function initials(name: string): string {
  const words = name.split(/[\s'’-]+/).filter((w) => w.length > 1 || /[A-Z0-9]/.test(w));
  return (words.length > 1 ? words.slice(0, 3).map((w) => w[0]) : [name.slice(0, 2)]).join("").toUpperCase();
}

// Illustration générique (public/categories/<clé>.webp, photos Zedeka) pour un plat ou une rubrique sans photo,
// trouvée d'après les mots de son nom. Aucune correspondance : le plat local, jamais de lettres sur un motif
// (écrans validés le 25/12 : plus de « PL », « CTA »).
const ART: [RegExp, string][] = [
  [/boisson|jus|bissap|soda|coca|eau|bi[eè]re|th[eé]|caf[eé]|cocktail|smoothie|drink/i, "boisson"],
  [/dessert|g[aâ]teau|glace|cr[eê]pe|beignet|yaourt|patisserie|pâtisserie|sucr/i, "dessert"],
  [/pizza/i, "pizza"],
  [/burger/i, "burger"],
  [/sandwich|chawarma|shawarma|tacos|wrap|panini|fajita/i, "sandwich"],
  [/poisson|tilapia|capitaine|thon|sardine|crevette|fruits de mer|fish/i, "poisson"],
  [/brochette|grill|braise|barbecue|suya|choukouya|kebab/i, "grillade"],
  [/poulet|chicken|aile|cuisse/i, "poulet"],
  [/riz|attiéké|attieke|couscous|spaghetti|p[aâ]tes|macaroni/i, "riz"],
  [/fufu|foufou|akoum[eé]|pâte|ablo|kom|gboma|sauce|ragout|ragoût|local|plat/i, "local"],
];
export function dishArt(...names: (string | null | undefined)[]): string {
  for (const name of names) {
    if (!name) continue;
    const hit = ART.find(([re]) => re.test(name));
    if (hit) return `/categories/${hit[1]}.webp`;
  }
  return "/categories/local.webp";
}
