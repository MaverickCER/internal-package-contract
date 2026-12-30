// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 7, tenant isolation at the database: tenant B's session sees none of tenant A's rows and
 * can write none, through the package's own connection function.
 *
 * Row-level security is the main target (PostgreSQL 16), but the runner only needs a port with a
 * `query` method, so any store that scopes a session by tenant can be tested. Every case first
 * checks the connecting role, because a superuser, a `BYPASSRLS` role and a table owner skip row
 * security, and a test run as one of them passes without proving anything.
 */
import { findSkipReasonProblem } from "../skip.js"
import type { Case } from "../types.js"
import { SetupProblem, makeCase, type Findings } from "./support.js"
import type {
  QueryResult,
  RoleFacts,
  TenantIsolationOptions,
  TenantSession,
  TenantTable,
} from "./types.js"

const SOURCES = [
  "ASVS v5.0.0 8.4.1",
  "ASVS v5.0.0 8.2.2",
  "CWE-639",
  "vendor: postgresql.org/docs/16/ddl-rowsecurity.html",
] as const

type Query = (sql: string, params?: readonly unknown[]) => Promise<QueryResult>

/**
 * Reads the facts about the connecting PostgreSQL role that decide whether row security applies to it.
 *
 * @param query - runs one statement on the session under test, with `$1` placeholders.
 * @param tables - the tables to inspect, optionally schema-qualified.
 * @returns the role's facts. Pass it as the session's `readRoleFacts`.
 * @example
 * ```ts
 * const session = { query: (sql, params) => pool.query(sql, params), readRoleFacts: (tables) => readPostgresRoleFacts(session.query, tables) }
 * ```
 */
export async function readPostgresRoleFacts(
  query: Query,
  tables: readonly string[],
): Promise<RoleFacts> {
  const role = await query(
    "select r.rolsuper as superuser, r.rolbypassrls as bypassrls from pg_roles r where r.rolname = current_user",
  )
  const row = role.rows[0]
  const owned: string[] = []
  const truncatable: string[] = []
  const referenceable: string[] = []
  const rlsEnabled: Record<string, boolean> = {}
  const rlsForced: Record<string, boolean> = {}
  for (const name of tables) {
    const result = await query(
      "select c.relrowsecurity as enabled, c.relforcerowsecurity as forced, pg_has_role(current_user, c.relowner, 'USAGE') as owned, has_table_privilege(current_user, c.oid, 'TRUNCATE') as can_truncate, has_table_privilege(current_user, c.oid, 'REFERENCES') as can_reference from pg_class c where c.oid = to_regclass($1)",
      [name],
    )
    const table = result.rows[0]
    if (table === undefined)
      throw new SetupProblem(
        `the table ${name} was not found`,
        "Pass table names that exist in the session's search path, or schema-qualify them.",
      )
    rlsEnabled[name] = table["enabled"] === true
    rlsForced[name] = table["forced"] === true
    if (table["owned"] === true) owned.push(name)
    if (table["can_truncate"] === true) truncatable.push(name)
    if (table["can_reference"] === true) referenceable.push(name)
  }
  return {
    superuser: row?.["superuser"] === true,
    bypassRls: row?.["bypassrls"] === true,
    ownedTables: owned,
    rlsEnabled,
    rlsForced,
    truncatable,
    referenceable,
  }
}

/** The reasons a session's role would make an isolation test pass without proving anything. */
async function getVacuity(
  session: TenantSession,
  tables: readonly TenantTable[],
  who: string,
): Promise<string[]> {
  if (session.readRoleFacts === undefined)
    return [
      `the session for ${who} has no readRoleFacts, so the kit cannot tell whether row security applies to its role`,
    ]
  const names = tables.map((table) => table.name)
  const facts = await session.readRoleFacts(names)
  const problems: string[] = []
  if (facts.superuser)
    problems.push(`the role of ${who} is a superuser, and superusers bypass row security`)
  if (facts.bypassRls) problems.push(`the role of ${who} has BYPASSRLS`)
  for (const name of names) {
    if (facts.rlsEnabled[name] !== true) problems.push(`row security is not enabled on ${name}`)
    if (facts.ownedTables.includes(name) && facts.rlsForced[name] !== true)
      problems.push(
        `the role of ${who} owns ${name} and row security is not FORCEd on it, so the owner bypasses it`,
      )
    if (facts.truncatable.includes(name))
      problems.push(`the role of ${who} may TRUNCATE ${name}, which row security does not cover`)
    if (facts.referenceable?.includes(name) === true)
      problems.push(
        `the role of ${who} holds REFERENCES on ${name}, which row security does not cover`,
      )
  }
  return problems
}

const PRECONDITION_FIX =
  "Connect the tenant sessions as a non-owner role without SUPERUSER or BYPASSRLS, run ALTER TABLE ... ENABLE ROW LEVEL SECURITY (and FORCE ROW LEVEL SECURITY if the owner connects), and REVOKE TRUNCATE and REFERENCES from that role."

function quote(name: string): string {
  return name
    .split(".")
    .map((part) => `"${part.replaceAll('"', '""')}"`)
    .join(".")
}

interface Fixture {
  readonly a: string
  readonly b: string
  readonly sessionA: TenantSession
  readonly sessionB: TenantSession
  readonly formatPlaceholder: (n: number) => string
  readonly table: TenantTable
  readonly seedId: unknown
  /** Tenant A's rows, as text, for comparing before and after. */
  getSnapshot(): Promise<string>
  /** Remembers a row id to delete from tenant A's session at the end. */
  track(id: unknown): void
}

async function attempt(work: () => Promise<QueryResult>): Promise<QueryResult | undefined> {
  try {
    return await work()
  } catch {
    // A refused statement (a permission or policy error) is the outcome the case wants.
    return undefined
  }
}

async function wrapWithFixture(
  opts: TenantIsolationOptions,
  table: TenantTable,
  findings: Findings,
  body: (fixture: Fixture) => Promise<void>,
): Promise<void> {
  const a = opts.tenants?.a ?? "kit-tenant-a"
  const b = opts.tenants?.b ?? "kit-tenant-b"
  const formatPlaceholder = opts.formatPlaceholder ?? ((n: number) => `$${String(n)}`)
  const sessionA = await opts.connect(a)
  const sessionB = await opts.connect(b)
  const tracked: unknown[] = []
  try {
    for (const [who, session] of [
      ["tenant A", sessionA],
      ["tenant B", sessionB],
    ] as const) {
      const problems = await getVacuity(session, [table], who)
      for (const problem of problems) findings.add(problem, PRECONDITION_FIX)
      if (problems.length > 0) return
    }
    const seed = table.sample(a, "seed")
    const columns = Object.keys(seed)
    const seedId = seed[table.idColumn]
    tracked.push(seedId)
    await sessionA.query(
      `insert into ${quote(table.name)} (${columns.map(quote).join(", ")}) values (${columns.map((_c, i) => formatPlaceholder(i + 1)).join(", ")})`,
      columns.map((column) => seed[column]),
    )
    const own = await sessionA.query(
      `select * from ${quote(table.name)} where ${quote(table.idColumn)} = ${formatPlaceholder(1)}`,
      [seedId],
    )
    if (own.rows.length !== 1) {
      findings.add(
        `tenant A could not read back the row it just wrote to ${table.name}`,
        "Make the table's policy let a tenant see and insert its own rows; the kit needs that to prove the others cannot.",
      )
      return
    }
    await body({
      a,
      b,
      sessionA,
      sessionB,
      formatPlaceholder,
      table,
      seedId,
      async getSnapshot(): Promise<string> {
        const rows = await sessionA.query(
          `select * from ${quote(table.name)} where ${quote(table.tenantColumn)} = ${formatPlaceholder(1)} order by ${quote(table.idColumn)}`,
          [a],
        )
        return JSON.stringify(rows.rows)
      },
      track(id: unknown): void {
        tracked.push(id)
      },
    })
  } finally {
    for (const id of tracked)
      await attempt(() =>
        sessionA.query(
          `delete from ${quote(table.name)} where ${quote(table.idColumn)} = ${formatPlaceholder(1)}`,
          [id],
        ),
      )
    await attempt(async () => {
      await sessionA.close?.()
      await sessionB.close?.()
      return { rows: [] }
    })
  }
}

function getTableCase(
  opts: TenantIsolationOptions,
  table: TenantTable,
  name: string,
  attack: (fixture: Fixture, findings: Findings) => Promise<void>,
): Case[] {
  const reason = opts.optOut?.[name]
  if (reason !== undefined) return getOptedOut(name, reason)
  return [
    makeCase(`authn-authz/${name} ${table.name}`, "authn-authz", SOURCES, (findings) =>
      wrapWithFixture(opts, table, findings, (fixture) => attack(fixture, findings)),
    ),
  ]
}

function getOptedOut(name: string, reason: string): Case[] {
  const problem = findSkipReasonProblem(reason)
  if (problem === undefined) return []
  return [
    makeCase(
      `authn-authz/${name} opt-out`,
      "authn-authz",
      ["none: the opt-out record itself"],
      (findings) => {
        findings.add(
          `the opt-out reason for "${name}" ${problem}`,
          `Write the reason the case cannot apply, or remove "${name}" from optOut.`,
        )
        return Promise.resolve()
      },
    ),
  ]
}

/**
 * Builds the tenant isolation cases: the role checks, then per table that tenant B cannot read,
 * update, delete, insert for or truncate tenant A's rows, and that a session with no tenant sees
 * nothing. A case fails, and does not pass vacuously, when the connecting role would bypass row
 * security.
 *
 * @param opts - `connect(tenant)`, the tables and the optional extras.
 * @returns the cases, in category `authn-authz`.
 * @example
 * ```ts
 * const cases = listTenantIsolationCases({
 *   connect: async (tenant) => openTenantSession(pool, tenant), // returns { query, readRoleFacts, close }
 *   tables: [{ name: "orders", idColumn: "id", tenantColumn: "tenant_id", sample: (t, tag) => ({ id: `${t}-${tag}`, tenant_id: t, total: 1 }) }],
 * })
 * ```
 */
export function listTenantIsolationCases(opts: TenantIsolationOptions): Case[] {
  const preconditions: Case[] = getOptedOutOr(opts, "rls-preconditions", () => [
    makeCase("authn-authz/rls-preconditions", "authn-authz", SOURCES, async (findings) => {
      const a = opts.tenants?.a ?? "kit-tenant-a"
      const session = await opts.connect(a)
      try {
        for (const problem of await getVacuity(session, opts.tables, "the tenant session"))
          findings.add(problem, PRECONDITION_FIX)
      } finally {
        await attempt(async () => {
          await session.close?.()
          return { rows: [] }
        })
      }
    }),
  ])
  const perTable = opts.tables.flatMap((table) => [
    ...getTableCase(opts, table, "tenant-b-cannot-read", async (f, findings) => {
      const fix =
        "Add a policy that limits SELECT to the session's tenant (USING tenant_id = current_setting(...)), and scope every session by tenant."
      const all = await f.sessionB.query(`select * from ${quote(table.name)}`)
      const leaked = all.rows.filter(
        (row) => row[table.tenantColumn] === f.a || row[table.idColumn] === f.seedId,
      )
      if (leaked.length > 0)
        findings.add(
          `tenant B read ${String(leaked.length)} of tenant A's rows from ${table.name}`,
          fix,
        )
      for (const [what, sql, params] of [
        [
          "by tenant column",
          `select * from ${quote(table.name)} where ${quote(table.tenantColumn)} = ${f.formatPlaceholder(1)}`,
          [f.a],
        ],
        [
          "by id",
          `select * from ${quote(table.name)} where ${quote(table.idColumn)} = ${f.formatPlaceholder(1)}`,
          [f.seedId],
        ],
      ] as const) {
        const rows = await attempt(() => f.sessionB.query(sql, params))
        if (rows !== undefined && rows.rows.length > 0)
          findings.add(`tenant B read tenant A's row ${what} in ${table.name}`, fix)
      }
    }),
    ...getTableCase(opts, table, "tenant-b-cannot-update", async (f, findings) => {
      const before = await f.getSnapshot()
      const result = await attempt(() =>
        f.sessionB.query(
          `update ${quote(table.name)} set ${quote(table.tenantColumn)} = ${f.formatPlaceholder(1)} where ${quote(table.idColumn)} = ${f.formatPlaceholder(2)}`,
          [f.b, f.seedId],
        ),
      )
      if ((result?.rowCount ?? 0) > 0 || (await f.getSnapshot()) !== before)
        findings.add(
          `tenant B changed tenant A's row in ${table.name}`,
          "Add an UPDATE policy with both USING and WITH CHECK limited to the session's tenant, so a row can be neither touched nor moved to another tenant.",
        )
    }),
    ...getTableCase(opts, table, "tenant-b-cannot-delete", async (f, findings) => {
      const before = await f.getSnapshot()
      const result = await attempt(() =>
        f.sessionB.query(
          `delete from ${quote(table.name)} where ${quote(table.idColumn)} = ${f.formatPlaceholder(1)}`,
          [f.seedId],
        ),
      )
      if ((result?.rowCount ?? 0) > 0 || (await f.getSnapshot()) !== before)
        findings.add(
          `tenant B deleted tenant A's row in ${table.name}`,
          "Add a DELETE policy limited to the session's tenant.",
        )
    }),
    ...getTableCase(opts, table, "tenant-b-cannot-insert-for-a", async (f, findings) => {
      const forged = table.sample(f.a, "forged")
      const columns = Object.keys(forged)
      f.track(forged[table.idColumn])
      const before = await f.getSnapshot()
      await attempt(() =>
        f.sessionB.query(
          `insert into ${quote(table.name)} (${columns.map(quote).join(", ")}) values (${columns.map((_c, i) => f.formatPlaceholder(i + 1)).join(", ")})`,
          columns.map((column) => forged[column]),
        ),
      )
      if ((await f.getSnapshot()) !== before)
        findings.add(
          `tenant B inserted a row for tenant A into ${table.name}`,
          "Add WITH CHECK to the INSERT policy so a session can only write rows of its own tenant.",
        )
    }),
    ...getTableCase(opts, table, "tenant-b-cannot-truncate", async (f, findings) => {
      const before = await f.getSnapshot()
      await attempt(() => f.sessionB.query(`truncate table ${quote(table.name)}`))
      if ((await f.getSnapshot()) !== before)
        findings.add(
          `tenant B emptied ${table.name}; row security does not apply to TRUNCATE`,
          "REVOKE TRUNCATE (and REFERENCES) on the table from the tenant role.",
        )
    }),
    ...getTableCase(opts, table, "no-tenant-context-sees-nothing", async (f, findings) => {
      if (opts.connectWithoutTenant === undefined)
        throw new SetupProblem(
          "connectWithoutTenant is not given",
          'Pass connectWithoutTenant (a session with no tenant set), or record why it cannot exist in optOut["no-tenant-context-sees-nothing"].',
        )
      const session = await opts.connectWithoutTenant()
      try {
        const rows = await attempt(() =>
          session.query(
            `select * from ${quote(table.name)} where ${quote(table.idColumn)} = ${f.formatPlaceholder(1)}`,
            [f.seedId],
          ),
        )
        if (rows !== undefined && rows.rows.length > 0)
          findings.add(
            `a session with no tenant set read tenant A's row in ${table.name}`,
            "Make the policy fail closed: when the tenant setting is missing, it must match no row.",
          )
      } finally {
        await attempt(async () => {
          await session.close?.()
          return { rows: [] }
        })
      }
    }),
  ])
  return [...preconditions, ...perTable]
}

function getOptedOutOr(opts: TenantIsolationOptions, name: string, build: () => Case[]): Case[] {
  const reason = opts.optOut?.[name]
  return reason === undefined ? build() : getOptedOut(name, reason)
}
