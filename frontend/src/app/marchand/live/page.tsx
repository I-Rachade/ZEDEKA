"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";
import { TopBar } from "@/app/app/ui";
import { LiveSalePanel } from "@/components/live/LiveSalePanel";
import { useT } from "@/lib/i18n/client";
import { LOGIN_HREF, merchantFetch, NeedsLogin } from "@/lib/merchant";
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
          <p className="rounded-2xl bg-amber-50 p-3 text-sm text-amber-900">{t("La vente en live n'est pas activée pour votre boutique. Contactez Zedeka pour l'activer.")}</p>
        ) : (
          <LiveSalePanel fetcher={merchantFetch} merchant header={false} onAuthError={onAuthError} />
        )}
      </div>
    </div>
  );
}
