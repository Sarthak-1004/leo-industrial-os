import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS_DIR = join(__dirname, "../../../../supabase/migrations");

/** Fresh in-memory Postgres with the Supabase stub and every migration applied. */
export async function createTestDb() {
  const db = new PGlite();
  await db.exec(readFileSync(join(__dirname, "supabase-stub.sql"), "utf8"));
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
  return db;
}

export type TestDb = Awaited<ReturnType<typeof createTestDb>>;

/** Creates an auth user (as the platform would after OTP sign-in). */
export async function createUser(db: TestDb, id: string, phone: string | null, email: string | null = null) {
  await db.query("reset role");
  await db.query("insert into auth.users (id, phone, email) values ($1, $2, $3)", [id, phone, email]);
  return id;
}

/**
 * Runs `fn` as a signed-in API user, exactly as PostgREST would: role `authenticated`
 * and the JWT `sub` claim set. RLS is fully enforced.
 */
export async function asUser<T>(db: TestDb, userId: string | null, fn: () => Promise<T>): Promise<T> {
  await db.query("reset role");
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    userId ? JSON.stringify({ sub: userId, role: "authenticated" }) : "",
  ]);
  await db.query(userId ? "set role authenticated" : "set role anon");
  try {
    return await fn();
  } finally {
    await db.query("reset role");
  }
}

/** Expects a query to fail; returns the Postgres error message. */
export async function expectDbError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("Expected the database to reject this operation, but it succeeded");
}

/** Calls `public.<fn>` with named arguments as the given user. */
export async function rpcAs<T = unknown>(
  db: TestDb,
  userId: string | null,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const names = Object.keys(args);
  const sql = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(", ")}) as result`;
  return asUser(db, userId, async () => {
    const res = await db.query<{ result: T }>(sql, Object.values(args));
    return res.rows[0]?.result as T;
  });
}

export async function selectAs<T>(db: TestDb, userId: string | null, sql: string, params: unknown[] = []) {
  return asUser(db, userId, async () => (await db.query<T>(sql, params)).rows);
}
