"use client";

import { fcfa } from "@/lib/api";
import { adminFetch, formatTime, telLink, whatsappLink } from "@/lib/admin";
import { useT } from "@/lib/i18n/client";
import {
  button,
  buttonGhost,
  Card,
  Empty,
  ErrorNote,
  Loading,
  PageHeader,
} from "../ui";
import { useAction, useAdmin } from "../useAdmin";

type Lead = {
  buyer: string;
  nickname: string;
  phone: string | null;
  buy: number;
  questions: number;
  lastText: string;
  contactedAt: string | null;
  contactedBy: string | null;
};
type LiveCart = {
  id: string;
  code: string;
  buyer: string;
  buyerPhone: string | null;
  amount: number;
  inviteError: string | null;
  contactedAt: string | null;
  contactedBy: string | null;
};
type LiveLeads = {
  sessionId: string;
  shop: string;
  tiktokHandle: string | null;
  startedAt: string;
  live: boolean;
  toMessage: LiveCart[];
  toCall: (LiveCart & { buyerPhone: string })[];
  leads: Lead[];
};

// Message privé TikTok pour un panier sans numéro (texte à valider par Rachade). Numéro unique de Zedeka.
const ZEDEKA_WHATSAPP = "+228 78 27 87 44";
const dmText = (shop: string, code: string) =>
  `Bonjour ! Merci pour ton achat pendant le live de ${shop}. Ton code : ${code}. Écris ce code au WhatsApp de Zedeka, ${ZEDEKA_WHATSAPP}, puis envoie ta position : on te livre.`;

// Acheteurs des lives TikTok à contacter (décision de Rachade, 12 déc. 2026). Un acheteur qui laisse son numéro reçoit
// l'achat du robot WhatsApp. Les autres sont listés ici et Zedeka les contacte un à un en message privé TikTok :
// panier sans numéro (on lui envoie son code), intéressé sans panier (on lui propose le produit).
export default function LiveLeadsPage() {
  const t = useT();
  const { data, error, reload } = useAdmin<LiveLeads[]>("/live-leads");
  const { error: actionError, run } = useAction();

  async function mark(sessionId: string, buyer: string, done: boolean) {
    if (
      await run(() =>
        adminFetch("/live-leads/contacted", {
          method: "POST",
          body: { sessionId, buyer, done },
        }),
      )
    )
      reload();
  }
  const waiting = data?.reduce(
    (n, s) =>
      n +
      s.toMessage.filter((c) => !c.contactedAt).length +
      s.leads.filter((l) => !l.contactedAt).length +
      s.toCall.length,
    0,
  );
  const done = (when: string | null, by: string | null) =>
    when && (
      <span className="block text-xs text-emerald-700">
        {t("Contacté")} · {formatTime(when)}
        {by ? ` · ${by}` : ""}
      </span>
    );
  const contactButton = (
    sessionId: string,
    buyer: string,
    contacted: boolean,
  ) =>
    contacted ? (
      <button
        className={buttonGhost}
        onClick={() => mark(sessionId, buyer, false)}
      >
        {t("À recontacter")}
      </button>
    ) : (
      <button className={button} onClick={() => mark(sessionId, buyer, true)}>
        {t("Contacté")}
      </button>
    );
  const tiktok = (buyer: string) => (
    <a
      className={buttonGhost}
      href={`https://www.tiktok.com/@${encodeURIComponent(buyer)}`}
      target="_blank"
      rel="noreferrer"
    >
      {t("Profil TikTok")}
    </a>
  );

  return (
    <div>
      <PageHeader
        icon="reel"
        title="Acheteurs des lives"
        count={waiting}
        description="Acheteurs des lives TikTok des 7 derniers jours sans numéro : à contacter un à un en message privé TikTok. Ceux qui laissent leur numéro reçoivent l'achat du robot WhatsApp."
      />
      <ErrorNote message={error ?? actionError} />
      {!data ? (
        <Loading />
      ) : !data.length ? (
        <Card>
          <Empty>{t("Aucun acheteur à contacter pour le moment.")}</Empty>
        </Card>
      ) : (
        <div className="space-y-4">
          {data.map((s) => (
            <Card key={s.sessionId}>
              <h2 className="font-semibold">
                {s.shop}
                {s.tiktokHandle && (
                  <span className="font-normal text-stone-500">
                    {" "}
                    · @{s.tiktokHandle}
                  </span>
                )}
                <span className="font-normal text-stone-500">
                  {" "}
                  · {formatTime(s.startedAt)}
                </span>
                {s.live && (
                  <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
                    {t("En direct")}
                  </span>
                )}
              </h2>
              {s.toMessage.length > 0 && (
                <div className="mt-3">
                  <p className="text-sm font-medium">
                    {t(
                      "Paniers sans numéro : envoyer le code en message privé TikTok",
                    )}
                  </p>
                  <ul className="mt-1 divide-y divide-stone-100">
                    {s.toMessage.map((c) => (
                      <li
                        key={c.id}
                        className={`flex flex-wrap items-center gap-2 py-2 text-sm ${c.contactedAt ? "opacity-60" : ""}`}
                      >
                        <span className="font-mono font-bold">{c.code}</span>
                        <span className="min-w-0 flex-1 basis-40">
                          @{c.buyer} ·{" "}
                          <span className="whitespace-nowrap">
                            {fcfa(c.amount)}
                          </span>
                          {done(c.contactedAt, c.contactedBy)}
                        </span>
                        <button
                          className={buttonGhost}
                          onClick={() =>
                            navigator.clipboard?.writeText(
                              dmText(s.shop, c.code),
                            )
                          }
                        >
                          {t("Copier le message")}
                        </button>
                        {tiktok(c.buyer)}
                        {contactButton(s.sessionId, c.buyer, !!c.contactedAt)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {s.toCall.length > 0 && (
                <div className="mt-3">
                  <p className="text-sm font-medium">
                    {t(
                      "Numéro laissé, message WhatsApp pas envoyé : à appeler",
                    )}
                  </p>
                  <ul className="mt-1 divide-y divide-stone-100">
                    {s.toCall.map((c) => (
                      <li
                        key={c.id}
                        className="flex flex-wrap items-center gap-2 py-2 text-sm"
                      >
                        <span className="font-mono font-bold">{c.code}</span>
                        <span className="min-w-0 flex-1">
                          @{c.buyer} · {fcfa(c.amount)}
                          {c.inviteError && (
                            <span className="block text-xs text-red-700">
                              {c.inviteError}
                            </span>
                          )}
                        </span>
                        <a className={buttonGhost} href={telLink(c.buyerPhone)}>
                          {t("Appeler")}
                        </a>
                        <a
                          className={buttonGhost}
                          href={whatsappLink(c.buyerPhone)}
                          target="_blank"
                          rel="noreferrer"
                        >
                          WhatsApp
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {s.leads.length > 0 && (
                <div className="mt-3">
                  <p className="text-sm font-medium">
                    {t(
                      "Intéressés sans panier : leur proposer le produit en message privé TikTok",
                    )}
                  </p>
                  <ul className="mt-1 divide-y divide-stone-100">
                    {s.leads.map((l) => (
                      <li
                        key={l.buyer}
                        className={`flex flex-wrap items-center gap-2 py-2 text-sm ${l.contactedAt ? "opacity-60" : ""}`}
                      >
                        <span className="min-w-0 flex-1 basis-56">
                          <span className="font-semibold">@{l.buyer}</span>
                          {l.nickname !== l.buyer && (
                            <span className="text-stone-500">
                              {" "}
                              ({l.nickname})
                            </span>
                          )}
                          <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
                            {l.buy
                              ? t("veut acheter")
                              : t("a posé une question")}
                          </span>
                          <span className="block text-stone-600">
                            « {l.lastText} »
                          </span>
                          {done(l.contactedAt, l.contactedBy)}
                        </span>
                        {tiktok(l.buyer)}
                        {l.phone && (
                          <a
                            className={buttonGhost}
                            href={whatsappLink(l.phone)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            WhatsApp
                          </a>
                        )}
                        {contactButton(s.sessionId, l.buyer, !!l.contactedAt)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
