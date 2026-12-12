import { getTranslator } from "@/i18n/server";
import { formatDate } from "@/lib/format";
import { can, getSession } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { NoAccess } from "@/components/ui/no-access";

export const metadata = { title: "Audit log" };

type AuditRow = {
  id: number;
  actor_id: string | null;
  channel: string;
  action: string;
  entity_type: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  occurred_at: string;
};

const IGNORED_FIELDS = new Set(["updated_at", "created_at"]);

/** Field-level summary of an UPDATE, e.g. "role: sales_executive → accounts". */
function describeChange(row: AuditRow): string {
  if (row.before && row.after) {
    return Object.keys(row.after)
      .filter((k) => !IGNORED_FIELDS.has(k) && JSON.stringify(row.before?.[k]) !== JSON.stringify(row.after?.[k]))
      .map((k) => `${k}: ${String(row.before?.[k] ?? "—")} → ${String(row.after?.[k] ?? "—")}`)
      .join("; ");
  }
  const snapshot = row.after ?? row.before ?? {};
  const label = snapshot.name ?? snapshot.role ?? snapshot.phone ?? snapshot.email;
  return label ? String(label) : "";
}

function timeOf(iso: string, timeZone: string): string {
  const d = new Date(iso);
  const time = new Intl.DateTimeFormat("en-IN", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
  return `${formatDate(d, timeZone)} ${time}`;
}

export default async function AuditPage() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "audit.view")) return <NoAccess message={t("common.noAccess")} />;

  let rows: AuditRow[] = [];
  const names = new Map<string, string>();
  if (!session.demo) {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("audit_events")
      .select("id, actor_id, channel, action, entity_type, before, after, occurred_at")
      .eq("tenant_id", session.tenant.id)
      .order("id", { ascending: false })
      .limit(200);
    if (error) throw new Error(`Could not load audit log: ${error.message}`);
    rows = (data ?? []) as AuditRow[];

    const actorIds = [...new Set(rows.map((r) => r.actor_id).filter((id): id is string => id !== null))];
    if (actorIds.length > 0) {
      const { data: profiles } = await supabase.from("profiles").select("id, display_name, phone, email").in("id", actorIds);
      for (const p of (profiles ?? []) as { id: string; display_name: string | null; phone: string | null; email: string | null }[]) {
        names.set(p.id, p.display_name ?? (p.phone ? `+${p.phone}` : (p.email ?? p.id.slice(0, 8))));
      }
    }
  }

  const th = "px-md py-sm text-label-md text-text-muted";
  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("settings.tabs.audit")}</h1>
        <p className="text-body-sm text-text-muted">{t("settings.auditSubtitle")}</p>
      </header>
      {rows.length === 0 ? (
        <p className="rounded-card border border-border bg-surface p-md text-body-sm text-text-muted">
          {t("settings.audit.empty")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full border-collapse text-left">
            <thead className="border-b border-border bg-surface-subtle">
              <tr>
                <th className={th}>{t("settings.audit.colTime")}</th>
                <th className={th}>{t("settings.audit.colUser")}</th>
                <th className={th}>{t("settings.audit.colEvent")}</th>
                <th className={th}>{t("settings.audit.colDetails")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap px-md py-sm font-mono text-mono-sm tabular-nums">
                    {timeOf(r.occurred_at, session.tenant.timezone)}
                  </td>
                  <td className="px-md py-sm text-body-sm">
                    {r.actor_id ? (names.get(r.actor_id) ?? r.actor_id.slice(0, 8)) : t("settings.audit.system")}
                  </td>
                  <td className="px-md py-sm font-mono text-mono-sm">
                    {r.entity_type}.{r.action.toLowerCase()}
                  </td>
                  <td className="px-md py-sm text-body-sm text-text-muted">{describeChange(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
