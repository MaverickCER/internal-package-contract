// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The latest published version of each sibling package, for the SiblingRanges check (checks/sibling-ranges.ts).
//
// One request per name to the registry's dist-tags endpoint, `<registry>/-/package/<name>/dist-tags`, the one
// `npm dist-tag ls` reads. Every request goes through the network guard (scripts/network-guard.mjs), so a slow or
// rate-limiting registry is waited out within its limits. No .npmrc and no npm configuration is read: the registry is
// the one the caller passes.
//
// Answers are kept for the UTC day in the network guard's day cache (`createDayCache`), each with the time it was
// fetched, so the check can say how old the answers it used are. The cache is off in CI and with
// `IPC_NETWORK_CACHE=off`, as for every network check. It is trusted input, since a cached version decides whether a
// range is current, so a release run does not use it at all and is judged only on answers fetched in that run. Only an
// answer with a latest version is kept; a failure is asked again.

import { createDayCache, createGuard, getGuardedFetch } from "./network-guard.mjs"

/** The registry asked when the caller names none. */
export const DEFAULT_REGISTRY = "https://registry.npmjs.org"

/** A version as the registry publishes one: x.y.z with an optional pre-release. */
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u

/**
 * @param {string} registry - an https URL, with or without a trailing slash.
 * @param {string} name - a package name, scoped or not.
 * @returns {string} the URL of the package's dist-tags; the `/` of a scoped name is encoded, as npm encodes it.
 */
export function getDistTagsUrl(registry, name) {
  const escaped = name.startsWith("@")
    ? `@${encodeURIComponent(name.slice(1))}`
    : encodeURIComponent(name)
  return `${registry.replace(/\/+$/u, "")}/-/package/${escaped}/dist-tags`
}

/**
 * @param {string} registry
 * @returns {boolean} whether `registry` is an https URL with no credentials, query or fragment in it.
 */
export function getIsRegistryUrl(registry) {
  if (!URL.canParse(registry)) return false
  const url = new URL(registry)
  return (
    url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === ""
  )
}

/**
 * @param {unknown} error
 * @returns {string} what went wrong, in one line.
 */
function getReasonOf(error) {
  const message = error instanceof Error ? error.message : String(error)
  const cause =
    error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : ""
  return `${message}${cause}`.split("\n")[0]
}

/**
 * Asks the registry for one package's latest version.
 * @returns {Promise<{ kind: "latest", latest: string } | { kind: "missing", reason: string } | { kind: "unanswered", reason: string }>}
 */
async function fetchLatest(guard, registry, name, fetchImpl) {
  let response
  try {
    response = await getGuardedFetch(
      guard,
      getDistTagsUrl(registry, name),
      { headers: { accept: "application/json" } },
      fetchImpl,
    )
  } catch (error) {
    return { kind: "unanswered", reason: getReasonOf(error) }
  }
  if (response.status === 404) return { kind: "missing", reason: "HTTP 404" }
  if (response.status !== 200)
    return { kind: "unanswered", reason: `HTTP ${String(response.status)}` }
  let tags
  try {
    tags = JSON.parse(response.text)
  } catch {
    return { kind: "missing", reason: "an answer that is not JSON" }
  }
  const latest = tags?.latest
  if (typeof latest !== "string" || !VERSION.test(latest))
    return { kind: "missing", reason: "no latest version in its dist-tags" }
  return { kind: "latest", latest }
}

/**
 * The latest published version of each name.
 * @param {object} input
 * @param {readonly string[]} input.names - the siblings to look up.
 * @param {string} input.registry - an https URL ({@link getIsRegistryUrl}).
 * @param {Record<string, string | undefined>} input.env - the environment the consumer passed; it turns the day cache
 * off in CI and with `IPC_NETWORK_CACHE=off`.
 * @param {boolean} input.release - a release run: the cache is neither read nor written.
 * @param {string} input.cwd - the package's root, under whose node_modules the cache lives.
 * @param {() => number} input.getNow - the clock, in milliseconds.
 * @param {typeof fetch} [input.fetch] - a test seam; the global `fetch` otherwise.
 * @param {ReturnType<typeof createGuard>} [input.guard] - a test seam; a guard with the default limits otherwise.
 * @returns {Promise<{
 *   latest: Record<string, string>,
 *   missing: { name: string, reason: string }[],
 *   unanswered: { name: string, reason: string }[],
 *   cached: number,
 *   oldestFetchedAt: number | undefined,
 * }>} `missing`: the registry answered that it has no latest version; `unanswered`: it did not answer.
 */
export async function getLatestVersions(input) {
  const guard = input.guard ?? createGuard()
  const cache = input.release
    ? undefined
    : createDayCache({ cwd: input.cwd, env: input.env, getNow: input.getNow })
  const ask = async (name) => ({
    ...(await fetchLatest(guard, input.registry, name, input.fetch)),
    fetchedAt: input.getNow(),
  })
  const answers = await Promise.all(
    input.names.map(async (name) => {
      if (cache === undefined) return { name, answer: await ask(name), cached: false }
      const { value, cached } = await cache.through(
        `sibling-latest\0${input.registry}\0${name}`,
        () => ask(name),
        (answer) => answer.kind === "latest",
      )
      return { name, answer: value, cached }
    }),
  )
  /** @type {Record<string, string>} */
  const latest = Object.create(null)
  /** @type {Record<"missing" | "unanswered", { name: string, reason: string }[]>} */
  const without = { missing: [], unanswered: [] }
  let cached = 0
  let oldestFetchedAt
  for (const { name, answer, cached: fromCache } of answers) {
    if (answer.kind === "latest") {
      latest[name] = answer.latest
      if (fromCache) {
        cached += 1
        oldestFetchedAt = Math.min(oldestFetchedAt ?? answer.fetchedAt, answer.fetchedAt)
      }
    } else without[answer.kind].push({ name, reason: answer.reason })
  }
  return { latest, ...without, cached, oldestFetchedAt }
}
