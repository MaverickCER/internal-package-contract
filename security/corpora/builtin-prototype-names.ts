// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The own property names of `Object.prototype`, frozen at load.
 *
 * These names resolve to real functions or accessors on every object without any pollution, so a
 * data-keyed lookup such as `table[key]` or `store.get(id)` that takes `"constructor"` or
 * `"__proto__"` as the key can return a function instead of "not found". `detectInheritedReads`
 * cannot see that class: it finds fixed-name reads that fall through to the prototype, and these
 * reads are keyed by data. `listPollutionCases({ keyedLookups })` and the HTTP runner use this list.
 */

/**
 * Every own property name of `Object.prototype` (`constructor`, `toString`, `hasOwnProperty`,
 * `valueOf`, `__proto__`, `isPrototypeOf`, `propertyIsEnumerable`, `toLocaleString`,
 * `__defineGetter__`, `__defineSetter__`, `__lookupGetter__`, `__lookupSetter__`), read from the
 * running engine when the module loads, sorted, and frozen.
 *
 * @example
 * ```ts
 * BUILTIN_PROTOTYPE_NAMES.includes("constructor") // true
 * ```
 */
export const BUILTIN_PROTOTYPE_NAMES: readonly string[] = Object.freeze(
  Object.getOwnPropertyNames(Object.prototype).sort(),
)
