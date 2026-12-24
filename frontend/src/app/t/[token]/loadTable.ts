import { cache } from "react";
import { type Restaurant, type TableInfo } from "@/lib/api";
import { serverGet } from "@/lib/serverApi";

// Table d'un QR code : une seule lecture de l'API par visite, partagée entre le titre de la page et la carte.
// Avant, le titre et la page la lisaient chacun : un aller-retour de plus avant l'affichage, au scan du QR code.
export const getTable = cache((token: string) => serverGet<TableInfo>(`/api/tables/${encodeURIComponent(token)}`));

// Table d'un QR code et carte de son restaurant, avec les plats et les prix de la zone de la table (ex. Rooftop) ;
// null si le QR code n'existe plus.
export async function loadTable(token: string) {
  const table = await getTable(token);
  if (!table) return null;
  const restaurant = await serverGet<Restaurant>(`/api/restaurants/${encodeURIComponent(table.restaurant.slug)}?surPlace=1&table=${encodeURIComponent(token)}`);
  return restaurant ? { table, restaurant } : null;
}
