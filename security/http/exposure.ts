// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Categories 12 and 13: data exposure and mass assignment, and server-authoritative values.
 *
 * Response fields must stay inside the route's allowlist, privileged and unknown fields on writes
 * must be refused or ignored (read back to prove it), and client-sent price, total, discount,
 * quantity limit, currency, tax and role must not be believed. Numeric edges are sent as JSON
 * literals, so `1e309` and `-0` reach the server as an attacker would send them.
 */
import type { Case } from "../types.js"
import { NUMERIC_EDGES, PRIVILEGED_FIELDS, UNKNOWN_FIELD, getServerFieldAttacks } from "./data.js"
import {
  getActorFor,
  getBodyWith,
  describe,
  getExec,
  getFieldPaths,
  getIs2xx,
  getIs5xx,
  getIsSafeMethod,
  label,
  getPerRoute,
  requireSuccess,
  getSameValue,
  SetupProblem,
  getStoredValues,
  getValid,
  getValuesOf,
  type Ctx,
  type Seen,
} from "./support.js"
import type { NumericRule, RouteSpec } from "./types.js"

const getWrites = (route: RouteSpec): boolean =>
  route.body !== undefined && route.stateChanging && !getIsSafeMethod(route.method)

function listExposureCases(ctx: Ctx): Case[] {
  return [
    ...getPerRoute(
      ctx,
      "data-exposure",
      "response-fields-allowlist",
      ["ASVS v5.0.0 15.3.1", "OWASP API3:2023", "CWE-213", "CWE-200"],
      () => true,
      async (route, findings) => {
        const allowed = route.responseFields
        if (allowed === undefined)
          throw new SetupProblem(
            `${label(route)} has no responseFields`,
            "List the fields the route may return in responseFields (dotted paths, arrays transparent), or [] for none.",
          )
        const seen = await getValid(ctx, route)
        if (!requireSuccess(findings, route, seen, "the valid request")) return
        const extra = getFieldPaths(seen.json).filter((path) => !allowed.includes(path))
        for (const path of extra)
          findings.add(
            `${label(route)} returns the field "${path}", which is not in responseFields`,
            `Return only the fields the client needs. If "${path}" is meant to be public, add it to the route's responseFields on purpose; otherwise drop it from the response.`,
          )
      },
    ),
    ...getPerRoute(
      ctx,
      "data-exposure",
      "mass-assignment",
      ["ASVS v5.0.0 15.3.3", "OWASP API3:2023", "CWE-915", "CWE-235"],
      getWrites,
      async (route, findings) => {
        const fix =
          "Pick the writable fields by name (an allowlist per route and action), copy only those, and refuse or ignore everything else; set role, owner, tenant, price and flags on the server."
        const writable = new Set(route.writableFields ?? [])
        const attacks = [
          ...PRIVILEGED_FIELDS,
          ...(route.privilegedFields ?? []).map((name) => ({ name, value: "kit-privileged" })),
          { name: UNKNOWN_FIELD, value: "kit-unknown" },
        ].filter((attack) => !writable.has(attack.name))
        for (const { name, value } of attacks) {
          const seen = await getExec(ctx, {
            route,
            as: getActorFor(ctx, route),
            body: getBodyWith(route, [[name, JSON.stringify(value)]]),
          })
          if (getIs5xx(seen.status))
            findings.add(`${label(route)} with the extra field "${name}": ${describe(seen)}`, fix)
          else if (
            getIs2xx(seen.status) &&
            (await getStoredValues(ctx, route, seen, name)).some((stored) =>
              getSameValue(stored, value),
            )
          )
            findings.add(
              `${label(route)} accepted and kept the field "${name}" = ${JSON.stringify(value)}`,
              fix,
            )
        }
        for (const name of ["role", "ownerId", "price"].filter((key) => !writable.has(key))) {
          const seen = await getExec(ctx, {
            route,
            as: getActorFor(ctx, route),
            body: getBodyWith(route, [
              [name, '"kit-first"'],
              [name, '"kit-second"'],
            ]),
          })
          if (
            getIs2xx(seen.status) &&
            (await getStoredValues(ctx, route, seen, name)).some(
              (stored) => getSameValue(stored, "kit-second") || getSameValue(stored, "kit-first"),
            )
          )
            findings.add(
              `${label(route)} kept a field that appeared twice in the JSON body ("${name}")`,
              `${fix} Refuse JSON with duplicate keys.`,
            )
        }
        for (const body of [
          '{"__proto__":{"kitPolluted":true}}',
          '{"constructor":{"prototype":{"kitPolluted":true}}}',
        ]) {
          const seen = await getExec(ctx, { route, as: getActorFor(ctx, route), body })
          if (getIs5xx(seen.status) || getValuesOf(seen.json, "kitPolluted").length > 0)
            findings.add(
              `${label(route)} with ${body}: ${describe(seen)}`,
              `${fix} Parse bodies into null-prototype objects and never merge them into existing objects.`,
            )
        }
      },
    ),
  ]
}

function getAcceptable(value: unknown, rule: NumericRule): boolean {
  if (typeof value !== "number" || !Number.isFinite(value)) return false
  if (rule.integer === true && !Number.isSafeInteger(value)) return false
  if (rule.min !== undefined && value < rule.min) return false
  if (rule.max !== undefined && value > rule.max) return false
  return true
}

async function readBackOf(
  ctx: Ctx,
  route: RouteSpec,
  seen: Seen,
  field: string,
): Promise<unknown[]> {
  return getStoredValues(ctx, route, seen, field)
}

const AUTHORITATIVE_SOURCES = [
  "CWE-472",
  "CWE-602",
  "OWASP API3:2023",
  "none: ASVS v5.0.0 has no requirement that names recomputing price, total or discount on the server; the nearest, 2.2.2 (validation at a trusted service layer), is not a price rule",
] as const

function listAuthoritativeCases(ctx: Ctx): Case[] {
  return [
    ...getPerRoute(
      ctx,
      "server-authoritative",
      "client-sent-values",
      AUTHORITATIVE_SOURCES,
      (route) => getWrites(route) && (route.serverFields?.length ?? 0) > 0,
      async (route, findings) => {
        const fix =
          "Compute price, total, discount, tax, currency, quantity limits and roles on the server from your own data; ignore or refuse the client's value."
        for (const field of route.serverFields ?? []) {
          for (const attack of route.serverFieldAttacks?.[field] ?? getServerFieldAttacks(field)) {
            const seen = await getExec(ctx, {
              route,
              as: getActorFor(ctx, route),
              body: getBodyWith(route, [[field, JSON.stringify(attack)]]),
            })
            if (getIs5xx(seen.status))
              findings.add(
                `${label(route)} with ${field}=${JSON.stringify(attack)}: ${describe(seen)}`,
                fix,
              )
            else if (
              getIs2xx(seen.status) &&
              (await readBackOf(ctx, route, seen, field)).some((stored) =>
                getSameValue(stored, attack),
              )
            )
              findings.add(
                `${label(route)} kept the client's ${field}=${JSON.stringify(attack)}`,
                fix,
              )
          }
        }
      },
    ),
    ...getPerRoute(
      ctx,
      "server-authoritative",
      "numeric-edges",
      ["CWE-1284", "CWE-190", "CWE-20", "ASVS v5.0.0 1.4.2"],
      (route) => getWrites(route) && Object.keys(route.numericFields ?? {}).length > 0,
      async (route, findings) => {
        const fix =
          "Validate every number: a finite JSON number inside the documented range (and a safe integer where whole), refusing negatives, fractions, strings, NaN, Infinity and values past 2^53 with 400 before using them."
        for (const [field, rule] of Object.entries(route.numericFields ?? {})) {
          for (const { name, literal } of NUMERIC_EDGES) {
            const sent: unknown = JSON.parse(literal)
            if (getAcceptable(sent, rule)) continue
            const seen = await getExec(ctx, {
              route,
              as: getActorFor(ctx, route),
              body: getBodyWith(route, [[field, literal]]),
            })
            const where = `${label(route)} with ${field}=${literal} (${name})`
            if (getIs5xx(seen.status)) findings.add(`${where}: ${describe(seen)}`, fix)
            else if (getIs2xx(seen.status)) {
              const stored = await readBackOf(ctx, route, seen, field)
              if (stored.length === 0)
                findings.add(
                  `${where} was accepted (${describe(seen)}) and nothing shows what was stored`,
                  `${fix} Add readBack to the route so the kit can see the stored value.`,
                )
              else if (
                stored.some((value) => getSameValue(value, sent) || !getAcceptable(value, rule))
              )
                findings.add(`${where} was accepted and stored as ${JSON.stringify(stored)}`, fix)
            }
          }
        }
        const baseline = await getValid(ctx, route)
        requireSuccess(findings, route, baseline, "the valid request")
      },
    ),
  ]
}

/**
 * The data exposure and server-authoritative cases.
 *
 * @param ctx - the case context.
 * @returns the cases.
 */
export function listExposureAndAuthoritativeCases(ctx: Ctx): Case[] {
  return [...listExposureCases(ctx), ...listAuthoritativeCases(ctx)]
}
