// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import path from "node:path"
import { TYPESCRIPT_COMPILER } from "./typescript.js"
import type TS from "typescript"
import { assertCompilerApi } from "./compiler-api.js"
import type { BuildFileSystem } from "./build-fs.js"

/**
 * TypeScript path-alias resolution.
 *
 * Resolves a bare import specifier (`"@/lib/env.schema.js"`) against a project's own
 * `tsconfig.json` `compilerOptions.paths`/`baseUrl`, so a schema or consumer reached only
 * through an alias isn't misreported by `link.ts`/`dependency-graph.ts` as unresolved or
 * abandoned. Unlike a package-schema resolver, this never crosses a
 * trust/versioning boundary (every resolved file is already local, already-trusted
 * project source), so it is on by default (auto-detecting `root/tsconfig.json`) rather
 * than requiring an explicit allowlist.
 *
 * The actual `paths`/`baseUrl` matching algorithm (longest-prefix matching, `*` wildcard
 * substitution, multiple fallback targets, `extends`-chain merging, JSONC parsing) is
 * delegated entirely to the TypeScript compiler via `ts.resolveModuleName()` and
 * `ts.parseJsonConfigFileContent()` (the same functions `tsc`/`tsserver` themselves use)
 * rather than reimplemented here. This module's own logic is limited to loading the config,
 * caching resolutions, and enforcing the `node_modules` safety boundary below.
 */

/**
 * The `paths`/`baseUrl` view of parsed compiler options.
 *
 * TypeScript 6 marks `baseUrl` deprecated in its own typings. A project's tsconfig can still set it and
 * TypeScript still honours it, so path resolution has to keep reading it to resolve the way the project's own
 * compiler does. Reading it through this view, which does not carry that deprecation, states that on purpose.
 *
 * @remarks
 * Both fields are optional, as they are in a parsed config. `paths` targets are relative to `baseUrl` when
 * it is set, and to the tsconfig otherwise.
 *
 * @example
 * ```ts
 * import type { PathMappingOptions } from "./_ipc/resolve-tsconfig-paths.js"
 *
 * const view: PathMappingOptions = { baseUrl: "/repo", paths: { "@/*": ["src/*"] } }
 * console.log(Object.keys(view.paths ?? {})) // ["@/*"]
 * ```
 *
 * @see {@link readPathMappingOptions}
 * @internal
 */
export interface PathMappingOptions {
  readonly paths?: TS.MapLike<string[]>
  readonly baseUrl?: string
}

/**
 * Reads parsed compiler options through the `paths`/`baseUrl` view, so `baseUrl` is read without TypeScript 6's
 * deprecation mark.
 *
 * @remarks
 * A type-level cast only: the same object comes back, unchanged.
 * @param options - Parsed compiler options.
 * @returns The same options, typed as the `paths`/`baseUrl` view.
 * @example
 * ```ts
 * import ts from "typescript"
 * import { readPathMappingOptions } from "./_ipc/resolve-tsconfig-paths.js"
 *
 * const { options } = ts.convertCompilerOptionsFromJson({ paths: { "@/*": ["./src/*"] } }, "/repo")
 * console.log(readPathMappingOptions(options).paths) // {"@/*":["./src/*"]}
 * ```
 * @see {@link PathMappingOptions}
 * @internal
 */
export function readPathMappingOptions(options: TS.CompilerOptions): PathMappingOptions {
  return options
}

/**
 * Parsed `tsconfig.json` `paths`/`baseUrl` configuration, immutable for the life of one generate*() run.
 * See {@link loadTsconfigPaths}.
 *
 * @remarks
 * {@link loadTsconfigPaths} returns one only when the config sets a non-empty `paths` or a `baseUrl`.
 * {@link resolveAliasImport} reads `compilerOptions` and never changes it.
 *
 * @example
 * ```ts
 * import type { TsconfigPathsResolution } from "./_ipc/resolve-tsconfig-paths.js"
 *
 * const resolution: TsconfigPathsResolution = {
 *   compilerOptions: { baseUrl: "/repo", paths: { "@/*": ["src/*"] } },
 *   configFile: "/repo/tsconfig.json",
 * }
 * console.log(resolution.configFile) // "/repo/tsconfig.json"
 * ```
 *
 * @see {@link loadTsconfigPaths}
 * @see {@link resolveAliasImport}
 */
export interface TsconfigPathsResolution {
  /** The subset of `compilerOptions` `ts.resolveModuleName()` needs: at minimum `paths` and/or `baseUrl`. */
  readonly compilerOptions: TS.CompilerOptions
  /** Absolute path of the tsconfig.json this was loaded from, for diagnostics. */
  readonly configFile: string
}

/**
 * Opaque memoization for {@link resolveAliasImport}, created once per generate*() run via
 * {@link createAliasResolutionCache} and threaded through `ImportResolutionContext`. Kept
 * distinct from `TsconfigPathsResolution` (immutable config) so the cache's internal
 * representation stays free to change without touching that type's shape.
 *
 * @remarks
 * {@link resolveAliasImport} writes to it, so do not share one cache between runs that use different
 * {@link TsconfigPathsResolution} values: an answer cached for one config is returned for the other. A
 * cached `undefined` is an answer too, and is not looked up again.
 *
 * @example
 * ```ts
 * import { createAliasResolutionCache, type AliasResolutionCache } from "./_ipc/resolve-tsconfig-paths.js"
 *
 * const cache: AliasResolutionCache = createAliasResolutionCache()
 * console.log(cache.resolutions.has("a.ts\0@/x")) // false
 * ```
 *
 * @see {@link createAliasResolutionCache}
 * @see {@link resolveAliasImport}
 */
export interface AliasResolutionCache {
  /**
   * Keyed by `` `${importingFile}\0${specifier}` ``, not by `specifier` alone. With one
   * fixed `compilerOptions` object and no project-reference support, `paths`-pattern
   * substitution itself doesn't depend on the importing file, but `ts.resolveModuleName()`'s
   * fallback behavior when `paths` doesn't match a real file (classic-mode ancestor search,
   * extension-preference edge cases) legitimately can. A `Map`, not a network call, so
   * keying defensively by both costs nothing.
   */
  readonly resolutions: Map<string, string | undefined>
}

/**
 * Creates a fresh, empty {@link AliasResolutionCache} for one generate*()/computeArtifacts() run.
 *
 * @remarks
 * Each call returns a new, independent cache. The function reads nothing and cannot fail.
 * @returns An empty cache: pass the same one to every {@link resolveAliasImport} call of the run.
 * @example
 * ```ts
 * import { createAliasResolutionCache } from "./_ipc/resolve-tsconfig-paths.js"
 *
 * const cache = createAliasResolutionCache()
 * console.log(cache.resolutions.size) // 0
 * ```
 * @see {@link AliasResolutionCache}
 */
export function createAliasResolutionCache(): AliasResolutionCache {
  return { resolutions: new Map() }
}

/**
 * `Reflect.getOwnPropertyDescriptor`, read once when this module loads, so code that replaces it, or
 * `Object.prototype.hasOwnProperty`, later cannot change the answer. Not `Object.hasOwn`: a package that carries this
 * copy may compile for ES2020. Not a bound `hasOwnProperty`: a consumer's typed lint (unbound-method) rejects it.
 */
const GET_OWN_DESCRIPTOR = Reflect.getOwnPropertyDescriptor

/** @returns the error's own string `code`, as Node.js's fs sets it, or undefined when it has none. */
function getOwnCode(error: unknown): string | undefined {
  if (
    typeof error !== "object" ||
    error === null ||
    GET_OWN_DESCRIPTOR(error, "code") === undefined
  )
    return undefined
  const { code } = error as { code: unknown }
  return typeof code === "string" ? code : undefined
}

/** @returns the error's message, or the value as text when it is not an Error. */
function getMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * @returns `true` when the path names a file, `false` when it names none (an own `ENOENT` or `ENOTDIR`, or a folder), or
 *   the error when the check itself failed.
 */
async function getIsFile(
  filePath: string,
  fs: BuildFileSystem,
): Promise<boolean | { readonly error: unknown }> {
  try {
    return (await fs.stat(filePath)).isFile()
  } catch (error) {
    // These two codes mean the path names no file. Any other error is a file that could not be checked.
    const code = getOwnCode(error)
    return code === "ENOENT" || code === "ENOTDIR" ? false : { error }
  }
}

/**
 * A problem with the tsconfig that is reported rather than thrown. Structurally the same as each package's
 * own warning type.
 *
 * @remarks
 * {@link loadTsconfigPaths} produces at most one per call. When it comes with a `resolution`, the compiler
 * reported problems but some `paths` still parsed.
 *
 * @example
 * ```ts
 * import type { TsconfigWarning } from "./_ipc/resolve-tsconfig-paths.js"
 *
 * const warning: TsconfigWarning = { file: "/repo/tsconfig.json", message: "Could not read the file." }
 * console.log(`${warning.file}: ${warning.message}`) // "/repo/tsconfig.json: Could not read the file."
 * ```
 *
 * @see {@link LoadTsconfigPathsResult}
 */
export interface TsconfigWarning {
  /** Absolute path of the tsconfig the warning applies to. */
  readonly file: string
  /** Human-readable explanation of what was skipped and why. */
  readonly message: string
}

/**
 * What {@link loadTsconfigPaths} found: the resolution to use, and a warning to report.
 *
 * @remarks
 * The two fields are independent. Either, both or neither can be set: a config with a recoverable problem
 * gives both, a config with no aliases and no problem gives neither.
 *
 * @example
 * ```ts
 * import type { LoadTsconfigPathsResult } from "./_ipc/resolve-tsconfig-paths.js"
 *
 * const nothing: LoadTsconfigPathsResult = { resolution: undefined, warning: undefined }
 * console.log(nothing.resolution === undefined) // true
 * ```
 *
 * @see {@link loadTsconfigPaths}
 */
export interface LoadTsconfigPathsResult {
  /** The `paths`/`baseUrl` to resolve aliases with; `undefined` when the tsconfig sets neither, or none was read. */
  readonly resolution: TsconfigPathsResolution | undefined
  /** A problem to report about the tsconfig; `undefined` when there is none. */
  readonly warning: TsconfigWarning | undefined
}

/**
 * The compiler's own functions take a path written with `/` and assert it when they report a problem in the file, so
 * a path with the platform's separator (a backslash on Windows) is written with `/` for them.
 *
 * @remarks
 * Every occurrence of `separator` becomes `/`. With `separator` set to `/` the path comes back unchanged.
 * The function is pure and does not check that the file exists.
 * @param file - an absolute path as the platform writes it.
 * @param separator - the platform's path separator.
 * @returns the same path written with `/`.
 * @example
 * ```ts
 * import { formatTypescriptPath } from "./_ipc/resolve-tsconfig-paths.js"
 *
 * console.log(formatTypescriptPath("C:\\repo\\tsconfig.json", "\\")) // "C:/repo/tsconfig.json"
 * ```
 * @see {@link loadTsconfigPaths}
 */
export function formatTypescriptPath(file: string, separator: string): string {
  return file.split(separator).join("/")
}

/**
 * What {@link loadTsconfigPaths} reads.
 *
 * @see {@link loadTsconfigPaths}
 */
export interface LoadTsconfigPathsOptions {
  /** The consuming package's name, used in the message when no usable compiler resolved. */
  readonly product: string
  /** The project root: the default tsconfig is `root/tsconfig.json`, and a relative `tsconfig` is resolved from here. */
  readonly root: string
  /**
   * The tsconfig to read, or `false` to turn alias resolution off.
   * @defaultValue `root/tsconfig.json`, read only if it exists
   */
  readonly tsconfig?: string | false
  /** The filesystem the config is read through. */
  readonly fs: BuildFileSystem
}

/**
 * Loads and parses a `tsconfig.json` for alias resolution. Called exactly once per
 * `generate*()`/`computeArtifacts()` invocation, at the same point
 * `resolveAllowlistedPackages()` is already called once, so at most one tsconfig-related
 * warning is ever produced per run, never once per file scanned.
 *
 * @param input - The package name, the project root, the tsconfig to read and the filesystem.
 * @returns The resolution, or `undefined` when there is nothing to resolve with, and at most one warning.
 * @remarks
 * `tsconfig: false` disables alias resolution entirely.
 * Leaving `tsconfig` out (the default) looks for `root/tsconfig.json` exactly:
 * deliberately not `ts.findConfigFile()`'s upward directory walk, since every other
 * root-relative mechanism in this codebase (schema discovery, `packages` resolution)
 * treats `root` as a hard boundary. A missing default tsconfig is silent (most projects
 * don't use aliases); a missing *explicit* `tsconfig` is a real misconfiguration and
 * warns. Only a `stat` that fails with the error's own `ENOENT` or `ENOTDIR` code means missing: any other failure
 * (such as `EACCES`) warns with its code, default or explicit, since a file that cannot be read is not a missing
 * one. `jsconfig.json` is intentionally not auto-detected: pass `tsconfig:
 * "jsconfig.json"` explicitly if needed; this loader only cares about the file's JSON
 * shape, not its name.
 *
 * Reading goes through two paths. The tsconfig file itself is read with `fs.readFile`. Its `extends` chain
 * and the file lists its `include` implies are read by the compiler through `ts.sys`, the real file system,
 * whatever `fs` is. A failure to read or parse the file becomes a warning, not an exception, and the
 * warning names the absolute path. TypeScript's "no inputs were found" diagnostic (18003) is ignored; any
 * other diagnostic from the config becomes the warning, and the `paths` that did parse are still used.
 *
 * Security: `tsconfig` and the tsconfig's `extends` are trusted configuration. An absolute
 * `tsconfig`, or one with `..` segments, is read from outside `root`, and `extends` can name a file
 * anywhere the process can read. The function writes nothing and spawns nothing.
 *
 * The gate for building a resolution is "`paths` non-empty OR `baseUrl` set", not `paths`
 * alone. A `baseUrl`-only tsconfig (no `paths` at all) still makes TypeScript resolve
 * bare specifiers relative to `baseUrl`. `ts.resolveModuleName()` already handles that
 * once `compilerOptions.baseUrl` is passed through.
 * @throws Error from `assertCompilerApi` when the config file exists and no loaded compiler has the classic
 *   API (the bundled TypeScript 6 was stripped from the install). The message says how to reinstall; fix
 *   the install and run again.
 * @throws TypeError when `input` is not one options object, as when a JavaScript caller still passes the
 *   package name first. The message gives the call form. No other failure throws.
 * @example
 * ```ts
 * import { mkdtempSync, writeFileSync } from "node:fs"
 * import { mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises"
 * import { tmpdir } from "node:os"
 * import path from "node:path"
 * import { loadTsconfigPaths } from "./_ipc/resolve-tsconfig-paths.js"
 *
 * const fs = {
 *   readFile,
 *   writeFile,
 *   mkdir: async (dir: string, options: { readonly recursive: true }) => void (await mkdir(dir, options)),
 *   readdir,
 *   stat,
 *   realpath,
 * }
 * const root = mkdtempSync(path.join(tmpdir(), "app-"))
 * writeFileSync(path.join(root, "tsconfig.json"), '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }')
 * const { resolution, warning } = await loadTsconfigPaths({ product: "my-package", root, fs })
 * console.log(resolution?.compilerOptions.paths) // {"@/*":["./src/*"]}
 * console.log(warning) // undefined
 * ```
 * @see {@link resolveAliasImport}
 * @see {@link LoadTsconfigPathsResult}
 * @see `assertCompilerApi` in `compiler-api.ts`
 */
export async function loadTsconfigPaths(
  input: LoadTsconfigPathsOptions,
): Promise<LoadTsconfigPathsResult> {
  // A JavaScript caller can still pass the positional form, so the check reads the argument as unknown.
  const value: unknown = input
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError(
      "loadTsconfigPaths takes one options object: loadTsconfigPaths({ product, root, tsconfig, fs }).",
    )
  const { product, root, tsconfig: tsconfigOption, fs } = input
  if (tsconfigOption === false) return { resolution: undefined, warning: undefined }

  const isExplicit = tsconfigOption !== undefined
  const configFile = path.resolve(root, tsconfigOption ?? "tsconfig.json")

  const isFile = await getIsFile(configFile, fs)
  if (typeof isFile === "object")
    return {
      resolution: undefined,
      warning: {
        file: configFile,
        message: `Could not check whether "${configFile}" exists (${getOwnCode(isFile.error) ?? "no error code"}): ${getMessage(isFile.error)}. A file that cannot be read is not a missing one, so path aliases stay off until it can be read.`,
      },
    }
  if (!isFile) {
    if (!isExplicit) return { resolution: undefined, warning: undefined }
    return {
      resolution: undefined,
      warning: {
        file: configFile,
        message: `"tsconfig" was set to "${tsconfigOption}", but no file exists at "${configFile}".`,
      },
    }
  }

  // The first use of the compiler on the scan path, so only reached once a config file exists: with
  // none (or a missing explicit path) the compiler is never touched and the early returns above
  // stand. Without this, `ts.readConfigFile()` below would die with a raw "is not a function" when no
  // usable compiler resolved (the bundled TypeScript 6 stripped from an install).
  assertCompilerApi(product, TYPESCRIPT_COMPILER)
  // The config itself is read through the filesystem the build was handed; an `extends` chain and the file
  // inclusion are still resolved through the compiler's own `ts.sys`.
  let text: string
  try {
    text = await fs.readFile(configFile, "utf8")
  } catch (error) {
    const readCode = getOwnCode(error)
    return {
      resolution: undefined,
      warning: {
        file: configFile,
        message: `Could not read "${configFile}"${readCode === undefined ? "" : ` (${readCode})`}: ${getMessage(error)}`,
      },
    }
  }
  const readResult = TYPESCRIPT_COMPILER.parseConfigFileTextToJson(
    formatTypescriptPath(configFile, path.sep),
    text,
  )
  if (readResult.error) {
    const detail = TYPESCRIPT_COMPILER.flattenDiagnosticMessageText(
      readResult.error.messageText,
      TYPESCRIPT_COMPILER.sys.newLine,
    )
    return {
      resolution: undefined,
      warning: {
        file: configFile,
        message: `Could not parse "${configFile}": ${detail}`,
      },
    }
  }

  const parsed = TYPESCRIPT_COMPILER.parseJsonConfigFileContent(
    readResult.config,
    TYPESCRIPT_COMPILER.sys,
    path.dirname(configFile),
  )
  // TS18003 ("No inputs were found") only says the config's `include` matches nothing, which alias resolution
  // does not need. Anything else is reported, and whatever paths did parse are still used.
  const problems = parsed.errors.filter((diagnostic) => diagnostic.code !== 18003)
  const warning: TsconfigWarning | undefined =
    problems.length === 0
      ? undefined
      : {
          file: configFile,
          message: `"${configFile}" has problems the compiler reported: ${problems
            .map((diagnostic) =>
              TYPESCRIPT_COMPILER.flattenDiagnosticMessageText(
                diagnostic.messageText,
                TYPESCRIPT_COMPILER.sys.newLine,
              ),
            )
            .join("; ")}`,
        }
  const { paths, baseUrl } = readPathMappingOptions(parsed.options)

  const hasPaths = paths !== undefined && Object.keys(paths).length > 0
  if (!hasPaths && baseUrl === undefined) {
    return { resolution: undefined, warning }
  }

  return { resolution: { compilerOptions: parsed.options, configFile }, warning }
}

/**
 * What {@link resolveAliasImport} reads.
 *
 * @see {@link resolveAliasImport}
 */
export interface ResolveAliasImportOptions {
  /** The bare import specifier, as the importing file writes it. */
  readonly specifier: string
  /** The absolute path of the file that imports it. */
  readonly importingFile: string
  /** What {@link loadTsconfigPaths} loaded. */
  readonly resolution: TsconfigPathsResolution
  /** The run's {@link AliasResolutionCache}. */
  readonly cache: AliasResolutionCache
}

/**
 * Resolves one bare import specifier against a project's `tsconfig.json` `paths`/`baseUrl`,
 * or returns `undefined` if it doesn't resolve through this mechanism.
 *
 * @remarks
 * Necessarily synchronous: `ts.resolveModuleName()` has no async form, matching how
 * `tsc`/`tsserver` themselves always call it. `ts.sys` is used directly as the resolution
 * host (an existing Node-backed singleton the `typescript` package exports; nothing to
 * construct).
 *
 * The result is cached per `importingFile` and `specifier`, including a result of `undefined`. The lookup
 * reads the real file system through `ts.sys` and may stat several candidate files. The function does not
 * throw for an alias that matches nothing.
 *
 * Two safety/scope filters apply to any candidate `ts.resolveModuleName()` returns,
 * independent of its own internal fallback behavior:
 *  - **Never resolves into `node_modules`.** `ts.resolveModuleName()` can, in principle,
 *    fall through to classic Node resolution and land inside `node_modules`. Any resolved
 *    path containing a `node_modules` path segment (checked after `path.normalize()`, so
 *    mixed separators can't slip past it on Windows) is discarded here. Bare package
 *    specifiers continue to be handled exclusively by `resolvePackageImport()`:
 *    this mechanism never overlaps with that trust boundary.
 *  - **`.ts`/`.tsx` only.** Matches `resolveRelativeImport()`'s own existing candidate set
 *    and `resolve-package-schema.ts`'s `SCHEMA_FILE_EXTENSIONS`: this codebase's static-
 *    analysis pipeline reads only `.ts` and `.tsx` today. Any other resolved file is a risk.
 *    `ts.createSourceFile()` would not error on it; it would parse garbage. That is the
 * "guess" the warn-don't-guess rule exists to prevent. The test is on the file name's ending, so a `.d.ts`
 * file passes it.
 * @param input - The specifier, the file that imports it, the loaded resolution and the run's cache.
 * @returns The absolute path of the `.ts` or `.tsx` file the alias names, or `undefined` when it names none
 *   outside `node_modules`.
 * @throws TypeError when `input` is not one options object, as when a JavaScript caller still passes the
 *   specifier first. The message gives the call form.
 * @example
 * ```ts
 * import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
 * import { tmpdir } from "node:os"
 * import path from "node:path"
 * import { createAliasResolutionCache, resolveAliasImport } from "./_ipc/resolve-tsconfig-paths.js"
 *
 * const root = mkdtempSync(path.join(tmpdir(), "app-"))
 * mkdirSync(path.join(root, "src", "lib"), { recursive: true })
 * writeFileSync(path.join(root, "src", "lib", "env.ts"), "export const env = {}\n")
 * const resolution = {
 *   compilerOptions: { paths: { "@/*": [path.join(root, "src", "*")] } },
 *   configFile: path.join(root, "tsconfig.json"),
 * }
 * const cache = createAliasResolutionCache()
 * const file = resolveAliasImport({ specifier: "@/lib/env", importingFile: path.join(root, "src", "main.ts"), resolution, cache })
 * console.log(file?.endsWith(path.join("src", "lib", "env.ts"))) // true
 * ```
 * @see {@link loadTsconfigPaths}
 * @see {@link createAliasResolutionCache}
 * @see {@link AliasResolutionCache}
 */
export function resolveAliasImport(input: ResolveAliasImportOptions): string | undefined {
  // A JavaScript caller can still pass the positional form, so the check reads the argument as unknown.
  const value: unknown = input
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError(
      "resolveAliasImport takes one options object: resolveAliasImport({ specifier, importingFile, resolution, cache }).",
    )
  const { specifier, importingFile, resolution, cache } = input
  const cacheKey = `${importingFile}\0${specifier}`
  if (cache.resolutions.has(cacheKey)) return cache.resolutions.get(cacheKey)

  const result = TYPESCRIPT_COMPILER.resolveModuleName(
    specifier,
    importingFile,
    resolution.compilerOptions,
    TYPESCRIPT_COMPILER.sys,
  )
  const resolvedFileName = result.resolvedModule?.resolvedFileName

  let resolved: string | undefined
  if (resolvedFileName) {
    const normalized = path.normalize(resolvedFileName)
    const isInNodeModules = normalized.split(path.sep).includes("node_modules")
    const isTsSource = /\.tsx?$/.test(normalized)
    if (!isInNodeModules && isTsSource) resolved = normalized
  }

  cache.resolutions.set(cacheKey, resolved)
  return resolved
}
