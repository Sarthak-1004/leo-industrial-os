"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormError, inputClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import { parseCsv } from "@/lib/csv";
import { formatDay, formatINR } from "@/lib/format";
import { IMPORT_FIELDS, type ImportField, mapHeaders, REQUIRED_FIELDS, validateImport } from "@/lib/import/receivables";
import { readXlsx } from "@/lib/import/xlsx";
import { formatIndianMobile } from "@/lib/validation";
import { type ImportResult, importReceivables } from "../actions";
import { suggestImportMapping } from "./mapping-action";

const MAX_ROWS = 5000;
const MAX_BYTES = 5 * 1024 * 1024;

/**
 * Reads a CSV or Excel file in the browser, lets the person confirm which column is which (with an
 * optional AI suggestion, DATA-03 / AI-05), previews every row with its problems, then sends only
 * valid rows. Nothing is imported until the person presses Import.
 */
export function Importer({ labels, aiEnabled }: { labels: Messages["importer"]; aiEnabled: boolean }) {
  const [fileError, setFileError] = useState<string>();
  const [sheet, setSheet] = useState<{ header: string[]; rows: string[][] } | null>(null);
  const [map, setMap] = useState<Record<ImportField, number> | null>(null);
  const [aiState, setAiState] = useState<{ pending?: boolean; error?: string; used?: boolean }>({});
  const [result, setResult] = useState<ImportResult | null>(null);
  const [pending, startTransition] = useTransition();
  const fieldName = (f: ImportField | "row") => labels.fields[f];

  const missing = map ? REQUIRED_FIELDS.filter((f) => map[f] < 0) : [];
  const parsed = useMemo(() => (sheet && map && missing.length === 0 ? validateImport(sheet.rows, map) : null), [sheet, map, missing.length]);

  async function onFile(file: File | undefined) {
    setSheet(null);
    setMap(null);
    setResult(null);
    setAiState({});
    setFileError(undefined);
    if (!file) return;
    if (file.size > MAX_BYTES) return setFileError(labels.tooMany);
    let all: string[][];
    try {
      all = /\.xlsx$/i.test(file.name) ? await readXlsx(await file.arrayBuffer(), MAX_ROWS + 50) : parseCsv(await file.text());
    } catch {
      return setFileError(labels.unreadable);
    }
    while (all.length && all[0].every((c) => c.trim() === "")) all.shift();
    const [header, ...rows] = all;
    const dataRows = rows.filter((r) => r.some((c) => c.trim() !== ""));
    if (!header || dataRows.length === 0) return setFileError(labels.empty);
    if (dataRows.length > MAX_ROWS) return setFileError(labels.tooMany);
    setSheet({ header, rows: dataRows });
    setMap(mapHeaders(header));
  }

  async function suggest() {
    if (!sheet) return;
    setAiState({ pending: true });
    const r = await suggestImportMapping(sheet.header, sheet.rows.slice(0, 3));
    if (r.map) setMap(r.map);
    setAiState({ error: r.error, used: Boolean(r.map) });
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
            <input type="file" accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => onFile(e.target.files?.[0])} className="text-body-sm file:mr-sm file:rounded-md file:border file:border-border file:bg-surface file:px-md file:py-sm file:text-label-lg" />
          </label>
          <a href="/templates/outstanding-invoices.csv" download className="inline-flex items-center gap-xs text-label-lg text-info hover:underline">
            <Icon name="download" className="text-[18px]" />
            {labels.template}
          </a>
        </div>
        <FormError message={fileError ?? result?.error} />
      </Card>

      {sheet && map && (
        <Card className="flex flex-col gap-md">
          <div className="flex flex-wrap items-center justify-between gap-sm">
            <h2 className="text-title-md">{labels.mapping.title}</h2>
            {aiEnabled && (
              <Button icon="auto_awesome" onClick={suggest} disabled={aiState.pending}>
                {aiState.pending ? labels.ai.working : labels.ai.suggest}
              </Button>
            )}
          </div>
          <p className="text-body-sm text-text-muted">{aiState.used ? labels.ai.check : labels.mapping.hint}</p>
          <div className="grid grid-cols-1 gap-sm sm:grid-cols-2 lg:grid-cols-4">
            {IMPORT_FIELDS.map((f) => (
              <label key={f} className="flex flex-col gap-xs">
                <span className="text-label-md text-text-muted">
                  {fieldName(f)}
                  {REQUIRED_FIELDS.includes(f) && <span className="text-danger-text">{labels.mapping.required}</span>}
                </span>
                <select
                  value={map[f]}
                  aria-invalid={REQUIRED_FIELDS.includes(f) && map[f] < 0}
                  onChange={(e) => setMap({ ...map, [f]: Number(e.target.value) })}
                  className={inputClass}
                >
                  <option value={-1}>{labels.mapping.none}</option>
                  {sheet.header.map((h, i) => (
                    <option key={i} value={i}>{h.trim() || fill(labels.mapping.column, { n: i + 1 })}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {aiEnabled && <p className="text-label-md text-text-muted">{labels.ai.privacy}</p>}
          <FormError message={aiState.error ?? (missing.length > 0 ? fill(labels.missingColumns, { columns: missing.map(fieldName).join(", ") }) : undefined)} />
        </Card>
      )}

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
