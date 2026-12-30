// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The HTTP part of the security kit: attack cases for categories 7 to 13, run through a fetch
 * handler `(request: Request) => Promise<Response>`, and tenant isolation cases for a database.
 *
 * It uses Web APIs (`Request`, `Response`, `Headers`, `URL`) and nothing else, never reads the
 * environment, and knows no auth scheme: a package describes its routes and passes identity
 * functions that decorate a request.
 */
import type { Case } from "../types.js"
import { abuseCases } from "./abuse.js"
import { listAuthenticationCases, listAuthorizationCases } from "./access.js"
import { listExposureAndAuthoritativeCases } from "./exposure.js"
import { listHygieneCases } from "./hygiene.js"
import { listCrossOriginCases } from "./origin.js"
import { listParsingCases } from "./parsing.js"
import { getContext } from "./support.js"
import type { HttpCasesOptions } from "./types.js"

export {
  MALFORMED_JSON,
  METHOD_OVERRIDE_HEADERS,
  METHOD_OVERRIDE_PARAMS,
  NUMERIC_EDGES,
  PRIVILEGED_FIELDS,
  REDIRECT_TARGETS,
  SSRF_HOSTS,
  SSRF_URLS,
} from "./data.js"
export { readPostgresRoleFacts, listTenantIsolationCases } from "./tenant.js"
export type {
  HeaderRule,
  HttpCasesOptions,
  Identities,
  Identity,
  LockoutProbe,
  NumericRule,
  QueryResult,
  RefusalKind,
  RefusalSpec,
  Refusals,
  RoleFacts,
  RouteSpec,
  TenantIsolationOptions,
  TenantSession,
  TenantTable,
} from "./types.js"

/**
 * Builds the attack cases for categories 7 to 13 from a route table and a fetch handler.
 *
 * Each case builds its own requests and never throws: a thrown error or a missed time budget is
 * reported as a failing result with a fix. Run the cases one after another, since they share the
 * package's handler and store, and the rate cases spend limiter budget.
 *
 * Categories covered: `authn-authz`, `request-parsing`, `cross-origin`, `rate-abuse`,
 * `response-hygiene`, `data-exposure` and `server-authoritative`.
 *
 * @param options - the handler, the route table, the identities and the package's origin.
 * @returns the cases, ready for `describeKit`.
 * @example
 * ```ts
 * const cases = listHttpCases({
 *   handler: (request) => app.fetch(request),
 *   origin: "https://app.example",
 *   identities: {
 *     anonymous: (r) => r,
 *     userA: (r) => withCookie(r, sessionA),
 *     userB: (r) => withCookie(r, sessionB),
 *     expired: (r) => withCookie(r, expiredSession),
 *     forged: (r) => withCookie(r, "forged"),
 *   },
 *   routes: [{ method: "GET", path: "/orders/:id", params: { id: "o1" }, missingParams: { id: "o0" },
 *     stateChanging: false, private: true, responseFields: ["id", "total"] }],
 * })
 * ```
 */
export function listHttpCases(options: HttpCasesOptions): Case[] {
  const ctx = getContext(options)
  return [
    ...listAuthenticationCases(ctx),
    ...listAuthorizationCases(ctx),
    ...listParsingCases(ctx),
    ...listCrossOriginCases(ctx),
    ...abuseCases(ctx),
    ...listHygieneCases(ctx),
    ...listExposureAndAuthoritativeCases(ctx),
  ]
}
