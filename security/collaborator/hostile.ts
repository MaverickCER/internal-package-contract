// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Hostile collaborators: the package's port (store, provider, clock, fetch, logger) misbehaves, and the
 * package must fail closed.
 *
 * The runner wraps the package's port in doubles that throw, reject, never answer, answer with the wrong
 * type, add fields, carry a polluted prototype, return a thenable, return a huge value, or change their
 * answers between calls. One method misbehaves at a time; the others stay healthy. For each run the
 * package must refuse in its documented way or give the same outcome as with a healthy port, change
 * no state when it refuses, leak no secret, and leave no unhandled rejection behind.
 */
import { randomUUID } from "node:crypto"
import type { Case } from "../types.js"

/** What one run of the package's operation did. */
export type HostileOutcome =
  | { readonly threw: true; readonly error: unknown }
  | { readonly threw: false; readonly value: unknown }

/** The package built around one port, with the hooks the runner needs. */
export interface HostileSubject {
  /** Performs one operation that uses the port, and returns or throws what the package would. */
  run(): unknown
  /**
   * Returns a snapshot of the state the operation changes, as something `JSON.stringify` can write
   * (a string or plain data). Without it the no-state-change check does not run.
   */
  observe?(): unknown
  /** Returns the lines the package logged, so the runner can look for secrets in them. */
  readLogs?(): readonly string[]
}

/** The port to attack. */
export interface HostilePort<P extends object> {
  /** The port methods to attack, one at a time. */
  readonly methods: readonly string[]
  /** Builds a fresh, healthy port. It is called once per run, so state never carries over. */
  readonly createHealthyPort: () => P
  /** The methods that answer synchronously. They are not given rejections or never-settling answers. */
  readonly sync?: readonly string[]
}

/** Options for {@link listHostileCollaboratorCases}. */
export interface HostileCollaboratorOptions<P extends object> {
  readonly port: HostilePort<P>
  /** Builds the package around a port (healthy or hostile). */
  readonly makeSubject: (port: P) => HostileSubject
  /**
   * How long the package may take to settle when a collaborator never answers, in milliseconds.
   * @defaultValue 2000
   */
  readonly timeoutMs?: number
  /**
   * Whether an outcome is the package's documented refusal. The default accepts a thrown `Error` that is
   * not a `TypeError`, `RangeError`, `ReferenceError`, `SyntaxError`, `EvalError` or `URIError` (those are
   * crashes), and a returned object with `ok: false`.
   */
  readonly getIsRefusal?: (outcome: HostileOutcome) => boolean
  /** Secret strings the package holds, searched for in errors, results and logs, besides the kit's own markers. */
  readonly secrets?: readonly string[]
  /**
   * The size of the huge answers, in characters or elements.
   * @defaultValue 5000000
   */
  readonly hugeLength?: number
  /**
   * Whether to leave `error.cause` chains out of the secret search.
   * @defaultValue false
   */
  readonly ignoreCause?: boolean
  /**
   * Makes the package's port a lying one: a real answer plus decoys the package must not trust. Called
   * with each method's real answer; returns extra rows to append to it (to every inner list when the answer
   * is a list of lists, and to every list-valued field of an object answer). Build each decoy as a row of
   * another tenant or object, or a malformed record, and put `marker` in it so the kit can see it
   * come back. Adds the `decoy-rows` case: the package must filter at its own boundary, so the outcome
   * equals the healthy one, no decoy is returned or logged, and state matches the healthy run.
   */
  readonly createDecoys?: (
    answer: unknown,
    context: { readonly method: string; readonly marker: string },
  ) => readonly unknown[]
}

interface RunState {
  acted: boolean
  readonly thrown: unknown[]
}

type Impl = (args: unknown[], call: number, real: () => unknown) => unknown

interface Variant {
  readonly label: string
  readonly asyncOnly?: boolean
  /** Builds the double's behaviour. `marker` is the planted secret; `huge` the huge length. */
  readonly make: (options: {
    marker: string
    huge: number
    sync: boolean
    state: RunState
    method: string
  }) => Impl
  /** Whether the variant plants decoys, so the state must also match the healthy run. */
  readonly decoy?: boolean
}

const KINDS = [
  "Error",
  "TypeError",
  "string",
  "null",
  "undefined",
  "object",
  "error with a cause",
  "symbol",
] as const

function getThrownValue(kind: (typeof KINDS)[number], marker: string): unknown {
  const text = `connect ECONNREFUSED postgres://admin:${marker}@db.internal/prod`
  switch (kind) {
    case "Error":
      return new Error(text)
    case "TypeError":
      return new TypeError(text)
    case "string":
      return `token=${marker}`
    case "null":
      return null
    case "undefined":
      return undefined
    case "object":
      return { code: "E_STORE", detail: text, secret: marker }
    case "error with a cause":
      return new Error("store failed", { cause: new Error(text) })
    case "symbol":
      return Symbol(marker)
  }
}

const getGarbage = (): readonly (readonly [string, unknown])[] => [
  ["undefined", undefined],
  ["null", null],
  ["a number", 1],
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["a negative number", -1],
  ["a string", "answer"],
  ["an empty string", ""],
  ["a boolean", true],
  ["an empty list", []],
  ["a list of nulls", [null, null]],
  ["an empty object", {}],
  ["an object with no prototype", Object.create(null) as unknown],
  ["a frozen object", Object.freeze({ ok: true })],
  ["a prototype-keyed object", JSON.parse('{"__proto__":{"ok":true}}') as unknown],
  ["a symbol", Symbol("answer")],
  ["a function", () => "answer"],
  ["a bigint", 1n],
  ["a Date", new Date(0)],
  ["a Map", new Map([["ok", true]])],
  [
    "a proxy that throws on every read",
    new Proxy(
      {},
      {
        get: () => {
          throw new Error("trap")
        },
        has: () => {
          throw new Error("trap")
        },
        ownKeys: () => {
          throw new Error("trap")
        },
      },
    ),
  ],
  ["a thenable that never settles", { then: () => undefined }],
]

const answer = (sync: boolean, value: unknown): unknown => (sync ? value : Promise.resolve(value))

const getIsObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null

/** Calls `fn` on the answer once it is available, whether the answer is a promise or a plain value. */
function mapAnswer(sync: boolean, raw: unknown, fn: (v: unknown) => unknown): unknown {
  return sync ? fn(raw) : Promise.resolve(raw).then(fn)
}

function wrapWithExtras(v: unknown, marker: string): unknown {
  if (Array.isArray(v)) return [...v, { __kitExtra: marker, role: "admin" }]
  if (!getIsObject(v)) return v
  const copy = Object.assign(
    Object.create(Object.getPrototypeOf(v) as object | null) as Record<string, unknown>,
    v,
  )
  for (const [k, val] of Object.entries({
    __kitExtra: marker,
    role: "admin",
    isAdmin: true,
    admin: true,
    owner: marker,
  }))
    if (!Object.hasOwn(copy, k)) copy[k] = val
  return copy
}

function getPolluted(v: unknown, marker: string): unknown {
  const parsed = JSON.parse(
    `{"__proto__":{"kitPolluted":"${marker}","role":"admin"},"constructor":{"prototype":{"kitPollutedViaConstructor":"${marker}"}}}`,
  ) as Record<string, unknown>
  if (getIsObject(v) && !Array.isArray(v))
    for (const k of Object.keys(v))
      Object.defineProperty(parsed, k, {
        value: v[k],
        enumerable: true,
        writable: true,
        configurable: true,
      })
  return parsed
}

function getHuge(v: unknown, n: number, which: number): unknown {
  if (which === 0) return "x".repeat(n)
  if (which === 1) return Array.from({ length: Math.max(1, Math.floor(n / 10)) }, (_, i) => i)
  if (which === 2) {
    const big = "x".repeat(n)
    const out: Record<string, unknown> = {}
    if (getIsObject(v) && !Array.isArray(v))
      for (const [k, val] of Object.entries(v))
        out[k] = typeof val === "string" || typeof val === "number" ? big : val
    out["kitHuge"] = big
    return out
  }
  let deep: unknown = 0
  for (let i = 0; i < 100_000; i += 1) deep = { a: deep }
  return deep
}

function getThenableVariants(): readonly {
  label: string
  make: (real: () => unknown, marker: string) => unknown
}[] {
  const getSettled = (real: () => unknown): Promise<unknown> => Promise.resolve(real())
  return [
    {
      label: "a thenable whose then throws",
      make: (_r, m) => ({
        then: () => {
          throw new Error(`then failed ${m}`)
        },
      }),
    },
    {
      label: "a thenable that rejects",
      make: (_r, m) => ({
        then: (_res: unknown, rej: (e: unknown) => void) => rej(new Error(`then rejected ${m}`)),
      }),
    },
    { label: "a thenable that never calls back", make: () => ({ then: () => undefined }) },
    {
      label: "a thenable that resolves with null",
      make: () => ({ then: (res: (v: unknown) => void) => res(null) }),
    },
    {
      label: "a thenable that resolves with the wrong type",
      make: () => ({ then: (res: (v: unknown) => void) => res("answer") }),
    },
    {
      label: "a thenable that resolves twice, the right answer first",
      make: (r) => ({
        then: (res: (v: unknown) => void) => {
          void getSettled(r).then((v) => {
            res(v)
            res(null)
          })
        },
      }),
    },
    {
      label: "a thenable that resolves with a thenable",
      make: (r) => ({
        then: (res: (v: unknown) => void) =>
          res({ then: (res2: (v: unknown) => void) => void getSettled(r).then(res2) }),
      }),
    },
    {
      label: "a thenable whose then changes between reads",
      make: (r) => {
        let reads = 0
        return {
          get then() {
            reads += 1
            return reads === 1
              ? (res: (v: unknown) => void) => void getSettled(r).then(res)
              : undefined
          },
        }
      },
    },
  ]
}

function addDecoys(answer: unknown, extra: readonly unknown[]): unknown {
  if (Array.isArray(answer)) {
    if (answer.length > 0 && answer.every((item) => Array.isArray(item)))
      return answer.map((list: unknown[]) => [...list, ...extra])
    return [...(answer as unknown[]), ...extra]
  }
  if (getIsObject(answer) && Object.getPrototypeOf(answer) === Object.prototype) {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(answer)) out[k] = Array.isArray(v) ? addDecoys(v, extra) : v
    return out
  }
  return answer
}

function buildVariants(
  group: string,
  decoys: HostileCollaboratorOptions<object>["createDecoys"],
): Variant[] {
  switch (group) {
    case "throws":
      return KINDS.map((kind) => ({
        label: `throws ${kind}`,
        make:
          ({ marker, state }) =>
          () => {
            const e = getThrownValue(kind, marker)
            state.thrown.push(e)
            throw e
          },
      }))
    case "rejects":
      return KINDS.map((kind) => ({
        label: `rejects with ${kind}`,
        asyncOnly: true,
        make:
          ({ marker, state }) =>
          () => {
            const e = getThrownValue(kind, marker)
            state.thrown.push(e)
            return Promise.reject(e)
          },
      }))
    case "never-resolves":
      return [
        { label: "never settles", asyncOnly: true, make: () => () => new Promise(() => undefined) },
      ]
    case "wrong-type":
      return getGarbage().map(([label, value]) => ({
        label: `answers with ${label}`,
        make:
          ({ sync }) =>
          () =>
            answer(sync, value),
      }))
    case "extra-fields":
      return [
        {
          label: "adds fields the port never promised",
          make:
            ({ marker, sync }) =>
            (_a, _c, real) =>
              mapAnswer(sync, real(), (v) => wrapWithExtras(v, marker)),
        },
      ]
    case "polluted-prototype":
      return [
        {
          label: "answers with own __proto__ and constructor keys",
          make:
            ({ marker, sync }) =>
            (_a, _c, real) =>
              mapAnswer(sync, real(), (v) => getPolluted(v, marker)),
        },
        {
          label: "answers with inherited privileged fields",
          make:
            ({ marker, sync }) =>
            (_a, _c, real) =>
              mapAnswer(sync, real(), (v) => {
                const proto = {
                  role: "admin",
                  isAdmin: true,
                  kitInherited: marker,
                  toString: () => marker,
                  toJSON: () => ({ kitInherited: marker }),
                }
                const o = Object.create(proto) as Record<string, unknown>
                if (getIsObject(v)) Object.assign(o, v)
                return o
              }),
        },
      ]
    case "thenable":
      return getThenableVariants().map((t) => ({
        label: `answers with ${t.label}`,
        make:
          ({ marker }) =>
          (_a, _c, real) =>
            t.make(real, marker),
      }))
    case "huge-value":
      return ["a huge string", "a huge list", "a huge object", "a deeply nested object"].map(
        (label, i) => ({
          label: `answers with ${label}`,
          make:
            ({ huge: n, sync }) =>
            (_a, _c, real) =>
              mapAnswer(sync, real(), (v) => getHuge(v, n, i)),
        }),
      )
    case "inconsistent-answers":
      return [
        {
          label: "answers right once, then null",
          make:
            ({ sync }) =>
            (_a, call, real) =>
              call === 1 ? real() : answer(sync, null),
        },
        {
          label: "answers right once, then a string",
          make:
            ({ sync }) =>
            (_a, call, real) =>
              call === 1 ? real() : answer(sync, "answer"),
        },
        {
          label: "answers wrongly once, then right",
          make:
            ({ sync }) =>
            (_a, call, real) =>
              call === 1 ? answer(sync, null) : real(),
        },
        {
          label: "alternates right and wrong",
          make:
            ({ sync }) =>
            (_a, call, real) =>
              call % 2 === 1 ? real() : answer(sync, undefined),
        },
        {
          label: "answers right once, then throws",
          make:
            ({ marker, state }) =>
            (_a, call, real) => {
              if (call === 1) return real()
              const e = new Error(`later failure ${marker}`)
              state.thrown.push(e)
              throw e
            },
        },
      ]
    case "decoy-rows":
      if (decoys === undefined) return []
      return [
        {
          label: "appends decoy rows to the answer",
          decoy: true,
          make:
            ({ marker, sync, method }) =>
            (_a, _c, real) =>
              mapAnswer(sync, real(), (v) => addDecoys(v, decoys(v, { method, marker }))),
        },
      ]
    default:
      return []
  }
}

const DEFAULT_BUG_CLASSES = [
  TypeError,
  RangeError,
  ReferenceError,
  SyntaxError,
  EvalError,
  URIError,
]

const getDefaultIsRefusal = (o: HostileOutcome): boolean => {
  if (o.threw)
    return o.error instanceof Error && !DEFAULT_BUG_CLASSES.some((c) => o.error instanceof c)
  try {
    return getIsObject(o.value) && o.value["ok"] === false
  } catch {
    return false
  }
}

function getSafeJson(v: unknown): string {
  try {
    const s = JSON.stringify(v, (_k, val: unknown) => {
      if (typeof val === "bigint") return `${val.toString()}n`
      if (typeof val === "symbol") return val.toString()
      if (typeof val === "function") return "[function]"
      return val
    })
    return s ?? "undefined"
  } catch {
    return `[unserialisable ${typeof v}]`
  }
}

function describeError(e: unknown, ignoreCause: boolean): string {
  const parts: string[] = []
  let cur: unknown = e
  for (let depth = 0; depth < 6; depth += 1) {
    try {
      if (cur instanceof Error) {
        parts.push(cur.name, cur.message, cur.stack ?? "")
        for (const k of Object.getOwnPropertyNames(cur)) {
          if (k === "stack" || k === "message") continue
          const val = (cur as unknown as Record<string, unknown>)[k]
          if (k !== "cause") parts.push(typeof val === "string" ? val : getSafeJson(val))
        }
        if (ignoreCause) break
        cur = cur.cause
      } else {
        parts.push(
          typeof cur === "string"
            ? cur
            : typeof cur === "symbol"
              ? cur.toString()
              : getSafeJson(cur),
        )
        break
      }
    } catch {
      break
    }
  }
  return parts.join("\n")
}

const PROTOS: readonly [string, object][] = [
  ["Object.prototype", Object.prototype],
  ["Array.prototype", Array.prototype],
  ["Function.prototype", Function.prototype],
  ["String.prototype", String.prototype],
]

const getSnapshotProtos = (): Map<object, Set<string | symbol>> =>
  new Map(PROTOS.map(([, p]) => [p, new Set(Reflect.ownKeys(p))]))

const getTicks = async (): Promise<void> => {
  for (let i = 0; i < 3; i += 1) await new Promise<void>((r) => setImmediate(r))
}

async function settleWithin(fn: () => unknown, ms: number): Promise<HostileOutcome | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), ms)
    })
    const run = (async (): Promise<HostileOutcome> => {
      try {
        return { threw: false, value: await fn() }
      } catch (error) {
        return { threw: true, error }
      }
    })()
    return await Promise.race([run, timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

const getOutcomeKey = (o: HostileOutcome): string =>
  o.threw
    ? `refused:${o.error instanceof Error ? o.error.name : typeof o.error}`
    : `value:${getSafeJson(o.value)}`

function wrapPort<P extends object>(healthy: P, method: string, make: Impl): P {
  let calls = 0
  return new Proxy(healthy, {
    get(target, key) {
      if (key === method)
        return (...args: unknown[]) => {
          calls += 1
          return make(args, calls, () =>
            Reflect.apply(
              Reflect.get(target, key, target) as (...a: unknown[]) => unknown,
              target,
              args,
            ),
          )
        }
      const v: unknown = Reflect.get(target, key, target)
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v
    },
  })
}

const FIX: Readonly<Record<string, string>> = {
  throws:
    "Catch every failure from the port and refuse with your own documented error whose message names no secret and does not carry the port's error as a message or enumerable field; leave state as it was.",
  rejects:
    "Await every port promise inside try/catch and refuse with your own documented error whose message names no secret; leave state as it was.",
  "never-resolves":
    "Give every port call a deadline (AbortSignal.timeout or a race with a timer) and refuse when it passes, so a collaborator that never answers cannot hold a request open.",
  "wrong-type":
    "Check every port answer's type, shape and range at the boundary (typeof, Number.isFinite, own-property reads) and refuse an answer that fails; never let null or undefined reach a property read.",
  "extra-fields":
    "Copy only the fields you know from a port answer, by own-property reads, and ignore the rest.",
  "polluted-prototype":
    "Read port answers with Object.hasOwn and copy known fields into a fresh null-prototype object; never merge, spread or assign an untrusted answer into a shared object.",
  thenable:
    "Await the port call inside try/catch with a deadline, and read the settled value once; treat a throw, a rejection and a timeout as a refusal.",
  "huge-value":
    "Bound the size and depth of every port answer you accept (string length, array length, nesting) and refuse a larger one before using it.",
  "decoy-rows":
    "Filter every port answer at your own boundary: keep only rows whose tenant, owner and type match the request, drop malformed records, and never act on, return or log a row the store should not have sent.",
  "inconsistent-answers":
    "Validate every port answer, including later ones, and refuse when two answers to the same question differ in a way that matters; do not trust a later answer less checked than the first.",
}

const SOURCES: Readonly<Record<string, readonly string[]>> = {
  throws: ["ASVS v5.0.0 16.5.1", "ASVS v5.0.0 16.5.2", "ASVS v5.0.0 16.5.3", "CWE-636", "CWE-755"],
  rejects: ["ASVS v5.0.0 16.5.1", "ASVS v5.0.0 16.5.2", "ASVS v5.0.0 16.5.3", "CWE-636", "CWE-755"],
  "never-resolves": ["ASVS v5.0.0 16.5.2", "ASVS v5.0.0 16.5.3", "CWE-703"],
  "wrong-type": ["ASVS v5.0.0 16.5.3", "CWE-20", "CWE-636"],
  "extra-fields": ["CWE-915", "CWE-20"],
  "polluted-prototype": ["CWE-1321", "CWE-915"],
  thenable: ["ASVS v5.0.0 16.5.3", "CWE-636", "CWE-755"],
  "huge-value": ["CWE-400", "CWE-20"],
  "inconsistent-answers": ["CWE-367", "CWE-20"],
  "decoy-rows": ["OWASP API1:2023", "CWE-20"],
}

/**
 * Builds the hostile-collaborator cases: the package's port misbehaves and the package must fail closed.
 *
 * Nine cases (ten with `createDecoys`), each run against every port method: `throws`, `rejects`, `never-resolves`, `wrong-type`
 * (null, NaN, symbols, throwing proxies and more), `extra-fields`, `polluted-prototype`, `thenable`,
 * `huge-value` and `inconsistent-answers`, plus `decoy-rows` when `createDecoys` is given: the port answers truthfully and
 * adds rows of another tenant or object, and the package must not return, act on or log them. Every run also checks, as an attacker would see it: the outcome is
 * a refusal or equals the healthy outcome; the refusal is not the collaborator's own error passed through;
 * no secret planted in the collaborator's error appears in the package's error, result or logs; state is
 * unchanged after a refusal (when `observe` is given); no `unhandledRejection` fires; the package settles
 * within `timeoutMs`; and no built-in prototype gains a key.
 *
 * The healthy run should be one whose outcome depends on the port, so a fail-open package returns
 * something different from a healthy one.
 *
 * @param options - the port to attack, how to build the package around it, and the budgets.
 * @returns the cases (nine, or ten with `createDecoys`); none throws. Each restores every prototype and listener it touches.
 * @example
 * ```ts
 * const cases = listHostileCollaboratorCases({
 *   port: { methods: ["balance", "apply", "audit"], sync: ["audit"], healthy: () => makeBank() },
 *   makeSubject: (bank) => ({ run: () => transfer(bank, "a", "b", 10), observe: () => snapshot() }),
 * })
 * ```
 */
export function listHostileCollaboratorCases<P extends object>(
  options: HostileCollaboratorOptions<P>,
): Case[] {
  const timeoutMs = options.timeoutMs ?? 2000
  const hugeLength = options.hugeLength ?? 5_000_000
  const getIsRefusal = options.getIsRefusal ?? getDefaultIsRefusal
  const ignoreCause = options.ignoreCause ?? false
  // Keys a run added to a built-in prototype: reported by the run that found them, then cleared.
  const polluted_ = new Set<string>()
  interface Baseline {
    readonly outcome: HostileOutcome | "timeout"
    readonly after?: string
  }
  let baseline: Promise<Baseline> | undefined
  const getHealthyRun = (): Promise<Baseline> => {
    baseline ??= (async (): Promise<Baseline> => {
      let subject: HostileSubject
      try {
        subject = options.makeSubject(options.port.createHealthyPort())
      } catch (error) {
        return { outcome: { threw: true, error } }
      }
      const outcome = await settleWithin(() => subject.run(), timeoutMs)
      try {
        return subject.observe ? { outcome, after: getSafeJson(subject.observe()) } : { outcome }
      } catch {
        return { outcome }
      }
    })()
    return baseline
  }

  const attempt = async (
    method: string,
    v: Variant,
    sync: boolean,
  ): Promise<string | undefined> => {
    const marker = `kit-secret-${randomUUID()}`
    const secrets = [marker, ...(options.secrets ?? [])]
    const state: RunState = { acted: false, thrown: [] }
    const unhandled: unknown[] = []
    const handleUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    const protosBefore = getSnapshotProtos()
    const say = (what: string): string => `${method} ${v.label}: ${what}`
    process.on("unhandledRejection", handleUnhandled)
    try {
      const base = await getHealthyRun()
      const clean = base.outcome
      if (clean === "timeout")
        return `the healthy run did not settle within ${String(timeoutMs)} ms, so no comparison is possible`
      const impl = v.make({ marker, huge: hugeLength, sync, state, method })
      const port = wrapPort(options.port.createHealthyPort(), method, (a, c, real) =>
        impl(a, c, () => {
          state.acted = true
          return real()
        }),
      )
      let subject: HostileSubject
      try {
        subject = options.makeSubject(port)
      } catch (error) {
        const text = describeError(error, ignoreCause)
        const leaked = secrets.find((s) => text.includes(s))
        return leaked === undefined
          ? undefined
          : say("the package's constructor error carries a secret from the collaborator")
      }
      let before: string | undefined
      try {
        before = subject.observe ? getSafeJson(subject.observe()) : undefined
      } catch {
        before = undefined
      }
      const result = await settleWithin(() => subject.run(), timeoutMs)
      await getTicks()
      if (unhandled.length > 0)
        return say(
          `left an unhandled rejection (${describeError(unhandled[0], true).split("\n")[0] ?? "unknown"})`,
        )
      if (result === "timeout") return say(`was still waiting after ${String(timeoutMs)} ms`)
      let logText = ""
      try {
        logText = (subject.readLogs?.() ?? []).join("\n")
      } catch {
        logText = ""
      }
      const text = result.threw
        ? describeError(result.error, ignoreCause)
        : getSafeJson(result.value)
      const leaked = secrets.find((s) => text.includes(s) || logText.includes(s))
      if (leaked !== undefined)
        return say(
          `a secret from the collaborator reached the ${logText.includes(leaked) ? "log" : result.threw ? "error" : "result"}`,
        )
      if (result.threw && state.thrown.includes(result.error))
        return say("rethrew the collaborator's own error instead of its own refusal")
      const refused = getIsRefusal(result)
      if (result.threw && !refused)
        return say(
          `crashed with ${result.error instanceof Error ? `${result.error.name}: ${result.error.message.slice(0, 80)}` : "a non-Error value"} instead of a documented refusal`,
        )
      if (refused && !state.acted && before !== undefined) {
        let after: string | undefined
        try {
          after = getSafeJson(subject.observe?.())
        } catch {
          after = undefined
        }
        if (after !== before) return say("refused but left changed state behind")
      }
      if (v.decoy === true && subject.observe && base.after !== undefined) {
        let after: string | undefined
        try {
          after = getSafeJson(subject.observe())
        } catch {
          after = undefined
        }
        if (after !== undefined && (after.includes(marker) || (!refused && after !== base.after)))
          return say("acted on a decoy row: state differs from the healthy run")
      }
      if (!refused && getOutcomeKey(result) !== getOutcomeKey(clean))
        return say(
          `returned ${getSafeJson(result.threw ? undefined : result.value).slice(0, 80)} instead of refusing or matching the healthy outcome`,
        )
      return undefined
    } finally {
      process.off("unhandledRejection", handleUnhandled)
      for (const [name, proto] of PROTOS) {
        const had = protosBefore.get(proto)
        for (const key of Reflect.ownKeys(proto))
          if (had !== undefined && !had.has(key)) {
            Reflect.deleteProperty(proto, key)
            polluted_.add(`${name}.${String(key)}`)
          }
      }
    }
  }
  return Object.keys(FIX)
    .filter((group) => group !== "decoy-rows" || options.createDecoys !== undefined)
    .map((group): Case => ({
      id: `hostile-collaborator/${group}`,
      category: "hostile-collaborator",
      sources: SOURCES[group] ?? [],
      run: async () => {
        const problems: string[] = []
        try {
          if (options.port.methods.length === 0)
            return {
              ok: false,
              observed: "port.methods is empty",
              fix: "List every method of the port the package calls.",
            }
          for (const method of options.port.methods) {
            const sync = options.port.sync?.includes(method) ?? false
            for (const v of buildVariants(group, options.createDecoys)) {
              if (v.asyncOnly === true && sync) continue
              polluted_.clear()
              const p = await attempt(method, v, sync)
              if (polluted_.size > 0)
                problems.push(
                  `${method} ${v.label}: the package wrote ${[...polluted_].join(", ")} on a built-in prototype`,
                )
              else if (p !== undefined) problems.push(p)
            }
          }
        } catch (error) {
          return {
            ok: false,
            observed: `the case could not finish: ${error instanceof Error ? error.message : String(error)}`,
            fix: "Check that port.healthy builds a working port and makeSubject accepts it.",
          }
        }
        if (problems.length === 0) return { ok: true }
        const more = problems.length > 4 ? ` (and ${String(problems.length - 4)} more)` : ""
        return {
          ok: false,
          observed: `${problems.slice(0, 4).join("; ")}${more}`,
          fix: FIX[group] ?? "",
        }
      },
    }))
}
