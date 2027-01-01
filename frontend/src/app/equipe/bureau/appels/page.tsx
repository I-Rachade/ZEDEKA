"use client";

import { Suspense } from "react";
import { CallsView } from "@/components/team/CallsView";
import { officeFetch } from "@/lib/office";

// Suspense : la page lit l'adresse (useSearchParams).
export default function OfficeCallsPage() {
  return (
    <Suspense>
      <CallsView fetcher={officeFetch} />
    </Suspense>
  );
}
