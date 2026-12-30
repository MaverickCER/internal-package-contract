// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Loads the TypeScript compiler a package's build-time scanner parses with, and says which one it chose.
 * Written once for every package that scans TypeScript. The choice is by capability, never by version. The rules
 * for when "not installed" is absence and when it is a broken install are subtle enough that hand-kept copies
 * are a liability. This file is the canonical source; a package carries a managed copy
 * (`src/_ipc/typescript.ts`, see `sync`).
 */
import { createRequire } from "node:module"
import type TS from "typescript"

/**
 * The compiler namespace the build-time scanner is written against.
 *
 * @remarks
 * It is the type of the `typescript` module, so any property the classic compiler API has is available. At
 * run time the value may be the consumer's `typescript` or the bundled `@typescript/typescript6`; see
 * {@link pickCompiler}.
 *
 * @example
 * ```ts
 * import type { TypeScript } from "./_ipc/typescript.js"
 *
 * export function parse(compiler: TypeScript, text: string) {
 *   return compiler.createSourceFile("a.ts", text, compiler.ScriptTarget.Latest)
 * }
 * ```
 *
 * @see {@link TYPESCRIPT_COMPILER}
 * @see {@link pickCompiler}
 */
export type TypeScript = typeof TS

function getHasClassicApi(candidate: unknown): candidate is TypeScript {
  return (
    typeof (candidate as { createSourceFile?: unknown } | null | undefined)?.createSourceFile ===
    "function"
  )
}

/**
 * Whether `error` says the module `id` itself is not installed. A `MODULE_NOT_FOUND` raised while an
 * installed module loads one of its own dependencies is a broken install, not an absent module, and
 * names a different module, so the message has to name `id`.
 */
function getIsModuleNotFound(error: unknown, id: string): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown }
  if (code !== "MODULE_NOT_FOUND" && code !== "ERR_MODULE_NOT_FOUND") return false
  return (
    typeof message === "string" &&
    (message.startsWith(`Cannot find module '${id}'`) ||
      message.startsWith(`Cannot find package '${id}'`))
  )
}

/**
 * Loads a module, treating only "not installed" as absence. Any other failure (a corrupt install, a
 * syntax error in the module) is rethrown rather than silently replaced by the fallback compiler.
 */
function tryLoad(load: (id: string) => unknown, id: string): unknown {
  try {
    return load(id)
  } catch (error) {
    if (getIsModuleNotFound(error, id)) return undefined
    throw error
  }
}

/**
 * Picks the compiler the scanner parses with: the consumer's `typescript` when it exposes the
 * classic compiler API (TypeScript 5 and 6), otherwise the bundled `@typescript/typescript6`. That is
 * Microsoft's side-by-side TypeScript 6 package, a dependency of the package, so the scanner keeps working
 * for a consumer whose own `typescript` is 7+ (which ships no programmatic API). Chosen by capability, never by version,
 * so a future `typescript` that regains the API is used as-is.
 *
 * When neither has the API (the bundled dependency was stripped from an install), it returns the
 * consumer's module anyway so `assertCompilerApi` (called at every scanner entry point) fails
 * with its readable message instead of a bare "is not a function".
 *
 * @remarks
 * Only a "module not found" error that names the module itself counts as absence (`MODULE_NOT_FOUND` or
 * `ERR_MODULE_NOT_FOUND` with a message that starts `Cannot find module '<id>'` or
 * `Cannot find package '<id>'`). A missing dependency inside an installed module, a syntax error or any
 * other failure is rethrown. The function loads at most two modules and reads nothing else. When neither
 * module is installed it returns an empty object cast to the compiler type.
 * @param load - How a module id is resolved (a parameter so a test can hand in stand-ins).
 * @returns The compiler to parse with: the consumer's or the bundled one, whichever has the classic API.
 * @throws Whatever `load` throws for a reason other than the module not being installed.
 * @example
 * ```ts
 * import { createRequire } from "node:module"
 * import { pickCompiler } from "./_ipc/typescript.js"
 *
 * const ts = pickCompiler(createRequire(import.meta.url))
 * console.log(typeof ts.createSourceFile) // "function"
 * ```
 * @see {@link TYPESCRIPT_COMPILER}
 * @see `assertCompilerApi` in `compiler-api.ts`
 */
export function pickCompiler(load: (id: string) => unknown): TypeScript {
  const consumer = tryLoad(load, "typescript")
  if (getHasClassicApi(consumer)) return consumer
  const bundled = tryLoad(load, "@typescript/typescript6")
  if (getHasClassicApi(bundled)) return bundled
  return (consumer ?? {}) as TypeScript
}

/**
 * The compiler every scanner module parses with. Resolved once, synchronously, at import.
 *
 * @remarks
 * The value is {@link pickCompiler} applied to `createRequire(import.meta.url)`, so resolution starts from
 * this file's own location. Importing the module therefore loads the compiler, and rethrows whatever
 * {@link pickCompiler} rethrows. When no usable compiler is installed the value lacks `createSourceFile`;
 * call `assertCompilerApi` before parsing.
 *
 * @example
 * ```ts
 * import { TYPESCRIPT_COMPILER } from "./_ipc/typescript.js"
 *
 * const file = TYPESCRIPT_COMPILER.createSourceFile("a.ts", "export const a = 1", TYPESCRIPT_COMPILER.ScriptTarget.Latest)
 * console.log(file.statements.length) // 1
 * ```
 *
 * @see {@link pickCompiler}
 */
export const TYPESCRIPT_COMPILER: TypeScript = pickCompiler(createRequire(import.meta.url))
