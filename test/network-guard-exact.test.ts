import { createHash } from "node:crypto"
import { EventEmitter } from "node:events"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import spawn from "cross-spawn"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NetworkGuardError, getRateLimitWaitMs } from "../scripts/network-guard.mjs"
import {
  createDayCache,
  createGuard,
  getNetworkContext,
  runCommand,
} from "./support/settled-network-guard.js"

vi.mock("cross-spawn", async (importOriginal) => {
  const original = await importOriginal<{ default: typeof spawn }>()
  return { default: vi.fn(original.default) }
})

const START = Date.UTC(2026, 11, 23, 12, 0, 0)

/** A clock whose `sleep` moves it forward, so a wait costs no real time and every wait is recorded. */
function getFakeClock() {
  const clock = { t: START, sleeps: [] as number[] }
  return {
    clock,
    getNow: () => clock.t,
    sleep: async (ms: number) => {
      clock.sleeps.push(ms)
      clock.t += ms
    },
  }
}

interface Answer {
  status: number
  headers?: Record<string, string | number> | Headers | null
}

/** Makes one guarded call that gets `answers` in turn, and says how it ended and what it waited for. */
async function getOutcome(answers: Answer[], options: Parameters<typeof createGuard>[0] = {}) {
  const { clock, getNow, sleep } = getFakeClock()
  const limits = { "*": { maxConcurrent: 1, minIntervalMs: 0 } }
  const guard = createGuard({ getNow, sleep, limits, ...options })
  const outcome = await guard
    .request("a.example", async () => answers.shift())
    .catch((error: unknown) => error)
  return { outcome, sleeps: clock.sleeps.filter((ms) => ms !== 0), guard, clock }
}

describe("getRateLimitWaitMs", () => {
  const getWait = (status: number, headers?: Answer["headers"]) =>
    getRateLimitWaitMs({ status, headers }, START, 1, 10)
  const seconds = START / 1000

  it.each([undefined, null])("finds no rate limit in a response that is %s", (response) => {
    expect(getRateLimitWaitMs(response, START, 0, 10)).toBeUndefined()
  })

  it.each([undefined, null, {}])("backs off when a 429 has the headers %s", (headers) => {
    expect(getWait(429, headers)).toBe(20)
  })

  it("reads a header whatever its case and place, from a plain object or from Headers", () => {
    expect(getWait(429, { Date: "today", "Retry-After": 3 })).toBe(3000)
    expect(getWait(429, new Headers({ "Retry-After": "3" }))).toBe(3000)
  })

  it("takes a 403 for a rate limit only with a spent quota or a Retry-After", () => {
    expect(getWait(403, { "retry-after": "2" })).toBe(2000)
    expect(getWait(403, { "x-ratelimit-remaining": "0" })).toBe(20)
    expect(getWait(403, { "x-ratelimit-remaining": "1" })).toBeUndefined()
    expect(getWait(403, new Headers())).toBeUndefined()
    expect(getWait(200, { "x-ratelimit-remaining": "0", "retry-after": "2" })).toBeUndefined()
  })

  it.each([
    ["0", 0],
    ["-5", 0],
    ["Wed, 23 Dec 2026 12:00:07 GMT", 7000],
    ["Wed, 23 Dec 2026 11:00:00 GMT", 0],
    ["", 20],
    [" ", 20],
    ["Infinity", 20],
    ["soon", 20],
  ])("reads the Retry-After %j as a wait of %d ms", (retryAfter, wait) => {
    expect(getWait(429, { "retry-after": retryAfter })).toBe(wait)
  })

  it.each([
    [String(seconds + 20), 21_000],
    [String(seconds - 20), 1000],
    ["0", 20],
    ["-1", 20],
    ["later", 20],
    ["Infinity", 20],
  ])("reads the reset time %j as a wait of %d ms", (reset, wait) => {
    expect(getWait(429, { "x-ratelimit-reset": reset })).toBe(wait)
  })
})

describe("a guard's limits", () => {
  it("waits up to two minutes and backs off from one second unless told otherwise", async () => {
    const waited = await getOutcome([
      { status: 429, headers: { "retry-after": "120" } },
      { status: 200 },
    ])
    expect(waited.outcome).toEqual({ status: 200 })
    expect(waited.sleeps).toEqual([120_000])
    const tooLong = await getOutcome([{ status: 429, headers: { "retry-after": "121" } }])
    expect(tooLong.outcome).toBeInstanceOf(NetworkGuardError)
    const backedOff = await getOutcome([{ status: 429 }, { status: 429 }, { status: 200 }])
    expect(backedOff.sleeps).toEqual([1000, 2000])
  })

  it("keeps to the longest wait and the first backoff it is given", async () => {
    const options = { maxWaitMs: 5000, backoffMs: 10 }
    const answers = () => [{ status: 429, headers: { "retry-after": "5" } }, { status: 200 }]
    expect((await getOutcome(answers(), options)).sleeps).toEqual([5000])
    expect((await getOutcome([{ status: 429 }, { status: 200 }], options)).sleeps).toEqual([10])
    const { outcome } = await getOutcome(
      [{ status: 429, headers: { "retry-after": "5.001" } }],
      options,
    )
    expect(outcome).toMatchObject({
      name: "NetworkGuardError",
      code: "rate-limited",
      message:
        "a.example is rate limiting and asks for 6 seconds more. Run the check again in 6 seconds or later; a call with a signed-in account or token has a higher limit.",
    })
  })

  it("says how many waits it made before it gave up", async () => {
    const limited = { status: 429, headers: { "retry-after": "1" } }
    const { outcome, sleeps } = await getOutcome([limited, limited, limited], { maxRetries: 2 })
    expect(sleeps).toEqual([1000, 1000])
    expect((outcome as Error).message).toBe(
      "a.example is rate limiting and asks for 1 seconds more after 2 waits. Run the check again in 1 seconds or later; a call with a signed-in account or token has a higher limit.",
    )
  })

  it("holds a host to the general limit when the given limits do not name it", async () => {
    const { clock, getNow, sleep } = getFakeClock()
    const guard = createGuard({ getNow, sleep, limits: {} })
    const calls = Array.from({ length: 5 }, () =>
      guard.request("a.example", async () => ({ status: 200 })),
    )
    await Promise.all(calls)
    expect(guard.peakConcurrency("a.example")).toBe(4)
    expect(Math.max(...clock.sleeps)).toBeGreaterThanOrEqual(100)
  })

  it.each([
    [{ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(START / 1000 + 30) }, [30_000]],
    [{ "x-ratelimit-remaining": "1", "x-ratelimit-reset": String(START / 1000 + 30) }, []],
    [{ "x-ratelimit-remaining": "0", "x-ratelimit-reset": "Infinity" }, []],
    [{ "x-ratelimit-remaining": "0" }, []],
  ])("after an answer with %j, the next call waits %j", async (headers, waits) => {
    const { guard, clock } = await getOutcome([{ status: 200, headers }])
    clock.sleeps.length = 0
    await guard.request("a.example", async () => ({ status: 200 }))
    expect(clock.sleeps.filter((ms) => ms !== 0)).toEqual(waits)
  })
})

describe("runCommand", () => {
  const runNode = (code: string, options?: Parameters<typeof runCommand>[2]) =>
    runCommand(process.execPath, ["-e", code], options)
  /** What `http` makes of a command that prints `stdout` and `stderr`. */
  const getHttp = (stdout: string, stderr = "") =>
    runNode(
      `process.stdout.write(${JSON.stringify(stdout)}); process.stderr.write(${JSON.stringify(stderr)})`,
      { http: true },
    )

  it("gives the output as it is without `http`, and the command no input", async () => {
    const reply = "HTTP/2.0 200 OK\r\nA: b\r\n\r\nbody"
    expect(await runNode(`process.stdout.write(${JSON.stringify(reply)})`)).toEqual({
      status: null,
      exitCode: 0,
      headers: {},
      stdout: reply,
      stderr: "",
    })
    const kind = await runNode(
      'const s = require("node:fs").fstatSync(0); process.stdout.write(String(s.isFIFO() || s.isSocket()))',
    )
    expect(kind.stdout).toBe("false")
  })

  it("runs the command in the directory it is given", async () => {
    const { stdout } = await runNode(
      'process.stdout.write(require("node:path").basename(process.cwd()))',
      {
        cwd: __dirname,
      },
    )
    expect(stdout).toBe(path.basename(__dirname))
  })

  it("reports a command that cannot start, even one that got no output streams", async () => {
    const missing = await runCommand("ipc-no-such-command-xyz", [])
    expect(missing).toEqual({
      status: null,
      exitCode: null,
      headers: {},
      stdout: "",
      // Windows' command interpreter adds a line of its own.
      stderr: expect.any(String),
      error: expect.any(Error),
    })
    // Node.js makes no streams when the system has no file handles left.
    const child = new EventEmitter()
    vi.mocked(spawn).mockImplementationOnce(() => child as unknown as ReturnType<typeof spawn>)
    const result = runCommand("node", [])
    const error = new Error("spawn EMFILE")
    child.emit("error", error)
    expect((await result).error).toBe(error)
  })

  it.each([
    ["HTTP/2 200 OK\nA: b\nC : d \n\nbody\n\nmore", 200, { a: "b", c: "d" }, "body\n\nmore"],
    ["HTTP/1.1 204\r\nA: b\r\n", 204, { a: "b" }, ""],
    ["HTTP/2.0 200 OK\r\n:odd\r\nplain\r\nA: b:c\r\n\r\nx", 200, { a: "b:c" }, "x"],
    ["note\nHTTP/2.0 200 OK\r\n\r\nx", null, {}, "note\nHTTP/2.0 200 OK\r\n\r\nx"],
  ])("splits %j", async (output, status, headers, stdout) => {
    const result = await getHttp(output)
    expect({ ...result, headers: { ...result.headers } }).toEqual({
      status,
      headers,
      stdout,
      stderr: "",
      exitCode: 0,
    })
  })

  it.each([
    ["gh: Not Found (HTTP 404)", 404, {}],
    ["HTTP 404: no such rate limit", 404, {}],
    ["gh: Forbidden (HTTP 403)", 403, {}],
    ["HTTP 403: API Rate Limit exceeded", 403, { "x-ratelimit-remaining": "0" }],
    ["no route to host", null, {}],
  ])("reads the status a failed call names in %j", async (stderr, status, headers) => {
    expect(await getHttp("out", stderr)).toEqual({
      status,
      headers,
      stdout: "out",
      stderr,
      exitCode: 0,
    })
  })
})

describe.skipIf(process.platform === "win32")("the one-day cache", () => {
  let cwd: string
  let directory: string
  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), "ipc-network-cache-exact-"))
    directory = path.join(cwd, "node_modules", ".cache", "internal-package-contract")
    mkdirSync(directory, { recursive: true, mode: 0o700 })
  })
  afterEach(() => {
    vi.useRealTimers()
    rmSync(cwd, { recursive: true, force: true })
  })

  const DAY = "2026-12-23"
  const getAlways = () => true
  const getFile = (identity: string) =>
    path.join(
      directory,
      `${DAY}-${createHash("sha256").update(`${DAY}\0${identity}`).digest("hex")}.json`,
    )
  const getCache = (options: Partial<Parameters<typeof createDayCache>[0]> = {}) =>
    createDayCache({ cwd, env: {}, getNow: () => START, ...options })

  it.each(["false", "0", ""])("is on when CI is %j", (ci) => {
    const cache = getCache({ env: { CI: ci } })
    cache.store("a", 1)
    expect(cache.lookup("a")).toEqual({ value: 1 })
  })

  it("is off when its directory cannot be made", async () => {
    rmSync(directory, { recursive: true })
    writeFileSync(directory, "in the way")
    const cache = getCache()
    expect(await cache.through("a", async () => 1, getAlways)).toEqual({ value: 1, cached: false })
    expect(cache.lookup("a")).toBeUndefined()
  })

  it("neither reads nor locks in a directory that others can write", async () => {
    getCache().store("a", "planted")
    chmodSync(directory, 0o777)
    const cache = getCache()
    expect(cache.lookup("a")).toBeUndefined()
    const names = await cache.through("a", async () => readdirSync(directory), getAlways)
    expect(names).toEqual({ value: [path.basename(getFile("a"))], cached: false })
  })

  it("does not wait for a lock in a directory that others can write", async () => {
    writeFileSync(`${getFile("a")}.lock`, "")
    chmodSync(directory, 0o777)
    const { clock, sleep } = getFakeClock()
    await getCache({ sleep }).through("a", async () => 1, getAlways)
    expect(clock.sleeps).toEqual([])
  })

  it.each([
    ["null", undefined],
    [JSON.stringify({ day: DAY, identity: "b", value: 1 }), undefined],
    [JSON.stringify({ day: "2026-12-22", identity: "a", value: 1 }), undefined],
    [JSON.stringify({ day: DAY, identity: "a" }), undefined],
    [JSON.stringify({ day: DAY, identity: "a", value: null }), { value: null }],
  ])("reads the stored entry %s", (entry, found) => {
    writeFileSync(getFile("a"), entry)
    expect(getCache().lookup("a")).toEqual(found)
  })

  it("removes only the files of other days when it stores", () => {
    for (const name of ["2026-12-22-a.json", "2026-12-22-a.json.lock", "x2026-12-22-a", "notes"])
      writeFileSync(path.join(directory, name), "")
    getCache().store("a", 1)
    expect(readdirSync(directory).sort()).toEqual(
      [path.basename(getFile("a")), "notes", "x2026-12-22-a"].sort(),
    )
  })

  it("holds a lock while it fetches, and is content when the lock is gone at the end", async () => {
    const lock = `${getFile("a")}.lock`
    const run = async () => {
      const locked = existsSync(lock)
      rmSync(lock, { force: true })
      return locked
    }
    expect(await getCache().through("a", run, getAlways)).toEqual({ value: true, cached: false })
  })

  describe("when another process holds the lock", () => {
    let lock: string
    beforeEach(() => {
      lock = `${getFile("a")}.lock`
      writeFileSync(lock, "")
    })

    it("waits for the lock to go, then shares the answer", async () => {
      const sleeps: number[] = []
      const sleep = async (ms: number) => {
        sleeps.push(ms)
        if (sleeps.length < 2) return
        getCache().store("a", "shared")
        rmSync(lock)
      }
      const cache = getCache({ sleep })
      const shared = await cache.through("a", async () => "own", getAlways)
      expect(shared).toEqual({ value: "shared", cached: true })
      expect(sleeps).toEqual([50, 50])
    })

    it("fetches for itself when the lock goes without an answer", async () => {
      const sleeps: number[] = []
      const sleep = async (ms: number) => {
        sleeps.push(ms)
        rmSync(lock)
      }
      const own = await getCache({ sleep }).through("a", async () => "own", getAlways)
      expect(own).toEqual({ value: "own", cached: false })
      expect(sleeps).toEqual([50])
    })

    it("leaves a lock that is still held in place after the wait", async () => {
      const { clock, sleep } = getFakeClock()
      const cache = getCache({ sleep, lockWaitMs: 120 })
      vi.useFakeTimers({ toFake: ["Date"], now: START })
      // Exactly as old as the wait: not stale yet.
      utimesSync(lock, (START - 120) / 1000, (START - 120) / 1000)
      expect(await cache.through("a", async () => 1, getAlways)).toEqual({
        value: 1,
        cached: false,
      })
      expect(clock.sleeps).toEqual([50, 50, 50])
      expect(existsSync(lock)).toBe(true)
    })

    it("takes over a lock older than the wait", async () => {
      const { clock, sleep } = getFakeClock()
      const cache = getCache({ sleep, lockWaitMs: 120 })
      vi.useFakeTimers({ toFake: ["Date"], now: START })
      utimesSync(lock, (START - 1000) / 1000, (START - 1000) / 1000)
      await cache.through("a", async () => 1, getAlways)
      expect(clock.sleeps).toEqual([])
      expect(existsSync(lock)).toBe(false)
    })
  })

  it("comes with the guard from one environment, both on the given clock and directory", async () => {
    const { clock, getNow, sleep } = getFakeClock()
    const { guard, cache } = getNetworkContext({ env: {}, cwd, getNow, sleep, backoffMs: 10 })
    cache.store("a", 1)
    expect(existsSync(getFile("a"))).toBe(true)
    const answers = [{ status: 429 }, { status: 200 }]
    await guard.request("a.example", async () => answers.shift())
    expect(clock.t).toBeGreaterThan(START)
    clock.sleeps.length = 0
    writeFileSync(`${getFile("b")}.lock`, "")
    await cache.through("b", async () => 1, getAlways)
    expect(new Set(clock.sleeps)).toEqual(new Set([50]))
    const off = getNetworkContext({ env: { CI: "true" }, cwd, getNow, sleep })
    expect(off.cache.lookup("a")).toBeUndefined()
  })
})
