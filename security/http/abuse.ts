// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 10, rate and abuse: limits enforced, cost routes limited sooner, a refusal that changes
 * no state, enumeration through status or size, and a lockout that cannot lock out another user.
 */
import type { Case } from "../types.js"
import {
  getActorFor,
  getAttackerFor,
  describe,
  getExec,
  guardState,
  getIs2xx,
  getIs5xx,
  getIsRefusal,
  label,
  getOnce,
  getPerRoute,
  getProblemType,
  getRefusalFor,
  send,
  SetupProblem,
  getValid,
  type Ctx,
  type Findings,
  type Seen,
} from "./support.js"
import type { RouteSpec } from "./types.js"

const RATE_SOURCES = ["ASVS v5.0.0 2.4.1", "OWASP API4:2023", "CWE-770", "CWE-307"] as const

function retryAfterOk(value: string | null): boolean {
  if (value === null) return false
  return /^\d+$/u.test(value.trim()) || !Number.isNaN(Date.parse(value))
}

/** Sends valid requests until the route answers its limit refusal. Returns the count, or `undefined` when none came. */
async function getUntilLimited(
  ctx: Ctx,
  route: RouteSpec,
  most: number,
): Promise<{ readonly count: number; readonly seen: Seen } | undefined> {
  const spec = getRefusalFor(ctx, route, "tooManyRequests")
  for (let count = 1; count <= most; count += 1) {
    const seen = await getValid(ctx, route)
    if (getIsRefusal(seen, spec)) return { count, seen }
  }
  return undefined
}

function getEffectiveLimit(ctx: Ctx, route: RouteSpec): number {
  const limit = route.limit ?? ctx.opts.rateLimit?.limit
  if (limit === undefined)
    throw new SetupProblem(
      `${label(route)} states no limit`,
      'Give the route a limit, or pass rateLimit.limit for every route, or record why the package has no limits in optOut["rate-limit-enforced"].',
    )
  return limit
}

function listRateCases(ctx: Ctx): Case[] {
  const slack = ctx.opts.rateLimit?.slack ?? 0
  const most = ctx.opts.rateLimit?.maxProbe ?? 2000
  return [
    ...getPerRoute(
      ctx,
      "rate-abuse",
      "rate-limit-enforced",
      RATE_SOURCES,
      () => true,
      async (route, findings) => {
        const limit = getEffectiveLimit(ctx, route)
        const budget = limit + 1 + slack
        if (budget > most)
          throw new SetupProblem(
            `${label(route)} states a limit of ${String(limit)}, above maxProbe ${String(most)}`,
            "Raise rateLimit.maxProbe, or state a smaller limit for the probe.",
          )
        await ctx.opts.rateLimit?.reset?.()
        const hit = await getUntilLimited(ctx, route, budget)
        if (hit === undefined) {
          findings.add(
            `${label(route)} was not limited after ${String(budget)} requests against a documented limit of ${String(limit)}`,
            "Enforce the limit per caller and per route, answer 429 with Retry-After once it is spent, and make the limit key something the caller cannot vary (not a client-chosen header).",
          )
          return
        }
        if (!retryAfterOk(hit.seen.headers.get("retry-after")))
          findings.add(
            `${label(route)} refused with ${describe(hit.seen)} but sent no usable Retry-After`,
            "Send Retry-After (seconds or an HTTP date) with the limit refusal.",
          )
        if (route.stateChanging) {
          const guard = await guardState(ctx)
          for (let extra = 0; extra < 3; extra += 1) await getValid(ctx, route)
          await guard.check(findings, `${label(route)} after the limit was reached`)
        }
      },
    ),
    ...getPerRoute(
      ctx,
      "rate-abuse",
      "cost-route-limited-sooner",
      ["OWASP API4:2023", "CWE-770", "ASVS v5.0.0 2.4.1"],
      (route) => route.cost === true,
      async (route, findings) => {
        const cheap = ctx.opts.rateLimit?.limit
        if (cheap === undefined)
          throw new SetupProblem(
            "rateLimit.limit is not stated, so there is no ordinary limit to compare an expensive route with",
            "Pass rateLimit.limit (the limit of an ordinary route), and rateLimit.reset so each probe starts with a fresh budget.",
          )
        await ctx.opts.rateLimit?.reset?.()
        const hit = await getUntilLimited(ctx, route, Math.min(most, cheap + 1))
        if (hit === undefined || hit.count > cheap)
          findings.add(
            `${label(route)} is flagged as expensive but was not limited within ${String(cheap)} requests, the ordinary limit`,
            "Weigh expensive routes: give them a smaller limit or a higher cost per call than the ordinary routes.",
          )
      },
    ),
  ]
}

function getSimilar(a: Seen, b: Seen): boolean {
  if (a.status !== b.status || getProblemType(a) !== getProblemType(b)) return false
  return Math.abs(a.bytes - b.bytes) <= Math.max(16, 0.1 * Math.max(a.bytes, b.bytes))
}

function listEnumerationCases(ctx: Ctx): Case[] {
  return [
    ...getPerRoute(
      ctx,
      "rate-abuse",
      "enumeration-exists-vs-missing",
      ["ASVS v5.0.0 6.3.8", "CWE-204", "OWASP API2:2023"],
      (route) => route.probe !== undefined,
      async (route, findings) => {
        const probe = route.probe
        if (probe === undefined) return
        const getAsks = async (values: Readonly<Record<string, unknown>>): Promise<Seen> =>
          getExec(ctx, {
            route,
            as: getActorFor(ctx, route),
            ...(route.method.toUpperCase() === "GET"
              ? {
                  query: Object.entries(values).map(([key, value]): [string, string] => [
                    key,
                    String(value),
                  ]),
                }
              : { body: JSON.stringify(values) }),
          })
        const existing = await getAsks(probe.existing)
        const missing = await getAsks(probe.missing)
        if (!getSimilar(existing, missing))
          findings.add(
            `${label(route)} answers a subject that exists with ${describe(existing)} and one that does not with ${describe(missing)}`,
            "Answer both with the same status, Problem Details type and a body of about the same size, and do the same work in both cases so timing does not tell them apart.",
          )
      },
    ),
    ...getPerRoute(
      ctx,
      "rate-abuse",
      "enumeration-forbidden-vs-missing",
      ["CWE-204", "CWE-639", "OWASP API1:2023"],
      (route) =>
        route.public !== true && route.admin !== true && Object.keys(route.params ?? {}).length > 0,
      async (route, findings) => {
        const missingParams = route.missingParams
        if (missingParams === undefined)
          throw new SetupProblem(
            `${label(route)} has no missingParams`,
            "Give the route missingParams: well-formed ids that do not exist, one per path parameter.",
          )
        const other = getAttackerFor(ctx, route)
        const foreign = await getExec(ctx, { route, as: other })
        const absent = await getExec(ctx, { route, as: other, params: missingParams })
        if (!getSimilar(foreign, absent))
          findings.add(
            `${label(route)} answers another user's id with ${describe(foreign)} and a missing id with ${describe(absent)}`,
            'Answer "not yours" and "does not exist" identically (usually both 404 with the same body).',
          )
      },
    ),
  ]
}

function getLockoutCase(ctx: Ctx): Case[] {
  return getOnce(
    ctx,
    "rate-abuse",
    "lockout-cannot-lock-out-another-user",
    ["ASVS v5.0.0 6.3.1", "CWE-645", "CWE-307", "OWASP API2:2023"],
    async (findings: Findings) => {
      const probe = ctx.opts.lockout
      if (probe === undefined)
        throw new SetupProblem(
          "lockout is not given",
          'Pass lockout (failed attempts against userA by the attacker, and userA\'s correct request), or record why the package has no sign-in or lockout in optOut["lockout-cannot-lock-out-another-user"].',
        )
      for (let attempt = 0; attempt < probe.attempts; attempt += 1) {
        const seen = await send(ctx, await probe.createFailedAttempt(attempt))
        if (getIs5xx(seen.status))
          findings.add(
            `failed attempt ${String(attempt + 1)} answered ${describe(seen)}`,
            "Answer a failed attempt with a documented 4xx refusal.",
          )
      }
      const seen = await send(ctx, await probe.createLegitimateRequest())
      if (!getIs2xx(seen.status))
        findings.add(
          `after ${String(probe.attempts)} failed attempts by someone else, the account's owner got ${describe(seen)}`,
          "Throttle per caller (address and client), not per account alone, and never disable an account for failed attempts a stranger made.",
        )
    },
  )
}

/**
 * The rate and abuse cases.
 *
 * @param ctx - the case context.
 * @returns the cases.
 */
export function abuseCases(ctx: Ctx): Case[] {
  return [...listRateCases(ctx), ...listEnumerationCases(ctx), ...getLockoutCase(ctx)]
}
