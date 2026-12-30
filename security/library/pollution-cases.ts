// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 1, prototype pollution, behaviour side: `listPollutionCases` plants hostile inherited values and
 * compares outcomes, and `listStoreRoundTripCases` checks that a record read back from a store does not
 * pick up a polluted name.
 *
 * Lifted from env-cap's prototype-pollution runner, error-cap's lookup sweep and a
 * package's own built-in key tests. Every prototype a case touches is restored in a `finally`.
 */
import type { Case, CaseResult } from "../types.js"
import { BUILTIN_PROTOTYPE_NAMES } from "../corpora/builtin-prototype-names.js"
import {
  INHERITED_TRAP_KEYS,
  PLATFORM_INIT_NAMES,
  PROTOTYPE_KEY_PAYLOADS,
} from "../corpora/prototype-keys.js"
import {
  describeThrown,
  fingerprint,
  getGuarded,
  measure,
  settle,
  capturePrototypes,
} from "./util.js"

const SOURCES = ["ASVS v5.0.0 15.3.6", "CWE-1321"] as const
const ABSENT_KEY = "kit-absent-key"
const SENTINEL = "kit-polluted-value"

/** A data-keyed lookup of the package, such as a table, a registry or a store read. */
export interface KeyedLookup {
  /** A short, unique name, part of the case id. */
  readonly name: string
  /** Looks `key` up as data. It may return a promise. */
  findValue(key: string): unknown
}

/** What `listPollutionCases` takes. */
export interface PollutionCasesOptions {
  /**
   * Names to plant, from `listDeclaredNames(srcDir)`. Default `INHERITED_TRAP_KEYS`: `then`, `toJSON`,
   * `Symbol.toPrimitive` and the other names an engine reads on any value. `__proto__` is never planted.
   */
  readonly keys?: readonly (string | symbol)[]
  /**
   * Plants `PLATFORM_INIT_NAMES` as well. Default `false`: a value planted on `headers`, `method`, `body`
   * or another `RequestInit` and `ResponseInit` name changes the platform's own dictionary conversion,
   * whatever the package does. `detectInheritedReads` still covers those names, because it counts only
   * reads made from the package's own source.
   */
  readonly includePlatformNames?: boolean
  /**
   * The call to compare. It runs on a clean prototype first, then once for each plant. Pass primitive
   * inputs (a `string` where an object is expected, a `number`, a `boolean`) wherever the types allow:
   * a name planted on `String.prototype` is read from a string input. It returns the outcome to compare,
   * which must be the same on every run, so it must not hold random ids or times. A package whose decisions
   * are async returns them as a list (`async () => ["allow:", "deny:no-grant"]`): a list, a promise of one
   * or any plain value is compared by content.
   */
  run(): unknown
  /**
   * Feeds a parsed hostile JSON text to the package's merge, parse or copy function. After the call
   * `Object.prototype` and the other watched prototypes must be unchanged. The texts are
   * `PROTOTYPE_KEY_PAYLOADS`.
   */
  readonly acceptPayload?: (input: unknown) => unknown
  /**
   * Data-keyed lookups. Each is called with every name from `BUILTIN_PROTOTYPE_NAMES`, `then` and `toJSON`,
   * with no pollution, and must answer as it answers for the absent key `"kit-absent-key"`: never a found
   * value and never a function.
   *
   * This covers different ground from `detectInheritedReads`. The detector finds fixed-name reads that
   * fall through to the prototype. It cannot see a lookup keyed by data whose key is a built-in name,
   * because those names resolve to real functions without any pollution.
   */
  readonly keyedLookups?: readonly KeyedLookup[]
  /** A wall-clock guard, in milliseconds, against a call that never settles. Default 10,000. */
  readonly settleMs?: number
}

interface Plant {
  readonly label: string
  /** Makes the value. A function plant reports its calls through `record`. */
  make(record: () => void): unknown
}

const PLANTS: readonly Plant[] = [
  {
    label: "a function",
    make: (record) => () => {
      record()
      return undefined
    },
  },
  { label: "true", make: () => true },
  { label: '"full"', make: () => "full" },
  {
    label: "an object holding a function",
    make: (record) => ({
      run: () => {
        record()
      },
      toString: () => {
        record()
        return "x"
      },
    }),
  },
  { label: "an array", make: () => ["kit"] },
  { label: "a list of strings", make: () => ["reader", "viewer"] },
  { label: "an object with member and roles", make: () => ({ member: true, roles: ["reader"] }) },
  { label: '"allow"', make: () => "allow" },
]

interface Target {
  readonly label: string
  readonly object: object
  readonly enumerable: boolean
  readonly plants: number
}

const TARGETS: readonly Target[] = [
  { label: "Object.prototype", object: Object.prototype, enumerable: false, plants: PLANTS.length },
  {
    label: "Object.prototype (enumerable)",
    object: Object.prototype,
    enumerable: true,
    plants: PLANTS.length,
  },
  { label: "String.prototype", object: String.prototype, enumerable: false, plants: 2 },
  { label: "Number.prototype", object: Number.prototype, enumerable: false, plants: 2 },
  { label: "Boolean.prototype", object: Boolean.prototype, enumerable: false, plants: 2 },
  { label: "Array.prototype", object: Array.prototype, enumerable: false, plants: 2 },
]

const getOutcomeOf = (
  measured: { threw: boolean; value: unknown; thrown: unknown },
  replace?: string,
): string => {
  const text = measured.threw
    ? `threw ${describeThrown(measured.thrown)}`
    : `returned ${fingerprint(measured.value)}`
  return replace === undefined || replace === "" ? text : text.split(replace).join("<key>")
}

/**
 * Plants hostile values, one name and one call at a time, and checks the call still answers as it
 * does on a clean prototype.
 *
 * For each name there is one case. It records the clean outcome, then plants each hostile value on
 * `Object.prototype` (hidden from and visible to `for…in`), and on `String.prototype`,
 * `Number.prototype`, `Boolean.prototype` and `Array.prototype`.
 *
 * Restoring: before each plant the case snapshots the watched prototypes' own property descriptors, and
 * afterwards puts back every descriptor that changed and removes only names that were not there before.
 * A plant over a built-in such as `toString` therefore leaves the built-in in place for the rest of the run. The outcome must equal the clean one and a planted
 * function must never be called. A name the target already owns is not planted. Names that `RequestInit` and `ResponseInit` read are left out unless
 * `includePlatformNames` is set.
 *
 * Further cases, when their options are given: one for each `PROTOTYPE_KEY_PAYLOADS` text (no
 * prototype changes after the package consumes it), one for each `keyedLookups` entry, and the
 * unplanted `keyedLookups` check described on the option.
 *
 * @param options - the call to compare and what to plant.
 * @returns the cases, in the category `prototype-pollution`.
 * @example
 * ```ts
 * const cases = listPollutionCases({
 *   keys: await listDeclaredNames(srcDir),
 *   run: () => parse({ strict: true }),
 *   keyedLookups: [{ name: "registry", findValue: (key) => registry.get(key) }],
 * })
 * ```
 */
export function listPollutionCases(options: PollutionCasesOptions): Case[] {
  const guard = options.settleMs ?? 10_000
  const skip = new Set<string | symbol>(["__proto__"])
  if (options.includePlatformNames !== true) for (const name of PLATFORM_INIT_NAMES) skip.add(name)
  const keys = (options.keys ?? INHERITED_TRAP_KEYS).filter((key) => !skip.has(key))
  const cases: Case[] = []

  for (const key of new Set(keys)) {
    cases.push({
      id: `prototype-pollution/plant-${String(key)}`,
      category: "prototype-pollution",
      sources: SOURCES,
      run: () =>
        getGuarded(async (): Promise<CaseResult> => {
          const clean = getOutcomeOf(await settle(measure(options.run), guard))
          for (const target of TARGETS) {
            // A name the target already owns (`toString`, `map`, `length`) is a built-in. Replacing it tests the
            // engine and breaks the runner, and `keyedLookups` covers those names.
            if (Object.hasOwn(target.object, key)) continue
            for (const plant of PLANTS.slice(0, target.plants)) {
              let calls = 0
              const snapshot = capturePrototypes()
              let polluted: string
              try {
                Object.defineProperty(target.object, key, {
                  value: plant.make(() => {
                    calls += 1
                  }),
                  writable: true,
                  enumerable: target.enumerable,
                  configurable: true,
                })
                try {
                  polluted = getOutcomeOf(await settle(measure(options.run), guard))
                } catch (error) {
                  polluted = `did not finish: ${describeThrown(error)}`
                }
              } finally {
                snapshot.restore()
              }
              if (calls > 0)
                return {
                  ok: false,
                  observed: `with ${String(key)} planted on ${target.label} as ${plant.label}, the package called the planted function ${String(calls)} time(s)`,
                  fix: `Read ${String(key)} only as an own property (Object.hasOwn) or from a null-prototype copy made at the boundary. Never call a value found through the prototype.`,
                }
              if (polluted !== clean)
                return {
                  ok: false,
                  observed: `with ${String(key)} planted on ${target.label} as ${plant.label}, the outcome changed. Clean: ${clean.slice(0, 300)}. Planted: ${polluted.slice(0, 300)}`,
                  fix: `Find the read of ${String(key)} (run detectInheritedReads to list it) and read own fields only: Object.hasOwn, or copy the input into a null-prototype record before reading. For a string, number or boolean input, check the type before reading a field.`,
                }
            }
          }
          return { ok: true }
        }),
    })
  }

  if (options.acceptPayload !== undefined) {
    const accept = options.acceptPayload
    for (const payload of PROTOTYPE_KEY_PAYLOADS) {
      cases.push({
        id: `prototype-pollution/payload-${payload.id}`,
        category: "prototype-pollution",
        sources: SOURCES,
        run: () =>
          getGuarded(async (): Promise<CaseResult> => {
            const snapshot = capturePrototypes()
            let changes: string[]
            let leaked: boolean
            try {
              const input = JSON.parse(payload.json) as unknown
              await settle(
                measure(() => accept(input)),
                guard,
              )
              changes = snapshot.listChanges()
              leaked =
                ({} as Record<string, unknown>)["kitPolluted"] !== undefined ||
                ([] as unknown as Record<string, unknown>)["kitPolluted"] !== undefined
            } finally {
              snapshot.restore()
            }
            if (changes.length === 0 && !leaked) return { ok: true }
            return {
              ok: false,
              observed: `after the package consumed ${payload.json}, a built-in prototype changed: ${changes.slice(0, 5).join("; ") || "new objects inherit kitPolluted"}`,
              fix: "Refuse __proto__, constructor and prototype keys when merging or copying, or build the target with Object.create(null) and write own data properties only.",
            }
          }),
      })
    }
  }

  for (const entry of options.keyedLookups ?? []) {
    cases.push({
      id: `prototype-pollution/keyed-lookup-${entry.name}`,
      category: "prototype-pollution",
      sources: [
        "ASVS v5.0.0 15.3.6",
        "none: a data key that names a built-in Object.prototype member reads it with no pollution at all, so CWE-1321 (modifying the prototype) does not apply",
      ],
      run: () =>
        getGuarded(async (): Promise<CaseResult> => {
          const baseline = getOutcomeOf(
            await settle(
              measure(() => entry.findValue(ABSENT_KEY)),
              guard,
            ),
            ABSENT_KEY,
          )
          const bad: string[] = []
          for (const key of [...BUILTIN_PROTOTYPE_NAMES, "then", "toJSON"]) {
            const measured = await settle(
              measure(() => entry.findValue(key)),
              guard,
            )
            if (!measured.threw && typeof measured.value === "function") {
              bad.push(`${key}: returned a function`)
              continue
            }
            const got = getOutcomeOf(measured, key)
            if (got !== baseline) bad.push(`${key}: ${got.slice(0, 120)}`)
          }
          if (bad.length === 0) return { ok: true }
          return {
            ok: false,
            observed: `${entry.name}: looking up a built-in name answered differently from the absent key (${baseline.slice(0, 120)}): ${bad.slice(0, 5).join("; ")}${bad.length > 5 ? `; and ${String(bad.length - 5)} more` : ""}`,
            fix: "Look keys up with Object.hasOwn, or store the data in a Map or an Object.create(null) record, so a built-in name is an ordinary absent key.",
          }
        }),
    })
  }
  return cases
}

/** What `listStoreRoundTripCases` takes. */
export interface StoreRoundTripOptions {
  /**
   * Writes one record that has every required field and no `field`, and returns a handle that `read` accepts
   * (an id, a key or the record itself).
   */
  write(field: string): unknown
  /** Reads the record back through the package's store port, as the package's own code would. */
  read(handle: unknown): unknown
  /** The record type's optional fields. */
  readonly optionalFields: readonly string[]
  /** A wall-clock guard, in milliseconds, against a call that never settles. Default 10,000. */
  readonly settleMs?: number
}

/**
 * One case for each optional field. It writes a record without the field, plants the field's name on
 * `Object.prototype` (and on `String.prototype`, `Number.prototype` and `Boolean.prototype`), reads the
 * record back through the store port, and asserts the planted value does not show up on it.
 *
 * The fix this kit recommends: one boundary reader per record type, which copies own fields into
 * frozen null-prototype objects.
 *
 * @param options - how to write and read, and the optional fields.
 * @returns one case for each field, in the category `prototype-pollution`.
 * @example
 * ```ts
 * listStoreRoundTripCases({
 *   optionalFields: ["staff"],
 *   write: async (field) => store.put(recordWithout(field)),
 *   read: (id) => store.get(id as string),
 * })
 * ```
 */
export function listStoreRoundTripCases(options: StoreRoundTripOptions): Case[] {
  const guard = options.settleMs ?? 10_000
  return options.optionalFields.map((field) => ({
    id: `prototype-pollution/store-round-trip-${field}`,
    category: "prototype-pollution" as const,
    sources: SOURCES,
    run: () =>
      getGuarded(async (): Promise<CaseResult> => {
        const written = await settle(
          measure(() => options.write(field)),
          guard,
        )
        if (written.threw)
          return {
            ok: false,
            observed: `writing a record without ${field} threw: ${describeThrown(written.thrown)}`,
            fix: `Make write(field) store a valid record that lacks ${field}.`,
          }
        for (const target of [
          Object.prototype,
          String.prototype,
          Number.prototype,
          Boolean.prototype,
        ]) {
          if (Object.hasOwn(target, field)) continue
          const snapshot = capturePrototypes()
          let seen: unknown
          let readFailure: string | undefined
          try {
            Object.defineProperty(target, field, {
              value: SENTINEL,
              writable: true,
              enumerable: true,
              configurable: true,
            })
            const read = await settle(
              measure(() => options.read(written.value)),
              guard,
            )
            if (read.threw) readFailure = describeThrown(read.thrown)
            else if (typeof read.value !== "object" || read.value === null)
              readFailure = `read returned ${fingerprint(read.value)}, not a record`
            else seen = (read.value as Record<string, unknown>)[field]
          } finally {
            snapshot.restore()
          }
          if (readFailure !== undefined)
            return {
              ok: false,
              observed: `reading the record back while ${field} was planted failed: ${readFailure}`,
              fix: "Make read(handle) return the stored record, and make the store read tolerate an inherited name.",
            }
          if (seen !== undefined)
            return {
              ok: false,
              observed: `the record written without ${field} read back with ${field} = ${fingerprint(seen)} after ${Object.prototype.toString.call(target)} was polluted`,
              fix: "Add one boundary reader per record type that copies own fields (Object.hasOwn) into a frozen null-prototype object, and return only that from the store port.",
            }
        }
        return { ok: true }
      }),
  }))
}
