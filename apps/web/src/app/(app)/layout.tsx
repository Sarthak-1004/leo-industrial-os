import { Suspense } from "react";
import { AppShell, AppShellFallback } from "@/components/shell/app-shell";

/**
 * Everything in the (app) group is per-user (language today, session from Phase 1),
 * so the shell renders inside a Suspense boundary as cacheComponents requires.
 */
export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <Suspense fallback={<AppShellFallback />}>
      <AppShell>{children}</AppShell>
    </Suspense>
  );
}
