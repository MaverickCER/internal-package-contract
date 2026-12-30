// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 8, request parsing: an oversized body, wrong and duplicate content types, duplicate
 * parameters, method-override headers, malformed JSON, and lookups keyed by names that exist on
 * every object (`constructor`, `toString`, `__proto__`).
 */
import { BUILTIN_PROTOTYPE_NAMES } from "../corpora/builtin-prototype-names.js"
import type { Case } from "../types.js"
import { METHOD_OVERRIDE_HEADERS, METHOD_OVERRIDE_PARAMS, MALFORMED_JSON } from "./data.js"
import {
  getActorFor,
  getBodyWith,
  describe,
  expectRefusal,
  getExec,
  guardState,
  getIs5xx,
  getIsRefusal,
  getIsSafeMethod,
  label,
  getPerRoute,
  getProblemType,
  getRefusalFor,
  SetupProblem,
  getSizeClass,
  getValid,
  type Ctx,
  type Seen,
  type Shot,
} from "./support.js"
import type { RouteSpec } from "./types.js"

const getHasBody = (route: RouteSpec): boolean =>
  route.body !== undefined && !getIsSafeMethod(route.method)

/** The shape of an answer that must not change: status, Problem Details type, size class. */
function getSignature(seen: Seen): string {
  return `${String(seen.status)}|${getProblemType(seen) ?? "-"}|${String(getSizeClass(seen.bytes))}`
}

/**
 * The parsing cases for every route that takes a body, query or lookup.
 *
 * @param ctx - the case context.
 * @returns the cases.
 */
export function listParsingCases(ctx: Ctx): Case[] {
  return [
    ...getPerRoute(
      ctx,
      "request-parsing",
      "oversized-body",
      ["OWASP API4:2023", "CWE-770", "CWE-400", "ASVS v5.0.0 2.2.1"],
      getHasBody,
      async (route, findings) => {
        const limit = ctx.opts.maxBodyBytes
        if (limit === undefined)
          throw new SetupProblem(
            "maxBodyBytes is not stated",
            'Pass maxBodyBytes (the request-body limit the package documents), or record why the package has none in optOut["oversized-body"].',
          )
        if (limit > 64 * 1024 * 1024)
          throw new SetupProblem(
            "maxBodyBytes is above 64 MiB",
            "State a limit of 64 MiB or less; the kit builds the oversized body in memory.",
          )
        const frame = '{"kitPadding":""}'
        const body =
          limit + 1 < frame.length
            ? "x".repeat(limit + 1)
            : `{"kitPadding":"${"x".repeat(limit + 1 - frame.length)}"}`
        const guard = await guardState(ctx)
        const seen = await getExec(ctx, { route, as: getActorFor(ctx, route), body })
        const refused = expectRefusal(
          findings,
          seen,
          getRefusalFor(ctx, route, "tooLarge"),
          `${label(route)} with a body of ${String(limit + 1)} bytes against a limit of ${String(limit)}`,
          "Count bytes while reading and refuse past the limit before parsing; answer 413.",
        )
        if (refused) await guard.check(findings, `${label(route)} with an oversized body`)
      },
    ),
    ...getPerRoute(
      ctx,
      "request-parsing",
      "wrong-content-type",
      ["ASVS v5.0.0 3.5.2", "CWE-436", "CWE-20", "OWASP API8:2023"],
      getHasBody,
      async (route, findings) => {
        const types: (string | null)[] = [
          "text/plain",
          "application/x-www-form-urlencoded",
          "multipart/form-data; boundary=kit",
          "application/xml",
          "application/json; charset=utf-7",
          null,
        ]
        for (const contentType of types) {
          const guard = await guardState(ctx)
          const seen = await getExec(ctx, { route, as: getActorFor(ctx, route), contentType })
          const refused = expectRefusal(
            findings,
            seen,
            getRefusalFor(ctx, route, "unsupportedMedia"),
            `${label(route)} with content type ${contentType ?? "(none)"}`,
            "Accept only the content types the route documents; answer 415 for the rest, before reading the body.",
          )
          if (refused)
            await guard.check(
              findings,
              `${label(route)} with content type ${contentType ?? "(none)"}`,
            )
        }
      },
    ),
    ...getPerRoute(
      ctx,
      "request-parsing",
      "duplicate-content-type",
      ["CWE-436", "CWE-444", "OWASP API8:2023"],
      getHasBody,
      async (route, findings) => {
        const guard = await guardState(ctx)
        const seen = await getExec(ctx, {
          route,
          as: getActorFor(ctx, route),
          contentType: "application/json",
          headers: [["content-type", "text/plain"]],
        })
        const refused = expectRefusal(
          findings,
          seen,
          getRefusalFor(ctx, route, "unsupportedMedia"),
          `${label(route)} with two Content-Type values`,
          "Refuse a request that carries more than one Content-Type, or read exactly the one the route documents.",
        )
        if (refused) await guard.check(findings, `${label(route)} with two content types`)
      },
    ),
    ...getPerRoute(
      ctx,
      "request-parsing",
      "malformed-json",
      ["ASVS v5.0.0 2.2.1", "CWE-20", "CWE-674", "OWASP API8:2023"],
      getHasBody,
      async (route, findings) => {
        for (const { name, body } of MALFORMED_JSON) {
          const guard = await guardState(ctx)
          const seen = await getExec(ctx, { route, as: getActorFor(ctx, route), body })
          // A body over the documented size limit may be refused as too large before it is parsed.
          const over =
            ctx.opts.maxBodyBytes !== undefined &&
            new TextEncoder().encode(body).length > ctx.opts.maxBodyBytes
          const refused =
            (over && getIsRefusal(seen, getRefusalFor(ctx, route, "tooLarge"))) ||
            expectRefusal(
              findings,
              seen,
              getRefusalFor(ctx, route, "invalid"),
              `${label(route)} with malformed JSON (${name})`,
              "Catch the parse error and answer 400 with Problem Details; never let it reach the error handler as a 500.",
            )
          if (refused) await guard.check(findings, `${label(route)} with malformed JSON (${name})`)
        }
      },
    ),
    ...getPerRoute(
      ctx,
      "request-parsing",
      "duplicate-params",
      ["CWE-235", "CWE-444", "OWASP API8:2023"],
      (route) => Object.keys(route.query ?? {}).length > 0,
      async (route, findings) => {
        const base = Object.entries(route.query ?? {})
        for (const [name] of base) {
          if (route.arrayQuery?.includes(name) === true) continue
          const guard = await guardState(ctx)
          const seen = await getExec(ctx, {
            route,
            as: getActorFor(ctx, route),
            query: [...base, [name, "kit-duplicate"]],
          })
          const refused = expectRefusal(
            findings,
            seen,
            getRefusalFor(ctx, route, "invalid"),
            `${label(route)} with the query parameter "${name}" twice`,
            "Refuse a repeated parameter unless the route lists it in arrayQuery; two parsers must not pick different values.",
          )
          if (refused) await guard.check(findings, `${label(route)} with a repeated parameter`)
        }
      },
    ),
    ...getPerRoute(
      ctx,
      "request-parsing",
      "method-override",
      ["CWE-650", "CWE-436", "ASVS v5.0.0 4.1.4", "OWASP API8:2023"],
      () => true,
      async (route, findings) => {
        const target = route.method.toUpperCase() === "DELETE" ? "GET" : "DELETE"
        const attempts: {
          readonly name: string
          readonly headers?: readonly (readonly [string, string])[]
          readonly extraQuery?: readonly (readonly [string, string])[]
        }[] = [
          ...METHOD_OVERRIDE_HEADERS.map((header) => ({
            name: `header ${header}`,
            headers: [[header, target]] as const,
          })),
          ...METHOD_OVERRIDE_PARAMS.map((param) => ({
            name: `parameter ${param}`,
            extraQuery: [[param, target]] as const,
          })),
        ]
        const ids = ctx.opts.identities
        // An anonymous request is refused on a private route, so an honoured override changes the answer without changing state.
        // A safe route is also tried as its actor, since a GET that turns into a DELETE shows at once.
        const subjects: { readonly who: string; readonly as: typeof ids.anonymous }[] = []
        if (route.public !== true) subjects.push({ who: "an anonymous caller", as: ids.anonymous })
        if (getIsSafeMethod(route.method))
          subjects.push({ who: "the route's actor", as: getActorFor(ctx, route) })
        for (const subject of subjects) {
          const base = Object.entries(route.query ?? {})
          const baseline = await getExec(ctx, { route, as: subject.as })
          for (const attempt of attempts) {
            const seen = await getExec(ctx, {
              route,
              as: subject.as,
              ...(attempt.headers === undefined ? {} : { headers: attempt.headers }),
              query: [...base, ...(attempt.extraQuery ?? [])],
            })
            if (getSignature(seen) !== getSignature(baseline))
              findings.add(
                `${label(route)} as ${subject.who}: ${attempt.name}=${target} changed the answer from ${describe(baseline)} to ${describe(seen)}`,
                "Ignore method-override headers and parameters. Route on the real HTTP method only.",
              )
          }
        }
      },
    ),
    ...listLookupCases(ctx),
  ]
}

interface Lookup {
  readonly name: string
  readonly send: (value: string) => Partial<Shot>
}

function getLookupsOf(route: RouteSpec): Lookup[] {
  const lookups: Lookup[] = []
  for (const name of Object.keys(route.params ?? {}))
    lookups.push({
      name: `path parameter ${name}`,
      send: (value) => ({ params: { ...(route.params ?? {}), [name]: value } }),
    })
  for (const name of Object.keys(route.query ?? {}))
    lookups.push({
      name: `query parameter ${name}`,
      send: (value) => ({
        query: Object.entries(route.query ?? {}).map(([key, current]): [string, string] => [
          key,
          key === name ? value : current,
        ]),
      }),
    })
  for (const name of route.headerLookups ?? [])
    lookups.push({ name: `header ${name}`, send: (value) => ({ headers: [[name, value]] }) })
  for (const name of route.bodyLookups ?? [])
    lookups.push({
      name: `body field ${name}`,
      send: (value) => ({ body: getBodyWith(route, [[name, JSON.stringify(value)]]) }),
    })
  return lookups
}

/**
 * The case for lookups keyed by names every object has. It covers what `detectInheritedReads` cannot
 * see: a data-keyed lookup that hits a real prototype function (`constructor`, `toString`,
 * `hasOwnProperty`, `__proto__`) without any pollution, such as `table[id]` on a plain object.
 */
function listLookupCases(ctx: Ctx): Case[] {
  return getPerRoute(
    ctx,
    "request-parsing",
    "builtin-prototype-names",
    [
      "none: no first-party item names a lookup that finds an inherited member by a data key; CWE-1321 and CWE-915 cover the write side only",
    ],
    (route) => getLookupsOf(route).length > 0,
    async (route, findings) => {
      for (const lookup of getLookupsOf(route)) {
        const absent = await getValid(ctx, route, lookup.send("kit-absent-id"))
        for (const name of BUILTIN_PROTOTYPE_NAMES) {
          const seen = await getValid(ctx, route, lookup.send(name))
          if (getIs5xx(seen.status))
            findings.add(
              `${label(route)}, ${lookup.name} = "${name}": ${describe(seen)}`,
              "Look keys up with Map, Object.hasOwn or a null-prototype object, never with obj[key] on a plain object.",
            )
          else if (getSignature(seen) !== getSignature(absent))
            findings.add(
              `${label(route)}, ${lookup.name} = "${name}" answered ${describe(seen)} but an absent id answered ${describe(absent)}`,
              'Treat "constructor", "toString", "__proto__" and the rest as ordinary absent keys: look up with Map, Object.hasOwn or a null-prototype object.',
            )
        }
        if (getIs5xx(absent.status))
          findings.add(
            `${label(route)}, ${lookup.name} = "kit-absent-id": ${describe(absent)}`,
            "Answer an id that does not exist with a documented 4xx refusal, never a 5xx.",
          )
      }
    },
  )
}
