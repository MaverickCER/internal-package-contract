// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `listRaceCases`: runs one action many times at once against the package's real store and compares the resulting
 * state with the state after the same actions run one after another.
 *
 * The presets (`listDoubleSpendCases`, `listDoubleRedeemCases`, `listLimitOverrunCases`, `listToctouCases`,
 * `listIdempotencyKeyCases`) are the same runner with a stated invariant and a preset fix. The runner needs a store
 * that yields to the event loop (a real database, a Durable Object, an async adapter). A store that never awaits
 * cannot interleave, so a pass there proves nothing: say so in the package's kit notes.
 */
import type { Case, CaseResult } from "../types.js"

/** The shared options of every race runner. */
export interface RaceOptions<State = unknown> {
  /** Puts the store in the same starting state. Runs before each serial and each concurrent run. */
  readonly reset: () => unknown
  /**
   * One attempt, such as "redeem the code" or "spend 10". Gets its index, so an idempotency preset can give every
   * attempt the same key and a double-spend preset can give each its own request id. A refusal may throw or
   * return a value: the runner only compares the state afterwards.
   */
  readonly runAction: (index: number) => unknown
  /** How many attempts run at once. Default 10. */
  readonly n?: number
  /**
   * Reads the state that matters: balance, redemption count, rows. Must be JSON-like (bigint, Date and Map are
   * handled). Anything that differs between the serial and the concurrent run is a finding.
   */
  readonly observe: () => State | Promise<State>
  /**
   * What the serial run does. `"all"` (default): the same N actions one after another from the same reset state.
   * `"first"`: only the first action, for flows where exactly one attempt may take effect.
   */
  readonly serial?: "all" | "first"
  /** How many times to repeat the race, since a race shows up only some of the time. Default 5. */
  readonly rounds?: number
  /** Replaces the comparison. Default: equal after a canonical JSON form. */
  readonly equal?: (serial: State, concurrent: State) => boolean
  /** The ids and invariant of a preset. */
  readonly name?: string
}

/**
 * @param value - any JSON-like value.
 * @returns a JSON text with sorted keys, so equal states give equal text.
 * @example
 * ```ts
 * formatCanonical({ b: 1, a: 2n }) // '{"a":"2n","b":1}'
 * ```
 */
export function formatCanonical(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (typeof v === "bigint") return `${String(v)}n`
    if (v === undefined) return "__undefined__"
    if (v instanceof Date) return v.toISOString()
    if (v instanceof Map)
      return {
        __map__: [...v.entries()]
          .map(([k, x]) => [walk(k), walk(x)])
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      }
    if (v instanceof Set)
      return {
        __set__: [...v]
          .map(walk)
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      }
    if (Array.isArray(v)) return v.map(walk)
    if (v !== null && typeof v === "object")
      return Object.fromEntries(
        Object.entries(v)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, x]) => [k, walk(x)]),
      )
    return v
  }
  return JSON.stringify(walk(value))
}

const describeError = (error: unknown): string =>
  error instanceof Error ? `${error.name}: ${error.message}` : String(error)

const SOURCES = [
  "ASVS v5.0.0 2.3.3",
  "ASVS v5.0.0 2.3.4",
  "ASVS v5.0.0 15.4.2",
  "CWE-362",
  "CWE-367",
]
const DEFAULT_FIX =
  "Make the check and the write one atomic step: a conditional UPDATE or INSERT whose WHERE clause holds the condition, a unique constraint, a row lock or a SERIALIZABLE transaction, or one Durable Object request that does both."

/** One attempt, with a synchronous throw turned into a rejection so it counts as a refusal. */
async function call(options: RaceOptions, index: number): Promise<unknown> {
  return options.runAction(index)
}

async function getRace(options: RaceOptions, n: number): Promise<void> {
  let release: () => void = () => undefined
  const start = new Promise<void>((resolve) => {
    release = resolve
  })
  const attempts = Array.from({ length: n }, async (_unused, index) => {
    await start
    return call(options, index)
  })
  release()
  await Promise.allSettled(attempts)
}

/**
 * Runs the same attempts one after another, then all at once behind a shared start barrier, from the same reset
 * state, and compares the observed state. It repeats the concurrent run for `rounds` rounds.
 *
 * @param options - the store hooks, the attempt and the observer. See {@link RaceOptions}.
 * @returns one case, `concurrency/race` (or the preset's name).
 * @example
 * ```ts
 * const cases = listRaceCases({
 *   reset: () => store.clear(),
 *   action: () => store.redeem("code-1"),
 *   observe: () => store.redemptions("code-1"),
 *   n: 20,
 * })
 * ```
 */
export function listRaceCases(
  options: RaceOptions & {
    readonly invariant?: string
    readonly sources?: readonly string[]
    readonly fix?: string
  },
): Case[] {
  const n = options.n ?? 10
  const rounds = options.rounds ?? 5
  const name = options.name ?? "race"
  const equal =
    options.equal ??
    ((a: unknown, b: unknown): boolean => formatCanonical(a) === formatCanonical(b))
  const fix = options.fix ?? DEFAULT_FIX
  return [
    {
      id: `concurrency/${name}`,
      category: "concurrency",
      sources: options.sources ?? SOURCES,
      async run(): Promise<CaseResult> {
        try {
          await options.reset()
          if ((options.serial ?? "all") === "first") await Promise.allSettled([call(options, 0)])
          else for (let i = 0; i < n; i += 1) await Promise.allSettled([call(options, i)])
          const serial = await options.observe()
          for (let round = 1; round <= rounds; round += 1) {
            await options.reset()
            await getRace(options, n)
            const concurrent = await options.observe()
            if (!equal(serial, concurrent))
              return {
                ok: false,
                observed: `${options.invariant === undefined ? "" : `${options.invariant} `}After ${String(n)} serial attempts the state was ${formatCanonical(serial)}; after ${String(n)} at once (round ${String(round)}) it was ${formatCanonical(concurrent)}.`,
                fix,
              }
          }
          return { ok: true }
        } catch (error) {
          return {
            ok: false,
            observed: `The race could not run: ${describeError(error)}`,
            fix: "Make reset, action and observe work against the store without throwing, then run the race again.",
          }
        }
      },
    },
  ]
}

/**
 * Double-spend: N attempts to spend the same balance or the same funds. Invariant: the balance is debited exactly
 * once, and the other attempts are refused.
 *
 * @param options - see {@link RaceOptions}. `observe` should return the balance and the count of debits.
 * @returns the case `concurrency/double-spend`.
 * @example
 * ```ts
 * listDoubleSpendCases({ reset, action: () => wallet.spend("a", 10), observe: () => wallet.read("a") })
 * ```
 */
export function listDoubleSpendCases(options: RaceOptions): Case[] {
  return listRaceCases({
    ...options,
    name: "double-spend",
    serial: options.serial ?? "all",
    invariant: "Invariant: one spend takes effect and the rest are refused.",
    fix: `Debit with a conditional update (balance >= amount) in one statement. ${DEFAULT_FIX}`,
  })
}

/**
 * Double-redeem: N attempts to redeem one code, coupon or token. Invariant: exactly one attempt succeeds and the
 * others are refused, leaving the state of one serial redeem.
 *
 * @param options - see {@link RaceOptions}. `observe` should return the redemption count and who holds the code.
 * @returns the case `concurrency/double-redeem`.
 * @example
 * ```ts
 * listDoubleRedeemCases({ reset, action: () => codes.redeem("SAVE10"), observe: () => codes.state("SAVE10") })
 * ```
 */
export function listDoubleRedeemCases(options: RaceOptions): Case[] {
  return listRaceCases({
    ...options,
    name: "double-redeem",
    serial: options.serial ?? "all",
    invariant: "Invariant: exactly one redeem succeeds and the rest are refused.",
    fix: `Mark the code used with a conditional update (WHERE used = false) and treat zero rows changed as a refusal. ${DEFAULT_FIX}`,
  })
}

/**
 * Limit overrun: N attempts against a quota, seat count or rate limit. Invariant: the count stays at or under the
 * limit, equal to what N serial attempts leave.
 *
 * @param options - see {@link RaceOptions}. `n` should exceed the limit. `observe` should return the count.
 * @returns the case `concurrency/limit-overrun`.
 * @example
 * ```ts
 * listLimitOverrunCases({ reset, action: () => seats.book("a"), observe: () => seats.count(), n: 50 })
 * ```
 */
export function listLimitOverrunCases(options: RaceOptions): Case[] {
  return listRaceCases({
    ...options,
    name: "limit-overrun",
    serial: options.serial ?? "all",
    invariant: "Invariant: the count never goes over the limit.",
    fix: `Enforce the limit in the write itself (a counter updated with WHERE count < limit, or a unique constraint per slot). ${DEFAULT_FIX}`,
  })
}

/**
 * Time of check to time of use: N attempts that each check a condition and then act on it. Invariant: the result
 * equals N serial attempts, so a check and its action never separate.
 *
 * @param options - see {@link RaceOptions}.
 * @returns the case `concurrency/toctou`.
 * @example
 * ```ts
 * listToctouCases({ reset, action: () => files.createIfMissing("a"), observe: () => files.list() })
 * ```
 */
export function listToctouCases(options: RaceOptions): Case[] {
  return listRaceCases({
    ...options,
    name: "toctou",
    serial: options.serial ?? "all",
    sources: ["ASVS v5.0.0 15.4.2", "CWE-367", "CWE-362"],
    invariant: "Invariant: the check and the action are one atomic step.",
    fix: `Do the check and the action in one atomic operation instead of read-then-write. ${DEFAULT_FIX}`,
  })
}

/**
 * Idempotency-key race: N attempts that carry one key. Invariant: one side effect, and the same reply to every
 * attempt. Give every attempt the same key in `runAction`. Use `observe` to return the effect count and every reply
 * the attempts received, so identical replies are part of the comparison.
 *
 * @param options - see {@link RaceOptions}. `serial` defaults to `"first"`: one attempt is the reference.
 * @returns the case `concurrency/idempotency-key`.
 * @example
 * ```ts
 * listIdempotencyKeyCases({ reset, action: () => pay({ key: "k1" }), observe: () => ({ charges: db.charges() }) })
 * ```
 */
export function listIdempotencyKeyCases(options: RaceOptions): Case[] {
  return listRaceCases({
    ...options,
    name: "idempotency-key",
    serial: options.serial ?? "first",
    sources: [
      "ASVS v5.0.0 2.3.3",
      "ASVS v5.0.0 2.3.4",
      "CWE-362",
      "none: no ASVS or CWE item names idempotency keys; the semantics come from the vendor or IETF draft, not read",
    ],
    invariant: "Invariant: one effect and identical replies for one key.",
    fix: `Claim the key with a unique insert before doing the work, store the reply under it, and return the stored reply to every duplicate. ${DEFAULT_FIX}`,
  })
}
