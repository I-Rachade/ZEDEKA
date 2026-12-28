"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { primary, TopBar } from "@/app/app/ui";
import { Icon } from "@/components/panel/icons";
import { LiveSalePanel } from "@/components/live/LiveSalePanel";
import { useT } from "@/lib/i18n/client";
import { LOGIN_HREF, merchantFetch, NeedsLogin } from "@/lib/merchant";
import { InterestButton, useToolInterests } from "@/components/panel/ToolInterest";
import { useMerchant } from "../MerchantShell";

// Vente en live de l'appli marchand : les articles vendus sont ceux du stock avec un prix. Chaque commande
// devient un colis de la boutique vers l'acheteur, payé à la livraison.
export default function MerchantLivePage() {
  const router = useRouter();
  const t = useT();
  const { me } = useMerchant();
  const onAuthError = useCallback(
    (e: unknown) => {
      if (!(e instanceof NeedsLogin)) return false;
      router.replace(LOGIN_HREF);
      return true;
    },
    [router],
  );
  const m = me?.merchant;
  return (
    <div className="pb-6">
      <TopBar title="Vente en live" back="/marchand" />
      <div className="px-4">
        {m && (!m.liveEnabled || !m.active) ? (
          <div className="flex flex-col items-center px-4 pt-10 text-center">
            <span className="grid h-20 w-20 place-items-center rounded-full bg-stone-100 text-stone-500">
              <Icon name="reel" className="h-9 w-9" />
            </span>
            <h2 className="mt-4 text-[19px] font-bold">{t("Bientôt sur Zedeka")}</h2>
            <p className="mt-1 text-[15px] text-stone-500">{t("La vente en live n'est pas activée pour votre boutique. Contactez Zedeka pour l'activer.")}</p>
            <LiveNotify />
          </div>
        ) : (
          <LiveSalePanel fetcher={merchantFetch} merchant header={false} onAuthError={onAuthError} />
        )}
      </div>
    </div>
  );
}

// « Me prévenir » : noté chez Zedeka, l'équipe voit les boutiques qui attendent la vente en live.
function LiveNotify() {
  const interests = useToolInterests(merchantFetch);
  return (
    <>
      <InterestButton tool="LIVE" asked={interests.tools.includes("LIVE")} onAsk={interests.ask} className={`${primary} mt-5`} />
      {interests.error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {interests.error}
        </p>
      )}
    </>
  );
}
