"use client";

import { useEffect, useState } from "react";
import { button, buttonDanger, buttonGhost, Card, ErrorNote, input } from "@/components/panel/ui";
import { readInstalled, type Installed } from "@/lib/appVersion";
import { useT } from "@/lib/i18n/client";
import { isNativeApp, nativePluginNames } from "@/lib/native";
import type { PaperWidth } from "@/lib/printing/escpos";
import {
  canPrintDirect,
  LINK_LABEL,
  listBluetooth,
  listUsb,
  loadPrinters,
  newPrinterId,
  savePrinters,
  sendTo,
  type FoundDevice,
  type Link,
  type Role,
  type SavedPrinter,
} from "@/lib/printing/printers";
import { testPage } from "@/lib/printing/tickets";

const ROLE_LABEL: Record<Role, string> = { cuisine: "Tickets cuisine", recu: "Reçus et bons" };

// Réglage des imprimantes de tickets de cet appareil (Restaurant, Marchand, Borne). Une imprimante par liaison :
// Wi-Fi ou Ethernet (adresse IP), Bluetooth (appairée dans les réglages du téléphone), USB (câble OTG).
// Version des applis Android qui savent imprimer (plugin ZedekaPrinter).
const PRINT_VERSION = "2.3.0";
const downloadUrl = (app: "restaurant" | "marchand" | "borne") =>
  `https://github.com/I-Rachade/ZEDEKA/releases/download/v${PRINT_VERSION}/zedeka-${app}-v${PRINT_VERSION}.apk`;

export default function PrinterSettings({ app, roles, auto = false, drawer = false }: { app: "restaurant" | "marchand" | "borne"; roles: Role[]; auto?: boolean; drawer?: boolean }) {
  const t = useT();
  const [list, setList] = useState<SavedPrinter[]>([]);
  const [direct, setDirect] = useState(false);
  const [inApp, setInApp] = useState(false);
  const [installed, setInstalled] = useState<Installed | null>(null);
  const [plugins, setPlugins] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    setList(loadPrinters());
    const ok = canPrintDirect();
    setDirect(ok);
    setInApp(isNativeApp());
    setPlugins(nativePluginNames());
    if (!ok) readInstalled().then(setInstalled);
  }, []);

  const save = (next: SavedPrinter[]) => {
    savePrinters(next);
    setList(next);
  };

  async function test(p: SavedPrinter) {
    setBusy(p.id);
    setError(null);
    setDone(null);
    try {
      await sendTo({ ...p, copies: 1 }, testPage(p.name, `${t(LINK_LABEL[p.link])} ${p.address}`, p.width));
      setDone(t("Page de test envoyée à {name}.", { name: p.name }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-4">
      {!direct &&
        (inApp ? (
          // Appli installée trop ancienne : elle n'a pas le module d'impression. On dit laquelle et on donne le lien.
          <div className="space-y-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            <p>
              {installed
                ? t("Cette appli est en version {version}. Pour imprimer, il faut la version {needed} ou plus.", { version: installed.version, needed: PRINT_VERSION })
                : t("La page ne trouve pas le module d'impression de l'appli. Fermez l'appli complètement et rouvrez-la. Si rien ne change, installez la version {needed} ou plus.", { needed: PRINT_VERSION })}
            </p>
            <a href={downloadUrl(app)} className={`${button} w-full`}>
              {t("Télécharger la version {needed}", { needed: PRINT_VERSION })}
            </a>
            <p>{t("Installez-la par-dessus l'ancienne (rien n'est perdu), rouvrez l'appli, puis revenez sur cette page.")}</p>
            {/* Pour l'équipe : ce que la page voit de l'appli (photo d'écran utile en cas de souci). */}
            <p className="text-xs text-amber-800/80" translate="no">
              {`Diagnostic : ${location.host} · ${installed ? `v${installed.version}` : "version ?"} · androidBridge ${"androidBridge" in window ? "oui" : "non"} · ${plugins.length ? plugins.join(", ") : "aucun module natif"}`}
            </p>
          </div>
        ) : (
          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            {t("Pour imprimer sur une imprimante de tickets (Wi-Fi, Ethernet, Bluetooth ou USB), ouvrez cette page dans l'appli Zedeka Android, version 2.3.0 ou plus. Dans le navigateur d'un ordinateur, le bouton Imprimer utilise l'imprimante installée sur l'ordinateur.")}
          </p>
        ))}
      <ErrorNote message={error} />
      {done && <p className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{done}</p>}

      <Card title={t("Imprimantes de cet appareil")} icon="print">
        {list.length === 0 ? (
          <p className="text-sm text-stone-600">{t("Aucune imprimante pour l'instant.")}</p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {list.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 py-3">
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{p.name}</span>
                  <span className="block text-sm text-stone-600">
                    {t(LINK_LABEL[p.link])} · {p.address} · {p.width === 48 ? "80 mm" : "58 mm"}
                  </span>
                  <span className="block text-sm text-stone-600">
                    {p.roles.map((r) => t(ROLE_LABEL[r])).join(", ")}
                    {p.auto ? ` · ${t("chaque commande acceptée")}` : ""}
                    {p.drawer ? ` · ${t("tiroir-caisse")}` : ""}
                    {p.copies > 1 ? ` · ${t("{n} exemplaires", { n: p.copies })}` : ""}
                  </span>
                </span>
                <button type="button" disabled={!direct || busy === p.id} onClick={() => test(p)} className={buttonGhost}>
                  {busy === p.id ? t("Envoi…") : t("Page de test")}
                </button>
                <button
                  type="button"
                  onClick={() => window.confirm(t("Retirer l'imprimante {name} ?", { name: p.name })) && save(list.filter((x) => x.id !== p.id))}
                  className={buttonDanger}
                >
                  {t("Retirer")}
                </button>
              </li>
            ))}
          </ul>
        )}
        {!adding && (
          <button type="button" onClick={() => setAdding(true)} className={`${button} mt-3`}>
            {t("Ajouter une imprimante")}
          </button>
        )}
      </Card>

      {adding && (
        <AddPrinter
          roles={roles}
          auto={auto}
          drawer={drawer}
          direct={direct}
          onCancel={() => setAdding(false)}
          onSave={(p) => {
            save([...list, p]);
            setAdding(false);
            setDone(t("Imprimante {name} ajoutée. Faites une page de test.", { name: p.name }));
          }}
        />
      )}

      <Card title={t("Bon à savoir")} icon="help">
        <ul className="list-disc space-y-1 pl-5 text-sm text-stone-700">
          <li>{t("Imprimantes thermiques de tickets compatibles ESC/POS, papier 58 mm ou 80 mm.")}</li>
          <li>{t("Wi-Fi ou Ethernet : l'imprimante et cet appareil sont sur le même réseau. Donnez-lui une adresse IP fixe dans la box, sinon elle peut changer.")}</li>
          <li>{t("Bluetooth : appairez d'abord l'imprimante dans les réglages Bluetooth du téléphone (code souvent 0000 ou 1234).")}</li>
          <li>{t("USB : branchez l'imprimante avec un câble OTG ; Android demande l'autorisation la première fois.")}</li>
          <li>{t("Sans imprimante réglée ici, le bouton Imprimer garde l'impression habituelle du téléphone ou de l'ordinateur.")}</li>
        </ul>
      </Card>
    </div>
  );
}

function AddPrinter({ roles, auto, drawer, direct, onCancel, onSave }: { roles: Role[]; auto: boolean; drawer: boolean; direct: boolean; onCancel: () => void; onSave: (p: SavedPrinter) => void }) {
  const t = useT();
  const [name, setName] = useState("");
  const [link, setLink] = useState<Link>("network");
  const [address, setAddress] = useState("");
  const [port, setPort] = useState("9100");
  const [width, setWidth] = useState<PaperWidth>(48);
  const [chosen, setChosen] = useState<Role[]>(roles.slice(0, 1));
  const [copies, setCopies] = useState(1);
  const [autoPrint, setAutoPrint] = useState(false);
  const [openDrawer, setOpenDrawer] = useState(false);
  const [found, setFound] = useState<FoundDevice[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function search() {
    setSearching(true);
    setError(null);
    setFound(null);
    try {
      const devices = link === "bluetooth" ? await listBluetooth() : await listUsb();
      setFound(devices);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSearching(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const a = address.trim();
    if (link === "network" && !/^(10\.\d{1,3}|172\.(1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}$/.test(a)) {
      setError(t("Adresse IP du réseau local attendue, par exemple 192.168.1.50."));
      return;
    }
    if (!a) {
      setError(t("Choisissez l'imprimante dans la liste."));
      return;
    }
    if (!chosen.length) {
      setError(t("Choisissez au moins un usage."));
      return;
    }
    onSave({
      id: newPrinterId(),
      name: name.trim() || t(LINK_LABEL[link]),
      link,
      address: a,
      port: Number.parseInt(port, 10) || 9100,
      width,
      roles: chosen,
      copies,
      auto: auto && chosen.includes("cuisine") && autoPrint,
      autoSince: new Date().toISOString(),
      drawer: drawer && openDrawer,
    });
  }

  const pill = (active: boolean) => `rounded-full border-2 px-3 py-2 text-sm font-semibold ${active ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-stone-200"}`;

  return (
    <Card title={t("Ajouter une imprimante")} icon="print">
      <form onSubmit={submit} className="space-y-4">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">{t("Nom")}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder={t("Ex. Cuisine, Caisse")} className={input} />
        </label>

        <div>
          <span className="mb-1 block text-sm font-medium">{t("Liaison")}</span>
          <div className="flex flex-wrap gap-2">
            {(["network", "bluetooth", "usb"] as const).map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={link === l}
                onClick={() => {
                  setLink(l);
                  setAddress("");
                  setFound(null);
                  setError(null);
                }}
                className={pill(link === l)}
              >
                {t(LINK_LABEL[l])}
              </button>
            ))}
          </div>
        </div>

        {link === "network" ? (
          <div className="grid grid-cols-3 gap-2">
            <label className="col-span-2 block">
              <span className="mb-1 block text-sm font-medium">{t("Adresse IP de l'imprimante")}</span>
              <input value={address} onChange={(e) => setAddress(e.target.value)} inputMode="decimal" placeholder="192.168.1.50" className={input} />
            </label>
            <label className="block">
              <span className="mb-1 block text-sm font-medium">{t("Port")}</span>
              <input value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" className={input} />
            </label>
            <p className="col-span-3 text-sm text-stone-600">{t("L'adresse IP s'imprime en gardant le bouton FEED appuyé à l'allumage de l'imprimante.")}</p>
          </div>
        ) : (
          <div className="space-y-2">
            <button type="button" onClick={search} disabled={!direct || searching} className={buttonGhost}>
              {searching ? t("Recherche…") : link === "bluetooth" ? t("Voir les imprimantes appairées") : t("Voir les appareils USB branchés")}
            </button>
            {found && found.length === 0 && (
              <p className="text-sm text-stone-600">{link === "bluetooth" ? t("Aucun appareil appairé. Appairez l'imprimante dans les réglages Bluetooth du téléphone.") : t("Aucune imprimante USB branchée.")}</p>
            )}
            {found?.map((d) => (
              <button
                key={d.address}
                type="button"
                aria-pressed={address === d.address}
                onClick={() => {
                  setAddress(d.address);
                  if (!name) setName(d.name.slice(0, 40));
                }}
                className={`block w-full text-left ${pill(address === d.address)}`}
              >
                {d.name} <span className="font-normal text-stone-500">{d.address}</span>
              </button>
            ))}
          </div>
        )}

        <div>
          <span className="mb-1 block text-sm font-medium">{t("Largeur du papier")}</span>
          <div className="flex gap-2">
            <button type="button" aria-pressed={width === 32} onClick={() => setWidth(32)} className={pill(width === 32)}>
              58 mm
            </button>
            <button type="button" aria-pressed={width === 48} onClick={() => setWidth(48)} className={pill(width === 48)}>
              80 mm
            </button>
          </div>
        </div>

        {roles.length > 1 && (
          <div>
            <span className="mb-1 block text-sm font-medium">{t("Usage")}</span>
            <div className="flex flex-wrap gap-2">
              {roles.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={chosen.includes(r)}
                  onClick={() => setChosen(chosen.includes(r) ? chosen.filter((x) => x !== r) : [...chosen, r])}
                  className={pill(chosen.includes(r))}
                >
                  {t(ROLE_LABEL[r])}
                </button>
              ))}
            </div>
          </div>
        )}

        {auto && chosen.includes("cuisine") && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={autoPrint} onChange={(e) => setAutoPrint(e.target.checked)} className="mt-1" />
            <span>
              {t("Imprimer seul le ticket cuisine de chaque commande acceptée.")}{" "}
              <span className="text-stone-500">{t("Une seule tablette par restaurant, appli ouverte. Pas besoin si le serveur local imprime déjà.")}</span>
            </span>
          </label>
        )}
        {drawer && (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={openDrawer} onChange={(e) => setOpenDrawer(e.target.checked)} className="mt-1" />
            <span>{t("Ouvrir le tiroir-caisse branché sur l'imprimante à chaque vente en espèces.")}</span>
          </label>
        )}

        <label className="block">
          <span className="mb-1 block text-sm font-medium">{t("Exemplaires")}</span>
          <select value={copies} onChange={(e) => setCopies(Number(e.target.value))} className={input}>
            {[1, 2, 3].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>

        <ErrorNote message={error} />
        <div className="flex gap-2">
          <button className={button}>{t("Enregistrer")}</button>
          <button type="button" onClick={onCancel} className={buttonGhost}>
            {t("Annuler")}
          </button>
        </div>
      </form>
    </Card>
  );
}
