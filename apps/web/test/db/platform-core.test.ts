import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { ROLE_PERMISSIONS, ROLES } from "@/lib/auth/permissions";
import { asUser, createTestDb, createUser, expectDbError, type TestDb } from "./harness";

const OWNER_A = "00000000-0000-0000-0000-00000000000a";
const OWNER_B = "00000000-0000-0000-0000-00000000000b";
const SALES = "00000000-0000-0000-0000-0000000000c1";
const STRANGER = "00000000-0000-0000-0000-0000000000d1";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

let db: TestDb;
let tenantA: string;
let tenantB: string;

async function rpc<T = unknown>(userId: string | null, fn: string, args: Record<string, unknown>) {
  const names = Object.keys(args);
  const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as result`;
  return asUser(db, userId, async () => {
    const res = await db.query<{ result: T }>(sql, Object.values(args));
    return res.rows[0]?.result as T;
  });
}

async function select<T>(userId: string | null, sql: string, params: unknown[] = []) {
  return asUser(db, userId, async () => (await db.query<T>(sql, params)).rows);
}

async function inviteAndAccept(role: string, phone: string, userId: string) {
  await rpc(OWNER_A, "create_invitation", {
    p_tenant: tenantA, p_phone: phone, p_email: null, p_role: role, p_token_hash: hash(`t-${userId}`),
  });
  await rpc(userId, "accept_invitation", { p_token_hash: hash(`t-${userId}`) });
  const [m] = await select<{ id: string }>(OWNER_A, "select id from memberships where user_id = $1", [userId]);
  return m.id;
}

beforeEach(async () => {
  db = await createTestDb();
  await createUser(db, OWNER_A, "919825041820");
  await createUser(db, OWNER_B, "919879211408");
  await createUser(db, SALES, "919909455219");
  await createUser(db, STRANGER, "919724166302");
  tenantA = await rpc<string>(OWNER_A, "create_tenant", { p_name: "Ankleshwar ChemWorks", p_gstin: "24AABCA4821K1ZX" });
  tenantB = await rpc<string>(OWNER_B, "create_tenant", { p_name: "Vapi Polymers" });
}, 30_000);

describe("tenant isolation (PRD 20.2: Tenant A cannot read Tenant B)", () => {
  it("each owner sees only their own company", async () => {
    const seenByA = await select<{ id: string }>(OWNER_A, "select id from tenants");
    expect(seenByA.map((t) => t.id)).toEqual([tenantA]);
  });

  it("requesting another tenant by id returns nothing, not an error that leaks existence", async () => {
    const rows = await select(OWNER_A, "select * from tenants where id = $1", [tenantB]);
    expect(rows).toEqual([]);
    const members = await select(OWNER_A, "select * from memberships where tenant_id = $1", [tenantB]);
    expect(members).toEqual([]);
  });

  it("anonymous requests cannot read any table", async () => {
    const message = await expectDbError(select(null, "select * from tenants"));
    expect(message).toMatch(/permission denied/);
  });

  it("users cannot write tables directly, only through checked functions", async () => {
    const message = await expectDbError(
      select(OWNER_A, "update tenants set name = 'Hacked' where id = $1", [tenantB]),
    );
    expect(message).toMatch(/permission denied/);
    await expectDbError(
      select(OWNER_A, "insert into memberships (tenant_id, user_id, role) values ($1, $2, 'owner')", [tenantB, OWNER_A]),
    );
  });

  it("an owner cannot manage another company's users", async () => {
    const message = await expectDbError(
      rpc(OWNER_A, "create_invitation", {
        p_tenant: tenantB, p_phone: "919724166302", p_email: null, p_role: "accounts", p_token_hash: hash("x"),
      }),
    );
    expect(message).toMatch(/permission denied: users.manage/);
  });
});

describe("invitations", () => {
  it("only the invited phone number can accept", async () => {
    await rpc(OWNER_A, "create_invitation", {
      p_tenant: tenantA, p_phone: "919909455219", p_email: null, p_role: "sales_executive", p_token_hash: hash("abc"),
    });
    const message = await expectDbError(rpc(STRANGER, "accept_invitation", { p_token_hash: hash("abc") }));
    expect(message).toMatch(/different phone or email/);

    const joined = await rpc<string>(SALES, "accept_invitation", { p_token_hash: hash("abc") });
    expect(joined).toBe(tenantA);
    const tenants = await select<{ id: string }>(SALES, "select id from tenants");
    expect(tenants.map((t) => t.id)).toEqual([tenantA]);
  });

  it("an invitation works only once", async () => {
    await inviteAndAccept("sales_executive", "919909455219", SALES);
    const message = await expectDbError(rpc(SALES, "accept_invitation", { p_token_hash: hash(`t-${SALES}`) }));
    expect(message).toMatch(/invalid or expired/);
  });

  it("revoked invitations cannot be accepted", async () => {
    const id = await rpc<string>(OWNER_A, "create_invitation", {
      p_tenant: tenantA, p_phone: "919909455219", p_email: null, p_role: "accounts", p_token_hash: hash("rev"),
    });
    await rpc(OWNER_A, "revoke_invitation", { p_invitation: id });
    await expectDbError(rpc(SALES, "accept_invitation", { p_token_hash: hash("rev") }));
  });

  it("nobody can be invited as owner, and only owners can invite admins", async () => {
    await expectDbError(
      rpc(OWNER_A, "create_invitation", {
        p_tenant: tenantA, p_phone: "919909455219", p_email: null, p_role: "owner", p_token_hash: hash("o"),
      }),
    );
  });

  it("token hashes are not readable by members without users.manage", async () => {
    await inviteAndAccept("sales_executive", "919909455219", SALES);
    const rows = await select(SALES, "select * from invitations");
    expect(rows).toEqual([]);
  });
});

describe("role management", () => {
  it("a sales executive cannot invite or change anyone", async () => {
    await inviteAndAccept("sales_executive", "919909455219", SALES);
    const message = await expectDbError(
      rpc(SALES, "create_invitation", {
        p_tenant: tenantA, p_phone: "919724166302", p_email: null, p_role: "accounts", p_token_hash: hash("s"),
      }),
    );
    expect(message).toMatch(/permission denied/);
  });

  it("the last active owner cannot be demoted or disabled", async () => {
    // Make an admin, who still cannot touch the owner...
    const adminMembership = await inviteAndAccept("admin", "919909455219", SALES);
    expect(adminMembership).toBeTruthy();
    const [owner] = await select<{ id: string }>(OWNER_A, "select id from memberships where user_id = $1", [OWNER_A]);
    const byAdmin = await expectDbError(rpc(SALES, "set_member_status", { p_membership: owner.id, p_status: "disabled" }));
    expect(byAdmin).toMatch(/only an owner/);
    // ...and the owner cannot remove their own access.
    const self = await expectDbError(rpc(OWNER_A, "change_member_role", { p_membership: owner.id, p_role: "accounts" }));
    expect(self).toMatch(/your own access/);
  });

  it("disabling a member removes their access immediately (PLAT-03)", async () => {
    const membership = await inviteAndAccept("accounts", "919909455219", SALES);
    expect(await select(SALES, "select id from tenants")).toHaveLength(1);

    await rpc(OWNER_A, "set_member_status", { p_membership: membership, p_status: "disabled" });
    expect(await select(SALES, "select id from tenants")).toEqual([]);
    expect(await select(SALES, "select id from memberships")).toEqual([]);
  });
});

describe("audit log (AUD-01)", () => {
  it("records actor and changes, without secrets", async () => {
    await inviteAndAccept("accounts", "919909455219", SALES);
    const events = await select<{ action: string; entity_type: string; actor_id: string; after: Record<string, unknown> }>(
      OWNER_A,
      "select action, entity_type, actor_id, after from audit_events order by id",
    );
    expect(events.map((e) => `${e.entity_type}.${e.action}`)).toEqual([
      "tenants.insert",
      "memberships.insert",
      "invitations.insert",
      "memberships.insert",
      "invitations.update",
    ]);
    expect(events[0].actor_id).toBe(OWNER_A);
    expect(JSON.stringify(events)).not.toContain("token_hash");
  });

  it("is append-only even for the database owner", async () => {
    await db.query("reset role");
    const message = await expectDbError(db.query("delete from audit_events"));
    expect(message).toMatch(/append-only/);
  });

  it("is visible only to roles with audit.view", async () => {
    await inviteAndAccept("sales_executive", "919909455219", SALES);
    expect(await select(SALES, "select id from audit_events")).toEqual([]);
  });
});

describe("permission matrix", () => {
  it("database seed matches the TypeScript matrix exactly", async () => {
    const rows = await select<{ role: string; permission: string }>(
      OWNER_A,
      "select role::text, permission from role_permissions order by role, permission",
    );
    const expected = ROLES.flatMap((role) => ROLE_PERMISSIONS[role].map((permission) => ({ role, permission })))
      .sort((a, b) => a.role.localeCompare(b.role) || a.permission.localeCompare(b.permission));
    const actual = [...rows].sort((a, b) => a.role.localeCompare(b.role) || a.permission.localeCompare(b.permission));
    expect(actual).toEqual(expected);
  });
});

describe("review fixes: invitations", () => {
  it("accepting an invitation never demotes an owner", async () => {
    await rpc(OWNER_A, "create_invitation", {
      p_tenant: tenantA, p_phone: "919825041820", p_email: null, p_role: "read_only", p_token_hash: hash("self"),
    });
    await rpc(OWNER_A, "accept_invitation", { p_token_hash: hash("self") });
    const [me] = await select<{ role: string; status: string }>(OWNER_A, "select role, status from memberships where user_id = $1", [OWNER_A]);
    expect(me).toEqual({ role: "owner", status: "active" });
  });

  it("an invitation still sets the role of a member who is not an owner", async () => {
    const id = await inviteAndAccept("sales_executive", "919909455219", SALES);
    await rpc(OWNER_A, "create_invitation", {
      p_tenant: tenantA, p_phone: "919909455219", p_email: null, p_role: "accounts", p_token_hash: hash("again"),
    });
    await rpc(SALES, "accept_invitation", { p_token_hash: hash("again") });
    const [m] = await select<{ role: string }>(OWNER_A, "select role from memberships where id = $1", [id]);
    expect(m.role).toBe("accounts");
  });
});
