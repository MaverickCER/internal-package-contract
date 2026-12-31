// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Gives a minimatch 11 `Minimatch` class the public `matchOne` method minimatch 10 has. A class that has one keeps it.
 *
 * @remarks
 * The method matches through the instance's own `match`, with the one pattern row in place of the whole set.
 * @param Minimatch - the class minimatch exports.
 * @returns Nothing.
 * @example
 * ```ts
 * import { addMatchOne } from "@maverickcer/internal-package-contract/config/typedoc-minimatch"
 *
 * class Pattern {
 *   set = [["src"]]
 *   negate = false
 *   match(file: string): boolean {
 *     return file === this.set[0]?.join("/")
 *   }
 * }
 * addMatchOne(Pattern)
 * console.log("matchOne" in Pattern.prototype) // true
 * ```
 * @see {@link load}
 */
export function addMatchOne(Minimatch: { readonly prototype: object }): void
/**
 * Applies {@link addMatchOne} to the minimatch that the consuming project's TypeDoc loads.
 *
 * @remarks
 * TypeDoc calls `load` when it lists this file under `plugin`, before it reads any entry point. With minimatch 10 it
 * changes nothing. It writes no file.
 * @returns A promise that settles once the method is there.
 * @throws A module-not-found error when `typedoc` is not installed.
 * @example
 * ```ts
 * import { load } from "@maverickcer/internal-package-contract/config/typedoc-minimatch"
 *
 * await load()
 * ```
 * @see {@link addMatchOne}
 */
export function load(): Promise<void>
