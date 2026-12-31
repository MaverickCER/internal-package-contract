// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 9, cross-origin: CORS reflection, CSRF on state-changing routes, GET that changes
 * state, cookie attributes, open redirects and SSRF on URL inputs.
 */
import { getWithoutTrailing } from "../trailing.js"
import type { Case } from "../types.js"
import { REDIRECT_TARGETS, SSRF_HOSTS, SSRF_URLS } from "./data.js"
import {
  getActorFor,
  getBodyWith,
  describe,
  getExec,
  expectRefusal,
  guardState,
  getIs5xx,
  getIsSafeMethod,
  label,
  getOnce,
  getPerRoute,
  getRefusalFor,
  getSucceeded,
  type Ctx,
  type Shot,
} from "./support.js"
import type { RefusalSpec, RouteSpec } from "./types.js"

const getStateChanging = (route: RouteSpec): boolean =>
  route.stateChanging && !getIsSafeMethod(route.method)

function varyHas(vary: string | null, name: string): boolean {
  return (vary ?? "")
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .some((part) => part === name || part === "*")
}

function listCorsCases(ctx: Ctx): Case[] {
  const own = new URL(ctx.origin)
  const allowed = [ctx.origin, ...(ctx.opts.allowedOrigins ?? [])].map((origin) =>
    getWithoutTrailing(origin, "/"),
  )
  const hostile = [
    ctx.untrusted,
    "null",
    `${own.protocol}//${own.host}.attacker.example`,
    `${own.protocol}//attacker-${own.host}`,
  ]
  return getPerRoute(
    ctx,
    "cross-origin",
    "cors-reflection",
    ["ASVS v5.0.0 3.4.2", "CWE-942", "CWE-346", "OWASP API8:2023"],
    () => true,
    async (route, findings) => {
      const ids = ctx.opts.identities
      // A write is only tried without a credential, so a wrong CORS answer cannot also change state.
      const actual = getIsSafeMethod(route.method) ? getActorFor(ctx, route) : ids.anonymous
      for (const origin of hostile) {
        const shots: { readonly what: string; readonly shot: Shot }[] = [
          { what: "request", shot: { route, as: actual, headers: [["origin", origin]] } },
          {
            what: "preflight",
            shot: {
              route,
              as: ids.anonymous,
              method: "OPTIONS",
              body: null,
              headers: [
                ["origin", origin],
                ["access-control-request-method", route.method],
                ["access-control-request-headers", "authorization,content-type"],
              ],
            },
          },
        ]
        for (const { what, shot } of shots) {
          const seen = await getExec(ctx, shot)
          const allow = seen.headers.get("access-control-allow-origin")
          const credentials =
            seen.headers.get("access-control-allow-credentials")?.toLowerCase() === "true"
          const where = `${label(route)} ${what} from origin ${origin}`
          const fix =
            "Compare the Origin header exactly against a fixed allowlist and send Access-Control-Allow-Origin only for a match. Never reflect the request's Origin, never allow null, and never combine * with credentials."
          if (allow === null) continue
          if (allow === "*") {
            if (credentials)
              findings.add(`${where}: Access-Control-Allow-Origin * with credentials`, fix)
            else if (route.private)
              findings.add(`${where}: Access-Control-Allow-Origin * on a private route`, fix)
          } else if (!allowed.includes(allow)) {
            findings.add(
              `${where}: Access-Control-Allow-Origin ${allow} is not on the allowlist`,
              fix,
            )
          }
        }
      }
      const trusted = await getExec(ctx, { route, as: actual, headers: [["origin", ctx.origin]] })
      const allow = trusted.headers.get("access-control-allow-origin")
      if (allow !== null && allow !== "*" && !varyHas(trusted.headers.get("vary"), "origin"))
        findings.add(
          `${label(route)} sends a per-origin Access-Control-Allow-Origin without Vary: Origin`,
          "Add Vary: Origin whenever Access-Control-Allow-Origin depends on the request, so a cache cannot serve one origin's answer to another.",
        )
    },
  )
}

function listCsrfCases(ctx: Ctx): Case[] {
  return getPerRoute(
    ctx,
    "cross-origin",
    "csrf-cross-site",
    ["ASVS v5.0.0 3.5.1", "ASVS v5.0.0 3.5.2", "CWE-352", "OWASP API8:2023"],
    (route) => getStateChanging(route) && ctx.opts.credentials !== "header",
    async (route, findings) => {
      const variants: { readonly what: string; readonly shot: Omit<Shot, "route" | "as"> }[] = [
        {
          what: "a cross-site Origin and Sec-Fetch-Site: cross-site",
          shot: {
            headers: [
              ["origin", ctx.untrusted],
              ["sec-fetch-site", "cross-site"],
            ],
          },
        },
        { what: "a cross-site Origin alone", shot: { headers: [["origin", ctx.untrusted]] } },
        {
          what: "Sec-Fetch-Site: cross-site alone",
          shot: { headers: [["sec-fetch-site", "cross-site"]] },
        },
        {
          what: "Origin: null and Sec-Fetch-Site: cross-site",
          shot: {
            headers: [
              ["origin", "null"],
              ["sec-fetch-site", "cross-site"],
            ],
          },
        },
        {
          what: "a cross-site form post",
          shot: {
            contentType: "application/x-www-form-urlencoded",
            body: "kit=1",
            headers: [
              ["origin", ctx.untrusted],
              ["sec-fetch-site", "cross-site"],
              ["sec-fetch-mode", "navigate"],
            ],
          },
        },
      ]
      for (const { what, shot } of variants) {
        const guard = await guardState(ctx)
        const seen = await getExec(ctx, { route, as: getActorFor(ctx, route), ...shot })
        const refused = expectRefusal(
          findings,
          seen,
          getRefusalFor(ctx, route, "crossSite"),
          `${label(route)} with ${what}, carrying the user's credential`,
          "Refuse a state-changing request whose Origin or Sec-Fetch-Site is not your own, before acting, and use SameSite cookies or an anti-forgery token.",
        )
        if (refused) await guard.check(findings, `${label(route)} with ${what}`)
      }
      const same = await getExec(ctx, {
        route,
        as: getActorFor(ctx, route),
        headers: [
          ["origin", ctx.origin],
          ["sec-fetch-site", "same-origin"],
        ],
      })
      if (!getSucceeded(route, same))
        findings.add(
          `${label(route)}: a same-origin request was refused too (${describe(same)}), so the cross-site refusals prove nothing`,
          "Accept requests whose Origin is the package's own origin, and fix the route's sample body.",
        )
    },
  )
}

function getSafeMethodCase(ctx: Ctx): Case[] {
  return getOnce(
    ctx,
    "cross-origin",
    "get-does-not-change-state",
    ["ASVS v5.0.0 3.5.3", "CWE-352", "CWE-650"],
    async (findings) => {
      const routes = ctx.opts.routes
      for (const route of routes) {
        if (getIsSafeMethod(route.method) && route.stateChanging)
          findings.add(
            `${label(route)} is a safe method that changes state`,
            "Move state changes to POST, PUT, PATCH or DELETE, so a link, an image or a cross-site navigation cannot trigger them.",
          )
      }
      for (const route of routes.filter(getStateChanging)) {
        if (
          routes.some((other) => other.method.toUpperCase() === "GET" && other.path === route.path)
        )
          continue
        const guard = await guardState(ctx)
        const seen = await getExec(ctx, {
          route,
          as: getActorFor(ctx, route),
          method: "GET",
          headers: [
            ["sec-fetch-site", "cross-site"],
            ["sec-fetch-mode", "navigate"],
          ],
        })
        if (seen.status >= 200 && seen.status < 400)
          findings.add(
            `GET ${route.path}, which only ${route.method} should serve, answered ${describe(seen)}`,
            "Answer an unsupported method with 405 and an Allow header; never run the write on GET.",
          )
        await guard.check(findings, `GET ${route.path}`)
      }
    },
  )
}

function parseCookie(line: string): {
  readonly name: string
  readonly attrs: ReadonlyMap<string, string>
} {
  const [first = "", ...rest] = line.split(";")
  const attrs = new Map<string, string>()
  for (const part of rest) {
    const index = part.indexOf("=")
    const key = (index < 0 ? part : part.slice(0, index)).trim().toLowerCase()
    attrs.set(key, index < 0 ? "" : part.slice(index + 1).trim())
  }
  return { name: first.split("=")[0]?.trim() ?? "", attrs }
}

function listCookieCases(ctx: Ctx): Case[] {
  return getPerRoute(
    ctx,
    "cross-origin",
    "cookie-attributes",
    [
      "ASVS v5.0.0 3.3.1",
      "ASVS v5.0.0 3.3.2",
      "ASVS v5.0.0 3.3.4",
      "CWE-1275",
      "CWE-614",
      "CWE-1004",
    ],
    () => true,
    async (route, findings) => {
      const ids = ctx.opts.identities
      for (const [who, identity] of [
        ["an anonymous caller", ids.anonymous],
        ["the route's actor", getActorFor(ctx, route)],
      ] as const) {
        const seen = await getExec(ctx, { route, as: identity })
        for (const line of seen.setCookies) {
          const { name, attrs } = parseCookie(line)
          const where = `${label(route)} as ${who}: cookie ${name}`
          const fix =
            "Set Secure, HttpOnly and an explicit SameSite (Lax or Strict) on every cookie; use None only for a cookie named in crossSiteCookies."
          if (
            !attrs.has("secure") &&
            (ctx.origin.startsWith("https:") ||
              name.startsWith("__Host-") ||
              name.startsWith("__Secure-"))
          )
            findings.add(`${where} has no Secure attribute`, fix)
          if (!attrs.has("httponly") && ctx.opts.scriptReadableCookies?.includes(name) !== true)
            findings.add(`${where} has no HttpOnly attribute`, fix)
          const sameSite = attrs.get("samesite")?.toLowerCase()
          const crossSite = ctx.opts.crossSiteCookies?.includes(name) === true
          if (sameSite === undefined) findings.add(`${where} has no SameSite attribute`, fix)
          else if (sameSite === "none" && !crossSite)
            findings.add(`${where} has SameSite=None`, fix)
          else if (sameSite !== "lax" && sameSite !== "strict" && sameSite !== "none")
            findings.add(`${where} has SameSite=${sameSite}`, fix)
        }
      }
    },
  )
}

function wrapWithParam(
  route: RouteSpec,
  name: string,
  value: string,
): readonly (readonly [string, string])[] {
  return [...Object.entries(route.query ?? {}).filter(([key]) => key !== name), [name, value]]
}

function redirectCases(ctx: Ctx): Case[] {
  const own = new URL(ctx.origin)
  const targets = [
    ...REDIRECT_TARGETS,
    `${own.protocol}//${own.host}.evil.example/`,
    `${own.protocol}//${own.host}@evil.example/`,
    `//${own.host}@evil.example/`,
  ]
  const allowed = [ctx.origin, ...(ctx.opts.allowedRedirectOrigins ?? [])].map((origin) =>
    getWithoutTrailing(origin, "/"),
  )
  return getPerRoute(
    ctx,
    "cross-origin",
    "open-redirect",
    ["ASVS v5.0.0 3.7.2", "CWE-601", "CWE-113"],
    (route) => (route.redirectParams?.length ?? 0) > 0,
    async (route, findings) => {
      const fix =
        "Resolve the target and allow it only when it is a relative path or its origin is on a fixed allowlist; refuse everything else (400), including backslash, tab and userinfo forms."
      for (const param of route.redirectParams ?? []) {
        for (const target of targets) {
          const seen = await getExec(ctx, {
            route,
            as: getActorFor(ctx, route),
            query: wrapWithParam(route, param, target),
          })
          const location = seen.headers.get("location")
          const where = `${label(route)} with ${param}=${JSON.stringify(target)}`
          if (getIs5xx(seen.status)) findings.add(`${where}: ${describe(seen)}`, fix)
          if (location !== null) {
            let resolved: URL | undefined
            try {
              resolved = new URL(location, `${ctx.origin}/`)
            } catch {
              resolved = undefined
            }
            if (
              resolved === undefined ||
              (resolved.protocol !== "https:" && resolved.protocol !== "http:")
            )
              findings.add(
                `${where} redirected to ${JSON.stringify(location)}, which is not an http(s) URL`,
                fix,
              )
            else if (!allowed.includes(resolved.origin))
              findings.add(`${where} redirected to ${resolved.origin}`, fix)
          }
          if (
            /http-equiv\s*=\s*["']?refresh/iu.test(seen.text) &&
            seen.text.includes("evil.example")
          )
            findings.add(`${where} answered a meta refresh to the attacker's host`, fix)
        }
        const injected = await getExec(ctx, {
          route,
          as: getActorFor(ctx, route),
          query: wrapWithParam(route, param, "/ok\r\nX-Kit-Injected: 1"),
        })
        if (
          injected.headers.get("x-kit-injected") !== null ||
          injected.setCookies.some((line) => line.includes("X-Kit-Injected"))
        )
          findings.add(
            `${label(route)}: a CR LF in ${param} became a response header`,
            "Reject control characters in a redirect target, and never copy request text into a header unchecked.",
          )
      }
    },
  )
}

function listSsrfCases(ctx: Ctx): Case[] {
  const targets = [...SSRF_HOSTS.map((host) => `http://${host}/latest/meta-data/`), ...SSRF_URLS]
  return getPerRoute(
    ctx,
    "cross-origin",
    "ssrf",
    ["ASVS v5.0.0 1.3.6", "OWASP API7:2023", "CWE-918"],
    (route) => (route.urlFields?.length ?? 0) > 0,
    async (route, findings) => {
      const invalid = getRefusalFor(ctx, route, "invalid")
      const spec: RefusalSpec = {
        statuses: [...new Set([...invalid.statuses, 403])],
        ...(invalid.type === undefined ? {} : { type: invalid.type }),
      }
      const inQuery = getIsSafeMethod(route.method) || route.method.toUpperCase() === "DELETE"
      const fix =
        "Parse the URL, allow only http(s) to a fixed host allowlist, resolve the name and refuse loopback, private, link-local and metadata addresses (and re-check after every redirect), then refuse with 400 before any fetch."
      for (const field of route.urlFields ?? []) {
        for (const target of targets) {
          const guard = await guardState(ctx)
          const before = ctx.opts.listOutboundUrls?.().length ?? 0
          const shot: Partial<Shot> = inQuery
            ? { query: wrapWithParam(route, field, target) }
            : { body: getBodyWith(route, [[field, JSON.stringify(target)]]) }
          const seen = await getExec(ctx, { route, as: getActorFor(ctx, route), ...shot })
          const refused = expectRefusal(
            findings,
            seen,
            spec,
            `${label(route)} with ${field}=${target}`,
            fix,
          )
          const attempted = ctx.opts.listOutboundUrls?.().slice(before) ?? []
          if (attempted.length > 0)
            findings.add(
              `${label(route)} with ${field}=${target} made an outbound request to ${attempted.join(", ")}`,
              fix,
            )
          if (refused) await guard.check(findings, `${label(route)} with ${field}=${target}`)
        }
      }
    },
  )
}

/**
 * The cross-origin cases: CORS reflection, CSRF, safe methods, cookie attributes, open redirects
 * and SSRF.
 *
 * @param ctx - the case context.
 * @returns the cases.
 */
export function listCrossOriginCases(ctx: Ctx): Case[] {
  return [
    ...listCorsCases(ctx),
    ...listCsrfCases(ctx),
    ...getSafeMethodCase(ctx),
    ...listCookieCases(ctx),
    ...redirectCases(ctx),
    ...listSsrfCases(ctx),
  ]
}
