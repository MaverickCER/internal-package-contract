// Two contract runs in one checkout take turns: the second waits for the first, a dead run's lock is taken over,
// and a run that waits too long stops with what to do next.
import { spawn } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { hostname, tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { afterEach, beforeEach, expect, it } from "vitest"
import {
  acquireRunLock,
  createLockFile,
  DEFAULT_WAIT_MINUTES,
  LOCK_PATH,
  lockWaitMinutes,
  RELEASE_SIGNALS,
} from "../scripts/run-lock.mjs"

let cwd: string
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-lock-"))
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))

const lockFile = () => path.join(cwd, LOCK_PATH)
const plant = (holder: unknown) => {
  mkdirSync(path.dirname(lockFile()), { recursive: true })
  writeFileSync(lockFile(), JSON.stringify(holder))
}

it("takes the lock with this process's id, and release removes it", async () => {
  const release = await acquireRunLock(cwd)
  expect(JSON.parse(readFileSync(lockFile(), "utf8"))).toMatchObject({
    pid: process.pid,
    host: hostname(),
  })
  release()
  expect(existsSync(lockFile())).toBe(false)
  release()
})

it("takes over a lock whose process is gone, or that cannot be read", async () => {
  for (const stale of [
    { pid: 2 ** 22 + 12_345, host: hostname(), startedAt: "x" },
    "not json",
    { pid: "1" },
  ]) {
    plant(stale)
    const release = await acquireRunLock(cwd, { waitMinutes: 0 })
    expect(JSON.parse(readFileSync(lockFile(), "utf8")).pid).toBe(process.pid)
    release()
  }
})

it("waits for a live holder, naming it once, then stops with the next step", async () => {
  plant({
    pid: process.pid,
    host: hostname(),
    startedAt: "2026-12-23T00:00:00.000Z",
    command: "bin/contract.mjs --scope auto",
  })
  const said: string[] = []
  let clock = 0
  const attempt = acquireRunLock(cwd, {
    waitMinutes: 1,
    pollMs: 1,
    say: (line) => said.push(line),
    now: () => (clock += 20_000),
  })
  const who = `pid ${String(process.pid)} on ${hostname()}, running "bin/contract.mjs --scope auto" since 2026-12-23T00:00:00.000Z`
  await expect(attempt).rejects.toThrow(
    `Another contract run (${who}) still holds ${LOCK_PATH} after 1 minutes. Let it finish or stop it, then run again; if no such run exists, delete ${LOCK_PATH}. Set the wait with --lock-wait <minutes>.`,
  )
  expect(said).toEqual([
    `[contract] waiting up to 1 minutes for the contract run already going in this checkout (${who}).\n`,
  ])
})

it("records the command that holds the lock", async () => {
  const release = await acquireRunLock(cwd)
  expect(JSON.parse(readFileSync(lockFile(), "utf8")).command).toBe(process.argv.slice(1).join(" "))
  release()
})

it("reads the wait from --lock-wait, then IPC_LOCK_WAIT_MINUTES, else 30 minutes", () => {
  expect(DEFAULT_WAIT_MINUTES).toBe(30)
  expect(lockWaitMinutes([], {})).toBe(30)
  expect(lockWaitMinutes([], { IPC_LOCK_WAIT_MINUTES: "" })).toBe(30)
  expect(lockWaitMinutes([], { IPC_LOCK_WAIT_MINUTES: "5" })).toBe(5)
  expect(lockWaitMinutes(["--lock-wait", "0"], { IPC_LOCK_WAIT_MINUTES: "5" })).toBe(0)
  expect(lockWaitMinutes(["--lock-wait=12"], {})).toBe(12)
  expect(() => lockWaitMinutes(["--lock-wait", "soon"], {})).toThrow(
    'The lock wait must be a whole number of minutes, such as 5, not "soon" (set by --lock-wait). Set it to one.',
  )
  expect(() => lockWaitMinutes([], { IPC_LOCK_WAIT_MINUTES: "1.5" })).toThrow(
    "(set by IPC_LOCK_WAIT_MINUTES)",
  )
  expect(() => lockWaitMinutes(["--lock-wait"], {})).toThrow('not ""')
})

it("leaves a lock a later run took after this one", async () => {
  const release = await acquireRunLock(cwd)
  plant({ pid: process.pid + 1, host: hostname(), startedAt: "later" })
  release()
  expect(existsSync(lockFile())).toBe(true)
})

it("two processes at once take turns, never holding it together", async () => {
  const lock = path.resolve(import.meta.dirname, "..", "scripts", "run-lock.mjs")
  const log = path.join(cwd, "log")
  const run = (name: string) =>
    new Promise<number | null>((resolve) => {
      const child = spawn(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import { appendFileSync } from "node:fs"
           const { acquireRunLock } = await import(${JSON.stringify(pathToFileURL(lock).href)})
           const release = await acquireRunLock(${JSON.stringify(cwd)}, { pollMs: 10 })
           appendFileSync(${JSON.stringify(log)}, "${name}+")
           await new Promise((r) => setTimeout(r, 300))
           appendFileSync(${JSON.stringify(log)}, "${name}-")
           release()`,
        ],
        { stdio: "inherit" },
      )
      child.on("exit", resolve)
    })
  expect(await Promise.all([run("a"), run("b")])).toEqual([0, 0])
  expect(["a+a-b+b-", "b+b-a+a-"]).toContain(readFileSync(log, "utf8"))
  expect(existsSync(lockFile())).toBe(false)
})

it("creates the lock whole or not at all, so a reader never finds it half written, and leaves no scratch file", () => {
  const file = lockFile()
  mkdirSync(path.dirname(file), { recursive: true })
  expect(createLockFile(file, '{"pid":1}\n')).toBe(true)
  expect(readFileSync(file, "utf8")).toBe('{"pid":1}\n')
  expect(createLockFile(file, '{"pid":2}\n')).toBe(false)
  expect(readFileSync(file, "utf8")).toBe('{"pid":1}\n')
  expect(readdirSync(path.dirname(file))).toEqual([path.basename(file)])
})

// Windows has no signals a process can catch: Node's kill() ends the process outright, so nothing can release the
// lock, and "takes over a lock whose process is gone" covers the next run there.
it.skipIf(process.platform === "win32").each(["SIGINT", "SIGTERM", "SIGHUP"] as const)(
  "releases the lock on %s, then lets the signal end the process",
  async (signal) => {
    expect(RELEASE_SIGNALS).toContain(signal)
    const lock = path.resolve(import.meta.dirname, "..", "scripts", "run-lock.mjs")
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const { acquireRunLock } = await import(${JSON.stringify(pathToFileURL(lock).href)})
         await acquireRunLock(${JSON.stringify(cwd)}, { pollMs: 10 })
         console.log("held")
         setInterval(() => {}, 1000)`,
      ],
      { stdio: ["ignore", "pipe", "inherit"] },
    )
    await new Promise<void>((resolve) => child.stdout.once("data", () => resolve()))
    expect(existsSync(lockFile())).toBe(true)
    const ended = new Promise<NodeJS.Signals | null>((resolve) =>
      child.on("exit", (_code, how) => resolve(how)),
    )
    child.kill(signal)
    expect(await ended).toBe(signal)
    expect(existsSync(lockFile())).toBe(false)
  },
)
