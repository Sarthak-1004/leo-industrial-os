import { Badge } from "@/components/ui/badge";
import { getTranslator } from "@/i18n/server";
import { formatDate } from "@/lib/format";
import { ROLES, type Role } from "@/lib/auth/permissions";
import { can, getSession, type Session } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { formatIndianMobile } from "@/lib/validation";
import { NoAccess } from "@/components/ui/no-access";
import { EmailInviteButton, InviteForm, MemberControls, RevokeInviteButton } from "./user-controls";
import { emailConfigured } from "@/lib/email/provider";

export const metadata = { title: "Users & roles" };

type Member = {
  id: string;
  userId: string;
  role: Role;
  status: "active" | "disabled";
  name: string | null;
  phone: string | null;
  email: string | null;
};
type Invite = { id: string; phone: string | null; email: string | null; role: Role; expiresAt: string };

async function loadUsers(session: Session): Promise<{ members: Member[]; invites: Invite[] }> {
  if (session.demo) {
    const u = session.user;
    return {
      members: [
        { id: "demo", userId: u.id, role: session.role, status: "active", name: u.name, phone: u.phone, email: u.email },
      ],
      invites: [],
    };
  }

  const supabase = await createSupabaseServerClient();
  const [{ data: rows, error }, invitesResult] = await Promise.all([
    supabase
      .from("memberships")
      .select("id, user_id, role, status")
      .eq("tenant_id", session.tenant.id)
      .order("created_at"),
    can(session, "users.manage")
      ? supabase
          .from("invitations")
          .select("id, phone, email, role, expires_at")
          .eq("tenant_id", session.tenant.id)
          .is("accepted_at", null)
          .is("revoked_at", null)
          .gt("expires_at", new Date().toISOString())
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (error) throw new Error(`Could not load members: ${error.message}`);
  if (invitesResult.error) throw new Error(`Could not load invitations: ${invitesResult.error.message}`);

  const memberRows = (rows ?? []) as { id: string; user_id: string; role: Role; status: Member["status"] }[];
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, display_name, phone, email")
    .in(
      "id",
      memberRows.map((m) => m.user_id),
    );
  const byId = new Map(
    ((profiles ?? []) as { id: string; display_name: string | null; phone: string | null; email: string | null }[]).map(
      (p) => [p.id, p],
    ),
  );

  return {
    members: memberRows.map((m) => {
      const p = byId.get(m.user_id);
      return {
        id: m.id,
        userId: m.user_id,
        role: m.role,
        status: m.status,
        name: p?.display_name ?? null,
        phone: p?.phone ?? null,
        email: p?.email ?? null,
      };
    }),
    invites: ((invitesResult.data ?? []) as { id: string; phone: string | null; email: string | null; role: Role; expires_at: string }[]).map(
      (i) => ({ id: i.id, phone: i.phone, email: i.email, role: i.role, expiresAt: i.expires_at }),
    ),
  };
}

const contact = (phone: string | null, email: string | null) =>
  phone ? formatIndianMobile(phone) : (email ?? "—");

export default async function UsersPage() {
  const [{ t }, session] = await Promise.all([getTranslator(), getSession()]);
  if (!can(session, "users.view")) return <NoAccess message={t("common.noAccess")} />;

  const { members, invites } = await loadUsers(session);
  const canEmail = !session.demo && emailConfigured();
  const manage = can(session, "users.manage");
  const isOwner = session.role === "owner";
  // Owners can grant any role; admins cannot create or change owners and admins.
  const assignable = ROLES.filter((r) => isOwner || (r !== "owner" && r !== "admin"));
  const roleOptions = assignable.map((r) => ({ value: r, label: t(`roles.${r}`) }));
  const th = "px-md py-sm text-label-md text-text-muted";
  const td = "px-md py-sm text-body-sm";

  return (
    <>
      <header>
        <h1 className="text-headline-lg">{t("settings.tabs.users")}</h1>
        <p className="text-body-sm text-text-muted">{t("settings.usersSubtitle")}</p>
      </header>

      {manage && (
        <InviteForm
          roles={roleOptions.filter((o) => o.value !== "owner")}
          labels={{
            title: t("settings.inviteUser"),
            inviteBy: t("settings.inviteBy"),
            mobile: t("settings.mobile"),
            email: t("settings.email"),
            role: t("settings.role"),
            send: t("settings.sendInvite"),
            created: t("settings.inviteCreated"),
            copy: t("settings.copyLink"),
            copied: t("settings.copied"),
            share: t("settings.shareWhatsApp"),
            emailed: t("emailing.inviteEmailedTo"),
            emailUnavailable: t("emailing.notConfigured"),
          }}
        />
      )}

      <div className="overflow-x-auto rounded-card border border-border bg-surface">
        <table className="w-full border-collapse text-left">
          <thead className="border-b border-border bg-surface-subtle">
            <tr>
              <th className={th}>{t("settings.colName")}</th>
              <th className={th}>{t("settings.colContact")}</th>
              <th className={th}>{t("settings.colRole")}</th>
              <th className={th}>{t("settings.colStatus")}</th>
              {manage && <th className={th}>{t("settings.colActions")}</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {members.map((m) => {
              const self = m.userId === session.user.id;
              const protectedRole = m.role === "owner" || m.role === "admin";
              const editable = manage && !self && !session.demo && (isOwner || !protectedRole);
              return (
                <tr key={m.id}>
                  <td className={`${td} font-medium`}>
                    {m.name ?? contact(m.phone, m.email)}
                    {self && <span className="text-text-muted"> ({t("settings.you")})</span>}
                  </td>
                  <td className="px-md py-sm font-mono text-mono-sm tabular-nums">{contact(m.phone, m.email)}</td>
                  <td className={td}>{t(`roles.${m.role}`)}</td>
                  <td className="px-md py-sm">
                    <Badge tone={m.status === "active" ? "success" : "neutral"}>
                      {t(m.status === "active" ? "settings.active" : "settings.disabled")}
                    </Badge>
                  </td>
                  {manage && (
                    <td className="px-md py-sm">
                      {editable && (
                        <MemberControls
                          membershipId={m.id}
                          role={m.role}
                          status={m.status}
                          roles={roleOptions}
                          labels={{
                            role: t("settings.role"),
                            enable: t("settings.enable"),
                            disable: t("settings.disable"),
                          }}
                        />
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {manage && (
        <section className="flex flex-col gap-sm">
          <h2 className="text-title-md">{t("settings.pendingInvites")}</h2>
          {invites.length === 0 ? (
            <p className="text-body-sm text-text-muted">{t("settings.noInvites")}</p>
          ) : (
            <ul className="divide-y divide-border rounded-card border border-border bg-surface">
              {invites.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center justify-between gap-sm px-md py-sm">
                  <span className="flex flex-col">
                    <span className="font-mono text-mono-sm">{contact(i.phone, i.email)}</span>
                    <span className="text-label-md text-text-muted">
                      {t(`roles.${i.role}`)} · {t("settings.expires", { date: formatDate(new Date(i.expiresAt), session.tenant.timezone) })}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-sm">
                    {i.email && canEmail && <EmailInviteButton id={i.id} label={t("emailing.emailAgain")} />}
                    <RevokeInviteButton id={i.id} label={t("settings.revoke")} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
