// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { ApiTypeParameterListMixin, ExcerptTokenKind } from "@microsoft/api-extractor-model"
import type { ApiItem, ApiPackage, Excerpt } from "@microsoft/api-extractor-model"
import * as ts from "typescript"
import path from "node:path"

/**
 * Ported from repo-contract's `scripts/api-contract/type-assignability.ts`. The engine now lives
 * only here (see the note in `checks/api-contract.ts`). repo-contract consumes it as a
 * devDependency instead of hosting a copy.
 *
 * The TypeChecker probe engine. It builds an in-memory `ts.Program`. A custom `ts.CompilerHost`
 * wraps the default one for lib files only; the declaration text never touches the disk. The
 * program holds two virtual declaration files and a synthetic probe file. The two files are the
 * baseline's integrity-checked `.d.ts` rollup and the current, freshly generated one. The probe
 * file holds one assignment in the direction the position needs. The engine then reads the
 * compiler's `getSemanticDiagnostics()` for a "not assignable" error. This is the real
 * TypeChecker's assignability, not a structural approximation or a comparison of type strings.
 *
 * The engine rebuilds type text from excerpt tokens and lets the compiler check it. It never parses
 * TypeScript syntax itself. So unions, intersections, conditional, mapped and indexed-access types,
 * function types, `keyof`, `typeof` and `infer` all work without special cases. Each is `Content`
 * token syntax around zero or more `Reference` tokens. The hard part is rebuilding the exact
 * contextual type expression from API Extractor's excerpt tokens and resolving every reference.
 * When that fails, this module returns `"unknown"` instead of guessing.
 */

export type AssignabilityDirection = "contravariant" | "covariant" | "invariant"
type AssignabilityResult = "compatible" | "breaking" | "unknown"

export interface AssignabilityContext {
  readonly baselineDts: string
  readonly currentDts: string
  readonly baselineRefIndex: ReadonlyMap<string, string>
  readonly currentRefIndex: ReadonlyMap<string, string>
  readonly oldExcerpt: Excerpt
  readonly newExcerpt: Excerpt
  /**
   * Type-parameter names in scope at this position: its own and every ancestor container's. An
   * excerpt that names one is forced to "unknown" rather than instantiated unsoundly.
   */
  readonly freeTypeParameterNames: ReadonlySet<string>
}

/**
 * Maps every `ApiItem`'s canonical reference to the name it's exported under at the top level of
 * the package's rolled-up declarations. It walks the whole `ApiPackage` tree, unfiltered by release
 * tag: a probe must resolve a reference even when the classifier pass would trim its container.
 * `ApiModel.resolveDeclarationReference()` does not fit: it resolves a parsed TSDoc link tag against
 * a contextual item. Here the input is an `ExcerptToken.canonicalReference`, and the output is a
 * locally importable name.
 * @param pkg - The API package (baseline's or current's) to walk.
 * @returns A map from every item's canonical reference string to the name it's imported under at the top level of that package's rolled-up declarations.
 */
export function buildReferenceIndex(pkg: ApiPackage): Map<string, string> {
  const index = new Map<string, string>()

  /**
   * @param item - The API item (and, recursively, its container children) to visit.
   * @param topLevelName - The name of the top-level export `item` is, or sits inside.
   */
  function visit(item: ApiItem, topLevelName: string): void {
    index.set(item.canonicalReference.toString(), topLevelName)
    for (const child of item.members) visit(child, topLevelName)
  }

  for (const entryPoint of pkg.entryPoints) {
    for (const member of entryPoint.members) visit(member, member.displayName)
  }

  return index
}

/**
 * Maps every `ApiItem`'s canonical reference to the item itself. The `resolveAssignability` bridge
 * in check.ts uses it to find the `Excerpt` and type-parameter context behind a
 * `compatibility-classifier.ts` query, which names only a canonical reference.
 * @param pkg - The API package (baseline's or current's) to walk.
 * @returns A map from every item's canonical reference string to the item itself.
 */
export function buildItemIndex(pkg: ApiPackage): Map<string, ApiItem> {
  const index = new Map<string, ApiItem>()

  /**
   * @param item - The API item (and, recursively, its container children) to visit.
   */
  function visit(item: ApiItem): void {
    index.set(item.canonicalReference.toString(), item)
    for (const child of item.members) visit(child)
  }

  for (const entryPoint of pkg.entryPoints) visit(entryPoint)
  return index
}

/**
 * Every type-parameter name visible at `item`'s position: its own plus every ancestor container's.
 * @param item - The API item whose enclosing type-parameter scope is being computed.
 * @returns The set of type-parameter names in scope at `item`'s position.
 */
export function getFreeTypeParameterNamesFor(item: ApiItem): ReadonlySet<string> {
  const names = new Set<string>()
  for (const entry of item.getHierarchy()) {
    if (ApiTypeParameterListMixin.isBaseClassOf(entry)) {
      for (const tp of entry.typeParameters) names.add(tp.name)
    }
  }
  return names
}

type Snapshot = "baseline" | "current"

interface ImportSpec {
  readonly localName: string
  readonly importedName: string
  readonly snapshot: Snapshot
}

interface Reconstruction {
  readonly text: string
  readonly imports: readonly ImportSpec[]
}

/**
 * @param char - One character (or `""`, past either end of a string) to classify.
 * @returns Whether `char` is a "word" character (`[A-Za-z0-9_]`): the same class regex `\b` boundaries are defined against.
 */
/** @internal Exported for direct unit coverage. */
export function getIsWordChar(char: string): boolean {
  return /^\w$/.test(char)
}

/**
 * Whole-word substring search, equivalent to `new RegExp(\`\\b${word}\\b\`)`. It scans the string
 * instead because `security/detect-non-literal-regexp` flags a built `RegExp`, however well `word`
 * is escaped.
 * @param haystack - The text to search.
 * @param word - The exact word to search for, matched only where it isn't adjacent to another word character.
 * @returns Whether `word` occurs in `haystack` as a whole word.
 */
/** @internal Exported for direct unit coverage. */
export function getContainsWholeWord(haystack: string, word: string): boolean {
  if (word.length === 0) return false

  return Array.from({ length: haystack.length }, (_, start) => start).some(
    (start) =>
      haystack.startsWith(word, start) &&
      !getIsWordChar(haystack.charAt(start - 1)) &&
      !getIsWordChar(haystack.charAt(start + word.length)),
  )
}

/**
 * Walks an excerpt's spanned tokens, copying `Content` tokens verbatim and substituting `Reference`
 * tokens with a synthesized locally-aliased import. Returns `undefined`, the module's "can't safely
 * probe" signal, in two cases. A content token whole-word-matches a free type-parameter name. Or a
 * reference token has no importable name: it is in an external package, or the release-tag
 * threshold trimmed it.
 * @param excerpt - The excerpt (a parameter type, return type, etc.) to reconstruct as standalone source text.
 * @param refIndex - The reference index (baseline's or current's, matching `snapshot`) used to resolve `Reference` tokens to importable names.
 * @param snapshot - Which side of the comparison `excerpt` came from; recorded on each generated import so the probe imports from the right virtual `.d.ts` file.
 * @param aliasPrefix - Prefix used to synthesize unique local import names, avoiding collisions between the two sides of the probe.
 * @param freeTypeParameterNames - Type-parameter names in scope at this position; any `Content` token that whole-word-matches one aborts the reconstruction.
 * @returns The reconstructed type expression text plus the imports it requires, or `undefined` if it can't be safely reconstructed.
 */
function reconstructTypeExpression(
  excerpt: Excerpt,
  refIndex: ReadonlyMap<string, string>,
  snapshot: Snapshot,
  aliasPrefix: string,
  freeTypeParameterNames: ReadonlySet<string>,
): Reconstruction | undefined {
  const imports: ImportSpec[] = []
  let text = ""

  for (const token of excerpt.spannedTokens) {
    if (token.kind === ExcerptTokenKind.Content) {
      for (const typeParameterName of freeTypeParameterNames) {
        if (getContainsWholeWord(token.text, typeParameterName)) return undefined
      }
      text += token.text
      continue
    }

    // A token with no canonical reference stringifies to "undefined", which no index holds.
    const importedName = refIndex.get(String(token.canonicalReference))
    // Stryker disable next-line ConditionalExpression: an unresolved reference also makes the probe fail to compile, which is "unknown" too -- this return only skips running the compiler
    if (importedName === undefined) return undefined

    const localName = `${aliasPrefix}_${String(imports.length)}`
    imports.push({ localName, importedName, snapshot })
    text += localName
  }

  return { text, imports }
}

/**
 * @param fileName - A file path as passed by the TypeScript compiler host, possibly using backslash separators.
 * @returns `fileName` normalized to forward-slash, POSIX-style form, matching the virtual file map's keys.
 */
function normalizeVirtualPath(fileName: string): string {
  return path.posix.normalize(fileName.replace(/\\/g, "/"))
}

/**
 * @param files - The in-memory virtual file map (path to source text) for the baseline `.d.ts`, current `.d.ts`, and synthetic probe file. A live reference: later mutations (e.g. swapping in a new probe file's text) are visible to the returned host without rebuilding it.
 * @param compilerOptions - The compiler options the resulting host's default (disk-backed) behavior falls back to for everything not in `files`, e.g. lib files.
 * @returns A `ts.CompilerHost` that resolves paths present in `files` from memory and delegates everything else to a standard disk-backed host. Reuses a previously parsed `ts.SourceFile` whenever a path is requested again with unchanged content: letting `ts.createProgram`'s own `oldProgram` reuse skip re-parsing/re-binding the baseline/current `.d.ts` rollups on every probe, since only the synthetic probe file's content actually changes between probes.
 */
function createVirtualCompilerHost(
  files: ReadonlyMap<string, string>,
  compilerOptions: ts.CompilerOptions,
): ts.CompilerHost {
  const base = ts.createCompilerHost(compilerOptions, true)
  const sourceFileCache = new Map<
    string,
    { readonly content: string; readonly file: ts.SourceFile }
  >()

  return {
    ...base,
    fileExists: (fileName) =>
      files.has(normalizeVirtualPath(fileName)) || base.fileExists(fileName),
    readFile: (fileName) => files.get(normalizeVirtualPath(fileName)) ?? base.readFile(fileName),
    getSourceFile: (fileName, languageVersionOrOptions, onError) => {
      const path = normalizeVirtualPath(fileName)
      const content = files.get(path)
      if (content === undefined)
        return base.getSourceFile(fileName, languageVersionOrOptions, onError)

      const cached = sourceFileCache.get(path)
      if (cached?.content === content) return cached.file

      const file = ts.createSourceFile(fileName, content, languageVersionOrOptions, true)
      sourceFileCache.set(path, { content, file })
      return file
    },
  }
}

/**
 * `probeAssignability` runs the TypeScript compiler once per direction checked. That is up to
 * twice per `checkAssignability` call, and there is one call per compared API item. Every call
 * shares `compilerOptions` and, within one `runApiContractCheck` run, the same `baselineDts` and
 * `currentDts` text. Only the synthetic probe file changes. The hot path's main cost would be
 * rebuilding the host, which reads every lib file from disk, and re-binding both rollups per probe.
 * This module-level cache, keyed on the `baselineDts`/`currentDts` pair, lets every probe in a run
 * reuse one host. Through `oldProgram` it also reuses the already-bound rollups. A different pair
 * rebuilds it: a new run, or a test that switches fixtures in the same process.
 */
interface ProbeHostCache {
  readonly baselineDts: string
  readonly currentDts: string
  readonly files: Map<string, string>
  readonly host: ts.CompilerHost
  program: ts.Program | undefined
}

// Module-scoped so `checkAssignability` and `probeAssignability`, both public and tested, keep
// their signatures. The cache only saves time; no caller sees a difference. `.current` is
// reassigned on a cache miss.
const PROBE_HOST_CACHE_REF: { current: ProbeHostCache | undefined } = { current: undefined }

const PROBE_PATH = "/__probe__.ts"

const PROBE_COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true,
  skipLibCheck: true,
  noEmit: true,
}

/**
 * @param baselineDts - The baseline package's `.d.ts` rollup text for this probe.
 * @param currentDts - The current package's `.d.ts` rollup text for this probe.
 * @returns The cached (or freshly built, on a cache miss) host/file-map/program-so-far for this exact `baselineDts`/`currentDts` pair.
 */
function getProbeHost(baselineDts: string, currentDts: string): ProbeHostCache {
  const cached = PROBE_HOST_CACHE_REF.current
  if (cached?.baselineDts === baselineDts && cached.currentDts === currentDts) {
    return cached
  }

  const files = new Map<string, string>([
    ["/__baseline__.d.ts", baselineDts],
    ["/__current__.d.ts", currentDts],
  ])
  const host = createVirtualCompilerHost(files, PROBE_COMPILER_OPTIONS)
  const fresh: ProbeHostCache = { baselineDts, currentDts, files, host, program: undefined }
  PROBE_HOST_CACHE_REF.current = fresh
  return fresh
}

/**
 * @param input - The two `.d.ts` rollups to compile against, the synthesized imports the reconstructed types need, and the `from`/`to` type expressions to check assignability between.
 * @param input.baselineDts - The baseline package's self-contained `.d.ts` rollup text, mounted as a virtual file.
 * @param input.currentDts - The current package's self-contained `.d.ts` rollup text, mounted as a virtual file.
 * @param input.imports - The synthesized aliased imports the reconstructed `fromText`/`toText` expressions reference.
 * @param input.fromText - The source-side type expression text for the probe assignment.
 * @param input.toText - The target-side type expression text for the probe assignment.
 * @returns `"compatible"` if the real TypeScript compiler accepts assigning `fromText` to `toText`, `"breaking"` if it reports a "not assignable" diagnostic on the assignment line, or `"unknown"` if the probe itself couldn't be trusted (a syntax error, or a diagnostic anywhere else).
 */
function probeAssignability(input: {
  readonly baselineDts: string
  readonly currentDts: string
  readonly imports: readonly ImportSpec[]
  readonly fromText: string
  readonly toText: string
}): AssignabilityResult {
  const importLines = input.imports.map(
    (i) => `import type { ${i.importedName} as ${i.localName} } from "./__${i.snapshot}__";`,
  )

  const preambleLines = [
    ...importLines,
    `type __From = ${input.fromText};`,
    `type __To = ${input.toText};`,
    "declare const __v__: __From;",
  ]
  const assignmentLine = "const __c__: __To = __v__;"
  const probeSource = [...preambleLines, assignmentLine].join("\n")

  const probeCache = getProbeHost(input.baselineDts, input.currentDts)
  probeCache.files.set(PROBE_PATH, probeSource)

  const program = ts.createProgram(
    [PROBE_PATH],
    PROBE_COMPILER_OPTIONS,
    probeCache.host,
    probeCache.program,
  )
  probeCache.program = program
  if (program.getSyntacticDiagnostics().length > 0) return "unknown"

  // TypeScript reports an assignability failure under several codes, by the shape of the mismatch
  // (2322 "not assignable", 2741 and 2739 "missing property"). No single code can be filtered on.
  // So every diagnostic is classified by *position*. A real assignability failure is reported on
  // the assignment line, which is the probe's last line by construction. A diagnostic anywhere
  // else, such as an unresolved import or a syntax problem in a rebuilt alias, means the probe
  // cannot be trusted. It does not mean the assignment failed.
  //
  // Counted from the probe text, not `preambleLines.length`. A rebuilt `fromText` or `toText` can
  // span several lines (an inline object type, a wrapped union), and an element count misses them.
  // A real "not assignable" on the assignment line would then read as "elsewhere", turning a
  // breaking change into "unknown". `assignmentLine` has no newline, so it is always the last line.
  const assignmentLineIndex = probeSource.split("\n").length - 1
  const semanticDiagnostics = program.getSemanticDiagnostics()

  const handleAssignmentLine = (d: ts.Diagnostic): boolean =>
    // Stryker disable next-line ConditionalExpression, LogicalOperator, EqualityOperator: TypeScript attaches a start to every diagnostic that has a file, so the `start` check only narrows the type
    d.file?.fileName === PROBE_PATH &&
    d.start !== undefined &&
    d.file.getLineAndCharacterOfPosition(d.start).line === assignmentLineIndex
  if (!semanticDiagnostics.every(handleAssignmentLine)) return "unknown"

  return semanticDiagnostics.length > 0 ? "breaking" : "compatible"
}

/**
 * @param context - The baseline/current `.d.ts` rollups, their reference indexes, the old and new excerpts being compared, and the type-parameter names in scope.
 * @param direction - Which direction(s) assignability must hold for the position being checked: `"contravariant"` (old must accept new, e.g. a parameter type), `"covariant"` (new must accept old, e.g. a return type), or `"invariant"` (both directions, e.g. an invariant generic position).
 * @returns `"compatible"` if every required direction is assignable, the first non-`"compatible"` result (`"breaking"` or `"unknown"`) otherwise, and `"unknown"` if either excerpt couldn't be reconstructed.
 */
export function checkAssignability(
  context: AssignabilityContext,
  direction: AssignabilityDirection,
): AssignabilityResult {
  const oldReconstruction = reconstructTypeExpression(
    context.oldExcerpt,
    context.baselineRefIndex,
    "baseline",
    "__old",
    context.freeTypeParameterNames,
  )
  const newReconstruction = reconstructTypeExpression(
    context.newExcerpt,
    context.currentRefIndex,
    "current",
    "__new",
    context.freeTypeParameterNames,
  )
  if (!oldReconstruction || !newReconstruction) return "unknown"

  const directionsToCheck: readonly {
    readonly from: Reconstruction
    readonly to: Reconstruction
  }[] =
    direction === "contravariant"
      ? [{ from: oldReconstruction, to: newReconstruction }]
      : direction === "covariant"
        ? [{ from: newReconstruction, to: oldReconstruction }]
        : [
            { from: oldReconstruction, to: newReconstruction },
            { from: newReconstruction, to: oldReconstruction },
          ]

  for (const { from, to } of directionsToCheck) {
    const result = probeAssignability({
      baselineDts: context.baselineDts,
      currentDts: context.currentDts,
      imports: [...oldReconstruction.imports, ...newReconstruction.imports],
      fromText: from.text,
      toText: to.text,
    })
    if (result !== "compatible") return result
  }

  return "compatible"
}
