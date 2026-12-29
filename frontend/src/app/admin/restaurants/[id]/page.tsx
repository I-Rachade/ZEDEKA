"use client";

import { AdminCallLink } from "@/components/DirectCalls";
import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import QRCode from "qrcode";
import MenuEditor, { PhotoField } from "@/components/panel/MenuEditor";
import { adminFetch, adminUploadImage, roleOf, seesEverything, useStaff, type AdminRestaurant, type AdminZone } from "@/lib/admin";
import { button, buttonDanger, Card, ErrorNote, input, Loading, PageHeader } from "../../ui";
import { ConfirmDelete } from "../../ConfirmDelete";
import { useAction, useAdmin } from "../../useAdmin";
import { useT } from "@/lib/i18n/client";
import { fcfa } from "@/lib/api";
import { PositionBlock } from "../RestaurantLocation";
import MenuEditsBlock from "../MenuEditsBlock";
import { commerceBody, CommerceKindFields } from "../CommerceKind";
import BannersBlock from "@/components/panel/BannersBlock";
import FavoriteLinks from "../../FavoriteLinks";
import OpeningHoursEditor from "@/components/panel/OpeningHoursEditor";
import TablesEditor, { type Table } from "@/components/panel/TablesEditor";
import type { OpeningSlot } from "@/lib/restaurant";

type Run = (fn: () => Promise<unknown>) => Promise<boolean>;
const text = (v: FormDataEntryValue | null) => (v === null ? "" : String(v).trim());
const optionalNumber = (v: FormDataEntryValue | null) => (text(v) === "" ? null : Number(v));

function QrBlock({ slug, name }: { slug: string; name: string }) {
  const [url, setUrl] = useState("");
  const [png, setPng] = useState("");
  const t = useT();
  useEffect(() => {
    const target = `${window.location.origin}/r/${slug}`;
    setUrl(target);
    QRCode.toDataURL(target, { width: 600, margin: 2 }).then(setPng);
  }, [slug]);

  return (
    <Card title="QR code à afficher">
      <div className="flex flex-col items-center gap-2 text-center sm:flex-row sm:text-left">
        {/* eslint-disable-next-line @next/next/no-img-element -- image générée localement (data URL) */}
        {png && <img src={png} alt={t("QR code de {name}", { name })} className="h-40 w-40" />}
        <div className="space-y-2 text-sm">
          <p className="break-all text-stone-600">{url}</p>
          {png && (
            <a href={png} download={`qr-zedeka-${slug}.png`} className={`${button} inline-block`}>
              {t("Télécharger le QR code")}
            </a>
          )}
        </div>
      </div>
    </Card>
  );
}

// Variantes (liste remplacée d'un bloc) et suppléments rattachés à un plat.
// Identifiants de l'espace restaurant (/restaurant) remis au gérant.
function AccessBlock({ id, email, phone, hasPin, run }: { id: string; email: string | null; phone: string; hasPin: boolean; run: Run }) {
  const [pinSet, setPinSet] = useState(hasPin);
  const [pinDone, setPinDone] = useState(false);
  const [current, setCurrent] = useState(email);
  const [done, setDone] = useState(false);
  const t = useT();
  return (
    <Card title="Accès restaurant" icon="user">
      <p className="mb-3 text-sm text-stone-600">
        {current ? t("Le gérant se connecte avec {email}.", { email: current }) : t("Aucun accès pour le moment.")}{" "}
        {t("Le gérant gère ses commandes, sa carte et ses horaires sur /restaurant.")}
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const el = e.currentTarget;
          const form = new FormData(el);
          const body = { email: text(form.get("email")), password: text(form.get("password")) };
          setDone(false);
          const ok = await run(() => adminFetch(`/restaurants/${id}/access`, { method: "PUT", body }));
          if (ok) {
            setCurrent(body.email.toLowerCase());
            setDone(true);
            (el.elements.namedItem("password") as HTMLInputElement).value = "";
          }
        }}
        className="grid gap-2 sm:grid-cols-3"
      >
        <input name="email" type="email" required defaultValue={current ?? ""} placeholder={t("E-mail du gérant")} className={input} />
        <input name="password" type="text" required minLength={8} placeholder={t("Nouveau mot de passe (8 caractères min.)")} className={input} />
        <button className={button}>{current ? t("Changer l'accès") : t("Créer l'accès")}</button>
      </form>
      {done && <p className="mt-2 text-sm text-emerald-700">{t("Accès enregistré. Transmettez le mot de passe au gérant.")}</p>}
      {/* Connexion par numéro et PIN : plus simple au comptoir. Le gérant peut ensuite le changer dans « Mon compte ». */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const el = e.currentTarget;
          const pin = text(new FormData(el).get("pin"));
          setPinDone(false);
          const ok = await run(() => adminFetch(`/restaurants/${id}/pin`, { method: "PUT", body: { pin } }));
          if (ok) {
            setPinSet(true);
            setPinDone(true);
            (el.elements.namedItem("pin") as HTMLInputElement).value = "";
          }
        }}
        className="mt-4 grid gap-2 border-t border-stone-100 pt-3 sm:grid-cols-3"
      >
        <p className="text-sm text-stone-600 sm:col-span-3">
          {pinSet ? t("Le gérant peut aussi se connecter avec le numéro {phone} et son code PIN.", { phone }) : t("Code PIN : le gérant pourra aussi se connecter avec le numéro {phone}.", { phone })}
        </p>
        <input name="pin" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required placeholder={t("Code PIN à 4 chiffres")} className={input} />
        <button className={button}>{pinSet ? t("Changer le PIN") : t("Créer le PIN")}</button>
      </form>
      {pinDone && <p className="mt-2 text-sm text-emerald-700">{t("PIN enregistré. Transmettez-le au gérant.")}</p>}
    </Card>
  );
}

// Horaires de la semaine, enregistrés à part des informations. Le gérant peut aussi les changer sur /restaurant.
function HoursBlock({ id, initial, run, reload }: { id: string; initial: OpeningSlot[]; run: Run; reload: () => Promise<unknown> | void }) {
  const [hours, setHours] = useState<OpeningSlot[]>(initial);
  const [saved, setSaved] = useState(false);
  const t = useT();
  return (
    <Card title="Horaires d'ouverture" icon="clock">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setSaved(false);
          const ok = await run(async () => {
            await adminFetch(`/restaurants/${id}`, { method: "PATCH", body: { openingHours: hours } });
            await reload();
          });
          setSaved(ok);
        }}
      >
        <OpeningHoursEditor
          hours={hours}
          onChange={(next) => {
            setHours(next);
            setSaved(false);
          }}
        />
        <p className="mt-3 text-xs text-stone-500">{t("En dehors de ces horaires, les clients voient le restaurant fermé et ne peuvent pas commander.")}</p>
        <div className="mt-3 flex items-center gap-3 text-sm">
          <button className={button}>{t("Enregistrer les horaires")}</button>
          {saved && <span className="text-emerald-700">{t("Enregistré")}</span>}
        </div>
      </form>
    </Card>
  );
}

// Tables et QR codes (commande sur place) : l'admin les crée pour le restaurant, comme le gérant sur /restaurant.
function TablesBlock({ id, name }: { id: string; name: string }) {
  const { data, error, reload } = useAdmin<Table[]>(`/restaurants/${id}/tables`);
  const action = useAction();
  const t = useT();
  return (
    <section id="tables" className="space-y-3">
      <h2 className="text-lg font-semibold">
        {t("Tables et QR codes")} {data && data.length > 0 && <span className="text-sm font-normal text-stone-500">({data.length})</span>}
      </h2>
      <p className="text-sm text-stone-600">{t("Le client scanne le QR code de sa table et commande sur place, sans livreur. Le gérant peut aussi gérer ses tables sur /restaurant.")}</p>
      <ErrorNote message={error ?? action.error} />
      {data ? <TablesEditor tables={data} fetcher={adminFetch} upload={adminUploadImage} base={`/restaurants/${id}`} run={action.run} reload={reload} restaurant={name} /> : !error && <Loading />}
    </section>
  );
}

// Supprimer le restaurant (directeur et administrateur adjoint). Avec des commandes passées, il reste dans
// l'historique et les finances sous son nom, mais il disparaît de l'admin, du site et de l'appli, et ses accès
// (gérant, équipe, tables) sont effacés. Il faut taper « supprimer » pour confirmer.
function DeleteBlock({ id, name, shop, run, error }: { id: string; name: string; shop: boolean; run: Run; error: string | null }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const t = useT();
  return (
    <Card title="Supprimer le restaurant">
      <p className="mb-3 text-sm text-stone-600">
        {t("Le restaurant disparaît du site, de l'appli et de l'admin. Ses commandes passées restent dans l'historique et les finances. Cette action est définitive.")}
      </p>
      <button type="button" onClick={() => setOpen(true)} className={buttonDanger}>
        {t("Supprimer {name}", { name })}
      </button>
      {open && (
        <ConfirmDelete
          title={t("Supprimer {name} ?", { name })}
          error={error}
          onClose={() => setOpen(false)}
          onConfirm={async () => {
            const ok = await run(() => adminFetch(`/restaurants/${id}`, { method: "DELETE" }));
            if (ok) router.replace(shop ? "/admin/marchands" : "/admin/restaurants");
            return ok;
          }}
        >
          <p>{t("Le restaurant disparaît du site, de l'appli et de l'admin. Ses commandes passées restent dans l'historique et les finances. Cette action est définitive.")}</p>
          <p>{t("Le gérant et son équipe ne pourront plus se connecter, les QR codes des tables ne marcheront plus et la carte sera retirée.")}</p>
        </ConfirmDelete>
      )}
    </Card>
  );
}

export default function RestaurantDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, reload } = useAdmin<AdminRestaurant>(`/restaurants/${id}`);
  const zones = useAdmin<AdminZone[]>("/zones");
  const action = useAction();
  const [saved, setSaved] = useState(false);
  const [uploading, setUploading] = useState(false); // logo en cours d'envoi : on attend avant d'enregistrer
  const t = useT();
  const manages = seesEverything(roleOf(useStaff()));
  // Numéro de reversement, commission, palier et abonnement : directeur seul (audit du 15 décembre 2026).
  const director = roleOf(useStaff()) === "DIRECTOR";

  if (error) return <ErrorNote message={error} />;
  if (!data) return <Loading />;

  const addons = data.addons ?? [];
  const hasPoint = data.latitude !== null && data.longitude !== null;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        {data.logoUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- logo fourni par le restaurant
          <img src={data.logoUrl} alt={t("Logo de {name}", { name: data.name })} className="h-12 w-12 rounded-full object-cover" />
        )}
        <PageHeader
          icon="store"
          title={data.name}
          description={`${data.address} · ${t("page client /r/{slug}", { slug: data.slug })}`}
          actions={<AdminCallLink peer={`restaurant:${data.id}`} />}
        />
      </div>

      <PositionBlock restaurant={data} run={action.run} reload={reload} />
      <ErrorNote message={action.error} />

      <Card title="Informations">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const ok = await action.run(async () => {
              await adminFetch(`/restaurants/${id}`, {
                method: "PATCH",
                body: {
                  name: text(f.get("name")),
                  phone: text(f.get("phone")),
                  address: text(f.get("address")),
                  ...(director
                    ? {
                        payoutPhone: text(f.get("payoutPhone")),
                        commissionRate: Number(f.get("commissionRate")),
                        subscriptionFee: optionalNumber(f.get("subscriptionFee")),
                        plan: text(f.get("plan")) || "ESSENTIEL",
                      }
                    : {}),
                  active: f.get("active") === "on",
                  zoneId: text(f.get("zoneId")) || null,
                  deliveryTimeMin: Number(f.get("deliveryTimeMin")),
                  deliveryTimeMax: Number(f.get("deliveryTimeMax")),
                  minOrderAmount: Number(f.get("minOrderAmount")) || 0,
                  logoUrl: text(f.get("logoUrl")) || null,
                  ...commerceBody(f),
                },
              });
              await reload();
            });
            setSaved(ok);
          }}
          className="grid gap-2 text-sm sm:grid-cols-2"
        >
          <input name="name" defaultValue={data.name} required className={input} aria-label={t("Nom")} />
          <input name="phone" defaultValue={data.phone} required className={input} aria-label={t("Téléphone")} />
          <input name="address" defaultValue={data.address} required className={input} aria-label={t("Adresse")} />
          <input name="payoutPhone" type="tel" disabled={!director} defaultValue={data.payoutPhone ?? ""} placeholder={t("Mobile money pour les reversements")} className={input} aria-label={t("Mobile money pour les reversements")} />
          <select name="zoneId" defaultValue={data.zoneId ?? ""} className={input} aria-label={t("Zone")}>
            <option value="">{t("Zone non précisée")}</option>
            {zones.data?.map((z) => (
              <option key={z.id} value={z.id}>
                {z.name}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-2">
            {t("Préparation et livraison")}
            <input name="deliveryTimeMin" type="number" min={5} max={180} defaultValue={data.deliveryTimeMin} className={`${input} w-20`} />
            {t("à")}
            <input name="deliveryTimeMax" type="number" min={5} max={240} defaultValue={data.deliveryTimeMax} className={`${input} w-20`} />
            min
          </label>
          <label className="flex items-center gap-2">
            {t("Achat minimum (FCFA)")}
            <input name="minOrderAmount" type="number" min={0} max={1000000} step={100} defaultValue={data.minOrderAmount ?? 0} className={`${input} w-28`} />
          </label>
          <label className="flex items-center gap-2">
            {t("Commission (%)")}
            <input name="commissionRate" type="number" min={5} max={50} disabled={!director} defaultValue={Math.max(data.commissionRate, 5)} className={`${input} w-20`} />
          </label>
          <label className="flex items-center gap-2">
            {t("Palier")}
            <select name="plan" disabled={!director} defaultValue={data.plan ?? "ESSENTIEL"} className={`${input} w-32`}>
              <option value="FREE">Free</option>
              <option value="ESSENTIEL">Standard</option>
              <option value="PRO">Pro</option>
            </select>
          </label>
          {data.planPrices && (
            <p className={`text-xs sm:col-span-2 ${data.proAdvised ? "font-semibold text-amber-800" : "text-stone-500"}`}>
              {t("{n} commandes livrées ce mois (seuil Standard : {limit})", { n: data.deliveredThisMonth ?? 0, limit: data.planPrices.limit })}
              {" · "}
              {data.proAdvised
                ? t("Plus de {limit} commandes livrées ce mois : proposez-lui le palier Pro.", { limit: data.planPrices.limit })
                : t("Changer de palier applique son prix : {essentiel}/mois en Standard, {pro}/mois en Pro.", { essentiel: fcfa(data.planPrices.ESSENTIEL), pro: fcfa(data.planPrices.PRO) })}
              {" "}
              {t("Free : 0 F d'abonnement, commission minimum 5 % ; chaque livraison est une course demandée au numéro Zedeka.")}
            </p>
          )}
          <label className="flex items-center gap-2">
            {t("Abonnement (FCFA/mois)")}
            <input name="subscriptionFee" type="number" min={0} max={1000000} step={500} disabled={!director} defaultValue={data.subscriptionFee ?? ""} placeholder={t("aucun")} className={`${input} w-28`} />
          </label>
          <CommerceKindFields initial={data} />
          <div className="sm:col-span-2">
            <p className="mb-1 font-medium">{t("Logo")}</p>
            <PhotoField key={data.logoUrl ?? ""} name="logoUrl" kind="logo" className="" initial={data.logoUrl} upload={(photo) => adminUploadImage(`/restaurants/${id}/images`, photo)} onBusy={setUploading} />
          </div>
          <label className="flex items-center gap-2">
            {/* Sans position, un restaurant masqué ne peut pas être rendu visible (voir « Position du restaurant »). */}
            <input name="active" type="checkbox" defaultChecked={data.active} disabled={!hasPoint && !data.active} /> {t("Visible pour les clients")}
          </label>
          {!hasPoint && !data.active && (
            <p className="text-xs text-stone-500 sm:col-span-2">
              <a href="#position" className="text-emerald-700 underline">
                {t("Placez d'abord le restaurant sur la carte pour le rendre visible.")}
              </a>
            </p>
          )}
          <div className="flex items-center gap-3 sm:col-span-2">
            <button className={button} disabled={uploading}>{t("Enregistrer")}</button>
            {saved && <span className="text-emerald-700">{t("Enregistré")}</span>}
          </div>
        </form>
      </Card>

      <BannersBlock
        api={{
          create: (body) => adminFetch(`/restaurants/${data.id}/banners`, { method: "POST", body }),
          patch: (id, body) => adminFetch(`/banners/${id}`, { method: "PATCH", body }),
          remove: (id) => adminFetch(`/banners/${id}`, { method: "DELETE" }),
          upload: (photo) => adminUploadImage(`/restaurants/${data.id}/images`, photo),
        }}
        banners={data.banners ?? []} items={data.menuItems ?? []} run={action.run} reload={reload} />

      <HoursBlock id={data.id} initial={data.openingHours ?? []} run={action.run} reload={reload} />

      <QrBlock slug={data.slug} name={data.name} />

      <AccessBlock id={data.id} email={data.ownerEmail ?? null} phone={data.phone} hasPin={!!data.hasPin} run={action.run} />

      <FavoriteLinks query={`?restaurantId=${data.id}`} kind="RESTAURANT" />

      {manages && <TablesBlock id={data.id} name={data.name} />}

      {manages && <MenuEditsBlock restaurantId={data.id} restaurantName={data.name} onApplied={reload} />}

      <MenuEditor
        items={data.menuItems ?? []}
        addons={addons}
        fetcher={adminFetch}
        upload={adminUploadImage}
        base={`/restaurants/${id}`}
        run={action.run}
        error={action.error}
        reload={reload}
      />

      {manages && <DeleteBlock id={data.id} name={data.name} shop={data.kind === "SHOP"} run={action.run} error={action.error ?? null} />}
    </div>
  );
}
