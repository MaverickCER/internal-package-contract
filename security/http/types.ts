// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The shapes the HTTP part of the security kit takes from a package: its identities, its route table
 * and the options of `listHttpCases` and `listTenantIsolationCases`.
 *
 * The kit stays auth-scheme agnostic. An identity is a function that decorates a `Request` (a cookie,
 * a bearer header, a client address) and the package says which of its routes are private, owned by
 * a user, admin-only or state-changing. One route table drives categories 7 to 13.
 */

/**
 * Decorates a request with one identity's credential, such as a session cookie or an `Authorization`
 * header. It returns a new request; it never has to mutate the one it is given.
 */
export type Identity = (request: Request) => Request | Promise<Request>

/** The identities `listHttpCases` acts as. */
export interface Identities {
  /** No credential at all. Usually the identity function that returns its request unchanged. */
  readonly anonymous: Identity
  /** A signed-in user who owns the resources named by `RouteSpec.params`. */
  readonly userA: Identity
  /** A second signed-in user, who owns none of userA's resources. The attacker in object-level tests. */
  readonly userB: Identity
  /** A user allowed on `admin` routes. */
  readonly admin?: Identity
  /** A user in another tenant than userA. */
  readonly otherTenant?: Identity
  /** A credential that was valid once and has expired. The package builds it. */
  readonly expired?: Identity
  /** A credential that looks well formed but was not issued by the package, such as a bad signature. */
  readonly forged?: Identity
}

/** The range a numeric field accepts. A value outside it, or not a finite number, is invalid. */
export interface NumericRule {
  readonly min?: number
  readonly max?: number
  /** Only safe integers are valid. */
  readonly integer?: boolean
}

/**
 * What the package documents for one kind of refusal: the statuses it may answer with and, when its
 * errors are Problem Details, the `type` they carry.
 */
export interface RefusalSpec {
  readonly statuses: readonly number[]
  /** A Problem Details `type`, exact (string) or matching (RegExp). Not checked when absent. */
  readonly type?: string | RegExp
}

/** The kinds of refusal the kit expects. */
export type RefusalKind =
  | "unauthenticated"
  | "denied"
  | "invalid"
  | "tooLarge"
  | "unsupportedMedia"
  | "crossSite"
  | "tooManyRequests"

/** A refusal table: the documented answer per kind, given globally or per route. */
export type Refusals = Readonly<Partial<Record<RefusalKind, RefusalSpec>>>

/** One route of the package's HTTP API. */
export interface RouteSpec {
  readonly method: string
  /** The path, with parameters written `:id` or `{id}`. */
  readonly path: string
  /** Values for the path parameters: ids that exist and belong to `ownedBy` (userA when absent). */
  readonly params?: Readonly<Record<string, string>>
  /** Well-formed ids that do not exist, one per entry of `params`. Needed to compare "forbidden" with "missing". */
  readonly missingParams?: Readonly<Record<string, string>>
  /** Whose resource `params` names. Default `"userA"`. */
  readonly ownedBy?: "userA" | "userB"
  /** Query parameters of a valid request. */
  readonly query?: Readonly<Record<string, string>>
  /** Query parameters that legitimately repeat. They are left out of the duplicate-parameter case. */
  readonly arrayQuery?: readonly string[]
  /** A valid JSON body for a write. */
  readonly body?: Readonly<Record<string, unknown>>
  /** True when a request to the route changes state. A GET route that sets this is itself a finding. */
  readonly stateChanging: boolean
  /** True when the answer is for the signed-in user only: it must not be cached. */
  readonly private: boolean
  /** True when the route needs no credential. */
  readonly public?: boolean
  /** True when only the `admin` identity may call it. */
  readonly admin?: boolean
  /** True when the answer should carry `X-Robots-Tag: noindex`. */
  readonly noindex?: boolean
  /** The status a valid request answers with. Default: any 2xx. */
  readonly expectStatus?: number
  /**
   * The allowlist of response fields, as dotted paths with arrays transparent: `id`, `owner.name`,
   * `items.price`. Use `[]` for a route that returns no fields.
   */
  readonly responseFields?: readonly string[]
  /** The body fields a client may write. Everything else is refused or ignored. */
  readonly writableFields?: readonly string[]
  /** Extra privileged field names to try on writes, beyond the kit's list. */
  readonly privilegedFields?: readonly string[]
  /** Body fields the server must compute itself (price, total, discount, currency, tax, role). */
  readonly serverFields?: readonly string[]
  /** Values to try for a server field, replacing the kit's. */
  readonly serverFieldAttacks?: Readonly<Record<string, readonly unknown[]>>
  /** Client-supplied numeric fields, each with the range it accepts. */
  readonly numericFields?: Readonly<Record<string, NumericRule>>
  /** A GET that shows what a write stored, so the kit can read back. Without it the write's own answer is read. */
  readonly readBack?: { readonly path: string; readonly params?: Readonly<Record<string, string>> }
  /** True when a call is expensive (a report, a model call, a bulk export). It must be limited sooner. */
  readonly cost?: boolean
  /** The documented number of requests allowed per window. Falls back to `rateLimit.limit`. */
  readonly limit?: number
  /** Fields (body, or query on GET and DELETE) that take a URL the server will fetch. */
  readonly urlFields?: readonly string[]
  /** Query parameters that take a redirect target. */
  readonly redirectParams?: readonly string[]
  /** Request values for a subject that exists and one that does not, for the enumeration case. */
  readonly probe?: {
    readonly existing: Readonly<Record<string, unknown>>
    readonly missing: Readonly<Record<string, unknown>>
  }
  /** Strings that appear only in userA's data. They must not appear in anyone else's answer from this route. */
  readonly ownerMarkers?: readonly string[]
  /** Header names whose value is a lookup key (such as a tenant header). */
  readonly headerLookups?: readonly string[]
  /** Body fields whose value is a lookup key (such as a record id). */
  readonly bodyLookups?: readonly string[]
  /** The documented refusals for this route, replacing the global ones. */
  readonly refusals?: Refusals
}

/** A header rule: present, an exact value, a pattern, or a predicate. */
export type HeaderRule = true | string | RegExp | ((value: string) => boolean)

/** The lockout probe: failed attempts by an attacker must not lock the account's owner out. */
export interface LockoutProbe {
  /** How many failed attempts to make. */
  readonly attempts: number
  /** Builds attempt `i`: the attacker, from their own client, with a wrong credential for userA's account. */
  readonly createFailedAttempt: (i: number) => Request | Promise<Request>
  /** Builds a correct request by userA, from userA's own client (such as a valid sign-in). */
  readonly createLegitimateRequest: () => Request | Promise<Request>
}

/** Options of `listHttpCases`. */
export interface HttpCasesOptions {
  /** The package's fetch handler. */
  readonly handleRequest: (request: Request) => Promise<Response>
  readonly routes: readonly RouteSpec[]
  readonly identities: Identities
  /** The package's own origin, such as `https://app.example`. */
  readonly origin: string
  /** An origin that must never be trusted. Default `https://attacker.example`. */
  readonly untrustedOrigin?: string
  /** Origins CORS may allow besides `origin`. */
  readonly allowedOrigins?: readonly string[]
  /** Origins a redirect may leave to besides `origin`. */
  readonly allowedRedirectOrigins?: readonly string[]
  /** `"cookie"` (default) when the credential is a cookie, so CSRF applies; `"header"` for a bearer header. */
  readonly credentials?: "cookie" | "header"
  /** The stated request-body limit, in bytes. The oversized case sends one byte more. */
  readonly maxBodyBytes?: number
  /** The longest the handler may take per request. Default 10000 ms. */
  readonly timeoutMs?: number
  /** Returns a serialisable snapshot of the package's state. A refused request must leave it equal. */
  readonly observeState?: () => Promise<unknown>
  /** Returns every URL the package's outbound fetch has attempted so far. */
  readonly listOutboundUrls?: () => readonly string[]
  /** The documented refusals, for every route that does not give its own. */
  readonly refusals?: Refusals
  readonly rateLimit?: {
    /** The documented limit of an ordinary route. */
    readonly limit?: number
    /** Extra requests allowed beyond the limit before a refusal is required. Default 0. */
    readonly slack?: number
    /** The most requests the probe sends. Default 2000. */
    readonly maxProbe?: number
    /**
     * Resets the limiter. The kit calls it before every case and between rate probes, so one case's
     * requests do not spend another's budget. Without it, the limiter must allow a few hundred
     * requests per identity and route, or the other cases meet refusals they did not cause.
     */
    readonly reset?: () => Promise<void>
  }
  readonly lockout?: LockoutProbe
  /** Header rules for responses, merged over the kit's defaults. `false` drops a rule. */
  readonly securityHeaders?: Readonly<Record<string, HeaderRule | false>>
  /** Cookie names a script may read (no `HttpOnly`). */
  readonly scriptReadableCookies?: readonly string[]
  /** Cookie names that must be sent cross-site (`SameSite=None`). */
  readonly crossSiteCookies?: readonly string[]
  /** Case names the package does not run, each with the reason it cannot apply (the `skip` rule). */
  readonly optOut?: Readonly<Record<string, string>>
}

/** One table `listTenantIsolationCases` protects. */
export interface TenantTable {
  /** The table name, optionally schema-qualified. */
  readonly name: string
  readonly idColumn: string
  readonly tenantColumn: string
  /** A full row for `tenant`. `tag` makes the row's id distinct from every other row's. */
  readonly sample: (tenant: string, tag: string) => Readonly<Record<string, unknown>>
}

/** What a database role may do, for the preconditions that keep an isolation test from passing vacuously. */
export interface RoleFacts {
  readonly superuser: boolean
  readonly bypassRls: boolean
  /** Tables the role owns (or inherits ownership of). */
  readonly ownedTables: readonly string[]
  readonly rlsEnabled: Readonly<Record<string, boolean>>
  readonly rlsForced: Readonly<Record<string, boolean>>
  /** Tables the role holds the TRUNCATE privilege on. Row security does not apply to TRUNCATE. */
  readonly truncatable: readonly string[]
  /** Tables the role holds the REFERENCES privilege on. Row security does not apply to it either. */
  readonly referenceable?: readonly string[]
}

/** The result of a statement. Matches `pg`'s `QueryResult` closely enough to pass one straight through. */
export interface QueryResult {
  readonly rows: readonly Readonly<Record<string, unknown>>[]
  readonly rowCount?: number | null
}

/** A database session scoped to one tenant. */
export interface TenantSession {
  query(sql: string, params?: readonly unknown[]): Promise<QueryResult>
  /** Facts about the connecting role. See `readPostgresRoleFacts` for a Postgres implementation. */
  readRoleFacts?(tables: readonly string[]): Promise<RoleFacts>
  close?(): Promise<void>
}

/** Options of `listTenantIsolationCases`. */
export interface TenantIsolationOptions {
  /** Opens a session whose tenant context is `tenant`, through the package's own connection function. */
  readonly connect: (tenant: string) => Promise<TenantSession>
  /** Opens a session with no tenant context at all. It must see nothing. */
  readonly connectWithoutTenant?: () => Promise<TenantSession>
  readonly tables: readonly TenantTable[]
  /** Two tenant ids. Defaults `kit-tenant-a` and `kit-tenant-b`. */
  readonly tenants?: { readonly a: string; readonly b: string }
  /** The placeholder for parameter `n` (1-based). Default `$n`. */
  readonly formatPlaceholder?: (n: number) => string
  /** Case names the package does not run, each with the reason it cannot apply. */
  readonly optOut?: Readonly<Record<string, string>>
}
