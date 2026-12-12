"use client";

export function PrintButton({ label }: { label: string }) {
  return (
    <button type="button" onClick={() => window.print()} className="rounded-md border border-border bg-surface px-md py-sm text-label-lg hover:bg-surface-subtle print:hidden">
      {label}
    </button>
  );
}
