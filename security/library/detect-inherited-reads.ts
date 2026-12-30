// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `detectInheritedReads`: finds the places where a package's own source reads a property that no
 * object owns, so that a polluted `Object.prototype` would answer it.
 *
 * Lifted from a package's own inherited-options tests.
 */
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Case, CaseResult } from "../types.js"
import { describeThrown, getGuarded, measure, settle, capturePrototypes } from "./util.js"

/** One valid call of the package, run with the recording accessors installed. */
export interface InheritedReadCall {
  /** A short, unique name for the call, such as `"parseConfig"`. It becomes part of the case id. */
  readonly name: string
  /** Makes the call with valid arguments. It may return a promise. */
  run(): unknown
}

/** What `detectInheritedReads` takes. */
export interface DetectInheritedReadsOptions {
  /** The property names to watch, from `listDeclaredNames(srcDir)`. */
  readonly names: readonly string[]
  /** Valid calls of the package's public functions. Reads are found only on the paths these calls reach. */
  readonly calls: readonly InheritedReadCall[]
  /** Absolute directories of the package's own source. A read counts when its first stack frame is under one. */
  readonly ownRoots: readonly string[]
  /**
   * `Error.stackTraceLimit` during the run. The default is 200, so a read deep in a call chain still has a
   * frame. The original value is restored afterwards.
   */
  readonly stackTraceLimit?: number
  /** A wall-clock guard, in milliseconds, against a call that never settles. Default 30,000. */
  readonly settleMs?: number
}

const SOURCES = ["ASVS v5.0.0 15.3.6", "CWE-1321"] as const

/** @returns the path and line of a stack frame line, or `undefined` when the line has none. */
function getFrameOf(line: string): { readonly file: string; readonly line: number } | undefined {
  const match = /^\s*at (?:.*? \()?(.+?):(\d+):\d+\)?\s*$/u.exec(line)
  if (match === null) return undefined
  let file = match[1] as string
  if (file.startsWith("file://")) {
    try {
      file = fileURLToPath(file)
    } catch {
      return undefined
    }
  }
  return { file, line: Number(match[2]) }
}

/**
 * One case for each call. The case puts a recording accessor on `Object.prototype` for each name, runs
 * the call twice (once with the accessors hidden from `for…in` and once visible to it) and lists each
 * read that reached the prototype from `ownRoots`, by `file:line`.
 *
 * The accessor answers `undefined` and a write defines an own property on the object written to, so the
 * call behaves as on a clean prototype. Every accessor is removed and every prototype restored in a
 * `finally`, even when the call throws.
 *
 * What it sees, and what it cannot:
 *
 * - **Coverage.** It sees only the reads the valid calls reach. A path the calls do not take is not
 *   checked. Builder methods, which a call chain reaches only when a call uses them, are the known example.
 * - **Stack frames.** A site is the first stack frame after the accessor, so it depends on V8's frame
 *   format and on source paths that match `ownRoots`. The run raises `Error.stackTraceLimit` and
 *   restores it. A read inside a dependency, or one whose frame is outside `ownRoots`, is not counted.
 * - **`in`.** `"x" in options` consults the prototype chain without calling an accessor, and
 *   `Object.prototype` has no `Proxy` in its chain to trap it. The detector cannot see `in`, so use
 *   `listPollutionCases`, which plants data values and compares outcomes.
 * - **`for…in`.** The second pass makes each accessor enumerable, so a `for…in` loop lists the name and
 *   a read of its value is recorded. A loop that only looks at the key is not recorded.
 * - **Spread and `Object.keys`.** These copy own properties only, so inherited names never reach them.
 * - **Keyed lookups.** A lookup keyed by data (`table[key]`) with a key like `"constructor"` is not a
 *   fixed-name read. Use `listPollutionCases({ keyedLookups })`.
 * - **Platform names.** Names such as `headers` and `method` count here, because only reads made from
 *   the package's own source count. `listPollutionCases` leaves them out of planting for a different reason.
 *
 * @param options - the names, the valid calls and the source roots.
 * @returns one case per call, in the category `prototype-pollution`.
 * @example
 * ```ts
 * const cases = detectInheritedReads({
 *   names: await listDeclaredNames(srcDir),
 *   calls: [{ name: "parse", run: () => parse({ strict: true }) }],
 *   ownRoots: [srcDir],
 * })
 * ```
 */
export function detectInheritedReads(options: DetectInheritedReadsOptions): Case[] {
  const roots = options.ownRoots.map((root) => path.resolve(root))
  const limit = options.stackTraceLimit ?? 200
  const guard = options.settleMs ?? 30_000
  return options.calls.map((call) => ({
    id: `prototype-pollution/inherited-reads-${call.name}`,
    category: "prototype-pollution" as const,
    sources: SOURCES,
    run: (): Promise<CaseResult> =>
      getGuarded(async () => {
        const found = new Set<string>()
        const unattributed = new Set<string>()
        let recording = false
        const record = (name: string, stack: string | undefined): void => {
          // Reading an absent name inside this function would call the accessor again.
          if (recording) return
          recording = true
          try {
            attribute(name, stack)
          } finally {
            recording = false
          }
        }
        const attribute = (name: string, stack: string | undefined): void => {
          const frames = (stack ?? "")
            .split("\n")
            .slice(1)
            .filter((line) => /^\s*at /u.test(line))
          // Frame 0 is the accessor itself. Frame 1 is the code that read the name.
          const reader = frames[1]
          if (reader === undefined) {
            unattributed.add(name)
            return
          }
          const frame = getFrameOf(reader)
          if (frame === undefined) return
          const file = path.resolve(frame.file)
          if (file.includes(`${path.sep}node_modules${path.sep}`)) return
          const root = roots.find((candidate) => file.startsWith(candidate + path.sep))
          if (root !== undefined)
            found.add(
              `${path.basename(root)}/${path.relative(root, file)}:${String(frame.line)} ${name}`,
            )
        }
        const snapshot = capturePrototypes()
        const previousLimit = Error.stackTraceLimit
        let threw: string | undefined
        try {
          Error.stackTraceLimit = limit
          for (const enumerable of [false, true]) {
            for (const name of options.names) {
              if (Object.hasOwn(Object.prototype, name)) continue
              try {
                Object.defineProperty(Object.prototype, name, {
                  configurable: true,
                  enumerable,
                  get(): undefined {
                    record(name, new Error().stack)
                    return undefined
                  },
                  set(this: object, value: unknown): void {
                    Object.defineProperty(this, name, {
                      value,
                      writable: true,
                      enumerable: true,
                      configurable: true,
                    })
                  },
                })
              } catch {
                // A frozen or sealed prototype refuses new names. The names that were added still count.
              }
            }
            try {
              const outcome = await settle(measure(call.run), guard)
              if (outcome.threw)
                threw = `${describeThrown(outcome.thrown)} (${enumerable ? "enumerable" : "hidden"} accessors)`
            } finally {
              snapshot.restore()
            }
          }
        } finally {
          Error.stackTraceLimit = previousLimit
          snapshot.restore()
        }
        if (found.size > 0 || unattributed.size > 0 || threw !== undefined) {
          const parts: string[] = []
          if (found.size > 0) {
            const sites = [...found].sort()
            parts.push(
              `${String(sites.length)} read(s) of a property the object does not own reached Object.prototype from the package's own source: ${sites.slice(0, 20).join(", ")}${sites.length > 20 ? ", …" : ""}`,
            )
          }
          if (unattributed.size > 0)
            parts.push(
              `${String(unattributed.size)} read(s) had no stack frame to attribute (${[...unattributed].sort().slice(0, 10).join(", ")})`,
            )
          if (threw !== undefined)
            parts.push(`the valid call threw with the accessors installed: ${threw}`)
          return {
            ok: false,
            observed: `${call.name}: ${parts.join("; ")}`,
            fix: "Read own fields only: check `Object.hasOwn(options, name)` before the read, or copy the options into a null-prototype record at the boundary and read from that. If the call threw only with accessors installed, the code depends on an inherited value: find the read and give it an own default.",
          }
        }
        return { ok: true }
      }),
  }))
}
