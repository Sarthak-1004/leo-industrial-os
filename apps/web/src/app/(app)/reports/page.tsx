import { redirect } from "next/navigation";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getSession } from "@/lib/auth/session";
import { visibleReports } from "@/lib/data/reports";

export const metadata = { title: "Reports" };

export default function ReportsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Go />
    </Suspense>
  );
}

/** Standard reports first (DASH-05); roles without any go to insights. */
async function Go(): Promise<never> {
  const session = await getSession();
  redirect(visibleReports(session).length > 0 ? "/reports/standard" : "/reports/insights");
}
