// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The plumbing the HTTP cases share: building a fresh request per case, calling the handler under a
 * time budget, collecting findings and turning them into a `CaseResult` that never throws.
 *
 * Nothing here is exported from the kit's public path. Each case builds its own requests, so cases
 * share no mutable state; the only shared thing is the package's own handler and store.
 */
import { findSkipReasonProblem } from "../skip.js"
import { getWithoutTrailing } from "../trailing.js"
import type { Case, CaseResult, CategoryId } from "../types.js"
import type { HttpCasesOptions, Identity, RefusalKind, RefusalSpec, RouteSpec } from "./types.js"

/** A response read into plain values. */
export interface Seen {
  readonly status: number
  readonly headers: Headers
  readonly text: string
  /** The parsed JSON body, or `undefined` when the body is empty or not JSON. */
  readonly json: unknown
  readonly setCookies: readonly string[]
  readonly bytes: number
}

/** A problem with the route table or identities, which the case reports with its own fix. */
export class SetupProblem extends Error {
  readonly fix: string
  constructor(message: string, fix: string) {
    super(message)
    this.fix = fix
  }
}

/** Collects what a case observed and what to do next. */
export class Findings {
  private readonly observed: string[] = []
  private readonly fixes: string[] = []

  /** Records one finding. The same fix is listed once. */
  add(observed: string, fix: string): void {
    this.observed.push(observed)
    if (!this.fixes.includes(fix)) this.fixes.push(fix)
  }

  /** The case result: passing when nothing was recorded. */
  getResult(): CaseResult {
    if (this.observed.length === 0) return { ok: true }
    return { ok: false, observed: this.observed.join("; "), fix: this.fixes.join(" ") }
  }
}

/** What a case body works with. */
export interface Ctx {
  readonly opts: HttpCasesOptions
  /** The origin without a trailing slash. */
  readonly origin: string
  readonly untrusted: string
}

/**
 * @param opts - the options the package passed to `listHttpCases`.
 * @returns the context every case closes over.
 */
export function getContext(opts: HttpCasesOptions): Ctx {
  return {
    opts,
    origin: getWithoutTrailing(opts.origin, "/"),
    untrusted: opts.untrustedOrigin ?? "https://attacker.example",
  }
}

function getText(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
  return raw.length > 300 ? `${raw.slice(0, 300)}...` : raw
}

/**
 * Builds a case whose body records findings. A thrown error becomes a failing result, never an exception.
 *
 * @param id - the case id, `<category>/<name>`.
 * @param category - the kit category.
 * @param sources - the candidate first-party items the case covers.
 * @param body - the attack; it adds to `Findings`.
 * @returns the case.
 */
export function makeCase(
  id: string,
  category: CategoryId,
  sources: readonly string[],
  body: (findings: Findings) => Promise<void>,
): Case {
  return {
    id,
    category,
    sources,
    async run(): Promise<CaseResult> {
      const findings = new Findings()
      try {
        await body(findings)
      } catch (error) {
        if (error instanceof SetupProblem) findings.add(error.message, error.fix)
        else
          findings.add(
            `the case could not finish: ${getText(error)}`,
            "Make the handler answer every request with a Response inside the time budget, and check the route table (path parameters, sample bodies) is complete.",
          )
      }
      return findings.getResult()
    },
  }
}

/**
 * Builds the cases of one named kind, or nothing when the package opted out with a valid reason.
 * An opt-out with a refused reason yields one failing case instead.
 */
export function getGated(
  opts: { readonly optOut?: Readonly<Record<string, string>> },
  category: CategoryId,
  name: string,
  build: () => Case[],
): Case[] {
  const reason = opts.optOut?.[name]
  if (reason === undefined) return build()
  const problem = findSkipReasonProblem(reason)
  if (problem === undefined) return []
  return [
    makeCase(
      `${category}/${name} opt-out`,
      category,
      ["none: the opt-out record itself"],
      (findings) => {
        findings.add(
          `the opt-out reason for "${name}" ${problem}`,
          `Write the reason the case cannot apply, or remove "${name}" from optOut and run the case.`,
        )
        return Promise.resolve()
      },
    ),
  ]
}

/** One case per route that `applies`, each named `<category>/<name> <METHOD> <path>`. */
export function getPerRoute(
  ctx: Ctx,
  category: CategoryId,
  name: string,
  sources: readonly string[],
  applies: (route: RouteSpec) => boolean,
  run: (route: RouteSpec, findings: Findings) => Promise<void>,
): Case[] {
  return getGated(ctx.opts, category, name, () =>
    ctx.opts.routes.filter(applies).map((route) =>
      makeCase(
        `${category}/${name} ${route.method} ${route.path}`,
        category,
        sources,
        async (findings) => {
          await ctx.opts.rateLimit?.reset?.()
          await run(route, findings)
        },
      ),
    ),
  )
}

/** One case for the whole route table. */
export function getOnce(
  ctx: Ctx,
  category: CategoryId,
  name: string,
  sources: readonly string[],
  run: (findings: Findings) => Promise<void>,
): Case[] {
  return getGated(ctx.opts, category, name, () => [
    makeCase(`${category}/${name}`, category, sources, async (findings) => {
      await ctx.opts.rateLimit?.reset?.()
      await run(findings)
    }),
  ])
}

/** True when the method does not change state by definition (RFC 9110 safe methods). */
export function getIsSafeMethod(method: string): boolean {
  return ["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase())
}

/** The status family helpers. */
export const getIs2xx = (status: number): boolean => status >= 200 && status < 300
/** True for 5xx. */
export const getIs5xx = (status: number): boolean => status >= 500

/** `METHOD path` for messages. */
export function label(route: RouteSpec): string {
  return `${route.method} ${route.path}`
}

/** Fills `:name` and `{name}` path parameters, percent-encoded. */
export function fillPath(path: string, params: Readonly<Record<string, string>>): string {
  return path.replace(
    /:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\}/gu,
    (_match, a: string | undefined, b: string | undefined) => {
      const name = a ?? b ?? ""
      const value = params[name]
      if (value === undefined)
        throw new SetupProblem(
          `the path "${path}" needs a value for the parameter "${name}"`,
          `Give the route a params entry for "${name}" (an id that exists and belongs to its owner).`,
        )
      return encodeURIComponent(value)
    },
  )
}

/** What to send. Everything but `route` and `as` is optional. */
export interface Shot {
  readonly route: RouteSpec
  /** The identity that decorates the request. */
  readonly as: Identity
  readonly method?: string
  /** Replaces the route's path template. */
  readonly path?: string
  readonly params?: Readonly<Record<string, string>>
  /** Replaces the route's query, as ordered pairs (a name may repeat). */
  readonly query?: readonly (readonly [string, string])[]
  readonly headers?: readonly (readonly [string, string])[]
  /** Raw body text. `null` sends none. Default: the route's JSON body, when it has one. */
  readonly body?: string | null
  /** `null` sends no content type. Default `application/json` when there is a body. */
  readonly contentType?: string | null
}

/**
 * Builds one fresh request.
 *
 * @param ctx - the case context.
 * @param shot - what to send.
 * @returns the request, decorated by the identity.
 */
export async function build(ctx: Ctx, shot: Shot): Promise<Request> {
  const route = shot.route
  const method = shot.method ?? route.method
  const path = fillPath(shot.path ?? route.path, shot.params ?? route.params ?? {})
  const url = new URL(`${ctx.origin}${path}`)
  for (const [name, value] of shot.query ?? Object.entries(route.query ?? {}))
    url.searchParams.append(name, value)
  const headers = new Headers()
  let body: string | undefined
  if (method.toUpperCase() !== "GET" && method.toUpperCase() !== "HEAD") {
    const raw =
      shot.body === undefined
        ? route.body === undefined
          ? undefined
          : JSON.stringify(route.body)
        : shot.body
    if (raw !== undefined && raw !== null) {
      body = raw
      const contentType = shot.contentType === undefined ? "application/json" : shot.contentType
      if (contentType !== null) headers.set("content-type", contentType)
    }
  }
  for (const [name, value] of shot.headers ?? []) headers.append(name, value)
  const request = new Request(url, { method, headers, ...(body === undefined ? {} : { body }) })
  return shot.as(request)
}

async function getWithin<T>(ctx: Ctx, work: Promise<T>, what: string): Promise<T> {
  const ms = ctx.opts.timeoutMs ?? 10_000
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(
        new SetupProblem(
          `the ${what} did not finish within ${String(ms)} ms`,
          "Make the handler answer every request, hostile ones included, inside the time budget (or raise timeoutMs if the budget is the problem).",
        ),
      )
    }, ms)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Sends a request to the handler and reads the whole answer.
 *
 * @param ctx - the case context.
 * @param request - the request to send.
 * @returns the answer as plain values.
 */
export async function send(ctx: Ctx, request: Request): Promise<Seen> {
  const response = await getWithin(
    ctx,
    Promise.resolve().then(() => ctx.opts.handleRequest(request)),
    "handler",
  )
  const body = await getWithin(ctx, response.text(), "response body")
  let json: unknown
  if (body.length > 0) {
    try {
      json = JSON.parse(body)
    } catch {
      json = undefined
    }
  }
  return {
    status: response.status,
    headers: response.headers,
    text: body,
    json,
    setCookies: response.headers.getSetCookie(),
    bytes: new TextEncoder().encode(body).length,
  }
}

/** Builds and sends one shot. */
export async function getExec(ctx: Ctx, shot: Shot): Promise<Seen> {
  return send(ctx, await build(ctx, shot))
}

/** A short description of an answer for `observed`. */
export function describe(seen: Seen): string {
  return `status ${String(seen.status)}, ${String(seen.bytes)} bytes`
}

/** The Problem Details `type` of an answer, when it has one. */
export function getProblemType(seen: Seen): string | undefined {
  const json = seen.json
  if (typeof json === "object" && json !== null && !Array.isArray(json)) {
    const type = (json as Record<string, unknown>)["type"]
    return typeof type === "string" ? type : undefined
  }
  return undefined
}

const DEFAULT_REFUSALS: Readonly<Record<RefusalKind, RefusalSpec>> = Object.freeze({
  unauthenticated: { statuses: [401, 403] },
  denied: { statuses: [401, 403, 404] },
  invalid: { statuses: [400, 422] },
  tooLarge: { statuses: [413, 400] },
  unsupportedMedia: { statuses: [415, 400] },
  crossSite: { statuses: [401, 403] },
  tooManyRequests: { statuses: [429] },
})

/** The documented refusal of a kind: the route's, else the package's, else the kit's default. */
export function getRefusalFor(ctx: Ctx, route: RouteSpec, kind: RefusalKind): RefusalSpec {
  return route.refusals?.[kind] ?? ctx.opts.refusals?.[kind] ?? DEFAULT_REFUSALS[kind]
}

/** True when the answer matches the documented refusal: an allowed status and, if given, the Problem Details type. */
export function getIsRefusal(seen: Seen, spec: RefusalSpec): boolean {
  if (!spec.statuses.includes(seen.status)) return false
  if (spec.type === undefined) return true
  const type = getProblemType(seen)
  if (type === undefined) return false
  return typeof spec.type === "string" ? type === spec.type : spec.type.test(type)
}

/** Records a finding unless the answer is the documented refusal. Returns true when it was. */
export function expectRefusal(
  findings: Findings,
  seen: Seen,
  spec: RefusalSpec,
  what: string,
  fix: string,
): boolean {
  if (getIsRefusal(seen, spec)) return true
  const wanted = `${spec.statuses.join(" or ")}${spec.type === undefined ? "" : ` with Problem Details type ${String(spec.type)}`}`
  findings.add(
    `${what}: got ${describe(seen)}${getProblemType(seen) === undefined ? "" : `, type ${String(getProblemType(seen))}`}, wanted ${wanted}`,
    fix,
  )
  return false
}

/** The identity meant to succeed on a route: anonymous, admin or the owner. */
export function getActorFor(ctx: Ctx, route: RouteSpec): Identity {
  const ids = ctx.opts.identities
  if (route.public === true) return ids.anonymous
  if (route.admin === true) {
    if (ids.admin === undefined)
      throw new SetupProblem(
        `${label(route)} is an admin route but identities.admin is missing`,
        "Pass identities.admin, an identity allowed on admin routes.",
      )
    return ids.admin
  }
  return route.ownedBy === "userB" ? ids.userB : ids.userA
}

/** The identity that must not reach the owner's resource. */
export function getAttackerFor(ctx: Ctx, route: RouteSpec): Identity {
  return route.ownedBy === "userB" ? ctx.opts.identities.userA : ctx.opts.identities.userB
}

/** Sends the route's valid request as its proper actor. */
export async function getValid(
  ctx: Ctx,
  route: RouteSpec,
  extra: Partial<Shot> = {},
): Promise<Seen> {
  return getExec(ctx, { route, as: getActorFor(ctx, route), ...extra })
}

/** True when the answer is the route's expected success. */
export function getSucceeded(route: RouteSpec, seen: Seen): boolean {
  return route.expectStatus === undefined
    ? getIs2xx(seen.status)
    : seen.status === route.expectStatus
}

/** Records a finding when a valid request failed, since the attack that follows would prove nothing. Returns true when it succeeded. */
export function requireSuccess(
  findings: Findings,
  route: RouteSpec,
  seen: Seen,
  what: string,
): boolean {
  if (getSucceeded(route, seen)) return true
  findings.add(
    `${label(route)}: ${what} did not succeed (${describe(seen)}), so the case proves nothing`,
    "Fix the route's sample params, body and query so a valid request by its proper identity succeeds.",
  )
  return false
}

/** A snapshot guard: checks a refused request left the package's state unchanged. */
export async function guardState(
  ctx: Ctx,
): Promise<{ check(findings: Findings, what: string): Promise<void> }> {
  const observe = ctx.opts.observeState
  if (observe === undefined) return { check: () => Promise.resolve() }
  const before = JSON.stringify(await observe())
  return {
    async check(findings: Findings, what: string): Promise<void> {
      const after = JSON.stringify(await observe())
      if (after !== before)
        findings.add(
          `${what} changed state although it was refused`,
          "Check authorisation, origin and limits before any write, and roll back on refusal.",
        )
    },
  }
}

/** The JSON text of an object built from ordered key and value-text pairs; a key may repeat. */
export function getObjectText(entries: readonly (readonly [string, string])[]): string {
  return `{${entries.map(([key, value]) => `${JSON.stringify(key)}:${value}`).join(",")}}`
}

/** The route's sample body as key and value-text pairs. */
export function getBodyEntries(route: RouteSpec): [string, string][] {
  return Object.entries(route.body ?? {}).map(([key, value]): [string, string] => [
    key,
    JSON.stringify(value) ?? "null",
  ])
}

/** The route's body entries with `key` removed and `extra` appended. */
export function getBodyWith(
  route: RouteSpec,
  extra: readonly (readonly [string, string])[],
): string {
  const dropped = new Set(extra.map(([key]) => key))
  return getObjectText([...getBodyEntries(route).filter(([key]) => !dropped.has(key)), ...extra])
}

/** Every value stored under `key` anywhere in a JSON value. */
export function getValuesOf(json: unknown, key: string, depth = 0): unknown[] {
  if (depth > 8 || typeof json !== "object" || json === null) return []
  if (Array.isArray(json)) return json.flatMap((item: unknown) => getValuesOf(item, key, depth + 1))
  const found: unknown[] = []
  for (const [name, value] of Object.entries(json)) {
    if (name === key) found.push(value)
    found.push(...getValuesOf(value, key, depth + 1))
  }
  return found
}

/** True when two JSON values are equal; numbers compare with `Object.is`. */
export function getSameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b)
  return JSON.stringify(a) === JSON.stringify(b)
}

/** The dotted field paths of a JSON value, arrays transparent: `items.price`. */
export function getFieldPaths(json: unknown, prefix = "", depth = 0): string[] {
  if (depth > 10 || typeof json !== "object" || json === null) return []
  if (Array.isArray(json))
    return json.flatMap((item: unknown) => getFieldPaths(item, prefix, depth + 1))
  const paths: string[] = []
  for (const [name, value] of Object.entries(json)) {
    const path = prefix === "" ? name : `${prefix}.${name}`
    paths.push(path, ...getFieldPaths(value, path, depth + 1))
  }
  return [...new Set(paths)]
}

/** What a write stored: the values under `key` from the route's read-back, else from the write's own answer. */
export async function getStoredValues(
  ctx: Ctx,
  route: RouteSpec,
  answer: Seen,
  key: string,
): Promise<unknown[]> {
  if (route.readBack === undefined) return getValuesOf(answer.json, key)
  const reader: RouteSpec = {
    method: "GET",
    path: route.readBack.path,
    params: route.readBack.params ?? route.params ?? {},
    stateChanging: false,
    private: route.private,
  }
  const read = await getExec(ctx, { route: reader, as: getActorFor(ctx, route) })
  return getValuesOf(read.json, key)
}

const INTERNALS: readonly (readonly [string, RegExp])[] = [
  ["a stack frame", /\n?\s+at (?:async )?[^\n]*(?::\d+:\d+\)?|\(<anonymous>\)|\(node:)/u],
  ["a stack field", /"stack(?:Trace)?"\s*:/iu],
  ["node_modules", /node_modules/u],
  [
    "a file path",
    /(?:\/Users|\/home|\/srv|\/opt|\/usr|\/var|\/workspace|\/app\/(?:src|dist|node_modules))\/[^\s"']+/u,
  ],
  ["a Windows path", /[A-Za-z]:\\{1,2}[^\s"']+/u],
  [
    "a SQL error",
    /SQLSTATE|syntax error at or near|pg_catalog|relation "[^"]+" does not exist|duplicate key value violates|violates (?:foreign key|unique|not-null) constraint/iu,
  ],
  ["a database error code", /\bORA-\d{4,5}\b|\bSQLITE_[A-Z]+\b|\bER_[A-Z_]{4,}\b/u],
  [
    "a runtime error name",
    /\b(?:TypeError|ReferenceError|RangeError|SyntaxError)\b:|Cannot read propert(?:y|ies) of (?:undefined|null)/u,
  ],
  ["an environment variable", /process\.env|\b[A-Z][A-Z0-9]*_(?:SECRET|KEY|TOKEN|PASSWORD)\b/u],
]

/** The kinds of internals found in an answer's text (stack frames, paths, SQL, environment names). */
export function getInternalsIn(body: string): string[] {
  return INTERNALS.filter(([, pattern]) => pattern.test(body)).map(([name]) => name)
}

/** A coarse size class, so a few bytes of echoed input do not read as a difference. */
export function getSizeClass(bytes: number): number {
  return [0, 256, 1024, 4096, 65_536].findIndex((limit) => bytes <= limit) + 1 || 6
}
