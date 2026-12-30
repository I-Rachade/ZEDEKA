import { redirect } from "next/navigation";

type Props = { params: Promise<{ token: string }> };

// Ancienne caisse de la borne : le récapitulatif fait maintenant partie de la borne (kiosk/KioskRecap.tsx).
export default async function KioskCheckoutPage({ params }: Props) {
  const { token } = await params;
  redirect(`/borne/${encodeURIComponent(token)}`);
}
