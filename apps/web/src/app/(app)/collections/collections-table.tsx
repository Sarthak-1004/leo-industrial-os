"use client";

import Link from "next/link";
import { useActionState, useState, useTransition } from "react";
import { Badge, overdueTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormError } from "@/components/ui/field";
import { fill } from "@/i18n/config";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { CustomerBalance, Member } from "@/lib/data/types";
import { daysBetweenIso, formatDay, formatINR, formatINRCompact } from "@/lib/format";
import { queueBulkReminders } from "@/lib/messaging/actions";
import { assignCollector } from "./actions";

type Labels = Messages["collections"] & {
  kinds: Messages["followUp"]["kinds"];
  outcomes: Messages["followUp"]["outcomes"];
  reminders: Pick<Messages["reminders"], "sendSelected" | "bulkConfirm" | "bulkResult">;
};

/** Collections list with multi-select and bulk collector assignment (COL-13). */
export function CollectionsTable({ rows, members, today, msme, canAssign, canRemind, labels }: {
  rows: CustomerBalance[];
  members: Member[];
  today: string;
  msme: boolean;
  canAssign: boolean;
  canRemind: boolean;
  labels: Labels;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);
  const [sending, startSending] = useTransition();
  const sendBulk = () => {
    if (!window.confirm(fill(labels.reminders.bulkConfirm, { count: selected.size }))) return;
    startSending(async () => {
      const result = await queueBulkReminders([...selected]);
      setBulkMessage(result.error ?? fill(labels.reminders.bulkResult, { queued: result.queued ?? 0, blocked: result.blocked ?? 0 }));
      if (result.ok) setSelected(new Set());
    });
  };
  const selectable = canAssign || canRemind;
  const [state, action, pending] = useActionState(async (prev: FormState, formData: FormData) => {
    const result = await assignCollector(prev, formData);
    if (result.ok) setSelected(new Set());
    return result;
  }, {} as FormState);
  const names = new Map(members.map((m) => [m.userId, m.name]));
  const allSelected = rows.length > 0 && selected.size === rows.length;
  const selectedOverdue = rows.filter((r) => selected.has(r.id)).reduce((s, r) => s + r.overdue, 0);

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  };

  const lastAction = (r: CustomerBalance) => {
    if (!r.lastActivity) return "—";
    const days = daysBetweenIso(r.lastActivity.occurredAt.slice(0, 10), today);
    const what = [labels.kinds[r.lastActivity.kind], r.lastActivity.outcome && labels.outcomes[r.lastActivity.outcome]].filter(Boolean).join(" · ");
    return `${what} · ${days <= 0 ? labels.agoToday : fill(labels.ago, { count: days })}`;
  };

  const promise = (r: CustomerBalance) => {
    if (!r.openPromise) return <span className="text-text-muted">—</span>;
    const when = r.openPromise.promisedOn === today ? labels.today : formatDay(r.openPromise.promisedOn).slice(0, 5);
    return (
      <span className="inline-flex items-center gap-xs">
        <span className="tabular-nums">{formatINRCompact(r.openPromise.amount)} · {when}</span>
        {r.openPromise.broken && <Badge tone="danger">{labels.broken}</Badge>}
      </span>
    );
  };

  return (
    <div className="flex flex-col gap-sm">
      {bulkMessage && <p role="status" className="rounded-md bg-info-tint px-md py-sm text-label-md text-info-text">{bulkMessage}</p>}
      {selectable && selected.size > 0 && (
        <form action={action} className="flex flex-wrap items-center gap-sm rounded-md border border-kesarix-orange bg-kesarix-orange-tint px-md py-sm">
          {[...selected].map((id) => (
            <input key={id} type="hidden" name="customerId" value={id} />
          ))}
          <span className="text-label-lg text-kesarix-orange-text">
            {fill(labels.selected, { count: selected.size, amount: formatINR(selectedOverdue) })}
          </span>
          {canRemind && (
            <Button icon="chat" onClick={sendBulk} disabled={sending}>
              {fill(labels.reminders.sendSelected, { count: selected.size })}
            </Button>
          )}
          {canAssign && (
          <label className="ml-auto inline-flex items-center gap-sm text-label-md">
            {labels.assignTo}
            <select name="collectorId" className="rounded-md border border-border-strong bg-surface px-sm py-xs text-body-sm">
              <option value="">{labels.unassigned}</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>{m.name}</option>
              ))}
            </select>
          </label>
          )}
          {canAssign && <Button type="submit" variant="primary" disabled={pending}>{labels.apply}</Button>}
          <FormError message={state.error} />
        </form>
      )}

      {/* Desktop */}
      <div className="hidden overflow-x-auto rounded-card border border-border bg-surface lg:block">
        <table className="w-full border-collapse text-left">
          <thead className="border-b border-border bg-surface-subtle">
            <tr className="text-label-md text-text-muted">
              {selectable && (
                <th className="w-10 px-md py-sm">
                  <input
                    type="checkbox"
                    aria-label={labels.selectAll}
                    checked={allSelected}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)))}
                  />
                </th>
              )}
              <th className="px-md py-sm">{labels.cols.customer}</th>
              <th className="px-md py-sm text-right">{labels.cols.outstanding}</th>
              <th className="px-md py-sm text-right">{labels.cols.overdue}</th>
              <th className="px-md py-sm">{labels.cols.oldest}</th>
              {msme && <th className="px-md py-sm">{labels.cols.msme}</th>}
              <th className="px-md py-sm">{labels.cols.lastAction}</th>
              <th className="px-md py-sm">{labels.cols.promise}</th>
              <th className="px-md py-sm">{labels.cols.collector}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.id} className={selected.has(r.id) ? "bg-kesarix-orange-tint/40" : "hover:bg-surface-subtle"}>
                {selectable && (
                  <td className="px-md py-sm">
                    <input type="checkbox" aria-label={fill(labels.selectRow, { name: r.name })} checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                  </td>
                )}
                <td className="px-md py-sm">
                  <Link href={`/customers/${r.id}`} className="text-body-sm font-medium hover:underline">
                    {r.city ? `${r.name}, ${r.city}` : r.name}
                  </Link>
                </td>
                <td className="px-md py-sm text-right text-body-sm tabular-nums">{formatINR(r.outstanding)}</td>
                <td className={`px-md py-sm text-right text-body-sm tabular-nums ${r.overdue > 0 ? "font-semibold text-danger" : ""}`}>{formatINR(r.overdue)}</td>
                <td className="px-md py-sm">{r.oldestDays > 0 ? <Badge tone={overdueTone(r.oldestDays)}>{r.oldestDays}d</Badge> : "—"}</td>
                {msme && (
                  <td className={`px-md py-sm font-mono text-mono-sm ${r.nextMsmeDeadline && r.nextMsmeDeadline <= today ? "text-danger-text" : ""}`}>
                    {r.nextMsmeDeadline ? formatDay(r.nextMsmeDeadline) : "—"}
                  </td>
                )}
                <td className="px-md py-sm text-body-sm text-text-muted">{lastAction(r)}</td>
                <td className="px-md py-sm text-body-sm">{promise(r)}</td>
                <td className="px-md py-sm text-body-sm">{r.collectorId ? (names.get(r.collectorId) ?? "—") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile: "Collect today" cards */}
      <ul className="flex flex-col gap-sm lg:hidden">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/customers/${r.id}`} className="flex flex-col gap-xs rounded-card border border-border bg-surface p-md">
              <span className="flex items-start justify-between gap-sm">
                <span className="min-w-0">
                  <span className="block truncate text-body-md font-medium">{r.name}</span>
                  <span className="block text-label-md text-text-muted">{r.city}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-body-md font-semibold tabular-nums text-danger">{formatINR(r.overdue)}</span>
                  {r.oldestDays > 0 && <Badge tone={overdueTone(r.oldestDays)}>{r.oldestDays}d</Badge>}
                </span>
              </span>
              <span className="flex flex-wrap justify-between gap-sm text-label-md text-text-muted">
                <span>{lastAction(r)}</span>
                {promise(r)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
