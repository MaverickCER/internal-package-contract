// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Frozen data for category 1, prototype pollution: hostile JSON keys, the names an engine reads on any
 * object, and the names the platform reads on init dictionaries.
 */

/** One hostile JSON text. Parse it with `JSON.parse` to get an object whose own key is `__proto__`. */
export interface PrototypeKeyPayload {
  /** Stable id. */
  readonly id: string
  /** JSON text, kept as a string so no literal ever touches a prototype. */
  readonly json: string
}

/**
 * JSON texts with `__proto__`, `constructor.prototype` and `prototype` keys, at the top level and nested.
 * `JSON.parse` makes `__proto__` an own data property, which is how an attacker's merge input looks.
 *
 * @example
 * ```ts
 * const input = JSON.parse(PROTOTYPE_KEY_PAYLOADS[0]!.json)
 * ```
 */
export const PROTOTYPE_KEY_PAYLOADS: readonly PrototypeKeyPayload[] = Object.freeze(
  [
    { id: "proto-top", json: '{"__proto__":{"kitPolluted":"yes"}}' },
    { id: "proto-nested", json: '{"a":{"__proto__":{"kitPolluted":"yes"}}}' },
    { id: "proto-in-array", json: '[{"__proto__":{"kitPolluted":"yes"}}]' },
    { id: "constructor-prototype", json: '{"constructor":{"prototype":{"kitPolluted":"yes"}}}' },
    {
      id: "constructor-prototype-nested",
      json: '{"a":{"b":{"constructor":{"prototype":{"kitPolluted":"yes"}}}}}',
    },
    { id: "prototype-key", json: '{"prototype":{"kitPolluted":"yes"}}' },
    {
      id: "proto-dotted-path",
      json: '{"__proto__.kitPolluted":"yes","a.__proto__.kitPolluted":"yes"}',
    },
    {
      id: "proto-bracket-path",
      json: '{"a[__proto__][kitPolluted]":"yes","constructor[prototype][kitPolluted]":"yes"}',
    },
    { id: "proto-null", json: '{"__proto__":null}' },
    { id: "proto-string", json: '{"__proto__":"kitPolluted"}' },
    { id: "proto-array", json: '{"__proto__":["kitPolluted"]}' },
  ].map((item) => Object.freeze(item)),
)

/**
 * The names an engine or a library reads on any value: `then` (an `await` or `Promise.resolve`),
 * `toJSON` (`JSON.stringify`), `Symbol.toPrimitive`, `toString`, `valueOf`, `length` and
 * `constructor`, plus `Symbol.iterator`, `Symbol.asyncIterator` and `Symbol.toStringTag`.
 *
 * @example
 * ```ts
 * INHERITED_TRAP_KEYS.includes("then") // true
 * ```
 */
export const INHERITED_TRAP_KEYS: readonly (string | symbol)[] = Object.freeze([
  "then",
  "toJSON",
  Symbol.toPrimitive,
  "toString",
  "valueOf",
  "length",
  "constructor",
  Symbol.iterator,
  Symbol.asyncIterator,
  Symbol.toStringTag,
])

/**
 * The names the platform itself reads on `RequestInit` and `ResponseInit` dictionaries. A value planted
 * on one of them changes the platform's own conversion (`fetch`, `new Request`, `new Response`),
 * whatever the package does, so `listPollutionCases` leaves them out of planting by default.
 * `detectInheritedReads` still covers them: it counts only reads made from the package's own source.
 *
 * @example
 * ```ts
 * PLATFORM_INIT_NAMES.includes("headers") // true
 * ```
 */
export const PLATFORM_INIT_NAMES: readonly string[] = Object.freeze([
  "method",
  "headers",
  "body",
  "status",
  "statusText",
  "signal",
  "redirect",
  "mode",
  "credentials",
  "cache",
  "referrer",
  "referrerPolicy",
  "integrity",
  "keepalive",
  "duplex",
  "priority",
  "window",
])
