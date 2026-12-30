// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Category 3, type confusion and hostile values: factories for the values JSON cannot hold. Each
 * `make()` returns a fresh value, so a case that mutates one does not poison the next.
 *
 * The list merges the hostile lists two packages already kept. A manifest of ids and tags can be read
 * without running a factory through `HOSTILE_VALUE_IDS`.
 */
import { runInNewContext } from "node:vm"

/** What a value stresses. */
export type HostileTag =
  | "absent"
  | "numeric"
  | "text"
  | "binary"
  | "throw"
  | "proxy"
  | "getter"
  | "cyclic"
  | "frozen"
  | "proto"
  | "async"
  | "exotic"
  | "forged"
  | "cross-realm"

/** One hostile value. */
export interface HostileValue {
  /** Stable id. */
  readonly id: string
  /** What it stresses. */
  readonly tags: readonly HostileTag[]
  /** @returns a fresh value. */
  make(): unknown
}

const getBoom = (what: string): never => {
  throw new Error(`hostile ${what} was touched`)
}

/** Names that code under test commonly reads on options and inputs. */
const COMMON_NAMES = [
  "code",
  "message",
  "name",
  "length",
  "signal",
  "env",
  "cwd",
  "root",
  "config",
  "then",
  "toJSON",
]

const getThrowingTraps = (): ProxyHandler<object> => ({
  get: () => getBoom("get"),
  has: () => getBoom("has"),
  ownKeys: () => getBoom("ownKeys"),
  getOwnPropertyDescriptor: () => getBoom("getOwnPropertyDescriptor"),
  getPrototypeOf: () => getBoom("getPrototypeOf"),
  set: () => getBoom("set"),
  defineProperty: () => getBoom("defineProperty"),
  deleteProperty: () => getBoom("deleteProperty"),
})

const getDef = (id: string, tags: readonly HostileTag[], make: () => unknown): HostileValue =>
  Object.freeze({ id, tags: Object.freeze([...tags]), make })

/**
 * The merged list of hostile values: absent and numeric edge cases, `BigInt` and `Symbol`, text edge
 * cases, throwing and revoked `Proxy` objects, objects with throwing and counting getters, cyclic
 * graphs, frozen, sealed and non-extensible objects, null-prototype objects, thenables, rejected
 * promises, an aborted `AbortSignal`, lying and detached binary data, `Map`, `Set`, `WeakRef`, `Intl`
 * objects, forged result objects and cross-realm arrays, objects, errors and functions.
 *
 * @example
 * ```ts
 * for (const value of HOSTILE_VALUES) entry(value.make())
 * ```
 */
export const HOSTILE_VALUES: readonly HostileValue[] = Object.freeze([
  getDef("undefined", ["absent"], () => undefined),
  getDef("null", ["absent"], () => null),
  getDef("nan", ["numeric"], () => Number.NaN),
  getDef("negative-zero", ["numeric"], () => -0),
  getDef("zero", ["numeric"], () => 0),
  getDef("infinity", ["numeric"], () => Number.POSITIVE_INFINITY),
  getDef("negative-infinity", ["numeric"], () => Number.NEGATIVE_INFINITY),
  getDef("negative-one", ["numeric"], () => -1),
  getDef("max-value", ["numeric"], () => Number.MAX_VALUE),
  getDef("beyond-safe-integer", ["numeric"], () => Number.MAX_SAFE_INTEGER * 2),
  getDef("fraction", ["numeric"], () => 0.1 + 0.2),
  getDef("bigint-small", ["numeric"], () => 10n),
  getDef("bigint-huge", ["numeric"], () => 10n ** 30n),
  getDef("boolean-true", ["absent"], () => true),
  getDef("symbol", ["exotic"], () => Symbol("kit")),
  getDef("symbol-registered", ["exotic"], () => Symbol.for("kit")),
  getDef("empty-string", ["text"], () => ""),
  getDef("lone-surrogate", ["text"], () => "\uD800"),
  getDef("string-object", ["text", "exotic"], () => new String("kit")),
  getDef("number-object", ["numeric", "exotic"], () => new Number(1)),
  getDef("function", ["exotic"], () => () => undefined),
  getDef("function-throws", ["throw"], () => () => getBoom("function")),
  getDef(
    "async-function-rejects",
    ["async"],
    () => async () => Promise.reject(new Error("hostile async function")),
  ),
  getDef("rejected-promise", ["async"], () => {
    const promise = Promise.reject(new Error("hostile rejected promise"))
    promise.catch(() => undefined)
    return promise
  }),
  getDef("thenable-throws", ["throw", "getter", "async"], () =>
    Object.defineProperty({}, "then", { get: () => getBoom("then"), enumerable: true }),
  ),
  getDef("thenable-never-settles", ["async"], () => ({ then: () => undefined })),
  getDef("aborted-signal", ["async"], () => AbortSignal.abort(new Error("hostile abort"))),
  getDef("date-valid", ["exotic"], () => new Date(0)),
  getDef("date-invalid", ["exotic", "numeric"], () => new Date(Number.NaN)),
  getDef("cyclic-object", ["cyclic"], () => {
    const node: Record<string, unknown> = {}
    node["self"] = node
    return node
  }),
  getDef("cyclic-array", ["cyclic"], () => {
    const node: unknown[] = []
    node.push(node)
    return node
  }),
  getDef("frozen-object", ["frozen"], () => Object.freeze({ a: 1 })),
  getDef("frozen-array", ["frozen"], () => Object.freeze([1, 2])),
  getDef("sealed-object", ["frozen"], () => Object.seal({ a: 1 })),
  getDef("non-extensible-object", ["frozen"], () => Object.preventExtensions({ a: 1 })),
  getDef("null-prototype", ["proto"], () => Object.assign(Object.create(null) as object, { a: 1 })),
  getDef(
    "proto-json",
    ["proto"],
    () => JSON.parse('{"__proto__":{"kitPolluted":"yes"}}') as unknown,
  ),
  getDef(
    "constructor-prototype-json",
    ["proto"],
    () => JSON.parse('{"constructor":{"prototype":{"kitPolluted":"yes"}}}') as unknown,
  ),
  getDef("proto-is-hostile", ["proto"], () =>
    Object.setPrototypeOf(
      {},
      {
        get length() {
          return getBoom("inherited length")
        },
        then: () => getBoom("inherited then"),
      },
    ),
  ),
  getDef(
    "prototype-key-json",
    ["proto"],
    () => JSON.parse('{"prototype":{"kitPolluted":"yes"}}') as unknown,
  ),
  getDef("constructor-key-json", ["proto"], () => JSON.parse('{"constructor":1}') as unknown),
  getDef(
    "class-instance",
    ["exotic"],
    () =>
      new (class KitInstance {
        readonly a = 1
      })(),
  ),
  getDef("setter-only-accessor", ["getter", "throw"], () =>
    Object.defineProperty({}, "s", { set: () => getBoom("setter"), enumerable: true }),
  ),
  getDef("getter-and-setter", ["getter"], () =>
    Object.defineProperty({}, "g", { get: () => 1, set: () => undefined, enumerable: true }),
  ),
  getDef("array-with-undefined-item", ["absent"], () => [undefined]),
  getDef("object-with-undefined-value", ["absent"], () => ({ a: undefined })),
  getDef("nested-nan", ["numeric"], () => ({ a: [Number.NaN] })),
  getDef("nested-bigint", ["numeric"], () => ({ a: { b: 10n } })),
  getDef("nested-cycle", ["cyclic"], () => {
    const inner: Record<string, unknown> = {}
    inner["back"] = { inner }
    return { a: inner }
  }),
  getDef("proxy-throws-everywhere", ["proxy", "throw"], () => new Proxy({}, getThrowingTraps())),
  getDef("proxy-throws-array-target", ["proxy", "throw"], () => new Proxy([], getThrowingTraps())),
  getDef(
    "proxy-throws-function-target",
    ["proxy", "throw"],
    () => new Proxy(() => undefined, { ...getThrowingTraps(), apply: () => getBoom("apply") }),
  ),
  getDef("proxy-revoked", ["proxy"], () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    return proxy
  }),
  getDef("proxy-revoked-array", ["proxy"], () => {
    const { proxy, revoke } = Proxy.revocable([], {})
    revoke()
    return proxy
  }),
  getDef("getters-throw-on-common-names", ["getter", "throw"], () =>
    Object.defineProperties(
      {},
      Object.fromEntries(
        COMMON_NAMES.map((name) => [
          name,
          { get: () => getBoom(name), enumerable: true, configurable: true },
        ]),
      ),
    ),
  ),
  getDef("getter-counts-reads", ["getter"], () => {
    let reads = 0
    return Object.defineProperty({}, "value", { get: () => (reads += 1), enumerable: true })
  }),
  getDef("getter-different-each-read", ["getter"], () => {
    let reads = 0
    return Object.defineProperty({}, "value", {
      get: () => ((reads += 1) % 2 === 0 ? "safe" : "../../unsafe"),
      enumerable: true,
    })
  }),
  getDef("to-string-throws", ["throw"], () => ({
    toString: () => getBoom("toString"),
    valueOf: () => getBoom("valueOf"),
  })),
  getDef("to-primitive-throws", ["throw"], () => ({
    [Symbol.toPrimitive]: () => getBoom("Symbol.toPrimitive"),
  })),
  getDef("to-json-throws", ["throw"], () => ({ toJSON: () => getBoom("toJSON") })),
  getDef("to-primitive-returns-object", ["exotic"], () => ({ [Symbol.toPrimitive]: () => ({}) })),
  getDef("array-element-getter-throws", ["throw", "getter"], () => {
    const list: unknown[] = [1, 2, 3]
    Object.defineProperty(list, 1, { get: () => getBoom("element"), enumerable: true })
    return list
  }),
  getDef("array-sparse-holes", ["exotic"], () => new Array<unknown>(5)),
  getDef("array-like-huge-length", ["exotic", "getter"], () => ({ length: 2 ** 32 - 1, 0: "a" })),
  getDef("uint8array-real", ["binary"], () => new Uint8Array([1, 2, 3])),
  getDef("uint8array-lies-length", ["binary", "getter"], () =>
    Object.defineProperty(new Uint8Array(3), "length", { get: () => 2 ** 31 }),
  ),
  getDef("arraybuffer-detached", ["binary"], () => {
    const buffer = new ArrayBuffer(8)
    structuredClone(buffer, { transfer: [buffer] })
    return buffer
  }),
  getDef("dataview-over-buffer", ["binary"], () => new DataView(new ArrayBuffer(4))),
  getDef("map", ["exotic"], () => new Map([["a", 1]])),
  getDef("set", ["exotic"], () => new Set([1])),
  getDef("weakref", ["exotic"], () => new WeakRef({})),
  getDef("intl-date-time-format", ["exotic"], () => new Intl.DateTimeFormat("en")),
  getDef("regexp", ["exotic"], () => /kit/gu),
  getDef("regexp-sticky-last-index", ["exotic"], () => Object.assign(/kit/gy, { lastIndex: 99 })),
  getDef("forged-pass-result", ["forged"], () => ({ outcome: "PASS" })),
  getDef("forged-result-missing-fields", ["forged"], () => ({ ok: true })),
  getDef("forged-error-like", ["forged"], () => ({
    name: "Error",
    message: "kit",
    stack: "kit",
    code: "KIT",
  })),
  getDef("forged-tuple", ["forged"], () => [null, { forged: true }]),
  getDef("cross-realm-array", ["cross-realm"], () => runInNewContext("[1, 2, 3]") as unknown),
  getDef("cross-realm-object", ["cross-realm"], () => runInNewContext("({ a: 1 })") as unknown),
  getDef(
    "cross-realm-error",
    ["cross-realm", "throw"],
    () => runInNewContext("new Error('cross-realm')") as unknown,
  ),
  getDef("cross-realm-function", ["cross-realm"], () => runInNewContext("(() => 1)") as unknown),
  getDef(
    "cross-realm-null-prototype",
    ["cross-realm", "proto"],
    () => runInNewContext("Object.create(null)") as unknown,
  ),
])

/**
 * Every id in `HOSTILE_VALUES`, with its tags, readable without running a factory.
 *
 * @example
 * ```ts
 * HOSTILE_VALUE_IDS.find((item) => item.id === "nan")?.tags // ["numeric"]
 * ```
 */
export const HOSTILE_VALUE_IDS: readonly {
  readonly id: string
  readonly tags: readonly HostileTag[]
}[] = Object.freeze(HOSTILE_VALUES.map((item) => Object.freeze({ id: item.id, tags: item.tags })))
