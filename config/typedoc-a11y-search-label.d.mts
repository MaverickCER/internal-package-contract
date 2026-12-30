// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Registers the hook that adds the accessible name to TypeDoc's search box and cleans up its markup.
 *
 * @remarks
 * TypeDoc calls `load` when it lists this file under `plugin`. The function adds one listener to the
 * `body.end` hook. On every page the listener emits a `<script>` that, in the browser: sets
 * `aria-label="Search the documentation"` on `#tsd-search-input`; replaces each permalink
 * `<a class="tsd-anchor-icon">` inside a `<summary>` with an inert `<span>` (and repeats this whenever the
 * page's DOM changes); and gives a repeated element id a numeric suffix, keeping the first as it is. The
 * script text is a fixed string with no input from the project being documented. The plugin writes no file
 * itself; the generated HTML carries the script.
 *
 * Importing this module imports `typedoc` from the consuming project's own install, so the import fails
 * with a module-not-found error when `typedoc` is not installed.
 * @param app - the TypeDoc application the plugin loads into. Only `renderer.hooks.on` is used.
 * @returns Nothing.
 * @example
 * ```ts
 * import { load } from "@maverickcer/internal-package-contract/config/typedoc-a11y-search-label"
 *
 * const hooks: string[] = []
 * load({ renderer: { hooks: { on: (name) => void hooks.push(name) } } })
 * console.log(hooks) // ["body.end"]
 * ```
 * @see `checks/typedoc-config.ts`, the check that fails when this plugin is missing from the effective
 *   `plugin` list.
 */
export function load(app: {
  renderer: { hooks: { on(name: string, callback: () => unknown): void } }
}): void
