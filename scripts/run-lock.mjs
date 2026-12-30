// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// One contract run at a time in a checkout. Two runs at once would write the same report, logs, scope file and
// baselines, and each could read the other's half-made state. The first run takes a lock file holding its pid; a
// second run waits for it to finish, then takes the lock itself. A lock whose process has died is taken over, so a
// crash or a killed run never blocks the next one. The lock file appears whole or not at all (it is written aside,
// then linked into place), so a run never reads another's half-written lock. It is released when the run ends, when
// the process exits, and on SIGINT, SIGTERM and SIGHUP, after which the signal ends the process as it would have.
//
// A run that waits holds whatever it runs inside. Under a slot scheduler (a job queue, a heavy-command wrapper),
// take the lock before the slot, or set a wait shorter than the slot's own limit with `--lock-wait <minutes>` or
// IPC_LOCK_WAIT_MINUTES, so the wait ends with this run's message rather than the scheduler's.

import { hostname } from "node:os"
import { linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"

/** Where the lock lives: inside node_modules, so it is per checkout and never committed. */
export const LOCK_PATH = "node_modules/.cache/internal-package-contract/contract.lock"

/** The signals that release the lock before they end the process. */
export const RELEASE_SIGNALS = Object.freeze(["SIGINT", "SIGTERM", "SIGHUP"])

/**
 * Creates `file` holding `body`, whole or not at all: the body is written to a scratch file beside it, which is then
 * linked to `file`. Linking fails when `file` exists, in one step, so two runs cannot both create it, and a reader
 * never sees it half written. The scratch file is always removed.
 * @param {string} file
 * @param {string} body
 * @returns {boolean} whether this call created the file; `false` when it already existed.
 */
export function createLockFile(file, body) {
  const scratch = `${file}.${String(process.pid)}.${Math.random().toString(36).slice(2)}`
  writeFileSync(scratch, body, { flag: "wx" })
  try {
    linkSync(scratch, file)
    return true
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "EEXIST") return false
    throw error
  } finally {
    rmSync(scratch, { force: true })
  }
}

/** How long, in minutes, a second run waits for the first before it stops and says so. */
export const DEFAULT_WAIT_MINUTES = 30

/**
 * @param {readonly string[]} argv
 * @param {Record<string, string | undefined>} env
 * @returns {number} the minutes to wait for another run: `--lock-wait`, else IPC_LOCK_WAIT_MINUTES, else 30.
 * @throws {Error} when the value set is not a whole number of minutes, 0 or more.
 */
export function lockWaitMinutes(argv, env) {
  const inline = argv.find((arg) => arg.startsWith("--lock-wait="))
  const index = argv.indexOf("--lock-wait")
  const fromFlag =
    inline?.slice("--lock-wait=".length) ?? (index === -1 ? undefined : (argv[index + 1] ?? ""))
  const value = fromFlag ?? (env["IPC_LOCK_WAIT_MINUTES"] || undefined)
  if (value === undefined) return DEFAULT_WAIT_MINUTES
  if (!/^\d+$/u.test(value)) {
    throw Object.assign(
      new Error(
        `The lock wait must be a whole number of minutes, such as 5, not "${value}" (set by ${fromFlag === undefined ? "IPC_LOCK_WAIT_MINUTES" : "--lock-wait"}). Set it to one.`,
      ),
      { usage: true },
    )
  }
  return Number(value)
}

/**
 * @param {number} pid
 * @returns {boolean} whether a process with this id is running on this machine.
 */
function getIsRunning(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it runs, as another user.
    return /** @type {NodeJS.ErrnoException} */ (error).code === "EPERM"
  }
}

/**
 * @param {string} file
 * @returns {{ pid: number, host: string, startedAt: string, command?: string } | undefined} the lock's holder, or undefined when the
 *   file is gone or unreadable (a damaged file, which is treated as stale; a lock is never seen half written).
 */
function getHolderOf(file) {
  try {
    const holder = JSON.parse(readFileSync(file, "utf8"))
    return Number.isInteger(holder?.pid) ? holder : undefined
  } catch {
    return undefined
  }
}

/**
 * Takes the checkout's contract lock, waiting while another live run holds it.
 * @param {string} cwd - the checkout.
 * @param {{ waitMinutes?: number, pollMs?: number, say?: (line: string) => void, now?: () => number }} [options]
 * @returns {Promise<() => void>} releases the lock; also released when the process exits, and on each of
 *   {@link RELEASE_SIGNALS}, which then ends the process.
 * @throws {Error} when the other run still holds the lock after `waitMinutes`.
 */
export async function acquireRunLock(cwd, options = {}) {
  const {
    waitMinutes = DEFAULT_WAIT_MINUTES,
    pollMs = 500,
    say = () => {},
    now = Date.now,
  } = options
  const file = path.join(cwd, LOCK_PATH)
  mkdirSync(path.dirname(file), { recursive: true })
  const mine = {
    pid: process.pid,
    host: hostname(),
    startedAt: new Date(now()).toISOString(),
    command: process.argv.slice(1).join(" "),
  }
  const deadline = now() + waitMinutes * 60_000
  let announced = false
  for (;;) {
    if (createLockFile(file, `${JSON.stringify(mine)}\n`)) break
    const holder = getHolderOf(file)
    const alive = holder !== undefined && (holder.host !== mine.host || getIsRunning(holder.pid))
    if (!alive) {
      rmSync(file, { force: true })
      continue
    }
    const who = `pid ${String(holder.pid)} on ${holder.host}, running "${holder.command ?? "an unknown command"}" since ${holder.startedAt}`
    if (now() >= deadline) {
      throw Object.assign(
        new Error(
          `Another contract run (${who}) still holds ${LOCK_PATH} after ${String(waitMinutes)} minutes. Let it finish or stop it, then run again; if no such run exists, delete ${LOCK_PATH}. Set the wait with --lock-wait <minutes>.`,
        ),
        { usage: true },
      )
    }
    if (!announced) {
      say(
        `[contract] waiting up to ${String(waitMinutes)} minutes for the contract run already going in this checkout (${who}).\n`,
      )
      announced = true
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
  let held = true
  /** @type {[NodeJS.Signals, () => void][]} */
  const onSignal = RELEASE_SIGNALS.map((signal) => [
    signal,
    () => {
      release()
      // With this listener gone, the signal does what it would have done without the lock: it ends the process.
      process.kill(process.pid, signal)
    },
  ])
  const release = () => {
    if (!held) return
    held = false
    process.off("exit", release)
    for (const [signal, handler] of onSignal) process.off(signal, handler)
    // Only this run's own lock is removed, never one a later run took after this one was presumed dead.
    if (getHolderOf(file)?.pid === mine.pid) rmSync(file, { force: true })
  }
  process.on("exit", release)
  for (const [signal, handler] of onSignal) process.on(signal, handler)
  return release
}
