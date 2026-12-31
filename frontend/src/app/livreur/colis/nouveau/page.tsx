"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Point } from "@/components/MapPicker";
import { card, input, primary, TopBar } from "@/app/app/ui";
import { fcfa } from "@/lib/api";
import { driverFetch } from "@/lib/driver";
import { useT } from "@/lib/i18n/client";
import { useSubmitKey } from "@/lib/submitKey";
import { useDriver } from "../../DriverShell";

const MapPicker = dynamic(() => import("@/components/MapPicker"), { ssr: false });

type Category = { id: string; name: string };
type Preview = { gridFee: number | null; km: number | null };
type Created = { id: string; code: string; total: number; driverPriced: boolean; message: { text: string; whatsappUrl: string } | null };

// Livraison reçue par un appel au livreur : il la saisit en entier (client, départ, arrivée, destinataire, prix) pour
// qu'elle soit dans Zedeka. Prix de la grille par défaut ; le livreur peut écrire le prix convenu, l'équipe le voit.
// La commande est déjà à lui et suit ensuite les étapes normales (récupéré, livré, espèces).
export default function NewDriverParcel() {
  const router = useRouter();
  const t = useT();
  const { reload } = useDriver();
  const submitKey = useSubmitKey();
  const [categories, setCategories] = useState<Category[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [pickupAddress, setPickupAddress] = useState("");
  const [pickup, setPickup] = useState<Point | null>(null);
  const [address, setAddress] = useState("");
  const [drop, setDrop] = useState<Point | null>(null);
  const [recipientName, setRecipientName] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [payer, setPayer] = useState<"SENDER" | "RECIPIENT">("SENDER");
  const [note, setNote] = useState("");
  const [changePrice, setChangePrice] = useState(false);
  const [price, setPrice] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [picking, setPicking] = useState<"pickup" | "drop" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);

  useEffect(() => {
    driverFetch<{ categories: Category[] }>("/parcels/options")
      .then((o) => setCategories(o.categories))
      .catch(() => setCategories([]));
  }, []);

  // Départ « ma position » par défaut : le livreur est souvent chez l'expéditeur, ou il le corrige sur la carte.
  function myPosition() {
    if (!("geolocation" in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (p) => setPickup({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => setError(t("Position indisponible : placez le départ sur la carte")),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 30_000 },
    );
  }

  const body = {
    customerName: customerName.trim(),
    customerPhone,
    pickupAddress: pickupAddress.trim(),
    ...(pickup ? { pickupLatitude: pickup.latitude, pickupLongitude: pickup.longitude } : {}),
    address: address.trim(),
    ...(drop ? { latitude: drop.latitude, longitude: drop.longitude } : {}),
    recipientName: recipientName.trim(),
    recipientPhone,
    payer,
    ...(categoryId ? { parcelCategoryId: categoryId } : {}),
    ...(note.trim() ? { note: note.trim() } : {}),
  };

  // Prix de la grille dès que départ et arrivée sont sur la carte.
  const pk = pickup ? `${pickup.latitude},${pickup.longitude}` : "";
  const dk = drop ? `${drop.latitude},${drop.longitude}` : "";
  useEffect(() => {
    if (!pickup || !drop) {
      setPreview(null);
      return;
    }
    let live = true;
    driverFetch<Preview>("/parcels", {
      method: "POST",
      body: { customerName: "Aperçu", customerPhone: "90000000", recipientName: "Aperçu", recipientPhone: "90000000", pickupLatitude: pickup.latitude, pickupLongitude: pickup.longitude, latitude: drop.latitude, longitude: drop.longitude, preview: true },
    })
      .then((p) => live && setPreview(p))
      .catch(() => live && setPreview(null));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pk, dk]);

  const grid = preview?.gridFee ?? null;
  const typed = Number(price) > 0 ? Number(price) : null;
  // Sans grille (positions manquantes), le prix convenu est obligatoire.
  const needsPrice = grid === null;
  const finalPrice = changePrice || needsPrice ? typed : grid;
  const digits = (s: string) => s.replace(/\D/g, "").length >= 8;
  const ready =
    customerName.trim().length >= 2 &&
    digits(customerPhone) &&
    (pickupAddress.trim().length >= 3 || !!pickup) &&
    (address.trim().length >= 3 || !!drop) &&
    recipientName.trim().length >= 2 &&
    digits(recipientPhone) &&
    finalPrice !== null &&
    !busy;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    const payload = { ...body, ...((changePrice || needsPrice) && typed ? { price: typed } : {}) };
    try {
      const out = await driverFetch<Created>("/parcels", { method: "POST", body: { ...payload, clientKey: submitKey.keyFor(payload) } });
      await reload();
      setCreated(out);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (created) {
    return (
      <div>
        <TopBar title={t("Livraison enregistrée")} back="/livreur" />
        <div className="space-y-4 p-4">
          <section className={`${card} space-y-2 p-4`}>
            <p className="text-[13px] text-stone-500">{t("Commande")}</p>
            <p className="text-2xl font-bold">{created.code}</p>
            <p className="text-[15px]">{t("Prix : {price}", { price: fcfa(created.total) })}</p>
            {created.driverPriced && <p className="rounded-xl bg-amber-50 p-3 text-[13px] text-amber-900">{t("Prix changé : l'équipe Zedeka en est prévenue.")}</p>}
            <p className="text-[13px] text-stone-500">{t("Elle est dans vos courses : « Récupéré » puis « Livré », comme les autres.")}</p>
          </section>
          {created.message && (
            <a href={created.message.whatsappUrl} target="_blank" rel="noopener noreferrer" className={`${card} block p-4 text-center font-semibold text-emerald-700`}>
              {t("Envoyer le suivi au client par WhatsApp")}
            </a>
          )}
          <button type="button" onClick={() => router.replace("/livreur")} className={primary}>
            {t("Voir mes courses")}
          </button>
        </div>
      </div>
    );
  }

  const pointButton = (which: "pickup" | "drop", p: Point | null) => (
    <button type="button" onClick={() => setPicking(which)} className={`rounded-full border px-3 py-2 text-[13px] font-semibold ${p ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-stone-300 bg-surface"}`}>
      {p ? t("Point placé ✓") : t("Placer sur la carte")}
    </button>
  );

  return (
    <div>
      <TopBar title={t("Saisir une livraison")} back="/livreur" />
      {picking && (
        <MapPicker
          title={picking === "pickup" ? t("Départ (retrait)") : t("Arrivée (livraison)")}
          initial={picking === "pickup" ? pickup : (drop ?? pickup)}
          onPick={(p) => {
            if (picking === "pickup") setPickup(p);
            else setDrop(p);
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      )}
      <form onSubmit={submit} className="space-y-4 p-4 pb-28">
        <p className="text-[14px] text-stone-600">{t("Un client vous appelle pour une livraison : saisissez-la ici pour qu'elle soit dans Zedeka.")}</p>

        <section className={`${card} space-y-3 p-4`}>
          <h2 className="text-[13px] font-semibold">{t("Client qui appelle")}</h2>
          <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} maxLength={80} placeholder={t("Nom du client")} aria-label={t("Nom du client")} className={input} />
          <input value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} inputMode="tel" autoComplete="off" placeholder="90 00 00 00" aria-label={t("Numéro du client")} className={input} />
        </section>

        <section className={`${card} space-y-3 p-4`}>
          <h2 className="text-[13px] font-semibold">{t("Départ (retrait)")}</h2>
          <input value={pickupAddress} onChange={(e) => setPickupAddress(e.target.value)} maxLength={300} placeholder={t("Adresse ou repère")} aria-label={t("Adresse du départ")} className={input} />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={myPosition} className="rounded-full border border-stone-300 bg-surface px-3 py-2 text-[13px] font-semibold">
              {t("Ma position")}
            </button>
            {pointButton("pickup", pickup)}
          </div>
        </section>

        <section className={`${card} space-y-3 p-4`}>
          <h2 className="text-[13px] font-semibold">{t("Arrivée (livraison)")}</h2>
          <input value={recipientName} onChange={(e) => setRecipientName(e.target.value)} maxLength={80} placeholder={t("Nom du destinataire")} aria-label={t("Nom du destinataire")} className={input} />
          <input value={recipientPhone} onChange={(e) => setRecipientPhone(e.target.value)} inputMode="tel" autoComplete="off" placeholder="90 00 00 00" aria-label={t("Numéro du destinataire")} className={input} />
          <input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} placeholder={t("Adresse ou repère")} aria-label={t("Adresse de l'arrivée")} className={input} />
          <div className="flex flex-wrap gap-2">{pointButton("drop", drop)}</div>
        </section>

        <section className={`${card} space-y-3 p-4`}>
          <h2 className="text-[13px] font-semibold">{t("Colis et prix")}</h2>
          {categories.length > 0 && (
            <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)} aria-label={t("Type de colis")} className={input}>
              <option value="">{t("Type de colis (facultatif)")}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
          <fieldset>
            <legend className="mb-1.5 text-[13px] font-semibold">{t("Qui paie la livraison ?")}</legend>
            <div className="grid grid-cols-2 gap-2">
              {(["SENDER", "RECIPIENT"] as const).map((p) => (
                <button
                  type="button"
                  key={p}
                  onClick={() => setPayer(p)}
                  aria-pressed={payer === p}
                  className={`rounded-full border py-2.5 text-[14px] font-semibold ${payer === p ? "border-ink-deep bg-ink-deep text-white" : "border-stone-300 bg-surface"}`}
                >
                  {p === "SENDER" ? t("Le client") : t("Le destinataire")}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="rounded-xl bg-stone-50 p-3">
            {grid !== null ? (
              <p className="text-[15px]">
                {t("Prix de la grille : {price}", { price: fcfa(grid) })}
                {preview?.km != null && <span className="text-[13px] text-stone-500"> · {t("{km} km", { km: preview.km })}</span>}
              </p>
            ) : (
              <p className="text-[13px] text-stone-600">{t("Placez le départ et l'arrivée sur la carte pour avoir le prix de la grille, ou écrivez le prix convenu.")}</p>
            )}
            {grid !== null && (
              <label className="mt-2 flex items-center gap-2 text-[14px]">
                <input type="checkbox" checked={changePrice} onChange={(e) => setChangePrice(e.target.checked)} className="h-5 w-5 accent-emerald-600" />
                {t("Autre prix convenu avec le client")}
              </label>
            )}
            {(changePrice || needsPrice) && (
              <input value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ""))} inputMode="numeric" placeholder={t("Montant (FCFA)")} aria-label={t("Prix convenu")} className={`${input} mt-2`} />
            )}
            {changePrice && grid !== null && <p className="mt-2 text-[12px] text-amber-800">{t("Un prix différent de la grille est signalé à l'équipe Zedeka.")}</p>}
          </div>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={t("Note (facultatif)")} aria-label={t("Note")} className={input} />
        </section>

        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <div className="fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-md px-4 pb-3">
          <button disabled={!ready} className={`${primary} shadow-lg`}>
            {busy ? t("Enregistrement…") : finalPrice !== null ? t("Enregistrer la livraison · {price}", { price: fcfa(finalPrice) }) : t("Enregistrer la livraison")}
          </button>
        </div>
      </form>
    </div>
  );
}
