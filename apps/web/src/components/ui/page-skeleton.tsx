/** Fallback while a page's per-request data loads (each page has its own Suspense boundary). */
export function PageSkeleton() {
  return (
    <div className="flex animate-pulse flex-col gap-md" aria-busy="true" aria-live="polite">
      <div className="h-7 w-64 rounded-md bg-surface-subtle" />
      <div className="h-4 w-96 max-w-full rounded-md bg-surface-subtle" />
      <div className="grid grid-cols-2 gap-md lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 rounded-card border border-border bg-surface" />
        ))}
      </div>
      <div className="h-72 rounded-card border border-border bg-surface" />
    </div>
  );
}
