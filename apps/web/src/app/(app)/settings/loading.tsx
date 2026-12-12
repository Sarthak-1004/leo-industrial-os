/** Skeleton for a settings section while its data loads. */
export default function SettingsLoading() {
  return (
    <div className="flex flex-col gap-md" aria-busy="true">
      <div className="h-7 w-48 animate-pulse rounded-sm bg-surface-subtle" />
      <div className="h-4 w-80 animate-pulse rounded-sm bg-surface-subtle" />
      <div className="h-64 animate-pulse rounded-card border border-border bg-surface" />
    </div>
  );
}
