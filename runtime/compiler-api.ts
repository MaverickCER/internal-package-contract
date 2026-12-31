// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Fails with a readable message when no loaded compiler exposes the classic API (`createSourceFile`) the
 * build-time scanner is written against. TypeScript 7 ships no programmatic API, so a package falls back to the
 * bundled `@typescript/typescript6` (see `typescript.ts`). This fires only when that dependency was stripped from
 * the install; a raw call would otherwise die with "ts.createSourceFile is not a function".
 *
 * This file is the canonical source; a package carries a managed copy (`src/_ipc/compiler-api.ts`, see `sync`)
 * and binds its own name.
 *
 * @remarks
 * The check is on capability: the compiler passes when `createSourceFile` is a function, whatever its
 * version. The function reads nothing from disk and starts no process. When it throws, the message names
 * `compiler.version` if there is one and gives the `npm install` line that restores a TypeScript 6
 * compiler.
 * @param product - The package's name, as users install it, for the message.
 * @param compiler - The resolved compiler module (a parameter so a test can hand in a stand-in).
 * @returns Nothing: it returns only when `compiler` has the classic API.
 * @throws Error naming the installed version and how to restore the bundled compiler.
 * @example
 * ```ts
 * import ts from "typescript"
 * import { assertCompilerApi } from "./_ipc/compiler-api.js"
 *
 * assertCompilerApi("my-package", ts) // returns: TypeScript 5 and 6 have the classic API
 * try {
 *   assertCompilerApi("my-package", { version: "7.0.0" })
 * } catch (error) {
 *   console.log((error as Error).message.startsWith("my-package's build-time scanner needs")) // true
 * }
 * ```
 * @see `pickCompiler` in `typescript.ts`, which chooses the compiler this function checks.
 */
export function assertCompilerApi(
  product: string,
  compiler: { readonly createSourceFile?: unknown; readonly version?: string },
): void {
  if (typeof compiler.createSourceFile === "function") return
  throw new Error(
    `${product}'s build-time scanner needs TypeScript's classic compiler API (typescript ^5 || ^6), but the installed typescript${
      compiler.version === undefined ? "" : ` ${compiler.version}`
    } does not expose it and the bundled @typescript/typescript6 could not be loaded. ` +
      `Reinstall ${product} with its dependencies, or provide a TypeScript 6 compiler: ` +
      "npm install --save-dev typescript@npm:@typescript/typescript6 (this swaps your `tsc` for `tsc6`; " +
      "to keep TypeScript 7's `tsc`, also add @typescript/native@npm:typescript@^7). " +
      "See VERSIONING.md, 'Supported toolchain'.",
  )
}
