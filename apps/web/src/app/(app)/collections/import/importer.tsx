"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormError } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import { parseCsv } from "@/lib/csv";
import { formatDay, formatINR } from "@/lib/format";
import { type ImportField, type ImportRow, mapHeaders, REQUIRED_FIELDS, type RowError, validateImport } from "@/lib/import/receivables";
import { formatIndianMobile } from "@/lib/validation";
import { type ImportResult, importReceivables } from "../actions";

const MAX_ROWS = 5000;
const MAX_BYTES = 5 * 1024 * 1024;

/** Parses the CSV in the browser, previews it with per-row problems, then sends only valid rows. */
export function Importer({ labels }: { labels: Messages["importer"] }) {
  const [fileError, setFileError] = useState<string>();
  const [parsed, setParsed] = useState<{ valid: ImportRow[]; errors: RowError[] } | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [pending, startTransition] = useTransition();
  const fieldName = (f: ImportField | "row") => labels.fields[f];

  async function onFile(file: File | undefined) {
    setParsed(null);
    setResult(null);
    setFileError(undefined);
    if (!file) return;
    if (file.size > MAX_BYTES) return setFileError(labels.tooMany);
    const [header, ...rows] = parseCsv(await file.text());
    if (!header || rows.length === 0) return setFileError(labels.empty);
    if (rows.length > MAX_ROWS) return setFileError(labels.tooMany);
    const map = mapHeaders(header);
    const missing = REQUIRED_FIELDS.filter((f) => map[f] < 0);
    if (missing.length > 0) return setFileError(fill(labels.missingColumns, { columns: missing.map(fieldName).join(", ") }));
    setParsed(validateImport(rows, map));
  }

  function submit() {
    if (!parsed) return;
    startTransition(async () => setResult(await importReceivables(parsed.valid)));
  }

  if (result && !result.error) {
    return (
      <Card className="flex flex-col gap-md">
        <h2 className="flex items-center gap-sm text-title-md">
          <Icon name="check_circle" className="text-success" filled />
          {labels.done}
        </h2>
        <ul className="flex flex-col gap-xs text-body-sm">
          <li>{fill(labels.createdInvoices, { count: result.createdInvoices ?? 0 })}</li>
          <li>{fill(labels.createdCustomers, { count: result.createdCustomers ?? 0 })}</li>
          {(result.skipped?.length ?? 0) > 0 && <li>{fill(labels.skipped, { count: result.skipped!.length })}</li>}
          {(result.failed?.length ?? 0) > 0 && (
            <li className="text-danger-text">
              {fill(labels.failed, { count: result.failed!.length })}
              <ul className="list-disc pl-lg">
                {result.failed!.slice(0, 50).map((f) => (
                  <li key={f.row}>{fill(labels.row, { row: f.row })}: {f.reason}</li>
                ))}
              </ul>
            </li>
          )}
        </ul>
        <div>
          <Link href="/collections" className="inline-flex items-center gap-xs rounded-md bg-kesarix-orange px-md py-sm text-label-lg font-semibold text-on-kesarix-orange hover:bg-kesarix-orange-hover">
            {labels.viewCollections}
          </Link>
        </div>
      </Card>
    );
  }

  const total = parsed?.valid.reduce((s, r) => s + r.amount_paise, 0) ?? 0;
  const errorRows = parsed ? [...new Set(parsed.errors.map((e) => e.row))] : [];

  return (
    <div className="flex flex-col gap-md">
      <Card className="flex flex-col gap-md">
        <p className="text-body-sm text-text-muted">{labels.hint}</p>
        <div className="flex flex-wrap items-end gap-md">
          <label className="flex flex-col gap-xs">
            <span className="text-label-md text-text-muted">{labels.fileLabel}</span>
            <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} className="text-body-sm file:mr-sm file:rounded-md file:border file:border-border file:bg-surface file:px-md file:py-sm file:text-label-lg" />
          </label>
          <a href="/templates/outstanding-invoices.csv" download className="inline-flex items-center gap-xs text-label-lg text-info hover:underline">
            <Icon name="download" className="text-[18px]" />
            {labels.template}
          </a>
        </div>
        <FormError message={fileError ?? result?.error} />
      </Card>

      {parsed && (
        <>
          {parsed.errors.length > 0 && (
            <Card className="flex flex-col gap-sm border-warning">
              <p className="text-label-lg text-warning-text">{fill(labels.withErrors, { count: parsed.errors.length })}</p>
              <ul className="max-h-64 overflow-y-auto text-body-sm">
                {errorRows.slice(0, 200).map((row) => (
                  <li key={row} className="border-b border-border py-xs last:border-0">
                    <span className="font-mono text-mono-sm">{fill(labels.row, { row })}</span>:{" "}
                    {parsed.errors
                      .filter((e) => e.row === row)
                      .map((e) => fill(labels.problems[e.problem], { field: fieldName(e.field) }))
                      .join("; ")}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {parsed.valid.length > 0 && (
            <Card className="flex flex-col gap-sm p-0">
              <p className="px-md pt-md text-label-lg">{fill(labels.ready, { count: parsed.valid.length, amount: formatINR(total) })}</p>
              <div className="max-h-96 overflow-auto">
                <table className="w-full border-collapse text-left text-body-sm">
                  <thead className="sticky top-0 border-b border-border bg-surface-subtle text-label-md text-text-muted">
                    <tr>
                      <th className="px-md py-sm">#</th>
                      <th className="px-md py-sm">{labels.fields.customer_name}</th>
                      <th className="px-md py-sm">{labels.fields.invoice_ref}</th>
                      <th className="px-md py-sm">{labels.fields.invoice_date}</th>
                      <th className="px-md py-sm">{labels.fields.due_date}</th>
                      <th className="px-md py-sm text-right">{labels.fields.amount}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {parsed.valid.slice(0, 500).map((r) => (
                      <tr key={r.row}>
                        <td className="px-md py-xs font-mono text-mono-sm text-text-muted">{r.row}</td>
                        <td className="px-md py-xs">
                          {r.customer_name}
                          <span className="block font-mono text-mono-sm text-text-muted">{[r.gstin, r.phone && (r.phone.length === 12 ? formatIndianMobile(r.phone) : r.phone)].filter(Boolean).join(" · ")}</span>
                        </td>
                        <td className="px-md py-xs font-mono text-mono-sm">{r.invoice_ref}</td>
                        <td className="px-md py-xs font-mono text-mono-sm">{formatDay(r.invoice_date)}</td>
                        <td className="px-md py-xs font-mono text-mono-sm">{r.due_date ? formatDay(r.due_date) : "—"}</td>
                        <td className="px-md py-xs text-right tabular-nums">{formatINR(r.amount_paise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="px-md pb-md">
                <Button variant="primary" icon="upload" onClick={submit} disabled={pending}>
                  {fill(labels.import, { count: parsed.valid.length })}
                </Button>
              </div>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
