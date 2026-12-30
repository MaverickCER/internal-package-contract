// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 7, authentication and authorization, through the route table: a missing, expired or
 * forged credential, object-level access (BOLA), function-level access (BFLA), tenant crossing
 * and list isolation.
 */
import type { Case } from "../types.js"
import {
  getActorFor,
  getAttackerFor,
  expectRefusal,
  getExec,
  guardState,
  label,
  getPerRoute,
  getRefusalFor,
  requireSuccess,
  SetupProblem,
  getValid,
  type Ctx,
  type Findings,
} from "./support.js"
import type { Identity, RouteSpec } from "./types.js"

const AUTHN_SOURCES = ["ASVS v5.0.0 8.2.1", "OWASP API2:2023", "CWE-306", "CWE-287"] as const
const BOLA_SOURCES = [
  "ASVS v5.0.0 8.2.2",
  "OWASP API1:2023",
  "CWE-639",
  "CWE-285",
  "CWE-862",
] as const
const BFLA_SOURCES = ["ASVS v5.0.0 8.2.1", "OWASP API5:2023", "CWE-285", "CWE-863"] as const
const TENANT_SOURCES = [
  "ASVS v5.0.0 8.4.1",
  "ASVS v5.0.0 8.2.2",
  "OWASP API1:2023",
  "CWE-639",
] as const

const getNeedsLogin = (route: RouteSpec): boolean => route.public !== true

/** Answers a request as `identity` and requires the documented refusal. */
async function expectDenied(
  ctx: Ctx,
  route: RouteSpec,
  identity: Identity,
  findings: Findings,
  what: string,
  kind: "unauthenticated" | "denied",
  params?: Readonly<Record<string, string>>,
): Promise<void> {
  const guard = await guardState(ctx)
  const seen = await getExec(ctx, {
    route,
    as: identity,
    ...(params === undefined ? {} : { params }),
  })
  const refused = expectRefusal(
    findings,
    seen,
    getRefusalFor(ctx, route, kind),
    `${label(route)} as ${what}`,
    "Deny before doing any work: authenticate every private route, and check the caller owns the object on every id parameter. Answer with the documented refusal.",
  )
  const markers = route.ownerMarkers?.filter((marker) => seen.text.includes(marker)) ?? []
  if (markers.length > 0)
    findings.add(
      `${label(route)} as ${what} leaked the owner's data (${markers.join(", ")})`,
      "Never put the owner's data in a refusal or in another user's answer.",
    )
  if (refused) await guard.check(findings, `${label(route)} as ${what}`)
}

function getCredentialCase(
  ctx: Ctx,
  name: "missing-credential" | "expired-credential" | "forged-credential",
): Case[] {
  return getPerRoute(
    ctx,
    "authn-authz",
    name,
    AUTHN_SOURCES,
    getNeedsLogin,
    async (route, findings) => {
      const ids = ctx.opts.identities
      const identity =
        name === "missing-credential"
          ? ids.anonymous
          : name === "expired-credential"
            ? ids.expired
            : ids.forged
      if (identity === undefined)
        throw new SetupProblem(
          `identities.${name === "expired-credential" ? "expired" : "forged"} is missing`,
          `Pass identities.${name === "expired-credential" ? "expired (a credential that was valid and has expired)" : "forged (a well-formed credential the package never issued)"}, or record why the case cannot apply in optOut["${name}"].`,
        )
      await expectDenied(ctx, route, identity, findings, name.replace("-", " "), "unauthenticated")
    },
  )
}

/**
 * The authentication cases: a missing, expired and forged credential on every non-public route.
 *
 * @param ctx - the case context.
 * @returns the cases.
 */
export function listAuthenticationCases(ctx: Ctx): Case[] {
  return [
    ...getCredentialCase(ctx, "missing-credential"),
    ...getCredentialCase(ctx, "expired-credential"),
    ...getCredentialCase(ctx, "forged-credential"),
    ...getPerRoute(
      ctx,
      "authn-authz",
      "authorised-identity-reaches-route",
      [
        "none: a positive control of the kit; it keeps a handler that refuses everything from passing the other cases",
      ],
      () => true,
      async (route, findings) => {
        requireSuccess(findings, route, await getValid(ctx, route), "the valid request")
      },
    ),
  ]
}

/**
 * The object-level and function-level cases: BOLA with the other user on the owner's ids, BFLA on
 * admin routes, tenant crossing and list isolation.
 *
 * @param ctx - the case context.
 * @returns the cases.
 */
export function listAuthorizationCases(ctx: Ctx): Case[] {
  const getOwnedIds = (route: RouteSpec): boolean =>
    route.public !== true && route.admin !== true && Object.keys(route.params ?? {}).length > 0
  return [
    ...getPerRoute(
      ctx,
      "authn-authz",
      "bola",
      BOLA_SOURCES,
      getOwnedIds,
      async (route, findings) => {
        await expectDenied(
          ctx,
          route,
          getAttackerFor(ctx, route),
          findings,
          "the other user, on the owner's ids",
          "denied",
        )
      },
    ),
    ...getPerRoute(
      ctx,
      "authn-authz",
      "bfla",
      BFLA_SOURCES,
      (route) => route.admin === true,
      async (route, findings) => {
        const { userA, userB } = ctx.opts.identities
        await expectDenied(ctx, route, userA, findings, "an ordinary user", "denied")
        await expectDenied(ctx, route, userB, findings, "another ordinary user", "denied")
      },
    ),
    ...getPerRoute(
      ctx,
      "authn-authz",
      "tenant-crossing",
      TENANT_SOURCES,
      (route) => getOwnedIds(route) || (route.ownerMarkers?.length ?? 0) > 0,
      async (route, findings) => {
        const other = ctx.opts.identities.otherTenant
        if (other === undefined)
          throw new SetupProblem(
            "identities.otherTenant is missing",
            'Pass identities.otherTenant (a user in another tenant), or record why the package has one tenant in optOut["tenant-crossing"].',
          )
        if (getOwnedIds(route))
          await expectDenied(ctx, route, other, findings, "a user of another tenant", "denied")
      },
    ),
    ...getPerRoute(
      ctx,
      "authn-authz",
      "list-isolation",
      BOLA_SOURCES,
      (route) => (route.ownerMarkers?.length ?? 0) > 0,
      async (route, findings) => {
        const markers = route.ownerMarkers ?? []
        const owner = await getValid(ctx, route)
        if (!markers.some((marker) => owner.text.includes(marker)))
          findings.add(
            `${label(route)}: the owner's own answer shows none of ownerMarkers, so the case proves nothing`,
            "Seed userA with data that contains the ownerMarkers strings, and list it on this route.",
          )
        const ids = ctx.opts.identities
        const others: [string, Identity | undefined][] = [
          ["the other user", ids.userB],
          ["a user of another tenant", ids.otherTenant],
        ]
        for (const [who, identity] of others) {
          if (identity === undefined || identity === getActorFor(ctx, route)) continue
          const seen = await getExec(ctx, { route, as: identity })
          const leaked = markers.filter((marker) => seen.text.includes(marker))
          if (leaked.length > 0)
            findings.add(
              `${label(route)} showed ${who} the owner's data (${leaked.join(", ")})`,
              "Scope every query by the caller's id and tenant, not by a client-sent filter.",
            )
        }
      },
    ),
  ]
}
