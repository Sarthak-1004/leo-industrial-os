"use client";

import { switchTenant } from "@/lib/auth/actions";

/** Shown only for users who belong to more than one company. */
export function TenantSwitcher({ current, options, label }: {
  current: string;
  options: { id: string; name: string }[];
  label: string;
}) {
  return (
    <form action={switchTenant}>
      <label className="flex flex-col gap-xs">
        <span className="sr-only">{label}</span>
        <select
          name="tenantId"
          defaultValue={current}
          onChange={(e) => e.currentTarget.form?.requestSubmit()}
          className="w-full rounded-md border border-navy-hover bg-navy-hover px-sm py-xs text-label-md text-on-navy"
        >
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
    </form>
  );
}
