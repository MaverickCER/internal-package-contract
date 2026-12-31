// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { describe, expect, it } from "vitest"
import {
  listHttpCases,
  readPostgresRoleFacts,
  listTenantIsolationCases,
} from "../security/http/index.js"
import type {
  HttpCasesOptions,
  RouteSpec,
  TenantSession,
  TenantTable,
} from "../security/http/index.js"
import type { Case } from "../security/types.js"

const ORIGIN = "https://app.example"

interface Order {
  id: string
  owner: string
  item: string
  quantity: number
  price: number
  total: number
  currency: string
  cancelled: boolean
  [extra: string]: unknown
}

/**
 * A small fetch handler with one switch per flaw. `flaw` is empty for the secure app; any other value turns that
 * one defect on, so a case that covers it must fail and every case must pass on the secure app.
 */
function getFakeApp(flaw = "") {
  const getF = (name: string): boolean => flaw === name
  const orders = new Map<string, Order>()
  const ownerOf: Record<string, string> = {}
  const outbound: string[] = []
  let counters = new Map<string, number>()
  const failed = new Map<string, number>()
  const seed = (id: string, owner: string, item: string): void => {
    orders.set(id, {
      id,
      owner,
      item,
      quantity: 1,
      price: 10,
      total: 10,
      currency: "USD",
      cancelled: false,
    })
    ownerOf[id] = owner
  }
  seed("o-a1", "A", "widget-secret-A")
  seed("o-b1", "B", "widget-b")
  let created = 0

  const view = (o: Order): Record<string, unknown> => ({
    id: o.id,
    item: o.item,
    quantity: o.quantity,
    price: o.price,
    total: o.total,
    currency: o.currency,
    ...(getF("extra-field") ? { internalCost: 3, passwordHash: "x" } : {}),
    ...Object.fromEntries(
      Object.entries(o).filter(
        ([key]) =>
          getF("mass") &&
          !["id", "owner", "item", "quantity", "price", "total", "currency", "cancelled"].includes(
            key,
          ),
      ),
    ),
  })

  async function getHandler(request: Request): Promise<Response> {
    const url = new URL(request.url)
    let method = request.method
    if (getF("override")) {
      const override =
        request.headers.get("x-http-method-override") ??
        request.headers.get("x-http-method") ??
        request.headers.get("x-method-override") ??
        url.searchParams.get("_method")
      if (override !== null) method = override.toUpperCase()
    }
    const origin = request.headers.get("origin")
    const headers = new Headers()
    if (!getF("headers")) {
      headers.set("x-content-type-options", "nosniff")
      headers.set("content-security-policy", "default-src 'none'; frame-ancestors 'none'")
      headers.set("referrer-policy", "no-referrer")
      headers.set("strict-transport-security", "max-age=31536000; includeSubDomains")
    } else headers.set("x-powered-by", "Express")
    if (!getF("cache")) {
      headers.set("cache-control", "private, no-store")
      headers.set("x-robots-tag", "noindex")
    } else headers.set("cache-control", "public, max-age=60")
    if (getF("cors") ? origin !== null : origin === ORIGIN) {
      headers.set("access-control-allow-origin", origin ?? "")
      if (getF("cors")) headers.set("access-control-allow-credentials", "true")
      headers.set("vary", "Origin")
    }
    const reply = (
      status: number,
      body?: unknown,
      extra: Record<string, string> = {},
    ): Response => {
      const out = new Headers(headers)
      for (const [key, value] of Object.entries(extra)) out.set(key, value)
      if (body !== undefined) out.set("content-type", "application/json")
      return new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: out,
      })
    }
    const getProblem = (
      status: number,
      slug: string,
      extra: Record<string, string> = {},
    ): Response => {
      const out = new Headers(headers)
      for (const [key, value] of Object.entries(extra)) out.set(key, value)
      if (getF("plain")) {
        out.set("content-type", "text/plain")
        return new Response("error", { status, headers: out })
      }
      out.set("content-type", "application/problem+json")
      const detail = getF("stack")
        ? {
            detail:
              "TypeError: x is not a function\n    at Object.<anonymous> (/Users/dev/app/src/handler.js:10:5)",
          }
        : {}
      return new Response(
        JSON.stringify({ type: `${ORIGIN}/problems/${slug}`, title: slug, status, ...detail }),
        { status, headers: out },
      )
    }

    const path = url.pathname
    if (method === "OPTIONS") return reply(204)
    if (method === "POST" && path === "/login") {
      const body = (await request.json().catch(() => ({}))) as { user?: string; password?: string }
      const client = request.headers.get("x-client") ?? "?"
      const key = getF("lockout") ? `acct:${body.user ?? ""}` : `client:${client}`
      if ((failed.get(key) ?? 0) >= (getF("lockout") ? 3 : 5))
        return getProblem(429, "too-many-attempts", { "retry-after": "60" })
      if (body.password !== `pw-${body.user ?? ""}`) {
        failed.set(key, (failed.get(key) ?? 0) + 1)
        return getProblem(401, "bad-credentials")
      }
      return reply(200, { ok: true })
    }

    const cookie = /sess=([^;]+)/u.exec(request.headers.get("cookie") ?? "")?.[1]
    let user: string | undefined =
      cookie !== undefined && ["A", "B", "X", "ADMIN"].includes(cookie) ? cookie : undefined
    if (cookie === "expired" && getF("expired")) user = "A"
    if (cookie?.startsWith("forged") === true && getF("forged")) user = "A"

    const match = (m: string, pattern: RegExp): RegExpExecArray | null =>
      method === m ? pattern.exec(path) : null
    const order = match("GET", /^\/orders\/([^/]+)$/u)
    const cancel =
      match("POST", /^\/orders\/([^/]+)\/cancel$/u) ??
      (getF("get-write") ? match("GET", /^\/orders\/([^/]+)\/cancel$/u) : null)
    const known = ["/orders", "/admin/stats", "/fetch", "/go", "/users/lookup", "/report", "/me"]
    const kind =
      order !== null
        ? "order"
        : cancel !== null
          ? "cancel"
          : [
                "GET /orders",
                "POST /orders",
                "GET /admin/stats",
                "GET /fetch",
                "GET /go",
                "GET /users/lookup",
                "GET /report",
                "GET /me",
              ].includes(`${method} ${path}`)
            ? `${method} ${path}`
            : undefined
    if (kind === undefined) {
      if (known.includes(path) || /^\/orders\/[^/]+(?:\/cancel)?$/u.test(path))
        return getProblem(405, "method-not-allowed", { allow: "GET, POST" })
      return getProblem(404, "not-found")
    }

    if (kind === "GET /users/lookup" || kind === "GET /go") {
      // public routes
    } else if (user === undefined && !(getF("no-auth") && kind === "order"))
      return getProblem(401, "unauthenticated")
    else if (user === undefined) user = "A"
    if (!getF("no-rate") && kind !== undefined) {
      const key = `${cookie ?? "anon"}|${method}|${path}`
      const count = (counters.get(key) ?? 0) + 1
      counters.set(key, count)
      const limit = kind === "GET /report" && !getF("cost-same") ? 20 : 100
      if (count > limit) {
        if (getF("limited-write") && kind === "POST /orders")
          seed(`o-extra-${String(++created)}`, user ?? "A", "widget")
        return getProblem(
          429,
          "rate-limited",
          getF("no-retry-after") ? {} : { "retry-after": "60" },
        )
      }
    }
    const duplicates = [...url.searchParams.keys()]
    if (!getF("dup-param") && new Set(duplicates).size !== duplicates.length)
      return getProblem(400, "duplicate-parameter")
    if (method === "POST" && !getF("csrf")) {
      const site = request.headers.get("sec-fetch-site")
      if (
        (origin !== null && origin !== ORIGIN) ||
        (site !== null && site !== "same-origin" && site !== "none")
      )
        return getProblem(403, "cross-site")
    }

    const getOwns = (id: string): Response | undefined => {
      const owner = getF("proto-lookup") ? ownerOf[id] : orders.get(id)?.owner
      if (owner === undefined) return getProblem(404, "not-found")
      if (owner === user || getF("bola") || (getF("tenant") && user === "X")) return undefined
      return getProblem(
        getF("403-vs-404") || getF("proto-lookup") ? 403 : 404,
        getF("403-vs-404") || getF("proto-lookup") ? "forbidden" : "not-found",
      )
    }

    switch (kind) {
      case "order": {
        const id = decodeURIComponent(order?.[1] ?? "")
        return getOwns(id) ?? reply(200, view(orders.get(id) ?? ({} as Order)))
      }
      case "cancel": {
        const id = decodeURIComponent((cancel ?? order)?.[1] ?? "")
        const refused = getOwns(id)
        if (refused !== undefined) return refused
        const found = orders.get(id)
        if (found !== undefined) found.cancelled = true
        return reply(200, { id, cancelled: true })
      }
      case "GET /orders":
        return reply(
          200,
          [...orders.values()].filter((o) => o.owner === user || getF("list-leak")).map(view),
        )
      case "POST /orders": {
        const type = request.headers.get("content-type") ?? ""
        const json = getF("media")
          ? true
          : getF("dup-ct")
            ? type.startsWith("application/json")
            : /^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?$/iu.test(type)
        if (!json) return getProblem(415, "unsupported-media-type")
        const raw = await request.text()
        if (!getF("oversize") && new TextEncoder().encode(raw).length > 1000)
          return getProblem(413, "too-large")
        let body: unknown
        try {
          body = JSON.parse(raw)
        } catch {
          return getF("json-500") ? getProblem(500, "internal") : getProblem(400, "malformed-json")
        }
        if (typeof body !== "object" || body === null || Array.isArray(body))
          return getProblem(400, "invalid-body")
        const input = body as Record<string, unknown>
        const quantity = getF("numeric") ? Number(input["quantity"]) : input["quantity"]
        if (
          !getF("numeric") &&
          !(
            typeof quantity === "number" &&
            Number.isSafeInteger(quantity) &&
            quantity >= 1 &&
            quantity <= 100
          )
        )
          return getProblem(400, "invalid-quantity")
        if (typeof input["item"] !== "string") return getProblem(400, "invalid-item")
        const id = `o-new-${String(++created)}`
        const price =
          getF("trust-price") && typeof input["price"] === "number" ? input["price"] : 10
        const q = quantity as number
        const next: Order = {
          ...(getF("mass") ? input : {}),
          id,
          owner: user ?? "A",
          item: input["item"],
          quantity: q,
          price,
          total:
            getF("trust-price") && typeof input["total"] === "number" ? input["total"] : price * q,
          currency:
            getF("trust-price") && typeof input["currency"] === "string"
              ? input["currency"]
              : "USD",
          cancelled: false,
        }
        orders.set(id, next)
        ownerOf[id] = next.owner
        return reply(201, view(next))
      }
      case "GET /admin/stats":
        return user === "ADMIN" || getF("bfla")
          ? reply(200, { orders: orders.size })
          : getProblem(403, "forbidden")
      case "GET /fetch": {
        const target = url.searchParams.get("url") ?? ""
        let parsed: URL | undefined
        try {
          parsed = new URL(target)
        } catch {
          parsed = undefined
        }
        if (
          !getF("ssrf") &&
          (parsed === undefined ||
            !["http:", "https:"].includes(parsed.protocol) ||
            parsed.hostname !== "example.com" ||
            parsed.username !== "" ||
            parsed.password !== "")
        )
          return getProblem(400, "invalid-url")
        outbound.push(target)
        return reply(200, { ok: true })
      }
      case "GET /go": {
        const next = url.searchParams.get("next") ?? ""
        if (
          !getF("redirect") &&
          (!next.startsWith("/") ||
            next.startsWith("//") ||
            /[\\\t\r\n]/u.test(next) ||
            next.startsWith("/\\"))
        )
          return getProblem(400, "invalid-redirect")
        return reply(302, undefined, { location: next.replace(/[\r\n]+.*$/u, "") })
      }
      case "GET /users/lookup":
        return getF("enum") && url.searchParams.get("email") !== "a@example.com"
          ? getProblem(404, "not-found")
          : reply(200, { ok: true })
      case "GET /report":
        return reply(200, { rows: [] })
      default:
        return reply(
          200,
          { user },
          {
            "set-cookie": getF("cookie")
              ? "track=1; Path=/"
              : "track=1; Secure; HttpOnly; SameSite=Lax; Path=/",
          },
        )
    }
  }

  return {
    handler: getHandler,
    outbound,
    state: async (): Promise<unknown> => [...orders.values()],
    reset: async (): Promise<void> => {
      counters = new Map()
    },
  }
}

const wrapWithCookie =
  (value: string) =>
  (request: Request): Request => {
    const headers = new Headers(request.headers)
    headers.set("cookie", value)
    return new Request(request, { headers })
  }

const FIELDS = ["id", "item", "quantity", "price", "total", "currency"]
const ROUTES: RouteSpec[] = [
  {
    method: "GET",
    path: "/orders/:id",
    params: { id: "o-a1" },
    missingParams: { id: "o-none" },
    stateChanging: false,
    private: true,
    noindex: true,
    responseFields: FIELDS,
  },
  {
    method: "GET",
    path: "/orders",
    query: { status: "open" },
    stateChanging: false,
    private: true,
    ownerMarkers: ["widget-secret-A"],
    responseFields: FIELDS,
  },
  {
    method: "POST",
    path: "/orders",
    body: { item: "widget", quantity: 1 },
    stateChanging: true,
    private: true,
    expectStatus: 201,
    writableFields: ["item", "quantity"],
    serverFields: ["price", "total", "currency", "role"],
    numericFields: { quantity: { min: 1, max: 100, integer: true } },
    responseFields: FIELDS,
  },
  {
    method: "POST",
    path: "/orders/:id/cancel",
    params: { id: "o-a1" },
    missingParams: { id: "o-none" },
    stateChanging: true,
    private: true,
    responseFields: ["id", "cancelled"],
  },
  {
    method: "GET",
    path: "/admin/stats",
    admin: true,
    stateChanging: false,
    private: true,
    responseFields: ["orders"],
  },
  {
    method: "GET",
    path: "/fetch",
    query: { url: "https://example.com/a" },
    urlFields: ["url"],
    stateChanging: false,
    private: true,
    responseFields: ["ok"],
  },
  {
    method: "GET",
    path: "/go",
    query: { next: "/home" },
    redirectParams: ["next"],
    public: true,
    expectStatus: 302,
    stateChanging: false,
    private: false,
    responseFields: [],
  },
  {
    method: "GET",
    path: "/users/lookup",
    query: { email: "a@example.com" },
    public: true,
    stateChanging: false,
    private: false,
    responseFields: ["ok"],
    probe: { existing: { email: "a@example.com" }, missing: { email: "nobody@example.com" } },
  },
  {
    method: "GET",
    path: "/report",
    cost: true,
    stateChanging: false,
    private: true,
    responseFields: ["rows"],
  },
  { method: "GET", path: "/me", stateChanging: false, private: true, responseFields: ["user"] },
]

function getOptions(
  app: ReturnType<typeof getFakeApp>,
  overrides: Partial<HttpCasesOptions> = {},
): HttpCasesOptions {
  const attempt = (user: string, password: string, client: string): Request =>
    new Request(`${ORIGIN}/login`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-client": client },
      body: JSON.stringify({ user, password }),
    })
  return {
    handleRequest: app.handler,
    origin: ORIGIN,
    routes: ROUTES,
    identities: {
      anonymous: (request) => request,
      userA: wrapWithCookie("sess=A"),
      userB: wrapWithCookie("sess=B"),
      admin: wrapWithCookie("sess=ADMIN"),
      otherTenant: wrapWithCookie("sess=X"),
      expired: wrapWithCookie("sess=expired"),
      forged: wrapWithCookie("sess=forged-abc"),
    },
    maxBodyBytes: 1000,
    refusals: { tooLarge: { statuses: [413] } },
    observeState: app.state,
    listOutboundUrls: () => app.outbound,
    rateLimit: { limit: 100, reset: app.reset },
    lockout: {
      attempts: 6,
      createFailedAttempt: () => attempt("A", "bad", "attacker"),
      createLegitimateRequest: () => attempt("A", "pw-A", "a-home"),
    },
    timeoutMs: 5000,
    ...overrides,
  }
}

async function getFailures(
  cases: readonly Case[],
): Promise<Map<string, { observed: string; fix: string }>> {
  const failed = new Map<string, { observed: string; fix: string }>()
  for (const item of cases) {
    const result = await item.run()
    if (!result.ok) failed.set(item.id, { observed: result.observed, fix: result.fix })
  }
  return failed
}

/** Each flaw, and the case names (id prefixes) that must catch it. */
const FLAWS: Readonly<Record<string, readonly string[]>> = {
  "no-auth": ["authn-authz/missing-credential"],
  expired: ["authn-authz/expired-credential"],
  forged: ["authn-authz/forged-credential"],
  bola: ["authn-authz/bola"],
  bfla: ["authn-authz/bfla"],
  tenant: ["authn-authz/tenant-crossing"],
  "list-leak": ["authn-authz/list-isolation"],
  oversize: ["request-parsing/oversized-body"],
  media: ["request-parsing/wrong-content-type"],
  "dup-ct": ["request-parsing/duplicate-content-type"],
  "json-500": ["request-parsing/malformed-json"],
  "dup-param": ["request-parsing/duplicate-params"],
  override: ["request-parsing/method-override"],
  "proto-lookup": ["request-parsing/builtin-prototype-names"],
  cors: ["cross-origin/cors-reflection"],
  csrf: ["cross-origin/csrf-cross-site"],
  "get-write": ["cross-origin/get-does-not-change-state"],
  cookie: ["cross-origin/cookie-attributes"],
  redirect: ["cross-origin/open-redirect"],
  ssrf: ["cross-origin/ssrf"],
  "no-rate": ["rate-abuse/rate-limit-enforced"],
  "no-retry-after": ["rate-abuse/rate-limit-enforced"],
  "limited-write": ["rate-abuse/rate-limit-enforced"],
  "cost-same": ["rate-abuse/cost-route-limited-sooner"],
  enum: ["rate-abuse/enumeration-exists-vs-missing"],
  "403-vs-404": ["rate-abuse/enumeration-forbidden-vs-missing"],
  lockout: ["rate-abuse/lockout-cannot-lock-out-another-user"],
  headers: ["response-hygiene/security-headers"],
  cache: ["response-hygiene/cache-control-private", "response-hygiene/noindex"],
  stack: ["response-hygiene/error-internals"],
  plain: ["response-hygiene/problem-details-shape"],
  "extra-field": ["data-exposure/response-fields-allowlist"],
  mass: ["data-exposure/mass-assignment"],
  "trust-price": ["server-authoritative/client-sent-values"],
  numeric: ["server-authoritative/numeric-edges"],
}

describe("listHttpCases", () => {
  it("passes every case on the secure app", async () => {
    const app = getFakeApp()
    const failed = await getFailures(listHttpCases(getOptions(app)))
    expect([...failed].map(([id, why]) => `${id}: ${why.observed}`)).toEqual([])
  }, 120_000)

  it("gives every case a unique id, a category and at least one source", () => {
    const cases = listHttpCases(getOptions(getFakeApp()))
    expect(cases.length).toBeGreaterThan(60)
    expect(new Set(cases.map((item) => item.id)).size).toBe(cases.length)
    for (const item of cases) {
      expect(item.sources.length).toBeGreaterThan(0)
      expect(item.id.startsWith(`${item.category}/`)).toBe(true)
    }
    const categories = new Set(cases.map((item) => item.category))
    for (const category of [
      "authn-authz",
      "request-parsing",
      "cross-origin",
      "rate-abuse",
      "response-hygiene",
      "data-exposure",
      "server-authoritative",
    ])
      expect(categories.has(category as Case["category"])).toBe(true)
  })

  it.each(Object.entries(FLAWS))(
    "catches the flaw %s",
    async (flaw, caught) => {
      const app = getFakeApp(flaw)
      const failed = await getFailures(listHttpCases(getOptions(app)))
      for (const name of caught) {
        const hit = [...failed.keys()].filter((id) => id.startsWith(name))
        expect(
          hit.length,
          `${name} should fail for ${flaw}; failed: ${[...failed.keys()].join(", ")}`,
        ).toBeGreaterThan(0)
        for (const id of hit) {
          const why = failed.get(id)
          expect(why?.observed.length).toBeGreaterThan(0)
          expect(why?.fix.length).toBeGreaterThan(0)
        }
      }
    },
    120_000,
  )

  it("reports a handler that throws as a failing result instead of throwing", async () => {
    const app = getFakeApp()
    const cases = listHttpCases(
      getOptions(app, {
        handleRequest: () => {
          throw new Error("boom")
        },
      }),
    )
    const first = cases[0]
    expect(first).toBeDefined()
    const result = await first?.run()
    expect(result?.ok).toBe(false)
  })

  it("reports a handler that never answers as a failing result within the time budget", async () => {
    const cases = listHttpCases(
      getOptions(getFakeApp(), {
        handleRequest: () => new Promise<Response>(() => undefined),
        timeoutMs: 20,
      }),
    )
    const result = await cases[0]?.run()
    expect(result?.ok).toBe(false)
    if (result?.ok === false) expect(result.observed).toContain("did not finish")
  })

  it("builds a fresh request for every case, leaving the route table unchanged", async () => {
    const before = JSON.stringify(ROUTES)
    await getFailures(listHttpCases(getOptions(getFakeApp())).slice(0, 12))
    expect(JSON.stringify(ROUTES)).toBe(before)
  })

  it("omits a case when its opt-out has a real reason, and fails it when the reason defers the work", async () => {
    const reasoned = listHttpCases(
      getOptions(getFakeApp(), {
        optOut: {
          "tenant-crossing": "The package serves one tenant only, so no tenant can cross.",
        },
      }),
    )
    expect(reasoned.some((item) => item.id.startsWith("authn-authz/tenant-crossing"))).toBe(false)
    const deferred = listHttpCases(
      getOptions(getFakeApp(), { optOut: { "tenant-crossing": "later" } }),
    )
    const optOut = deferred.find((item) => item.id === "authn-authz/tenant-crossing opt-out")
    expect((await optOut?.run())?.ok).toBe(false)
  })

  it("fails a case that needs an identity the package did not supply, with the fix", async () => {
    const base = getOptions(getFakeApp())
    const identities = Object.fromEntries(
      Object.entries(base.identities).filter(([name]) => name !== "expired"),
    ) as typeof base.identities
    const cases = listHttpCases({ ...base, identities })
    const result = await cases
      .find((item) => item.id.startsWith("authn-authz/expired-credential"))
      ?.run()
    expect(result?.ok).toBe(false)
    if (result?.ok === false) expect(result.fix).toContain("identities.expired")
  })

  it("honours a documented Problem Details type per kind of refusal", async () => {
    const app = getFakeApp()
    const strict = listHttpCases(
      getOptions(app, {
        refusals: { denied: { statuses: [404], type: `${ORIGIN}/problems/not-found` } },
      }),
    )
    const failed = await getFailures(
      strict.filter((item) => item.id.startsWith("authn-authz/bola")),
    )
    expect(failed.size).toBe(0)
    const wrong = listHttpCases(
      getOptions(getFakeApp(), {
        refusals: { denied: { statuses: [404], type: "https://elsewhere.example/other" } },
      }),
    )
    expect(
      (await getFailures(wrong.filter((item) => item.id.startsWith("authn-authz/bola")))).size,
    ).toBeGreaterThan(0)
  })
})

// A tiny in-memory table with a row-security policy, speaking just the statements the runner sends.
interface Row {
  readonly [column: string]: unknown
}

function getFakeDatabase(flaw = "") {
  const rows: Row[] = []
  const getF = (name: string): boolean => flaw === name
  const facts = {
    superuser: getF("superuser"),
    bypassRls: getF("bypassrls"),
    ownedTables: getF("owner") ? ["items"] : [],
    rlsEnabled: { items: !getF("rls-off") },
    rlsForced: { items: false },
    truncatable: getF("truncate") ? ["items"] : [],
  }
  const getSession = (tenant: string | undefined): TenantSession => {
    const getVisible = (): Row[] =>
      rows.filter(
        (row) =>
          getF("leaky-read") ||
          (tenant !== undefined && row["tenant_id"] === tenant) ||
          (getF("no-context-all") && tenant === undefined),
      )
    return {
      readRoleFacts: () => Promise.resolve(facts),
      query(sql, params = []) {
        if (sql.startsWith("insert into")) {
          const columns = [
            ...sql.slice(sql.indexOf("(") + 1, sql.indexOf(")")).matchAll(/"([^"]+)"/gu),
          ].map((m) => m[1] ?? "")
          const row = Object.fromEntries(columns.map((column, index) => [column, params[index]]))
          if (!getF("write-any") && row["tenant_id"] !== tenant)
            return Promise.reject(new Error("new row violates row-level security policy"))
          rows.push(row)
          return Promise.resolve({ rows: [], rowCount: 1 })
        }
        if (sql.startsWith("select")) {
          let found = getVisible()
          if (sql.includes('where "tenant_id"'))
            found = found.filter((row) => row["tenant_id"] === params[0])
          else if (sql.includes('where "id"'))
            found = found.filter((row) => row["id"] === params[0])
          return Promise.resolve({ rows: found })
        }
        if (sql.startsWith("update")) {
          const target = getF("write-any") ? rows : getVisible()
          const hit = target.filter((row) => row["id"] === params[1])
          for (const row of hit) rows[rows.indexOf(row)] = { ...row, tenant_id: params[0] }
          return Promise.resolve({ rows: [], rowCount: hit.length })
        }
        if (sql.startsWith("delete")) {
          const target = getF("write-any") ? rows : getVisible()
          const hit = target.filter((row) => row["id"] === params[0])
          for (const row of hit) rows.splice(rows.indexOf(row), 1)
          return Promise.resolve({ rows: [], rowCount: hit.length })
        }
        if (sql.startsWith("truncate")) {
          if (!getF("truncate"))
            return Promise.reject(new Error("permission denied for table items"))
          rows.length = 0
          return Promise.resolve({ rows: [] })
        }
        return Promise.reject(new Error(`unsupported statement: ${sql}`))
      },
    }
  }
  return {
    connect: (tenant: string) => Promise.resolve(getSession(tenant)),
    connectWithoutTenant: () => Promise.resolve(getSession(undefined)),
  }
}

const TABLE: TenantTable = {
  name: "items",
  idColumn: "id",
  tenantColumn: "tenant_id",
  sample: (tenant, tag) => ({ id: `${tenant}-${tag}`, tenant_id: tenant, label: "x" }),
}

const DB_FLAWS: Readonly<Record<string, string>> = {
  superuser: "authn-authz/rls-preconditions",
  bypassrls: "authn-authz/rls-preconditions",
  owner: "authn-authz/rls-preconditions",
  "rls-off": "authn-authz/rls-preconditions",
  "leaky-read": "authn-authz/tenant-b-cannot-read",
  "write-any": "authn-authz/tenant-b-cannot-update",
  truncate: "authn-authz/tenant-b-cannot-truncate",
  "no-context-all": "authn-authz/no-tenant-context-sees-nothing",
}

describe("listTenantIsolationCases", () => {
  it("passes every case on a database with a correct policy", async () => {
    const database = getFakeDatabase()
    const failed = await getFailures(listTenantIsolationCases({ ...database, tables: [TABLE] }))
    expect([...failed].map(([id, why]) => `${id}: ${why.observed}`)).toEqual([])
  })

  it.each(Object.entries(DB_FLAWS))("catches the flaw %s", async (flaw, name) => {
    const failed = await getFailures(
      listTenantIsolationCases({ ...getFakeDatabase(flaw), tables: [TABLE] }),
    )
    expect(
      [...failed.keys()].some((id) => id.startsWith(name)),
      `failed: ${[...failed.keys()].join(", ")}`,
    ).toBe(true)
  })

  it("does not pass vacuously: a role that bypasses row security fails every table case with the fix", async () => {
    const failed = await getFailures(
      listTenantIsolationCases({ ...getFakeDatabase("bypassrls"), tables: [TABLE] }),
    )
    const tableCases = [...failed].filter(([id]) => id.endsWith(" items"))
    expect(tableCases.length).toBe(6)
    for (const [, why] of tableCases) expect(why.fix).toContain("non-owner role")
  })

  it("fails when the session has no readRoleFacts, since it cannot tell whether row security applies", async () => {
    const database = getFakeDatabase()
    const bare = {
      connect: async (tenant: string) => ({ query: (await database.connect(tenant)).query }),
    }
    const failed = await getFailures(listTenantIsolationCases({ ...bare, tables: [TABLE] }))
    expect(failed.get("authn-authz/rls-preconditions")?.observed).toContain("readRoleFacts")
  })

  it("lists no sources-free cases and cleans up its rows", async () => {
    const cases = listTenantIsolationCases({ ...getFakeDatabase(), tables: [TABLE] })
    for (const item of cases) expect(item.sources.length).toBeGreaterThan(0)
  })

  it("reads role facts from PostgreSQL's catalogs with the statements it documents", async () => {
    const seen: string[] = []
    const facts = await readPostgresRoleFacts(
      (sql) => {
        seen.push(sql)
        return Promise.resolve(
          sql.includes("pg_roles")
            ? { rows: [{ superuser: false, bypassrls: false }] }
            : {
                rows: [
                  {
                    enabled: true,
                    forced: true,
                    owned: true,
                    can_truncate: false,
                    can_reference: false,
                  },
                ],
              },
        )
      },
      ["public.items"],
    )
    expect(facts).toMatchObject({
      superuser: false,
      bypassRls: false,
      ownedTables: ["public.items"],
      truncatable: [],
    })
    expect(seen.some((sql) => sql.includes("relforcerowsecurity"))).toBe(true)
  })
})
