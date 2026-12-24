import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { type ParcelPricing, type Restaurant } from "@/lib/api";
import { getT } from "@/lib/i18n/server";
import { serverGet, serverGetOptional } from "@/lib/serverApi";
import Checkout from "./Checkout";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: `${t("Valider la commande")} – Zedeka` };
}

export default async function CheckoutPage({ params }: Props) {
  const { slug } = await params;
  const [restaurant, policies] = await Promise.all([
    serverGet<Restaurant>(`/api/restaurants/${encodeURIComponent(slug)}`),
    serverGetOptional<{ mobileMoneyEnabled?: boolean; foodPricing?: ParcelPricing; freeCancellationMinutes?: number; cancellationFeePercent?: number }>("/api/policies"),
  ]);
  if (!restaurant) notFound();
  const cancellation =
    policies?.freeCancellationMinutes !== undefined && policies.cancellationFeePercent !== undefined
      ? { freeCancellationMinutes: policies.freeCancellationMinutes, cancellationFeePercent: policies.cancellationFeePercent }
      : null;
  return <Checkout restaurant={restaurant} mobileMoney={!!policies?.mobileMoneyEnabled} pricing={policies?.foodPricing ?? null} cancellation={cancellation} />;
}
