import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  NetworkGuardError,
  getGuardedFetch,
  getRateLimitWaitMs,
  getUtcDay,
} from "../scripts/network-guard.mjs"
import {
  createDayCache,
  createGuard,
  getSettled,
  runCommand,
} from "./support/settled-network-guard.js"

const MODULE = path.resolve(__dirname, "../scripts/network-guard.mjs")

/** A clock whose `sleep` moves it forward, so a wait costs no real time and every wait is recorded. */
function getFakeClock(start = Date.UTC(2026, 11, 23, 12, 0, 0)) {
  const clock = { t: start, sleeps: [] as number[] }
  return {
    clock,
    getNow: () => clock.t,
    sleep: async (ms: number) => {
      clock.sleeps.push(ms)
      clock.t += ms
    },
  }
}

const reply = (status: number, headers: Record<string, string> = {}, body = "{}") =>
  new Response(body, { status, headers })

describe("the bound on the calls below", () => {
  it("passes on what a call settles with, and names one that never settles", async () => {
    expect(await getSettled("a call", Promise.resolve(1))).toBe(1)
    await expect(getSettled("a call", Promise.reject(new Error("no")))).rejects.toThrow("no")
    await expect(getSettled("a call", new Promise(() => {}), 10)).rejects.toThrow(
      "a call did not settle in 10 ms",
    )
  })
})

describe("a call that nothing holds back", () => {
  // First on purpose. A fake clock's waits take no event-loop turn, so a call still pending on the next turn is stuck,
  // and this says so at once instead of waiting out the test's time limit.
  const settle = <T>(call: Promise<T>) =>
    Promise.race([call, new Promise<"stuck">((resolve) => setImmediate(resolve, "stuck"))])
  const answer =
    (status: number, headers = {}) =>
    async () => ({ status, headers })

  it("answers, and lets the next call through when the slot is free", async () => {
    const { clock, getNow, sleep } = getFakeClock()
    const limits = { "*": { maxConcurrent: 1, minIntervalMs: 100 } }
    const guard = createGuard({ getNow, sleep, limits })
    const calls = [200, 404, 500].map((status) => guard.request("a.example", answer(status)))
    expect(await settle(Promise.all(calls))).toEqual(
      [200, 404, 500].map((status) => ({ status, headers: {} })),
    )
    expect(clock.sleeps).toEqual([0, 100, 100])
    expect(guard.peakConcurrency("a.example")).toBe(1)
    expect(guard.peakConcurrency("b.example")).toBe(0)
  })

  it("frees the slot when a call fails", async () => {
    const { getNow, sleep } = getFakeClock()
    const guard = createGuard({
      getNow,
      sleep,
      limits: { "*": { maxConcurrent: 1, minIntervalMs: 0 } },
    })
    const failed = guard.request("a.example", async () => {
      throw new Error("no route")
    })
    expect(await settle(failed.catch((error: unknown) => error))).toEqual(new Error("no route"))
    expect(await settle(guard.request("a.example", answer(200)))).toMatchObject({ status: 200 })
  })

  it("waits for each hold once, the ones added during a wait too, and then for none", async () => {
    const { clock, getNow, sleep } = getFakeClock()
    const guard = createGuard({
      getNow,
      sleep,
      limits: { "*": { maxConcurrent: 1, minIntervalMs: 10 } },
    })
    const answers = [answer(429, { "retry-after": "1" }), answer(429, { "retry-after": "2" })]
    const request = () => guard.request("a.example", () => (answers.shift() ?? answer(200))())
    expect(await settle(request())).toMatchObject({ status: 200 })
    expect(clock.sleeps).toEqual([0, 10, 990, 10, 1990])
    clock.t += 10
    expect(await settle(request())).toMatchObject({ status: 200 })
    expect(clock.sleeps.slice(5)).toEqual([0])
  })

  it("does not wait for a hold that ends now", async () => {
    const { clock, getNow, sleep } = getFakeClock()
    const guard = createGuard({
      getNow,
      sleep,
      limits: { "*": { maxConcurrent: 1, minIntervalMs: 10 } },
    })
    const reset = String(clock.t / 1000 + 1)
    const spent = answer(200, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset })
    await settle(guard.request("a.example", spent))
    clock.t += 1000
    expect(await settle(guard.request("a.example", answer(200)))).toMatchObject({ status: 200 })
    expect(clock.sleeps).toEqual([0, 0])
  })
})

describe("rate limits", () => {
  it("waits out a 429 with Retry-After seconds, then succeeds", async () => {
    const { clock, getNow, sleep } = getFakeClock()
    const began = clock.t
    const guard = createGuard({ getNow, sleep })
    const answers = [reply(429, { "retry-after": "3" }), reply(200, {}, '{"ok":true}')]
    const fetchImpl = (async () => answers.shift()) as unknown as typeof fetch
    const response = await getGuardedFetch(guard, "https://api.github.com/x", {}, fetchImpl)
    expect(response.status).toBe(200)
    expect(response.text).toBe('{"ok":true}')
    expect(answers).toHaveLength(0)
    expect(clock.t - began).toBe(3000)
  })

  it("waits out a 429 with a Retry-After date", async () => {
    const { clock, getNow, sleep } = getFakeClock()
    const guard = createGuard({ getNow, sleep })
    const date = new Date(clock.t + 7000).toUTCString()
    const answers = [reply(429, { "retry-after": date }), reply(200)]
    const fetchImpl = (async () => answers.shift()) as unknown as typeof fetch
    await getGuardedFetch(guard, "https://api.github.com/x", {}, fetchImpl)
    expect(clock.sleeps.some((ms) => ms >= 6000 && ms <= 7000)).toBe(true)
  })

  it("waits until GitHub's x-ratelimit-reset after a 403 with no quota left", async () => {
    const { clock, getNow, sleep } = getFakeClock()
    const guard = createGuard({ getNow, sleep })
    const reset = String(Math.ceil(clock.t / 1000) + 20)
    const answers = [
      reply(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset }),
      reply(200),
    ]
    const fetchImpl = (async () => answers.shift()) as unknown as typeof fetch
    const before = clock.t
    const response = await getGuardedFetch(guard, "https://api.github.com/x", {}, fetchImpl)
    expect(response.status).toBe(200)
    expect(clock.t - before).toBeGreaterThanOrEqual(20_000)
  })

  it("holds the next call to a host whose last answer left no quota", async () => {
    const { clock, getNow, sleep } = getFakeClock()
    const guard = createGuard({ getNow, sleep })
    const reset = String(Math.ceil(clock.t / 1000) + 30)
    const answers = [
      reply(200, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset }),
      reply(200),
    ]
    const fetchImpl = (async () => answers.shift()) as unknown as typeof fetch
    await getGuardedFetch(guard, "https://api.github.com/a", {}, fetchImpl)
    const before = clock.t
    await getGuardedFetch(guard, "https://api.github.com/b", {}, fetchImpl)
    expect(clock.t - before).toBeGreaterThanOrEqual(29_000)
  })

  it("backs off with a doubling wait when the answer names none", () => {
    expect(getRateLimitWaitMs({ status: 429, headers: {} }, 0, 0, 1000)).toBe(1000)
    expect(getRateLimitWaitMs({ status: 429, headers: {} }, 0, 2, 1000)).toBe(4000)
    expect(getRateLimitWaitMs({ status: 200, headers: {} }, 0, 0, 1000)).toBeUndefined()
    expect(getRateLimitWaitMs({ status: 403, headers: {} }, 0, 0, 1000)).toBeUndefined()
  })

  it("never drops a call: after the retries it fails and says when to run the check again", async () => {
    const { getNow, sleep } = getFakeClock()
    const guard = createGuard({ getNow, sleep, maxRetries: 2 })
    let calls = 0
    const fetchImpl = (async () => {
      calls += 1
      return reply(429, { "retry-after": "1" })
    }) as unknown as typeof fetch
    const failure = await getGuardedFetch(guard, "https://api.github.com/x", {}, fetchImpl).catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(NetworkGuardError)
    expect((failure as NetworkGuardError).code).toBe("rate-limited")
    expect((failure as Error).message).toContain("Run the check again")
    expect(calls).toBe(3)
  })

  it("fails at once, with the wait, when the host asks for longer than the limit allows", async () => {
    const { getNow, sleep } = getFakeClock()
    const guard = createGuard({ getNow, sleep, maxWaitMs: 5000 })
    const fetchImpl = (async () => reply(429, { "retry-after": "600" })) as unknown as typeof fetch
    const failure = await getGuardedFetch(guard, "https://api.github.com/x", {}, fetchImpl).catch(
      (error: unknown) => error as Error,
    )
    expect((failure as Error).message).toContain("600 seconds")
    expect((failure as Error).message).toContain("Run the check again in 600 seconds")
  })
})

describe("the per-host limiter", () => {
  it("never runs more calls to one host than maxConcurrent", async () => {
    const guard = createGuard({ limits: { "*": { maxConcurrent: 2, minIntervalMs: 0 } } })
    let active = 0
    let seen = 0
    const fetchImpl = (async () => {
      active += 1
      seen = Math.max(seen, active)
      await new Promise((resolve) => setTimeout(resolve, 15))
      active -= 1
      return reply(200)
    }) as unknown as typeof fetch
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        getGuardedFetch(guard, `https://example.org/${String(i)}`, {}, fetchImpl),
      ),
    )
    expect(results).toHaveLength(8)
    expect(seen).toBe(2)
    expect(guard.peakConcurrency("example.org")).toBe(2)
  })

  it("starts calls to one host at least minIntervalMs apart", async () => {
    // A virtual clock: a sleep is a timer on the clock's own time, and time moves to the earliest timer only when
    // every call has run as far as it can, so each call reads the time it really starts at.
    const clock = { t: Date.UTC(2026, 11, 23, 12, 0, 0) }
    const timers: { at: number; wake: () => void }[] = []
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        timers.push({ at: clock.t + ms, wake: resolve })
        setTimeout(() => {
          timers.sort((a, b) => a.at - b.at)
          const next = timers.shift()
          if (next === undefined) return
          clock.t = Math.max(clock.t, next.at)
          next.wake()
        }, 0)
      })
    const guard = createGuard({
      getNow: () => clock.t,
      sleep,
      limits: { "*": { maxConcurrent: 5, minIntervalMs: 100 } },
    })
    const starts: number[] = []
    const fetchImpl = (async () => {
      starts.push(clock.t)
      return reply(200)
    }) as unknown as typeof fetch
    await Promise.all(
      [1, 2, 3, 4].map((i) =>
        getGuardedFetch(guard, `https://example.org/${String(i)}`, {}, fetchImpl),
      ),
    )
    expect(starts).toHaveLength(4)
    const gaps = starts.slice(1).map((t, i) => t - starts[i]!)
    expect(gaps.every((gap) => gap >= 100)).toBe(true)
  })

  it("limits each host on its own", async () => {
    const guard = createGuard({ limits: { "*": { maxConcurrent: 1, minIntervalMs: 0 } } })
    let active = 0
    let seen = 0
    const fetchImpl = (async () => {
      active += 1
      seen = Math.max(seen, active)
      await new Promise((resolve) => setTimeout(resolve, 15))
      active -= 1
      return reply(200)
    }) as unknown as typeof fetch
    await Promise.all([
      getGuardedFetch(guard, "https://a.example.org/", {}, fetchImpl),
      getGuardedFetch(guard, "https://b.example.org/", {}, fetchImpl),
    ])
    expect(seen).toBe(2)
  })
})

describe("the time limit", () => {
  it("fails a request that does not answer, naming the host and the next step", async () => {
    const guard = createGuard({ timeoutMs: 30 })
    const fetchImpl = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason))
      })) as unknown as typeof fetch
    const failure = await getGuardedFetch(guard, "https://api.socket.dev/x", {}, fetchImpl).catch(
      (error: unknown) => error,
    )
    expect(failure).toBeInstanceOf(NetworkGuardError)
    expect((failure as NetworkGuardError).code).toBe("timeout")
    expect((failure as Error).message).toBe(
      "api.socket.dev did not answer within 30 ms. Check that the network reaches api.socket.dev, then run the check again; a slow host may need a second run.",
    )
  })

  it("names the limit in seconds from one second up", async () => {
    const guard = createGuard({ timeoutMs: 1000 })
    const fetchImpl = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason))
      })) as unknown as typeof fetch
    const failure = await getGuardedFetch(guard, "https://api.socket.dev/x", {}, fetchImpl).catch(
      (error: unknown) => error as Error,
    )
    expect((failure as Error).message).toContain("within 1 seconds")
  })

  it("passes other errors through unchanged", async () => {
    const guard = createGuard()
    const fetchImpl = (async () => {
      throw new Error("boom")
    }) as unknown as typeof fetch
    await expect(getGuardedFetch(guard, "https://example.org/", {}, fetchImpl)).rejects.toThrow(
      "boom",
    )
  })
})

describe("runCommand", () => {
  it("splits `gh api --include` output into status, headers and body", async () => {
    const out =
      "HTTP/2.0 429 Too Many Requests\\r\\nRetry-After: 2\\r\\nX-RateLimit-Remaining: 0\\r\\n\\r\\n[1]"
    const result = await runCommand(process.execPath, ["-e", `process.stdout.write("${out}")`], {
      http: true,
    })
    expect(result.status).toBe(429)
    expect(result.headers).toEqual({ "retry-after": "2", "x-ratelimit-remaining": "0" })
    expect(result.stdout).toBe("[1]")
  })

  it("reads the body alone when there is no status line, and the status a failed call names", async () => {
    const plain = await runCommand(process.execPath, ["-e", 'process.stdout.write("main")'], {
      http: true,
    })
    expect(plain.status).toBeNull()
    expect(plain.stdout).toBe("main")
    const failed = await runCommand(
      process.execPath,
      ["-e", 'process.stderr.write("gh: API rate limit exceeded (HTTP 403)"); process.exit(1)'],
      { http: true },
    )
    expect(failed.status).toBe(403)
    expect(failed.headers).toEqual({ "x-ratelimit-remaining": "0" })
    expect(failed.exitCode).toBe(1)
  })

  it("reports a command that cannot start", async () => {
    const result = await runCommand("ipc-no-such-command-xyz", [])
    expect(result.exitCode).toBeNull()
    expect(result.error).toBeInstanceOf(Error)
  })

  it("times out a command that does not finish", async () => {
    const guard = createGuard({ timeoutMs: 50 })
    await expect(
      guard.request("example.org", (signal) =>
        runCommand(process.execPath, ["-e", "setTimeout(() => {}, 5000)"], { signal }),
      ),
    ).rejects.toThrow(/did not answer within 50 ms/)
  })

  it("waits out a rate-limited command and retries it", async () => {
    const { clock, getNow, sleep } = getFakeClock()
    const began = clock.t
    const guard = createGuard({ getNow, sleep })
    const bodies = [
      "HTTP/2.0 429 Too Many Requests\\r\\nRetry-After: 4\\r\\n\\r\\n{}",
      "HTTP/2.0 200 OK\\r\\n\\r\\n[]",
    ]
    let call = 0
    const result = await guard.request("api.github.com", (signal) =>
      runCommand(process.execPath, ["-e", `process.stdout.write("${bodies[call++]}")`], {
        signal,
        http: true,
      }),
    )
    expect(result.status).toBe(200)
    expect(clock.t - began).toBe(4000)
  })
})

describe.skipIf(process.platform === "win32")("the one-day cache", () => {
  let cwd: string
  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), "ipc-network-cache-"))
    mkdirSync(path.join(cwd, "node_modules"))
  })
  afterEach(() => rmSync(cwd, { recursive: true, force: true }))

  const cacheDirectory = () => path.join(cwd, "node_modules", ".cache", "internal-package-contract")
  const getAlways = () => true

  it("answers a second call on the same day from the stored result", async () => {
    const { getNow } = getFakeClock()
    const cache = createDayCache({ cwd, env: {}, getNow })
    let runs = 0
    const run = async () => {
      runs += 1
      return { n: runs }
    }
    expect(await cache.through("GET https://api.github.com/a", run, getAlways)).toEqual({
      value: { n: 1 },
      cached: false,
    })
    expect(await cache.through("GET https://api.github.com/a", run, getAlways)).toEqual({
      value: { n: 1 },
      cached: true,
    })
    expect(runs).toBe(1)
  })

  it("keeps a different request apart", async () => {
    const { getNow } = getFakeClock()
    const cache = createDayCache({ cwd, env: {}, getNow })
    await cache.through("a", async () => 1, getAlways)
    expect((await cache.through("b", async () => 2, getAlways)).value).toBe(2)
  })

  it("misses on the next UTC day and drops the day before", async () => {
    const { clock, getNow } = getFakeClock(Date.UTC(2026, 11, 23, 23, 59, 0))
    const cache = createDayCache({ cwd, env: {}, getNow })
    let runs = 0
    const run = async () => ++runs
    await cache.through("a", run, getAlways)
    clock.t += 2 * 60_000
    expect(getUtcDay(clock.t)).toBe("2026-12-24")
    expect(await cache.through("a", run, getAlways)).toEqual({ value: 2, cached: false })
    const files = readdirSync(cacheDirectory())
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/^2026-12-24-[0-9a-f]{64}\.json$/)
  })

  it("never stores a failed fetch", async () => {
    const { getNow } = getFakeClock()
    const cache = createDayCache({ cwd, env: {}, getNow })
    await expect(
      cache.through("a", async () => Promise.reject(new Error("network down")), getAlways),
    ).rejects.toThrow("network down")
    expect(cache.lookup("a")).toBeUndefined()
    let runs = 0
    // A refusal the caller does not accept is not stored either.
    await cache.through(
      "a",
      async () => ({ status: 500, n: ++runs }),
      (v) => v.status === 200,
    )
    await cache.through(
      "a",
      async () => ({ status: 500, n: ++runs }),
      (v) => v.status === 200,
    )
    expect(runs).toBe(2)
    expect(readdirSync(cacheDirectory()).filter((name) => name.endsWith(".json"))).toHaveLength(0)
  })

  it("keeps no lock file after a failed fetch, so the next call fetches", async () => {
    const { getNow } = getFakeClock()
    const cache = createDayCache({ cwd, env: {}, getNow })
    await cache
      .through("a", async () => Promise.reject(new Error("x")), getAlways)
      .catch(() => undefined)
    expect(readdirSync(cacheDirectory())).toEqual([])
    expect((await cache.through("a", async () => 5, getAlways)).value).toBe(5)
  })

  it("keeps the directory at 0700 and a file at 0600, written through a temp name that is renamed away", async () => {
    const { getNow } = getFakeClock()
    const cache = createDayCache({ cwd, env: {}, getNow })
    await cache.through("a", async () => 1, getAlways)
    expect(statSync(cacheDirectory()).mode & 0o777).toBe(0o700)
    const [file] = readdirSync(cacheDirectory())
    expect(statSync(path.join(cacheDirectory(), file!)).mode & 0o777).toBe(0o600)
    expect(readdirSync(cacheDirectory()).some((name) => name.endsWith(".tmp"))).toBe(false)
  })

  it("is off in CI, with IPC_NETWORK_CACHE=off, without node_modules, and in an untrusted directory", async () => {
    const { getNow } = getFakeClock()
    const getRunsFor = async (cache: ReturnType<typeof createDayCache>) => {
      let runs = 0
      await cache.through("a", async () => ++runs, getAlways)
      await cache.through("a", async () => ++runs, getAlways)
      return runs
    }
    expect(await getRunsFor(createDayCache({ cwd, env: { CI: "true" }, getNow }))).toBe(2)
    expect(await getRunsFor(createDayCache({ cwd, env: { GITHUB_ACTIONS: "true" }, getNow }))).toBe(
      2,
    )
    expect(
      await getRunsFor(createDayCache({ cwd, env: { IPC_NETWORK_CACHE: "off" }, getNow })),
    ).toBe(2)
    expect(await getRunsFor(createDayCache({ cwd: path.join(cwd, "none"), env: {}, getNow }))).toBe(
      2,
    )
    mkdirSync(cacheDirectory(), { recursive: true })
    chmodSync(cacheDirectory(), 0o777)
    expect(await getRunsFor(createDayCache({ cwd, env: {}, getNow }))).toBe(2)
    expect(readdirSync(cacheDirectory())).toEqual([])
  })

  it("ignores a stored file that is not this day's answer for this request", async () => {
    const { getNow } = getFakeClock()
    const cache = createDayCache({ cwd, env: {}, getNow })
    await cache.through("a", async () => 1, getAlways)
    const [file] = readdirSync(cacheDirectory())
    writeFileSync(
      path.join(cacheDirectory(), file!),
      JSON.stringify({ day: "2020-01-01", identity: "a", value: 9 }),
    )
    expect(cache.lookup("a")).toBeUndefined()
    writeFileSync(path.join(cacheDirectory(), file!), "not json")
    expect(cache.lookup("a")).toBeUndefined()
  })

  /** Runs `through` in a child process: it counts its fetches in `counter` and prints the value it got. */
  function getChild(counter: string, delayMs: number) {
    const code = `
      import { appendFileSync } from "node:fs"
      import { createDayCache } from ${JSON.stringify(pathToFileURL(MODULE).href)}
      const cache = createDayCache({ cwd: ${JSON.stringify(cwd)}, env: {}, getNow: () => Date.UTC(2026, 11, 23, 12) })
      const { value, cached } = await cache.through("shared", async () => {
        appendFileSync(${JSON.stringify(counter)}, "fetch\\n")
        await new Promise((resolve) => setTimeout(resolve, ${String(delayMs)}))
        return "answer"
      }, () => true)
      process.stdout.write(JSON.stringify({ value, cached }))
    `
    return new Promise<{ value: string; cached: boolean }>((resolve, reject) => {
      import("node:child_process").then(({ spawn }) => {
        const proc = spawn(process.execPath, ["--input-type=module", "-e", code])
        let out = ""
        proc.stdout.on("data", (chunk) => (out += String(chunk)))
        proc.on("close", (status) =>
          status === 0 ? resolve(JSON.parse(out)) : reject(new Error(`exit ${String(status)}`)),
        )
      }, reject)
    })
  }

  it("shares one fetch between processes: a second process on the same day hits", async () => {
    const counter = path.join(cwd, "fetches.txt")
    const first = await getChild(counter, 0)
    const second = await getChild(counter, 0)
    expect(first).toEqual({ value: "answer", cached: false })
    expect(second).toEqual({ value: "answer", cached: true })
    expect(readFileSync(counter, "utf8")).toBe("fetch\n")
  })

  it("shares one fetch between parallel processes", async () => {
    const counter = path.join(cwd, "fetches.txt")
    const results = await Promise.all(Array.from({ length: 6 }, () => getChild(counter, 400)))
    expect(results.every((r) => r.value === "answer")).toBe(true)
    expect(readFileSync(counter, "utf8")).toBe("fetch\n")
    expect(results.filter((r) => !r.cached)).toHaveLength(1)
  })

  it("fetches for itself when a lock holder never answers", async () => {
    const { clock, getNow, sleep } = getFakeClock()
    const cache = createDayCache({ cwd, env: {}, getNow, sleep, lockWaitMs: 100 })
    await cache.through("warm", async () => 0, getAlways)
    const [warm] = readdirSync(cacheDirectory())
    // A lock left by a process that died, for an identity nobody stored.
    const { createHash } = await import("node:crypto")
    const hash = createHash("sha256")
      .update(`${getUtcDay(getNow())}\0stuck`)
      .digest("hex")
    const lock = path.join(cacheDirectory(), `${getUtcDay(getNow())}-${hash}.json.lock`)
    writeFileSync(lock, "")
    expect(existsSync(lock)).toBe(true)
    expect(warm).toBeDefined()
    expect((await cache.through("stuck", async () => 7, getAlways)).value).toBe(7)
    expect(clock.sleeps).toEqual([50, 50])
  })
})
