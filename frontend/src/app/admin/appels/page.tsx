"use client";

import { Suspense } from "react";
import { CallsView } from "@/components/team/CallsView";
import { adminFetch } from "@/lib/admin";

// Suspense : la page lit l'adresse (useSearchParams).
export default function AdminCallsPage() {
  return (
    <Suspense>
      <CallsView fetcher={adminFetch} />
    </Suspense>
  );
}

