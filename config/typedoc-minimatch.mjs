// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// TypeDoc plugin: lets TypeDoc 0.28 run with minimatch 11.
//
// TypeDoc 0.28 asks for minimatch 10, which has advisories no 10.x release fixes. A package can override the version,
// but minimatch 11 made `matchOne` private, and TypeDoc calls it to decide whether to enter a folder. This plugin puts
// the method back, on the minimatch TypeDoc itself loads. With minimatch 10 it changes nothing.
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { pathToFileURL } from "node:url"

/**
 * Gives a minimatch 11 `Minimatch` class the public `matchOne` method minimatch 10 has. A class that has one keeps it.
 *
 * @remarks
 * The method matches through the instance's own `match`, with the one pattern row in place of the whole set.
 * @param {any} Minimatch - the class minimatch exports.
 * @returns {void}
 * @example
 * ```js
 * import { addMatchOne } from "@maverickcer/internal-package-contract/config/typedoc-minimatch"
 *
 * class Pattern {
 *   set = [["src"]]
 *   negate = false
 *   match(file) {
 *     return file === this.set[0].join("/")
 *   }
 * }
 * addMatchOne(Pattern)
 * console.log(new Pattern().matchOne(["src", "a"], ["src", "a"], false)) // true
 * ```
 * @see {@link load}
 */
export function addMatchOne(Minimatch) {
  if (Minimatch.prototype.matchOne !== undefined) return
  Minimatch.prototype.matchOne = function (file, row, partial) {
    const { set, negate } = this
    this.set = [row]
    this.negate = false
    try {
      return this.match(file.join("/"), partial)
    } finally {
      this.set = set
      this.negate = negate
    }
  }
}

/**
 * Applies {@link addMatchOne} to the minimatch that the consuming project's TypeDoc loads.
 *
 * @remarks
 * TypeDoc calls `load` when it lists this file under `plugin`, before it reads any entry point. minimatch ships one
 * class for `import` and another for `require`; TypeDoc imports it, so this reads the `import` file from minimatch's
 * own `exports`.
 * @returns {Promise<void>}
 * @throws {Error} a module-not-found error when `typedoc` is not installed.
 * @example
 * ```json
 * { "plugin": ["@maverickcer/internal-package-contract/config/typedoc-minimatch"] }
 * ```
 * @see {@link addMatchOne}
 */
export async function load() {
  const requireFromTypedoc = createRequire(createRequire(import.meta.url).resolve("typedoc"))
  const manifest = requireFromTypedoc.resolve("minimatch/package.json")
  const { exports } = JSON.parse(readFileSync(manifest).toString())
  const entry = path.join(path.dirname(manifest), exports["."].import.default)
  const { Minimatch } = await import(pathToFileURL(entry).href)
  addMatchOne(Minimatch)
}
