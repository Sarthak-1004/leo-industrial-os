"use client";

import { useState, useTransition } from "react";
import { fill } from "@/i18n/config";
import { fetchGstinDetails } from "@/lib/operate/admin-actions";

/**
 * CRM-06: fills a form's name, city and address from the GSTIN, through the company's licensed
 * GST data provider. Fields already typed are kept; the person checks before saving.
 */
export function GstinFetch({ fields, labels }: {
  /** Form field names to fill. */
  fields: { name: string; city: string; address: string };
  labels: { fetch: string; fetched: string };
}) {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="flex flex-col gap-xs">
      <button
        type="button"
        disabled={pending}
        className="self-start text-label-md text-info hover:underline disabled:opacity-50"
        onClick={(e) => {
          const form = e.currentTarget.closest("form");
          const gstin = (form?.elements.namedItem("gstin") as HTMLInputElement | null)?.value ?? "";
          start(async () => {
            const result = await fetchGstinDetails(gstin);
            if (!result.ok) return setMessage({ ok: false, text: result.error });
            const d = result.details;
            const set = (field: string, value: string | null) => {
              const el = form?.elements.namedItem(field) as HTMLInputElement | HTMLTextAreaElement | null;
              if (el && value && !el.value.trim()) el.value = value;
            };
            set(fields.name, d.tradeName ?? d.legalName);
            set(fields.city, d.city);
            set(fields.address, [d.address, d.pincode].filter(Boolean).join(" - "));
            setMessage({ ok: true, text: fill(labels.fetched, { name: d.legalName, status: d.status ?? "—" }) });
          });
        }}
      >
        {pending ? "…" : labels.fetch}
      </button>
      {message && <span role={message.ok ? "status" : "alert"} className={`text-label-md ${message.ok ? "text-success-text" : "text-danger-text"}`}>{message.text}</span>}
    </span>
  );
}
