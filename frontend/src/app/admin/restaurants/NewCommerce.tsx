"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { adminFetch, type AdminRestaurant, type CommerceKind, type RestaurantLocationLink } from "@/lib/admin";
import { button, buttonGhost, Card, ErrorNote, input } from "../ui";
import { useAction } from "../useAdmin";
import { useT } from "@/lib/i18n/client";
import { type LocationChoice, LocationChoiceField, RestaurantLinkCard } from "./RestaurantLocation";
import { commerceBody, CommerceKindFields } from "./CommerceKind";

function slugify(name: string) {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

// Formulaire « Nouveau restaurant » ou « Nouvelle boutique » : le type est fixé par la page qui l'ouvre.
export function NewCommerce({ kind, onClose }: { kind: CommerceKind; onClose: () => void }) {
  const router = useRouter();
  const action = useAction();
  const [name, setName] = useState("");
  const [location, setLocation] = useState<LocationChoice>(null);
  const [created, setCreated] = useState<{ id: string; name: string; link: RestaurantLocationLink } | null>(null);
  const [missing, setMissing] = useState(false);
  const t = useT();
  const shop = kind === "SHOP";

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // La position est obligatoire : placée sur la carte, ou demandée au gérant.
    if (!location) {
      setMissing(true);
      return;
    }
    const f = new FormData(e.currentTarget);
    let r: AdminRestaurant | null = null;
    const ok = await action.run(async () => {
      r = await adminFetch<AdminRestaurant>("/restaurants", {
        method: "POST",
        body: {
          name: f.get("name"),
          slug: f.get("slug"),
          phone: f.get("phone"),
          address: f.get("address"),
          commissionRate: Number(f.get("commissionRate")),
          // Vide : le prix d'abonnement en vigueur (Réglages).
          ...(f.get("subscriptionFee") ? { subscriptionFee: Number(f.get("subscriptionFee")) } : {}),
          ...commerceBody(f),
          ...(location.mode === "map" ? location.point : { requestLocation: true }),
        },
      });
    });
    if (!ok || !r) return;
    const made: AdminRestaurant = r;
    // Position demandée : on montre d'abord le lien à envoyer au gérant.
    if (made.locationLink) setCreated({ id: made.id, name: made.name, link: made.locationLink });
    else router.push(`/admin/restaurants/${made.id}`);
  }

  if (created)
    return (
      <Card title={shop ? "Boutique créée" : "Restaurant créé"}>
        <p className="mb-3 text-sm text-stone-600">
          {t("{name} est créé et reste masqué aux clients jusqu'à ce que le gérant envoie la position.", { name: created.name })}
        </p>
        <RestaurantLinkCard link={created.link} />
        <div className="mt-3 flex gap-2">
          <Link href={`/admin/restaurants/${created.id}`} className={button}>
            {shop ? t("Ouvrir la fiche de la boutique") : t("Ouvrir la fiche du restaurant")}
          </Link>
          <button type="button" onClick={onClose} className={buttonGhost}>
            {t("Fermer")}
          </button>
        </div>
      </Card>
    );

  return (
    <Card title={shop ? "Nouvelle boutique" : "Nouveau restaurant"}>
      <form onSubmit={create} className="grid gap-2 sm:grid-cols-2">
        <input name="name" required placeholder={t("Nom")} className={input} value={name} onChange={(e) => setName(e.target.value)} />
        <input name="slug" required placeholder={t("Adresse web (slug)")} className={input} key={slugify(name)} defaultValue={slugify(name)} />
        <input name="phone" required placeholder={t("Téléphone")} className={input} />
        <input name="address" required placeholder={t("Quartier, Lomé")} className={input} />
        <label className="flex items-center gap-2 text-sm">
          {t("Commission (%)")}
          <input name="commissionRate" type="number" min={0} max={50} defaultValue={0} className={`${input} w-20`} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          {t("Abonnement (FCFA/mois)")}
          <input name="subscriptionFee" type="number" min={0} max={1000000} step={500} placeholder={t("prix actuel")} className={`${input} w-28`} />
        </label>
        <CommerceKindFields fixedKind={kind} />
        <LocationChoiceField
          value={location}
          onChange={(v) => {
            setLocation(v);
            setMissing(false);
          }}
        />
        {missing && (
          <p role="alert" className="text-sm text-red-700 sm:col-span-2">
            {shop ? t("Placez la boutique sur la carte, ou demandez sa position au gérant.") : t("Placez le restaurant sur la carte, ou demandez sa position au gérant.")}
          </p>
        )}
        <div className="flex gap-2 sm:col-span-2">
          <button className={button}>{location?.mode === "request" ? t("Créer et obtenir le lien") : t("Créer")}</button>
          <button type="button" onClick={onClose} className={buttonGhost}>
            {t("Annuler")}
          </button>
        </div>
      </form>
      <div className="mt-2">
        <ErrorNote message={action.error} />
      </div>
    </Card>
  );
}
