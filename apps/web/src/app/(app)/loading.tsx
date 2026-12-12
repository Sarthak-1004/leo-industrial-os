/** Page-level skeleton: gives every (app) page its own Suspense boundary for instant navigation. */
export default function Loading() {
  return (
    <div className="flex animate-pulse flex-col gap-lg" aria-busy="true" aria-live="polite">
      <div className="h-7 w-64 rounded-md bg-surface-subtle" />
      <div className="grid grid-cols-2 gap-md lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-28 rounded-card border border-border bg-surface" />
        ))}
      </div>
      <div className="h-24 rounded-card border border-border bg-surface" />
      <div className="grid grid-cols-1 gap-md lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-56 rounded-card border border-border bg-surface" />
        ))}
      </div>
    </div>
  );
}
