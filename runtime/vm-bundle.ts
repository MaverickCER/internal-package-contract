// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Runs a browser bundle where nothing from Node exists, and hands back what it exported.
 *
 * A package that says an entry point runs in a browser or an edge runtime proves it by bundling the entry for
 * the browser and running the result here. The `vm` context has JavaScript's own intrinsics and the host globals
 * a browser offers ({@link HOST_GLOBALS}), and no `process`, `Buffer`, `require` or `node:` anything. A bundle
 * that reaches for one throws a `ReferenceError` on the spot. That is the failure the test wants, rather than a
 * grep over the bundle text that a renamed identifier slips past.
 *
 * The bundle is an IIFE that assigns its exports to one global (`esbuild --format=iife --global-name=<name>`),
 * because a module cannot be instantiated in a `vm` context without a flag Node still marks experimental.
 * A package carries this as a managed copy (`test/_ipc/vm-bundle.ts`, see `sync`).
 */
import { createContext, runInContext } from "node:vm"

/**
 * The host globals a browser or edge runtime offers; JavaScript's own intrinsics are in every context
 * already.
 *
 * @remarks
 * {@link runBundleInVm} copies each of these names from the host's `globalThis` into the bundle's context.
 * The array is frozen. A name the host lacks is copied as `undefined`.
 *
 * @example
 * ```ts
 * import { HOST_GLOBALS } from "./_ipc/vm-bundle.js"
 *
 * console.log(HOST_GLOBALS.includes("URL")) // true
 * console.log(HOST_GLOBALS.includes("process")) // false
 * ```
 *
 * @see {@link runBundleInVm}
 */
export const HOST_GLOBALS: readonly string[] = Object.freeze([
  "console",
  "TextEncoder",
  "TextDecoder",
  "URL",
  "URLSearchParams",
  "atob",
  "btoa",
  "structuredClone",
  "setTimeout",
  "clearTimeout",
  "queueMicrotask",
  "crypto",
])

/**
 * What {@link runBundleInVm} adds to the context, besides the host globals.
 *
 * @remarks
 * The object is optional on {@link runBundleInVm}, and so is its only field. Values are placed in the
 * context as given, with no copy, so the bundle and the caller share them.
 *
 * @example
 * ```ts
 * import type { VmBundleOptions } from "./_ipc/vm-bundle.js"
 *
 * const options: VmBundleOptions = { globals: { fetch: async () => ({ ok: true }) } }
 * console.log(Object.keys(options.globals ?? {})) // ["fetch"]
 * ```
 *
 * @see {@link runBundleInVm}
 */
export interface VmBundleOptions {
  /**
   * More globals the bundle may see, for example a stub `fetch`; they are added after {@link HOST_GLOBALS}.
   * @defaultValue `undefined` (no extra globals)
   */
  readonly globals?: Readonly<Record<string, unknown>>
}

/**
 * Runs an IIFE bundle in a context with no Node globals, and returns what it assigned to `globalName`.
 *
 * @remarks
 * The context starts empty, receives the {@link HOST_GLOBALS} and then `options.globals`, so an entry in
 * `options.globals` replaces a host global of the same name. `vm` is not a security boundary: run only
 * bundles you built yourself, since the code runs in this process and a stub you pass in is reachable from
 * it. The bundle runs synchronously; a bundle that never returns stalls the caller. The script's file name
 * in stack traces is `<globalName>.bundle.js`. Nothing is written to disk.
 * @param code - the IIFE bundle.
 * @param globalName - the global the bundle assigns its exports to.
 * @param options - extra globals.
 * Defaults to `{}`.
 * @returns the bundle's exports.
 * @throws whatever the bundle throws while running, and an `Error` when it assigned no object to `globalName`.
 * @example
 * ```ts
 * import { runBundleInVm } from "./_ipc/vm-bundle.js"
 *
 * const lib = runBundleInVm('var lib = { greet: (name) => "hello " + name }', "lib")
 * console.log((lib["greet"] as (name: string) => string)("browser")) // "hello browser"
 * try {
 *   runBundleInVm("var lib = { cwd: process.cwd() }", "lib")
 * } catch (error) {
 *   console.log((error as Error).name) // "ReferenceError"
 * }
 * ```
 * @see {@link HOST_GLOBALS}
 * @see {@link VmBundleOptions}
 */
export function runBundleInVm(
  code: string,
  globalName: string,
  options: VmBundleOptions = {},
): Record<string, unknown> {
  const sandbox = Object.create(null) as Record<string, unknown>
  for (const name of HOST_GLOBALS) sandbox[name] = (globalThis as Record<string, unknown>)[name]
  Object.assign(sandbox, options.globals)
  const context = createContext(sandbox)
  runInContext(code, context, { filename: `${globalName}.bundle.js` })
  const exported = sandbox[globalName]
  if (typeof exported !== "object" || exported === null) {
    throw new Error(
      `the bundle assigned no object to \`${globalName}\`: build it with esbuild's --format=iife --global-name=${globalName}`,
    )
  }
  return exported as Record<string, unknown>
}
