// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 11, response hygiene: security headers, `Cache-Control` on private answers, `noindex`
 * where required, and error answers that are Problem Details without stack traces or internals.
 */
import type { Case } from "../types.js"
import {
  getActorFor,
  describe,
  getExec,
  getInternalsIn,
  getIs5xx,
  getIsSafeMethod,
  label,
  getOnce,
  getPerRoute,
  type Ctx,
  type Findings,
  type Seen,
  type Shot,
} from "./support.js"
import type { HeaderRule, RouteSpec } from "./types.js"

const HEADER_SOURCES = [
  "ASVS v5.0.0 3.4.1",
  "ASVS v5.0.0 3.4.3",
  "ASVS v5.0.0 3.4.4",
  "ASVS v5.0.0 3.4.5",
  "ASVS v5.0.0 3.4.6",
  "CWE-693",
  "CWE-1021",
  "OWASP API8:2023",
] as const
const INTERNALS_SOURCES = ["ASVS v5.0.0 16.5.1", "CWE-209", "CWE-200", "OWASP API8:2023"] as const
const SHAPE_SOURCES = [
  "none: RFC 9457 Problem Details has no ASVS or CWE id; ASVS v5.0.0 16.5.1 covers the no-internals half in error-internals",
] as const

function getHsts(value: string): boolean {
  const match = /max-age\s*=\s*(\d+)/iu.exec(value)
  return match?.[1] !== undefined && Number(match[1]) >= 31_536_000
}

const DEFAULT_HEADERS: Readonly<Record<string, HeaderRule>> = Object.freeze({
  "x-content-type-options": (value: string) => value.trim().toLowerCase() === "nosniff",
  "content-security-policy": /frame-ancestors/iu,
  "referrer-policy": /no-referrer|same-origin|strict-origin/iu,
  "strict-transport-security": getHsts,
})

function getRuleHolds(rule: HeaderRule, value: string): boolean {
  if (rule === true) return true
  if (typeof rule === "string") return value === rule
  if (rule instanceof RegExp) return rule.test(value)
  return rule(value)
}

/** Checks one answer's security headers and records what is wrong. */
function checkHeaders(ctx: Ctx, seen: Seen, where: string, findings: Findings): void {
  const rules: Record<string, HeaderRule | false> = {
    ...DEFAULT_HEADERS,
    ...(ctx.opts.securityHeaders ?? {}),
  }
  const fix =
    "Set the security headers on every answer, errors included: X-Content-Type-Options: nosniff, Content-Security-Policy with frame-ancestors, Referrer-Policy, and Strict-Transport-Security of a year or more on https. Remove X-Powered-By and version numbers from Server."
  for (const [name, rule] of Object.entries(rules)) {
    if (rule === false) continue
    if (name === "strict-transport-security" && !ctx.origin.startsWith("https:")) continue
    const value = seen.headers.get(name)
    if (value === null) findings.add(`${where} has no ${name} header`, fix)
    else if (!getRuleHolds(rule, value))
      findings.add(`${where} has ${name}: ${value}, which does not meet the rule`, fix)
  }
  if (seen.headers.get("x-powered-by") !== null) findings.add(`${where} sends X-Powered-By`, fix)
  const server = seen.headers.get("server")
  if (server !== null && /\d+\.\d+/u.test(server))
    findings.add(`${where} sends Server: ${server}, which names a version`, fix)
}

function cacheTokens(seen: Seen): string[] {
  return (seen.headers.get("cache-control") ?? "")
    .split(",")
    .map((part) => (part.split("=")[0] ?? "").trim().toLowerCase())
    .filter((part) => part !== "")
}

function listHeaderCases(ctx: Ctx): Case[] {
  return [
    ...getPerRoute(
      ctx,
      "response-hygiene",
      "security-headers",
      HEADER_SOURCES,
      () => true,
      async (route, findings) => {
        checkHeaders(
          ctx,
          await getExec(ctx, { route, as: getActorFor(ctx, route) }),
          `${label(route)} answer`,
          findings,
        )
        checkHeaders(
          ctx,
          await getExec(ctx, { route, as: ctx.opts.identities.anonymous }),
          `${label(route)} anonymous answer`,
          findings,
        )
      },
    ),
    ...getPerRoute(
      ctx,
      "response-hygiene",
      "cache-control-private",
      ["ASVS v5.0.0 14.3.2", "CWE-525", "OWASP API8:2023"],
      (route) => route.private,
      async (route, findings) => {
        const fix =
          "Send Cache-Control: no-store (with private) on every answer a signed-in user gets, and on the refusals of a private route; never public or s-maxage."
        const answers: [string, Seen][] = [
          ["answer", await getExec(ctx, { route, as: getActorFor(ctx, route) })],
          ["anonymous refusal", await getExec(ctx, { route, as: ctx.opts.identities.anonymous })],
        ]
        for (const [what, seen] of answers) {
          const tokens = cacheTokens(seen)
          if (!tokens.includes("no-store"))
            findings.add(
              `${label(route)} ${what} has Cache-Control "${seen.headers.get("cache-control") ?? ""}", without no-store`,
              fix,
            )
          if (tokens.includes("public") || tokens.includes("s-maxage"))
            findings.add(
              `${label(route)} ${what} lets a shared cache keep it (${seen.headers.get("cache-control") ?? ""})`,
              fix,
            )
        }
      },
    ),
    ...getPerRoute(
      ctx,
      "response-hygiene",
      "noindex",
      [
        "none: no first-party item requires X-Robots-Tag; the owner's brief asks for noindex where required",
      ],
      (route) => route.noindex === true,
      async (route, findings) => {
        const seen = await getExec(ctx, { route, as: getActorFor(ctx, route) })
        if (!/noindex/iu.test(seen.headers.get("x-robots-tag") ?? ""))
          findings.add(
            `${label(route)} answer has no X-Robots-Tag: noindex`,
            "Send X-Robots-Tag: noindex on answers that must stay out of search indexes.",
          )
      },
    ),
  ]
}

/** The error answers a route can be made to give, each with what provoked it. */
async function provoke(
  ctx: Ctx,
  route: RouteSpec,
): Promise<{ readonly what: string; readonly seen: Seen }[]> {
  const answers: { what: string; seen: Seen }[] = []
  const ids = ctx.opts.identities
  if (route.public !== true)
    answers.push({
      what: "an anonymous request",
      seen: await getExec(ctx, { route, as: ids.anonymous }),
    })
  if (route.body !== undefined && !getIsSafeMethod(route.method))
    answers.push({
      what: "malformed JSON",
      seen: await getExec(ctx, { route, as: getActorFor(ctx, route), body: "{" }),
    })
  answers.push({
    what: "an unsupported method",
    seen: await getExec(ctx, {
      route,
      as: getActorFor(ctx, route),
      method: "KITPROBE",
      body: null,
    }),
  })
  return answers
}

const HOSTILE_PATHS: readonly string[] = Object.freeze([
  "/kit-no-such-route",
  "/%00",
  "/%ff",
  "/..%2f..%2fetc%2fpasswd",
  "/.git/config",
  `/${"a".repeat(8000)}`,
])

async function getUnmatched(ctx: Ctx): Promise<{ readonly what: string; readonly seen: Seen }[]> {
  const route = ctx.opts.routes[0]
  if (route === undefined) return []
  const answers: { what: string; seen: Seen }[] = []
  for (const path of HOSTILE_PATHS) {
    const shot: Shot = {
      route,
      as: ctx.opts.identities.anonymous,
      method: "GET",
      path,
      params: {},
      query: [],
      body: null,
    }
    answers.push({
      what: `GET ${path.length > 60 ? `${path.slice(0, 40)}...` : path}`,
      seen: await getExec(ctx, shot),
    })
  }
  return answers
}

function checkInternals(seen: Seen, where: string, findings: Findings): void {
  const found = getInternalsIn(seen.text)
  if (found.length > 0)
    findings.add(
      `${where} answered ${describe(seen)} and shows ${found.join(", ")}`,
      "Return a generic error to the caller and keep the stack, paths, query text and environment names in the server log only.",
    )
  if (getIs5xx(seen.status))
    findings.add(
      `${where} answered ${describe(seen)}`,
      "Handle hostile input as a 4xx refusal; a 5xx here means the input reached code that did not expect it.",
    )
}

function checkShape(seen: Seen, where: string, findings: Findings): void {
  const json = seen.json
  const type = seen.headers.get("content-type") ?? ""
  const fix =
    "Answer errors as RFC 9457 Problem Details: Content-Type application/problem+json and an object with a string title and a status equal to the HTTP status."
  if (!/application\/problem\+json/iu.test(type))
    findings.add(`${where} has content type "${type}", not application/problem+json`, fix)
  else if (typeof json !== "object" || json === null || Array.isArray(json))
    findings.add(`${where} is not a Problem Details object`, fix)
  else {
    const object = json as Record<string, unknown>
    if (typeof object["title"] !== "string") findings.add(`${where} has no string title`, fix)
    if (object["status"] !== seen.status)
      findings.add(
        `${where} has status ${String(object["status"])} in the body but ${String(seen.status)} on the wire`,
        fix,
      )
  }
}

function listErrorCases(ctx: Ctx): Case[] {
  return [
    ...getPerRoute(
      ctx,
      "response-hygiene",
      "error-internals",
      INTERNALS_SOURCES,
      () => true,
      async (route, findings) => {
        for (const { what, seen } of await provoke(ctx, route))
          checkInternals(seen, `${label(route)} given ${what}`, findings)
      },
    ),
    ...getOnce(
      ctx,
      "response-hygiene",
      "error-internals-unmatched",
      INTERNALS_SOURCES,
      async (findings) => {
        for (const { what, seen } of await getUnmatched(ctx)) checkInternals(seen, what, findings)
      },
    ),
    ...getPerRoute(
      ctx,
      "response-hygiene",
      "problem-details-shape",
      SHAPE_SOURCES,
      () => true,
      async (route, findings) => {
        for (const { what, seen } of await provoke(ctx, route))
          if (seen.status >= 400) checkShape(seen, `${label(route)} given ${what}`, findings)
      },
    ),
    ...getOnce(
      ctx,
      "response-hygiene",
      "problem-details-shape-unmatched",
      SHAPE_SOURCES,
      async (findings) => {
        for (const { what, seen } of await getUnmatched(ctx))
          if (seen.status >= 400) checkShape(seen, what, findings)
      },
    ),
    ...getOnce(
      ctx,
      "response-hygiene",
      "security-headers-on-errors",
      HEADER_SOURCES,
      async (findings) => {
        for (const { what, seen } of await getUnmatched(ctx))
          checkHeaders(ctx, seen, `the answer to ${what}`, findings)
      },
    ),
  ]
}

/**
 * The response hygiene cases.
 *
 * @param ctx - the case context.
 * @returns the cases.
 */
export function listHygieneCases(ctx: Ctx): Case[] {
  return [...listHeaderCases(ctx), ...listErrorCases(ctx)]
}
