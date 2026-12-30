// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The script behind the `SecuritySocket` check (checks/security-socket.ts).
//
// It reads `package.json` and asks npm whether the current version is published. It runs `socket
// package score` on that version. When Socket has no result for it yet, it scores the latest
// published version. `socket package score` returns what the package's own Socket page shows, for
// the package and its whole transitive closure. `socket ci` is not used: it reports only alerts at
// the org policy's error level and said `healthy` for a package whose page listed several alerts. A
// fresh cached score for the same version is used instead of spending quota
// (socket-score-cache.mjs). A private or unnamed package publishes nothing, so there is nothing to
// score, and the check passes.
//
// It prints one JSON envelope to stdout: `{ ok: true, data: { skipped | unpublished | package,
// purl, scoredVersion, requestedVersion, alerts } }`, or Socket's own `{ ok: false, message, cause,
// data }` passed through so the policy can classify it. Socket's HTTP 429 is retried a few times
// before it is passed through. Every call goes through scripts/network-guard.mjs: a limiter per host, a time limit,
// the wait on a rate limit, and a one-day result cache that lets parallel runs share one score. A registry lookup that fails for any reason but "no such version" is
// reported as a failure, never treated as unpublished. The script always exits 0, and the policy
// decides. It warns without a key. It fails on a refused key, a network error or a rate limit.

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { NetworkGuardError, getNetworkContext, runCommand } from "./network-guard.mjs"
import {
  cacheDir,
  cacheTtlMs,
  getIsPackageSpec,
  readCached,
  writeCached,
} from "./socket-score-cache.mjs"

const SOCKET_FLAGS = ["--json", "--no-banner", "--no-spinner"]

function emit(envelope) {
  process.stdout.write(JSON.stringify(envelope))
}

const RATE_LIMIT_RETRIES = 3
const RATE_LIMIT_WAIT_MS = Number(process.env.SOCKET_SCORE_RETRY_WAIT_MS ?? 10_000)
// Scoring a version reads its whole transitive closure, which can take a while.
const REQUEST_TIMEOUT_MS = 120_000

const { guard, cache } = getNetworkContext({
  env: process.env,
  backoffMs: RATE_LIMIT_WAIT_MS,
  maxRetries: RATE_LIMIT_RETRIES,
  timeoutMs: REQUEST_TIMEOUT_MS,
})

/** Runs one command under the guard for `host` and parses its stdout as JSON. */
async function runJson(host, command, args) {
  return guard.request(host, async (signal) => {
    const result = await runCommand(command, args, { signal })
    // A 429 from Socket arrives inside its JSON; the guard waits it out like an HTTP 429.
    const attempt = result.error
      ? { spawnError: result.error.code ?? "UNKNOWN", message: result.error.message }
      : parseOutput(result)
    return { ...attempt, status: attempt.parsed?.data?.code === 429 ? 429 : 200, headers: {} }
  })
}

function parseOutput(result) {
  try {
    return { parsed: JSON.parse(result.stdout.trim()) }
  } catch {
    return { raw: result.stdout, stderr: result.stderr }
  }
}

/** The last answer Socket gave, kept so a rate limit that outlasts the retries reports Socket's own words. */
let lastScore

/** Scores one version; parallel runs on the same day share one successful score. */
async function score(name, version) {
  const { value } = await cache.through(
    `socket-score:npm/${name}@${version}`,
    async () => {
      const attempt = await runJson("api.socket.dev", "socket", [
        "package",
        "score",
        "npm",
        `${name}@${version}`,
        ...SOCKET_FLAGS,
      ])
      lastScore = attempt
      return attempt
    },
    (attempt) => attempt.parsed?.ok === true,
  )
  return value
}

function flatten(data) {
  const getScoped = (scope, section) =>
    (section?.alerts ?? []).map((alert) => ({
      name: alert.name,
      severity: alert.severity,
      category: alert.category,
      example: alert.example,
      scope,
    }))
  return [...getScoped("self", data.self), ...getScoped("transitive", data.transitively)]
}

/** Whether an `npm view --json` result is npm's definite "no such package/version" (E404), as opposed to a failed lookup. */
function getIsNpmNotFound(result) {
  return result.parsed?.error?.code === "E404"
}

function emitLookupFailure(result) {
  const detail =
    result.spawnError !== undefined
      ? result.message
      : (result.parsed?.error?.summary ?? result.stderr ?? result.raw ?? "")
  emit({
    ok: false,
    message: "npm Lookup Failed",
    cause: String(detail).slice(0, 500),
    data: { code: result.parsed?.error?.code ?? result.spawnError },
  })
  process.exit(0)
}

/** `npm view <spec> version --json`, under the registry's limiter and time limit. */
const getNpmView = (spec) =>
  runJson("registry.npmjs.org", "npm", ["view", spec, "version", "--json"])

const CACHE_DIR = cacheDir(process.env)
const CACHE_TTL_MS = cacheTtlMs(process.env)

/** A cached score for `version`, re-labelled for the version this run was asked about. */
function emitCached(name, version, requestedVersion) {
  const cached = readCached(CACHE_DIR, name, version, CACHE_TTL_MS, Date.now())
  if (cached === undefined) return false
  emit({ ok: true, data: { ...cached, requestedVersion, cached: true } })
  return true
}

const PKG_FILE = path.join(process.cwd(), "package.json")
if (!existsSync(PKG_FILE)) {
  emit({ ok: true, data: { skipped: "no package.json in the working directory" } })
} else {
  const pkg = JSON.parse(readFileSync(PKG_FILE, "utf8"))
  if (pkg.private === true || typeof pkg.name !== "string" || typeof pkg.version !== "string") {
    emit({ ok: true, data: { skipped: "package is private or unnamed, so nothing is published" } })
  } else if (!getIsPackageSpec(pkg.name, pkg.version)) {
    emit({
      ok: false,
      message: "Not A Package Name",
      cause: `package.json names ${JSON.stringify(pkg.name)} at version ${JSON.stringify(pkg.version)}, which is not an npm package name and version, so it is passed to no command. Fix the name or the version in package.json.`,
      data: { code: "EINVALIDNAME" },
    })
  } else {
    await scoreAndEmit(pkg)
  }
}

/** The scoring path for a published package; a call the guard gives up on is reported with its next step. */
async function scoreAndEmit(pkg) {
  try {
    // A score is a property of the published version, so a fresh cached one needs no quota.
    if (emitCached(pkg.name, pkg.version, pkg.version)) process.exit(0)
    const exact = await getNpmView(`${pkg.name}@${pkg.version}`)
    if (typeof exact.parsed !== "string") {
      // Only a definite "that version is not published" may fall back to the latest published one.
      // A transient registry or network failure is not that. Treated as "unpublished", it would
      // score a different version than the one being released, or replay a cached score for one.
      if (!getIsNpmNotFound(exact)) emitLookupFailure(exact)
      const latest = await getNpmView(pkg.name)
      if (
        typeof latest.parsed === "string" &&
        getIsPackageSpec(pkg.name, latest.parsed) &&
        emitCached(pkg.name, latest.parsed, pkg.version)
      ) {
        process.exit(0)
      }
    }
    let scoredVersion = pkg.version
    let attempt = await score(pkg.name, scoredVersion)
    const getNotFound = (a) => a.parsed?.ok === false && a.parsed?.data?.code === 404
    if (getNotFound(attempt)) {
      const latest = await getNpmView(pkg.name)
      // The version npm reports goes into the next command, so it is held to the same rule as the package's own.
      const published =
        typeof latest.parsed === "string" && getIsPackageSpec(pkg.name, latest.parsed)
          ? latest.parsed
          : undefined
      if (published === undefined) {
        // Never published at all (npm says E404) is the only "nothing to score"; anything else is a
        // lookup that did not work.
        if (!getIsNpmNotFound(latest)) emitLookupFailure(latest)
        emit({ ok: true, data: { unpublished: true, requestedVersion: pkg.version } })
        process.exit(0)
      }
      scoredVersion = published
      attempt = await score(pkg.name, scoredVersion)
    }

    if (attempt.spawnError !== undefined) {
      emit({
        ok: false,
        message: "Spawn Error",
        cause: attempt.spawnError,
        data: { code: attempt.spawnError },
      })
    } else if (attempt.parsed === undefined) {
      emit({
        ok: false,
        message: "Unparseable Output",
        cause: (attempt.stderr || attempt.raw || "").slice(0, 500),
      })
    } else if (attempt.parsed.ok !== true) {
      emit(attempt.parsed)
    } else {
      const data = {
        package: pkg.name,
        purl: attempt.parsed.data?.purl,
        requestedVersion: pkg.version,
        scoredVersion,
        alerts: flatten(attempt.parsed.data ?? {}),
      }
      writeCached(CACHE_DIR, pkg.name, scoredVersion, data, Date.now())
      emit({ ok: true, data })
    }
  } catch (error) {
    if (!(error instanceof NetworkGuardError)) throw error
    // The guard gave up: a rate limit that outlasted the retries keeps Socket's own answer, a timeout names the host.
    emit(
      error.code === "rate-limited" && lastScore?.parsed !== undefined
        ? { ...lastScore.parsed, cause: error.message }
        : {
            ok: false,
            message: error.code === "timeout" ? "Network Timeout" : "Socket API error",
            cause: error.message,
            data: { code: error.code === "timeout" ? "ETIMEDOUT" : 429 },
          },
    )
  }
}
