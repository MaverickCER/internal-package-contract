// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The one place the network checks reach a host from: BranchProtection, CodeScanning, SecuritySocket and DocsLinks
// (scripts/check-branch-protection.mjs, code-scanning-alerts.mjs, socket-package-score.mjs, check-docs-links.mjs).
//
// What it gives a call:
// - A limiter per host. Calls to one host run at most `maxConcurrent` at a time and start at least `minIntervalMs`
//   apart, so parallel calls in a run stay inside the configured rate. A call that has to wait is deferred, never
//   dropped: it runs when its turn comes or the call fails with a message that says what to do.
// - Rate-limit answers honored. HTTP 429, and a 403 that says its quota is spent, are waited out and retried: the wait
//   is `Retry-After` (seconds or a date), else GitHub's `x-ratelimit-reset`, else a doubling backoff. A response with
//   `x-ratelimit-remaining: 0` holds every later call to that host until the reset, so the next call does not spend a
//   request on a refusal.
// - A time limit on every request (`AbortSignal.timeout`), with an error that names the host and the next step.
// - A result cache for one UTC day, so 20 parallel runs on the same day share one fetch. It is keyed by the day and the
//   request identity, lives in `node_modules/.cache/internal-package-contract/` (mode 0700, files 0600, each written
//   to a temp file and renamed), and keeps only an answer the caller accepts: a failure is never stored. The first
//   process to miss takes a lock file and fetches; the others wait for its answer and fetch for themselves only when
//   the lock holder gives none in time.
//
// CI never reads or writes the cache: a cache written by a workflow that ran pull-request code could be poisoned. A
// directory that someone else owns or others can write is not used (`getIsTrustedDir`, as for the Socket score cache).
//
// Every value comes from the caller's `env`, never from `process.env` here.

import spawn from "cross-spawn"
import { createHash } from "node:crypto"
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
} from "node:fs"
import path from "node:path"
import { getIsTrustedDir } from "./socket-score-cache.mjs"
import { writeFileAtomic } from "./write-file-atomic.mjs"

/** How long one request may take, in milliseconds. */
export const DEFAULT_TIMEOUT_MS = 30_000
/** How many times a rate-limited call is waited out and retried before it fails. */
export const DEFAULT_MAX_RETRIES = 5
/** The longest single wait a rate limit may ask for; a longer one fails with the time to run the check again. */
export const DEFAULT_MAX_WAIT_MS = 120_000
/** The first backoff when a rate limit names no wait; it doubles on each retry. */
export const DEFAULT_BACKOFF_MS = 1_000

/** The rate each host is held to: calls in flight and the gap between two starts. `*` covers any other host. */
export const HOST_LIMITS = Object.freeze({
  "api.github.com": Object.freeze({ maxConcurrent: 4, minIntervalMs: 250 }),
  "api.socket.dev": Object.freeze({ maxConcurrent: 2, minIntervalMs: 500 }),
  "registry.npmjs.org": Object.freeze({ maxConcurrent: 4, minIntervalMs: 100 }),
  "*": Object.freeze({ maxConcurrent: 4, minIntervalMs: 100 }),
})

/** The error a guarded call raises when it cannot finish; its message says what to do next. */
export class NetworkGuardError extends Error {
  /** @param {string} message @param {"timeout" | "rate-limited"} code */
  constructor(message, code) {
    super(message)
    this.name = "NetworkGuardError"
    this.code = code
  }
}

const getRealSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** @param {unknown} response @param {string} name @returns {string | undefined} a header value, from a fetch `Headers` or a plain object. */
function getHeaderOf(response, name) {
  const headers = /** @type {any} */ (response)?.headers ?? {}
  if (typeof headers.get === "function") return headers.get(name) ?? undefined
  const key = Object.keys(headers).find((candidate) => candidate.toLowerCase() === name)
  return key === undefined ? undefined : String(headers[key])
}

/**
 * How long a response asks the caller to wait before calling again.
 * @param {unknown} response - an object with `status` and `headers`.
 * @param {number} now - the time in milliseconds.
 * @param {number} attempt - the retry about to be made, from 0.
 * @param {number} backoffMs - the first backoff.
 * @returns {number | undefined} milliseconds to wait, or undefined when the response is not a rate-limit answer.
 */
export function getRateLimitWaitMs(response, now, attempt, backoffMs) {
  const status = /** @type {any} */ (response)?.status
  const remaining = getHeaderOf(response, "x-ratelimit-remaining")
  const retryAfter = getHeaderOf(response, "retry-after")
  const spent = status === 403 && (remaining === "0" || retryAfter !== undefined)
  if (status !== 429 && !spent) return undefined
  // Without a Retry-After both of these are NaN, so neither is taken.
  const seconds = Number(retryAfter)
  if (Number.isFinite(seconds) && retryAfter.trim() !== "") return Math.max(0, seconds * 1000)
  const date = Date.parse(retryAfter)
  if (!Number.isNaN(date)) return Math.max(0, date - now)
  const reset = Number(getHeaderOf(response, "x-ratelimit-reset"))
  if (Number.isFinite(reset) && reset > 0) return Math.max(0, reset * 1000 - now) + 1000
  return backoffMs * 2 ** attempt
}

class HostLimiter {
  constructor(limit, clock) {
    this.limit = limit
    this.clock = clock
    this.active = 0
    this.peak = 0
    this.queue = []
    this.nextStart = 0
    /** The times a rate-limit answer holds this host until. */
    this.holds = new Set()
  }

  /** Holds every call from starting before `until`. */
  block(until) {
    this.holds.add(until)
  }

  /**
   * Waits for `time`, or for this call's turn when that is later. The turn is reserved before the wait, so two calls
   * granted a slot together are spaced apart.
   */
  async waitUntil(time) {
    const now = this.clock.getNow()
    const startAt = Math.max(now, this.nextStart, time)
    this.nextStart = startAt + this.limit.minIntervalMs
    await this.clock.sleep(startAt - now)
  }

  /** @returns {Promise<() => void>} resolves with the release once a slot is free and the rate allows a start. */
  async acquire() {
    await new Promise((resolve) => {
      this.queue.push(resolve)
      this.getPump()
    })
    await this.waitUntil(0)
    // The loop also reaches a hold that an answer adds while this call waits. A hold that is over holds nothing back.
    for (const hold of this.holds) {
      if (hold > this.clock.getNow()) await this.waitUntil(hold)
    }
    return () => {
      this.active -= 1
      this.getPump()
    }
  }

  getPump() {
    for (const start of this.queue.splice(0, this.limit.maxConcurrent - this.active)) {
      this.active += 1
      this.peak = Math.max(this.peak, this.active)
      start()
    }
  }
}

/**
 * @typedef {{ maxConcurrent: number, minIntervalMs: number }} HostLimit
 * @typedef {{
 *   limits?: Record<string, HostLimit>,
 *   timeoutMs?: number,
 *   maxRetries?: number,
 *   maxWaitMs?: number,
 *   backoffMs?: number,
 *   sleep?: (ms: number) => Promise<void>,
 *   getNow?: () => number,
 * }} GuardOptions
 */

/**
 * @param {GuardOptions} [options]
 * @returns the guard: `request(host, run)` runs one call under the host's limiter, time limit and rate-limit handling.
 */
export function createGuard(options = {}) {
  const limits = options.limits ?? HOST_LIMITS
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS
  const backoffMs = options.backoffMs ?? DEFAULT_BACKOFF_MS
  const clock = { getNow: options.getNow ?? Date.now, sleep: options.sleep ?? getRealSleep }
  const limiters = new Map()

  function getLimiterFor(host) {
    let limiter = limiters.get(host)
    if (limiter === undefined) {
      limiter = new HostLimiter(limits[host] ?? limits["*"] ?? HOST_LIMITS["*"], clock)
      limiters.set(host, limiter)
    }
    return limiter
  }

  return {
    /** The most calls to `host` that ran at once. */
    peakConcurrency: (host) => limiters.get(host)?.peak ?? 0,

    /**
     * @template T
     * @param {string} host
     * @param {(signal: AbortSignal) => Promise<T>} run - makes one call and returns `{ status, headers, ... }`.
     * @returns {Promise<T>} the first answer that is not a rate-limit answer.
     */
    async request(host, run) {
      const limiter = getLimiterFor(host)
      // The last attempt answers or throws, so nothing follows the loop.
      for (const attempt of Array(maxRetries + 1).keys()) {
        const release = await limiter.acquire()
        const signal = AbortSignal.timeout(timeoutMs)
        let response
        try {
          response = await run(signal)
        } catch (error) {
          if (signal.aborted) {
            throw new NetworkGuardError(
              `${host} did not answer within ${timeoutMs < 1000 ? `${String(timeoutMs)} ms` : `${String(Math.round(timeoutMs / 1000))} seconds`}. Check that the network reaches ${host}, then run the check again; a slow host may need a second run.`,
              "timeout",
            )
          }
          throw error
        } finally {
          release()
        }
        const remaining = getHeaderOf(response, "x-ratelimit-remaining")
        const reset = Number(getHeaderOf(response, "x-ratelimit-reset"))
        if (remaining === "0" && Number.isFinite(reset)) limiter.block(reset * 1000)
        const wait = getRateLimitWaitMs(response, clock.getNow(), attempt, backoffMs)
        if (wait === undefined) return response
        if (wait > maxWaitMs || attempt === maxRetries) {
          throw new NetworkGuardError(
            `${host} is rate limiting and asks for ${String(Math.ceil(wait / 1000))} seconds more${attempt === maxRetries ? ` after ${String(maxRetries)} waits` : ""}. Run the check again in ${String(Math.ceil(wait / 1000))} seconds or later; a call with a signed-in account or token has a higher limit.`,
            "rate-limited",
          )
        }
        limiter.block(clock.getNow() + wait)
      }
    },
  }
}

/**
 * One HTTP request under the guard. The body is read inside the time limit.
 * @param {ReturnType<typeof createGuard>} guard
 * @param {string} url
 * @param {RequestInit} [init]
 * @param {typeof fetch} [fetchImpl] - a test seam; the global `fetch` otherwise.
 * @returns {Promise<{ status: number, ok: boolean, headers: Headers, text: string }>}
 */
export function getGuardedFetch(guard, url, init = {}, fetchImpl = globalThis.fetch) {
  return guard.request(new URL(url).host, async (signal) => {
    const response = await fetchImpl(url, { ...init, signal })
    return {
      status: response.status,
      ok: response.ok,
      headers: response.headers,
      text: await response.text(),
    }
  })
}

/**
 * Runs a command and collects its output. With `http`, `gh api --include` output is split into the status, the headers
 * and the body, so the guard reads `Retry-After` and `x-ratelimit-*`; output without a status line is the body alone,
 * and a failed call whose message names an HTTP status (`gh: ... (HTTP 403)`) carries that status.
 * @param {string} command
 * @param {string[]} args
 * @param {{ signal?: AbortSignal, cwd?: string, http?: boolean }} [options]
 * @returns {Promise<{ status: number | null, exitCode: number | null, headers: Record<string, string>, stdout: string, stderr: string, error?: Error }>}
 */
export function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      signal: options.signal,
      stdio: ["ignore", "pipe", "pipe"],
    })
    let stdout = ""
    let stderr = ""
    child.stdout?.on("data", (chunk) => (stdout += String(chunk)))
    child.stderr?.on("data", (chunk) => (stderr += String(chunk)))
    child.once("error", (error) => {
      if (options.signal?.aborted === true) reject(error)
      else resolve({ status: null, exitCode: null, headers: {}, stdout, stderr, error })
    })
    child.once("close", (exitCode) => {
      const split =
        options.http === true ? splitHttp(stdout, stderr) : { status: null, headers: {}, stdout }
      resolve({ ...split, exitCode, stderr })
    })
  })
}

function splitHttp(stdout, stderr) {
  const match = /^HTTP\/[\d.]+ (\d{3})[^\r\n]*\r?\n((?:[^\r\n]+\r?\n)*)\r?\n?/u.exec(stdout)
  if (match === null) {
    const named = /HTTP (\d{3})/u.exec(stderr)
    const status = named === null ? null : Number(named[1])
    // `gh` words a spent quota in its message; without headers, that is a 403 with nothing left.
    const spent = status === 403 && /rate limit/iu.test(stderr)
    return { status, headers: spent ? { "x-ratelimit-remaining": "0" } : {}, stdout }
  }
  const headers = Object.create(null)
  for (const line of match[2].split("\n")) {
    const colon = line.indexOf(":")
    if (colon > 0) headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim()
  }
  return { status: Number(match[1]), headers, stdout: stdout.slice(match[0].length) }
}

// The one-day result cache.

/** How long a process waits before it looks again for the answer another one is fetching. */
const LOCK_POLL_MS = 50

/** @param {Record<string, string | undefined>} env @returns {boolean} whether the caller runs in CI. */
function getInCi(env) {
  const ci = env["CI"]
  return (Boolean(ci) && ci !== "false" && ci !== "0") || env["GITHUB_ACTIONS"] === "true"
}

/** @param {number} now @returns {string} the UTC day, `YYYY-MM-DD`. */
export function getUtcDay(now) {
  return new Date(now).toISOString().slice(0, 10)
}

/**
 * @param {{ cwd: string, env: Record<string, string | undefined>, getNow?: () => number, sleep?: (ms: number) => Promise<void>, lockWaitMs?: number }} options
 * @returns the cache: `lookup(identity)`, `store(identity, value)` and `through(identity, run, accept)`; every one is
 *   a plain miss when the cache is off (CI, `IPC_NETWORK_CACHE=off`, no `node_modules`, an untrusted directory).
 */
export function createDayCache({
  cwd,
  env,
  getNow = Date.now,
  sleep = getRealSleep,
  lockWaitMs = 40_000,
}) {
  const disabled = getInCi(env) || env["IPC_NETWORK_CACHE"] === "off"
  const modules = path.join(cwd, "node_modules")
  const dir = path.join(modules, ".cache", "internal-package-contract")

  /** The directory when it may be used: made when absent, owned by this user, not writable by others. */
  function getUsableDir() {
    if (disabled || !existsSync(modules)) return undefined
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
    } catch {
      // Something else is in the way: the check below refuses a directory that is not there.
    }
    return getIsTrustedDir(dir) ? dir : undefined
  }

  function getFileFor(identity) {
    const day = getUtcDay(getNow())
    const hash = createHash("sha256").update(`${day}\0${identity}`).digest("hex")
    return { day, file: path.join(dir, `${day}-${hash}.json`) }
  }

  function read(identity) {
    if (getUsableDir() === undefined) return undefined
    const { day, file } = getFileFor(identity)
    try {
      const entry = JSON.parse(readFileSync(file).toString())
      return entry.day === day && entry.identity === identity && "value" in entry
        ? { value: entry.value }
        : undefined
    } catch {
      // No answer yet, or a damaged one: a miss.
    }
    return undefined
  }

  function write(identity, value) {
    if (getUsableDir() === undefined) return
    const { day, file } = getFileFor(identity)
    try {
      const entry = JSON.stringify({ day, identity, savedAt: getNow(), value })
      writeFileAtomic(file, entry, { mode: 0o600 })
      for (const name of readdirSync(dir)) {
        if (/^\d{4}-\d{2}-\d{2}-/u.test(name) && !name.startsWith(`${day}-`)) {
          unlinkSync(path.join(dir, name))
        }
      }
    } catch {
      // A read-only or full disk, or another process removed an old file first: the next run fetches again or removes
      // what is left. The cache only saves requests.
    }
  }

  /** Takes the lock file for one fetch; a lock older than `lockWaitMs` belongs to a process that died and is removed. */
  function takeLock(lock) {
    let taken = false
    try {
      if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > lockWaitMs) unlinkSync(lock)
      closeSync(openSync(lock, "wx", 0o600))
      taken = true
    } catch {
      // Another process is fetching this answer.
    }
    return taken
  }

  return {
    /** @returns {{ value: unknown } | undefined} today's stored answer, or undefined. */
    lookup: read,
    /** Stores `value` as today's answer. */
    store: write,
    /**
     * Today's answer for `identity`, fetched once across processes. `run` is called on a miss; its value is stored
     * only when `accept(value)` is true, so an error or a refusal is never replayed. A thrown error is not caught.
     * @template T
     * @param {string} identity - what the request is: the host, the path and anything else that changes the answer.
     * @param {() => Promise<T>} run
     * @param {(value: T) => boolean} accept
     * @returns {Promise<{ value: T, cached: boolean }>}
     */
    async through(identity, run, accept) {
      const hit = read(identity)
      if (hit !== undefined) return { value: /** @type {T} */ (hit.value), cached: true }
      const { file } = getFileFor(identity)
      const lock = `${file}.lock`
      const usable = getUsableDir() !== undefined
      const held = usable && takeLock(lock)
      if (usable && !held) {
        for (const wait of Array(Math.ceil(lockWaitMs / LOCK_POLL_MS)).fill(LOCK_POLL_MS)) {
          if (!existsSync(lock)) break
          await sleep(wait)
        }
        const shared = read(identity)
        if (shared !== undefined) return { value: /** @type {T} */ (shared.value), cached: true }
        // The holder gave no answer in time (it failed or died): fetch for this run rather than skip the call.
      }
      try {
        const value = await run()
        if (accept(value)) write(identity, value)
        return { value, cached: false }
      } finally {
        if (held) rmSync(lock, { force: true })
      }
    },
  }
}

/**
 * The guard and the cache a network script uses, built from the caller's environment.
 * @param {{ env: Record<string, string | undefined>, cwd?: string } & GuardOptions} options
 */
export function getNetworkContext({ env, cwd = process.cwd(), ...guardOptions }) {
  return {
    guard: createGuard(guardOptions),
    cache: createDayCache({ cwd, env, getNow: guardOptions.getNow, sleep: guardOptions.sleep }),
  }
}
