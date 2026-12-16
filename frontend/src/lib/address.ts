// Adresse d'un commerce montrée aux clients : sans nos notes internes entre parenthèses (« position GPS enregistrée,
// adresse à confirmer », « GPS approximatif »…). Le client voit seulement le quartier et la ville.
const INTERNAL_NOTE = /\s*\([^)]*(gps|confirmer|approximati|boutique en ligne|livraison dans)[^)]*\)/gi;

export function publicAddress(address: string): string {
  return address.replace(INTERNAL_NOTE, "").replace(/\s{2,}/g, " ").trim();
}
