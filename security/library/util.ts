// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Shared helpers for the library runners: CPU timing, prototype snapshots, outcome fingerprints and
 * a wrapper that keeps a case from throwing.
 *
 * Imports only `node:` built-ins. Never reads `process.env`.
 */
import process from "node:process"
import { inspect } from "node:util"
import type { CaseResult } from "../types.js"

/**
 * @returns CPU milliseconds used by the current thread so far, or by the whole process where the
 *   runtime has no per-thread reading. CPU time does not grow when the machine is busy.
 * @example
 * ```ts
 * const before = getCpuNow()
 * doWork()
 * const used = getCpuNow() - before
 * ```
 */
export function getCpuNow(): number {
  // process.threadCpuUsage counts this thread only (Node 23.9 and later); a runtime without it reads the process.
  const usage =
    typeof process.threadCpuUsage === "function" ? process.threadCpuUsage() : process.cpuUsage()
  return (usage.user + usage.system) / 1000
}

/** What `measure` saw. */
export interface Measured extends Outcome {
  /** CPU milliseconds the call used. */
  readonly cpuMs: number
}

/**
 * @param work - the call to measure. A returned native promise is awaited, and a throw is caught.
 * @returns the CPU milliseconds the call used, what it returned or threw, and whether it threw.
 * @example
 * ```ts
 * const run = await measure(() => parse("x"))
 * run.cpuMs
 * ```
 */
export async function measure(work: () => unknown): Promise<Measured> {
  const start = getCpuNow()
  let threw = false
  let value: unknown
  let thrown: unknown
  try {
    const result = work()
    // A native promise is awaited as it is. Any other value is kept as it is: awaiting an object would read its
    // `then`, which a polluted prototype can answer.
    value = result instanceof Promise ? await result : result
  } catch (error) {
    threw = true
    thrown = error
  }
  // A null-prototype record: returned from an async function it is resolved by reading `then`, and a polluted
  // `Object.prototype.then` would otherwise hang the runner itself.
  return Object.assign(Object.create(null) as object, {
    cpuMs: getCpuNow() - start,
    threw,
    value,
    thrown,
  }) as Measured
}

/** The prototypes every runner snapshots and restores. */
const WATCHED: readonly object[] = [
  Object.prototype,
  Array.prototype,
  Function.prototype,
  String.prototype,
  Number.prototype,
  Boolean.prototype,
]

/** A snapshot of the watched prototypes. */
export interface PrototypeSnapshot {
  /** @returns what differs from the snapshot, one line per property. Empty when nothing changed. */
  listChanges(): string[]
  /** Puts every watched prototype back as it was in the snapshot. */
  restore(): void
}

const getSameDescriptor = (
  a: PropertyDescriptor | undefined,
  b: PropertyDescriptor | undefined,
): boolean =>
  a !== undefined &&
  b !== undefined &&
  a.configurable === b.configurable &&
  a.enumerable === b.enumerable &&
  a.writable === b.writable &&
  Object.is(a.value, b.value) &&
  a.get === b.get &&
  a.set === b.set

/**
 * @returns a snapshot of `Object.prototype`, `Array.prototype`, `Function.prototype`, `String.prototype`,
 *   `Number.prototype` and `Boolean.prototype`, with their own properties and descriptors.
 * @example
 * ```ts
 * const snap = capturePrototypes()
 * try { risky() } finally { snap.restore() }
 * ```
 */
export function capturePrototypes(): PrototypeSnapshot {
  const saved = WATCHED.map((target) => {
    const map = new Map<string | symbol, PropertyDescriptor>()
    for (const key of Reflect.ownKeys(target)) {
      const descriptor = Reflect.getOwnPropertyDescriptor(target, key)
      if (descriptor !== undefined) map.set(key, descriptor)
    }
    return { target, map }
  })
  return {
    listChanges() {
      const out: string[] = []
      for (const { target, map } of saved) {
        const label = Object.prototype.toString.call(target)
        for (const key of Reflect.ownKeys(target)) {
          const before = map.get(key)
          if (before === undefined) out.push(`${label}: added ${String(key)}`)
          else if (!getSameDescriptor(before, Reflect.getOwnPropertyDescriptor(target, key)))
            out.push(`${label}: changed ${String(key)}`)
        }
        for (const key of map.keys())
          if (Reflect.getOwnPropertyDescriptor(target, key) === undefined)
            out.push(`${label}: removed ${String(key)}`)
      }
      return out
    },
    restore() {
      for (const { target, map } of saved) {
        for (const key of Reflect.ownKeys(target))
          if (!map.has(key)) Reflect.deleteProperty(target, key)
        for (const [key, descriptor] of map)
          if (!getSameDescriptor(descriptor, Reflect.getOwnPropertyDescriptor(target, key)))
            Reflect.defineProperty(target, key, descriptor)
      }
    },
  }
}

/**
 * @param value - any value, including a hostile one.
 * @returns a string that is equal for equal outcomes. It never throws and reads a bounded part of the value.
 * @example
 * ```ts
 * fingerprint({ a: 1 }) === fingerprint({ a: 1 }) // true
 * ```
 */
export function fingerprint(
  value: unknown,
  depth = 0,
  seen: WeakSet<object> = new WeakSet(),
): string {
  try {
    switch (typeof value) {
      case "string":
        return JSON.stringify(value)
      case "number":
        return Object.is(value, -0) ? "-0" : String(value)
      case "bigint":
        return `${String(value)}n`
      case "symbol":
        return value.toString()
      case "function":
        return "function"
      case "undefined":
        return "undefined"
      case "boolean":
        return String(value)
      default:
    }
    if (value === null) return "null"
    const object = value as object
    if (seen.has(object)) return "[cycle]"
    if (depth > 4) return "[deep]"
    seen.add(object)
    if (object instanceof Error) return `${object.name}: ${object.message}`
    if (Array.isArray(object))
      return `[${object.map((item) => fingerprint(item, depth + 1, seen)).join(",")}]`
    const keys = Reflect.ownKeys(object).sort((a, b) => String(a).localeCompare(String(b)))
    return `{${keys.map((key) => `${String(key)}:${fingerprint((object as Record<string | symbol, unknown>)[key], depth + 1, seen)}`).join(",")}}`
  } catch {
    return "[unreadable]"
  }
}

/**
 * @param error - anything that was thrown.
 * @returns every text an observer of the error sees: name, message, stack, the `cause` chain, the error
 *   as JSON and `util.inspect` with depth 10. Never throws.
 * @example
 * ```ts
 * formatObservableText(new Error("boom")).includes("boom") // true
 * ```
 */
export function formatObservableText(error: unknown): string {
  const parts: string[] = []
  const walk = (current: unknown, level: number): void => {
    if (level > 5) return
    try {
      if (current instanceof Error) {
        parts.push(current.name, current.message, current.stack ?? "")
        walk(current.cause, level + 1)
      } else parts.push(String(current))
    } catch {
      parts.push("[unreadable]")
    }
  }
  walk(error, 0)
  try {
    parts.push(JSON.stringify(error) ?? "")
  } catch {
    parts.push("[unserializable]")
  }
  try {
    parts.push(inspect(error, { depth: 10 }))
  } catch {
    parts.push("[uninspectable]")
  }
  return parts.join("\n")
}

/**
 * @param thrown - anything that was thrown.
 * @returns a short, safe description of it.
 * @example
 * ```ts
 * describeThrown(new Error("x")) // "Error: x"
 * ```
 */
export function describeThrown(thrown: unknown): string {
  try {
    if (thrown instanceof Error) return `${thrown.name}: ${thrown.message.slice(0, 200)}`
    return `non-Error ${typeof thrown}: ${fingerprint(thrown).slice(0, 200)}`
  } catch {
    return "an unreadable thrown value"
  }
}

/**
 * @param work - a check that may throw.
 * @returns the check's result, or a failure result when it throws. A case never throws.
 * @example
 * ```ts
 * await guarded(async () => { throw new Error("x") }) // { ok: false, observed: "the check itself threw: Error: x", fix: "…" }
 * ```
 */
export function getGuarded(work: () => Promise<CaseResult>): Promise<CaseResult> {
  // The cases plant and restore values on shared prototypes, so two of them must never overlap: one case's
  // restore would put back another case's plant for good (a planted `then` then hangs every await). Cases
  // that share the process therefore run one after another, in the order they were started.
  const run = queue.then(() => getGuardedNow(work))
  queue = run.then(getNoop, getNoop)
  return run
}

let queue: Promise<unknown> = Promise.resolve()
const getNoop = (): void => undefined

async function getGuardedNow(work: () => Promise<CaseResult>): Promise<CaseResult> {
  try {
    return await work()
  } catch (error) {
    return {
      ok: false,
      observed: `the check itself threw: ${describeThrown(error)}`,
      fix: "Fix the adapter you gave the runner so it returns or throws a value the runner can read, then rerun. The package under test is not the cause when the adapter itself fails.",
    }
  }
}

/**
 * @param promise - the work to wait for.
 * @param ms - how long to wait, in wall-clock milliseconds. This is a liveness guard, not a performance budget.
 * @returns the work's result, or a rejection naming the wait when it never settles.
 * @example
 * ```ts
 * await settle(Promise.resolve(1), 1000) // 1
 * ```
 */
export function settle<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`did not settle within ${String(ms)} ms`)), ms)
  })
  return Promise.race([promise, guard]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

/** The outcome of one call, as the runners pass it to `getIsDocumentedFailure`. */
export interface Outcome {
  /** `true` when the call threw or rejected. */
  readonly threw: boolean
  /** What the call returned. `undefined` when it threw. */
  readonly value: unknown
  /** What the call threw. `undefined` when it returned. */
  readonly thrown: unknown
}

const ENGINE_ERRORS = [
  "TypeError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "EvalError",
  "URIError",
]

/**
 * The default `getIsDocumentedFailure`: a thrown `Error` that is not one of the engine's own error
 * classes (`TypeError`, `RangeError`, `ReferenceError`, `SyntaxError`, `EvalError`, `URIError`). A
 * package that throws engine errors on purpose, or that returns a `[data, error]` pair, passes its
 * own function.
 *
 * @param outcome - what the call did.
 * @returns `true` when the call threw an error the package documents.
 * @example
 * ```ts
 * getIsDocumentedFailureByDefault({ threw: true, value: undefined, thrown: new RangeError("x") }) // false
 * ```
 */
export function getIsDocumentedFailureByDefault(outcome: Outcome): boolean {
  if (!outcome.threw) return false
  const thrown = outcome.thrown
  return (
    thrown instanceof Error &&
    !ENGINE_ERRORS.includes(thrown.constructor.name) &&
    !ENGINE_ERRORS.includes(thrown.name)
  )
}
