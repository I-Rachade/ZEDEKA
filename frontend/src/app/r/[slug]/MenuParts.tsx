"use client";

import { useEffect, useState } from "react";
import { DialogBox } from "@/components/DialogBox";
import { Icon } from "@/components/panel/icons";
import { ACTIVE_PROMO_KEY, checkPromo, soldOut, type MenuItem, type Restaurant } from "@/lib/api";
import { useStored, writeStored } from "@/lib/device";
import { useI18n, useT } from "@/lib/i18n/client";
import { dishArt, initials, patternClass } from "@/lib/pattern";
import { THUMB_SIDE, thumbOf } from "@/lib/media";

// Prix court des pastilles : « 1 500 F ».
export const shortF = (n: number) => `${n.toLocaleString("fr-FR")} F`;

// Ligne de quatre chiffres sous le nom du restaurant : note, achat minimum, prix de la livraison, délai.
// fee : prix de la livraison pour ce client (distance entre lui et le restaurant), feeFrom : prix « dès » quand sa
// position n'est pas connue ; null : tarif indisponible.
export function StatsRow({ restaurant, fee, feeFrom, table }: { restaurant: Restaurant; fee: number | null; feeFrom: boolean; table?: boolean }) {
  const t = useT();
  const cells: { top: React.ReactNode; bottom: string }[] = [
    restaurant.rating && restaurant.rating.count > 0
      ? { top: <>★ {restaurant.rating.avg.toFixed(1).replace(".", ",")}</>, bottom: t("{n} avis", { n: restaurant.rating.count }) }
      : { top: t("Nouveau"), bottom: t("sur Zedeka") },
    { top: restaurant.minOrderAmount > 0 ? shortF(restaurant.minOrderAmount) : t("Aucun"), bottom: t("Achat min.") },
    table
      ? { top: "0 F", bottom: t("Servi à table") }
      : {
          // « dès » en petit au-dessus du prix : la case est étroite sur téléphone, le prix doit rester lisible en entier.
          top:
            fee === null ? (
              "—"
            ) : feeFrom ? (
              <span className="relative">
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 text-[10px] font-medium leading-none text-stone-500">{t("dès")}</span>
                {shortF(fee)}
              </span>
            ) : (
              shortF(fee)
            ),
          bottom: t("Livraison"),
        },
    { top: `${restaurant.deliveryTimeMin} - ${restaurant.deliveryTimeMax}`, bottom: t("minutes") },
  ];
  return (
    <dl className="mt-3 grid grid-cols-4 rounded-2xl bg-stone-100/80 pb-3 pt-4 text-center">
      {cells.map((c, i) => (
        <div key={i} className={`min-w-0 px-1 ${i > 0 ? "border-l border-stone-300/70" : ""}`}>
          <dd className="overflow-visible whitespace-nowrap text-[clamp(12px,3.9vw,16px)] font-bold leading-tight text-ink">{c.top}</dd>
          <dt className="mt-0.5 truncate text-[clamp(10px,3.1vw,12px)] text-stone-500">{c.bottom}</dt>
        </div>
      ))}
    </dl>
  );
}

// Billet « code promo » : ajouter un code, voir celui qui est retenu, ou prendre l'offre du restaurant. Le code
// retenu est repris tout seul à la caisse (même clé que « Activer » sur l'accueil), où le serveur calcule la remise.
export function PromoTicket({ restaurant, subtotal, deliveryFee }: { restaurant: Restaurant; subtotal: number; deliveryFee: number }) {
  const { t, locale } = useI18n();
  const active = useStored<string>(ACTIVE_PROMO_KEY);
  const [label, setLabel] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Code retenu : son texte (« -10 % », « Livraison offerte »…), ou la condition qui manque encore (minimum).
  useEffect(() => {
    if (!active) return setLabel(null);
    let current = true;
    checkPromo({ code: active, restaurantSlug: restaurant.slug, subtotal, deliveryFee })
      .then((r) => current && (setLabel(r.label), setNote(null)))
      .catch((e: Error) => current && (setLabel(null), setNote(e.message)));
    return () => {
      current = false;
    };
  }, [active, restaurant.slug, subtotal, deliveryFee]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const code = text.trim();
    if (!code) return;
    setBusy(true);
    setError(null);
    try {
      await checkPromo({ code, restaurantSlug: restaurant.slug, subtotal, deliveryFee });
      writeStored(ACTIVE_PROMO_KEY, code.toUpperCase());
      setEditing(false);
    } catch (err) {
      const message = (err as Error).message;
      // Code valable mais pas encore utilisable (minimum de commande, compte) : retenu, la condition s'affiche.
      if (/^Ce code vaut dès|^Connectez-vous|^La livraison est déjà offerte|^Ce code ne donne pas/.test(message)) {
        writeStored(ACTIVE_PROMO_KEY, code.toUpperCase());
        setEditing(false);
      } else setError(message);
    } finally {
      setBusy(false);
    }
  }

  const offer = restaurant.promo;
  const head = active ? t("Code promo ajouté") : offer ? t("Offre du restaurant") : t("Pas de code promo");
  const title = active ? (label ? `${active} · ${label}` : active) : offer ? offer.title || offer.label : t("Ajouter un code promo");
  return (
    <>
      <div className="relative mt-4 overflow-hidden rounded-2xl bg-surface p-4 pr-3 shadow-[0_2px_12px_rgb(0_0_0/0.06)] ring-1 ring-stone-200/70">
        {/* Encoches du billet. */}
        <span aria-hidden="true" className="absolute -left-2.5 top-1/2 h-5 w-5 -translate-y-1/2 rounded-full app-bg ring-1 ring-stone-200/70" />
        <span aria-hidden="true" className="absolute -right-2.5 top-1/2 h-5 w-5 -translate-y-1/2 rounded-full app-bg ring-1 ring-stone-200/70" />
        <div className="flex items-center gap-3 pl-2">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] text-stone-500">{head}</p>
            <p className="text-[17px] font-bold leading-snug text-ink">{title}</p>
            {active && note && <p className="mt-0.5 text-[13px] text-amber-700">{note}</p>}
            {!active && offer?.endsAt && (
              <p className="mt-0.5 text-[13px] text-stone-500">
                {t("jusqu'au {date}", { date: new Date(offer.endsAt).toLocaleDateString(locale, { day: "numeric", month: "short", timeZone: "Africa/Lome" }) })}
              </p>
            )}
          </div>
          {active ? (
            <button type="button" onClick={() => writeStored(ACTIVE_PROMO_KEY, null)} className="shrink-0 rounded-full bg-stone-100 px-4 py-2.5 text-[14px] font-semibold text-stone-700">
              {t("Retirer")}
            </button>
          ) : offer ? (
            <button type="button" onClick={() => writeStored(ACTIVE_PROMO_KEY, offer.code)} className="shrink-0 rounded-full bg-emerald-600 px-4 py-2.5 text-[14px] font-semibold text-white">
              {t("Utiliser")}
            </button>
          ) : (
            <button type="button" onClick={() => setEditing(true)} aria-label={t("Ajouter un code promo")} className="grid h-12 w-28 shrink-0 place-items-center rounded-full bg-emerald-600 text-white active:scale-95">
              <Icon name="plus" className="h-6 w-6" />
            </button>
          )}
        </div>
        {!active && offer && (
          <button type="button" onClick={() => setEditing(true)} className="mt-2 pl-2 text-[13px] font-semibold text-emerald-700">
            {t("J'ai un autre code")}
          </button>
        )}
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={() => setEditing(false)}>
          <DialogBox
            onClose={() => setEditing(false)}
            aria-label={t("Ajouter un code promo")}
            onClick={(e) => e.stopPropagation()}
            className="anim-slide-up w-full max-w-md rounded-t-[14px] bg-surface p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:rounded-2xl"
          >
            <form onSubmit={submit}>
              <h2 className="text-[20px] font-bold">{t("Ajouter un code promo")}</h2>
              <p className="mt-1 text-sm text-stone-500">{t("La remise s'applique à la caisse.")}</p>
              <input
                autoFocus
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={30}
                autoCapitalize="characters"
                placeholder={t("Votre code")}
                aria-label={t("Votre code")}
                className="mt-4 w-full rounded-xl border border-stone-300 px-4 py-3 text-[17px] uppercase tracking-wide"
              />
              {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
              <button disabled={busy || !text.trim()} className="mt-4 w-full rounded-2xl bg-emerald-600 px-4 py-4 text-[17px] font-semibold text-white disabled:opacity-50">
                {busy ? t("Vérification…") : t("Valider")}
              </button>
            </form>
          </DialogBox>
        </div>
      )}
    </>
  );
}

// Petite photo d'une catégorie : celle du premier plat photographié, sinon les initiales sur un motif.
export function CategoryThumb({ name, items, size = "h-14 w-14" }: { name: string; items: MenuItem[]; size?: string }) {
  const photo = items.find((m) => m.imageUrl)?.imageUrl;
  // Sans photo du restaurant : illustration de la catégorie (boissons, grillades…) plutôt que des initiales.
  const art = photo ? null : dishArt(name, ...items.map((m) => m.name));
  return photo || art ? (
    // eslint-disable-next-line @next/next/no-img-element -- photo d'un plat du restaurant ou illustration Zedeka, décorative
    <img src={photo ? thumbOf(photo) : art!} alt="" loading="lazy" decoding="async" width={THUMB_SIDE} height={THUMB_SIDE} className={`${size} shrink-0 rounded-xl object-cover`} />
  ) : (
    <span aria-hidden="true" className={`${patternClass(name)} ${size} grid shrink-0 place-items-center rounded-xl`}>
      <span className="rounded bg-surface/90 px-1 text-[11px] font-extrabold text-ink">{initials(name)}</span>
    </span>
  );
}

// Coupure avec trait d'union seulement pour un mot trop long (« Combinaisons », « accompagnements »).
// Tuiles des catégories sur deux lignes qui défilent de gauche à droite (la suivante dépasse au bord pour inviter à
// faire glisser) : nom à gauche, photo à droite ; toucher descend à la rubrique.
export function CategoryTiles({ categories, onPick }: { categories: [string, MenuItem[]][]; onPick: (category: string) => void }) {
  const t = useT();
  if (categories.length < 2) return null;
  return (
    <nav
      aria-label={t("Catégories de la carte")}
      data-noswipe
      className={`-mx-4 mt-4 grid snap-x snap-mandatory scroll-px-4 auto-cols-[46%] grid-flow-col gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:auto-cols-[30%] sm:px-0 lg:auto-cols-[23%] [&::-webkit-scrollbar]:hidden ${categories.length > 3 ? "grid-rows-2" : "grid-rows-1"}`}
    >
      {categories.map(([c, items]) => (
        <button
          key={c}
          type="button"
          onClick={() => onPick(c)}
          className="flex min-h-[68px] snap-start items-center gap-2 rounded-2xl bg-surface py-2.5 pl-3 pr-2 text-left shadow-[0_2px_10px_rgb(0_0_0/0.06)] ring-1 ring-stone-200/70 active:scale-[0.98]"
        >
          <span lang="fr" className={`line-clamp-2 min-w-0 flex-1 text-[14px] ${/\p{L}{11,}/u.test(c) ? "hyphens-auto" : ""} font-semibold leading-snug text-ink`}>{c}</span>
          <CategoryThumb name={c} items={items} size="h-11 w-11" />
        </button>
      ))}
    </nav>
  );
}

// Carte d'un plat dans le carrousel d'une catégorie : grande photo, nom, prix, bouton « + » sur la photo.
export function DishCard({
  item,
  price,
  struck,
  count,
  canAdd,
  onOpen,
  onAdd,
  onSiteBadge = false,
  className = "w-[44%] shrink-0 snap-start sm:w-52",
}: {
  item: MenuItem;
  price: string;
  struck: string | null;
  count: number;
  canAdd: boolean;
  onOpen: () => void;
  // Pastille « Sur place uniquement » : à la borne seulement (le client peut y choisir « à emporter ») ; à table, tout
  // est servi sur place, la pastille ne dit rien de plus.
  onSiteBadge?: boolean;
  onAdd: () => void;
  className?: string;
}) {
  const t = useT();
  return (
    <li className={className}>
      <div className="relative">
        <button type="button" onClick={onOpen} className="block w-full" aria-label={t("Voir {name}", { name: item.name })}>
          {item.imageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- photo fournie par le restaurant
            <img src={thumbOf(item.imageUrl)} alt="" loading="lazy" decoding="async" className={`aspect-[4/3] w-full rounded-2xl bg-stone-100 object-cover ${soldOut(item) ? "opacity-50 grayscale" : ""}`} />
          ) : dishArt(item.name, item.category) ? (
            // eslint-disable-next-line @next/next/no-img-element -- illustration Zedeka de la catégorie (plat sans photo)
            <img src={dishArt(item.name, item.category)!} alt="" loading="lazy" decoding="async" className={`aspect-[4/3] w-full rounded-2xl bg-stone-100 object-cover ${soldOut(item) ? "opacity-50 grayscale" : ""}`} />
          ) : (
            <span aria-hidden="true" className={`${patternClass(item.name)} grid aspect-[4/3] w-full place-items-center rounded-2xl`}>
              <span className="rounded-md bg-surface/90 px-1.5 text-[13px] font-extrabold text-ink">{initials(item.name)}</span>
            </span>
          )}
        </button>
        {canAdd && (
          <button
            type="button"
            onClick={onAdd}
            aria-label={count > 0 ? t("Ajouter encore {name} ({n} dans le panier)", { name: item.name, n: count }) : t("Ajouter {name}", { name: item.name })}
            className={`hit absolute bottom-2 right-2 grid h-9 min-w-9 place-items-center rounded-full px-2 font-semibold shadow-md transition active:scale-90 ${count > 0 ? "bg-emerald-600 text-white" : "bg-surface text-emerald-700"}`}
          >
            {count > 0 ? (
              <span key={count} className="anim-bump text-sm">
                {count}
              </span>
            ) : (
              <Icon name="plus" className="h-5 w-5" />
            )}
          </button>
        )}
      </div>
      <button type="button" onClick={onOpen} className="mt-2 block w-full text-left" tabIndex={-1}>
        <span className="line-clamp-2 block text-[15px] font-semibold leading-snug">{item.name}</span>
        <span className="mt-0.5 block text-[15px] font-bold">
          {price}
          {struck && <s className="ml-1.5 text-[12px] font-normal text-stone-400">{struck}</s>}
        </span>
        {soldOut(item) && <span className="mt-1 inline-block rounded-full bg-stone-200 px-2 py-0.5 text-[11px] font-semibold text-stone-600">{t("Épuisé")}</span>}
        {item.onSiteOnly && onSiteBadge && <span className="mt-1 inline-block rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-800">{t("Sur place uniquement")}</span>}
      </button>
    </li>
  );
}
