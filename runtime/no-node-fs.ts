// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The `no-node-fs` ESLint rule: library code must not import `node:fs`; it takes a filesystem from its caller
// (see `build-fs.ts`). This file is the canonical source; a package carries a managed copy
// (`src/_ipc/no-node-fs.ts`, see `sync`) and supplies its own wording.
//
// The rule is a plain object, and it names node types as strings, so it imports only types from
// `@typescript-eslint/utils`: the import is erased when the copy compiles, and the rule loads in a package that
// does not install that package (test/runtime-type-only-imports.test.ts).
import type { TSESLint, TSESTree } from "@typescript-eslint/utils"
import { getMatchesAllowList } from "./glob.js"

/**
 * What differs between the packages that carry the rule: where its documentation lives and what to read.
 *
 * @remarks
 * {@link createNoNodeFs} copies `adr` and `guide` into the report message as given. `formatDocsUrl` is called
 * once with the rule name `no-node-fs`, when the rule is created.
 *
 * @example
 * ```ts
 * import type { NoNodeFsWording } from "./_ipc/no-node-fs.js"
 *
 * const wording: NoNodeFsWording = {
 *   formatDocsUrl: (ruleName) => `docs/eslint/${ruleName}.md`,
 *   adr: "docs/decisions/filesystem-access.md",
 *   guide: "the README's ESLint section",
 * }
 * console.log(wording.formatDocsUrl("no-node-fs")) // "docs/eslint/no-node-fs.md"
 * ```
 *
 * @see {@link createNoNodeFs}
 */
export interface NoNodeFsWording {
  /** @returns the documentation URL for a rule of this plugin. */
  readonly formatDocsUrl: (ruleName: string) => string
  /** What the message cites for the reasoning, for example the path of the package's decision record. */
  readonly adr: string
  /** Where the message says the allow-list escape hatch is described, for example `the README's ESLint section`. */
  readonly guide: string
}

/**
 * The options the `no-node-fs` rule takes in an ESLint config.
 *
 * @remarks
 * The rule's schema accepts only `allow`; any other key makes ESLint reject the config. Each entry is a
 * glob that {@link getMatchesAllowList} tests against the file's absolute path and, inside the working
 * directory, its relative path.
 *
 * @example
 * ```ts
 * import type { RuleOptions } from "./_ipc/no-node-fs.js"
 *
 * const options: RuleOptions = { allow: ["src/cli/**"] }
 * export default [{ files: ["src/**\/*.ts"], rules: { "my-plugin/no-node-fs": ["error", options] } }]
 * ```
 *
 * @see {@link createNoNodeFs}
 */
export interface RuleOptions {
  /** Glob-array of files this rule doesn't apply to: a project's own
   *  executable entry points (a CLI, a script) that legitimately construct
   *  the concrete filesystem adapter. Empty by default: populate it
   *  explicitly; the rule never guesses at what counts as an executable
   *  capability boundary.
   *  @defaultValue `[]` */
  allow?: string[]
}

/** `"node:fs"`, `"fs"`, and their `/promises` subpaths: every specifier that resolves to Node's filesystem module. */
const FS_SPECIFIER = /^(node:)?fs(\/promises)?$/

/** A node's type as a plain string, so a comparison needs no value from `@typescript-eslint/utils`. */
function getTypeOf(node: TSESTree.Node | undefined): string | undefined {
  return node?.type
}

/** The specifier string if it names Node's filesystem module, else `undefined`. */
function getFsSpecifier(source: unknown): string | undefined {
  const text = String(source)
  return FS_SPECIFIER.test(text) ? text : undefined
}

/**
 * What a module source or the first argument of a loading call names, when it can be read statically: a literal's
 * value, or the text of a template literal with no `${}`. Anything else is `undefined`, which names no module.
 */
function getStaticValue(node: TSESTree.Node | undefined): unknown {
  if (getTypeOf(node) === "Literal") return (node as TSESTree.Literal).value
  if (getTypeOf(node) === "TemplateLiteral") {
    const template = node as TSESTree.TemplateLiteral
    // Stryker disable next-line OptionalChaining: equivalent: a template literal always has at least one quasi.
    if (template.expressions.length === 0) return template.quasis[0]?.value.cooked
  }
  return undefined
}

/**
 * Whether a call loads a module by name: `require(...)` or Node's `process.getBuiltinModule(...)`. Any other
 * callee is not a load: a chained call (`factory()("x")`) has no object to read, and a member whose object or
 * property is not a plain name has no such names, so reading them gives `undefined`.
 */
function getLoadsModule(callee: TSESTree.Expression): boolean {
  if (getTypeOf(callee) === "Identifier") return (callee as TSESTree.Identifier).name === "require"
  if (getTypeOf(callee) !== "MemberExpression") return false
  const member = callee as TSESTree.MemberExpression
  if (member.computed) return false
  return (
    (member.object as TSESTree.Identifier).name === "process" &&
    (member.property as TSESTree.Identifier).name === "getBuiltinModule"
  )
}

/** The rule's options when none are configured: nothing is exempt. */
const DEFAULT_RULE_OPTIONS: [RuleOptions] = [{ allow: [] }]

// @typescript-eslint/utils before 8.55 reads a rule's default options from this top-level property only. Later
// releases read `meta.defaultOptions` and mark the top-level one deprecated. The peer range still covers the
// earlier releases, so it is passed too, spread from a plain object so the call does not name the deprecated
// property itself.
const LEGACY_DEFAULT_OPTIONS = { defaultOptions: DEFAULT_RULE_OPTIONS }

/**
 * Flags any `import`, re-export (`export ... from`, `export * from`), `require`, `process.getBuiltinModule`,
 * TypeScript `import x = require()` or dynamic `import()` of `node:fs` (a string or a `${}`-free template) in
 * library code. That way a library surface acquires its filesystem capability from the
 * caller instead of reaching for `node:fs` itself: the discipline repo-contract's decision record "process
 * spawning and ambient environment access are consumer-supplied capabilities, not package-owned"
 * (in repo-contract's specs/decisions folder) sets for `child_process` and
 * `process.env`.
 * The wording passed in names the package's own documentation and decision record.
 *
 * @remarks
 * The rule reads syntax only. It reports the specifiers `fs`, `fs/promises`, `node:fs` and
 * `node:fs/promises` when they are string literals or `${}`-free template literals. A specifier held in a
 * variable, built with a template expression or loaded through `createRequire(...)` is not seen. The rule
 * is a guard for honest code, not a sandbox; it does not stop a determined caller from reaching the file
 * system. A file whose path matches `allow` is skipped whole. The rule reads and writes nothing itself, and
 * the returned rule has no fixer.
 *
 * Nothing is exempt by default. A package's own config allows its CLI folder, for example `src/cli/**`
 * (the executable capability boundary that builds the `node:fs/promises`
 * adapter); a consuming project sets its own `allow` for its own entry
 * points.
 *
 * @param wording - the docs URL, decision record and guide the rule's message names.
 * @returns the `no-node-fs` rule, ready to register in an ESLint plugin.
 * @example
 * ```ts
 * import { createNoNodeFs } from "./_ipc/no-node-fs.js"
 *
 * const noNodeFs = createNoNodeFs({
 *   formatDocsUrl: (ruleName) => `docs/eslint/${ruleName}.md`,
 *   adr: "docs/decisions/filesystem-access.md",
 *   guide: "the README's ESLint section",
 * })
 * export const plugin = { rules: { "no-node-fs": noNodeFs } }
 * console.log(noNodeFs.meta.docs?.url) // "docs/eslint/no-node-fs.md"
 * ```
 * @see {@link NoNodeFsWording}
 * @see {@link RuleOptions}
 * @see {@link BuildFileSystem} in `build-fs.ts`, the capability the rule asks library code to accept.
 */
export function createNoNodeFs(
  wording: NoNodeFsWording,
): TSESLint.RuleModuleWithMetaDocs<"noNodeFs", [RuleOptions]> {
  return {
    name: "no-node-fs",
    meta: {
      type: "problem",
      docs: {
        description:
          "Disallow importing node:fs in library code; accept a filesystem capability from the caller instead.",
        url: wording.formatDocsUrl("no-node-fs"),
      },
      schema: [
        {
          type: "object",
          properties: { allow: { type: "array", items: { type: "string" } } },
          additionalProperties: false,
        },
      ],
      messages: {
        noNodeFs: `Importing '{{specifier}}' makes this a filesystem-acquiring surface. Accept a filesystem capability as an argument instead, and let an executable entry point construct the node:fs adapter (see ${wording.adr} / ${wording.guide} for the allow-list escape hatch).`,
      },
      defaultOptions: [{ allow: [] }],
    },
    ...LEGACY_DEFAULT_OPTIONS,
    create(context) {
      // An ESLint without `defaultOptions` passes no options when none are configured, whatever the rule's options type
      // says. Nothing is exempt then.
      const options = context.options as readonly RuleOptions[]
      if (
        options.some(
          ({ allow }) =>
            allow !== undefined && getMatchesAllowList(allow, context.filename, context.cwd),
        )
      )
        return {}

      const reportSource = (node: TSESTree.Node, source: TSESTree.Literal | null): void => {
        // A declaration with no source (`export { x }`, `export const x = 1`) re-exports nothing.
        const specifier = source === null ? undefined : getFsSpecifier(source.value)
        if (specifier !== undefined) {
          context.report({ node, messageId: "noNodeFs", data: { specifier } })
        }
      }

      return {
        ImportDeclaration(node) {
          reportSource(node, node.source)
        },
        // A re-export reaches the module as surely as an import does.
        ExportNamedDeclaration(node) {
          reportSource(node, node.source)
        },
        ExportAllDeclaration(node) {
          reportSource(node, node.source)
        },
        // TypeScript's `import fs = require("node:fs")`; `import x = A.B` names no module.
        TSImportEqualsDeclaration(node) {
          if (getTypeOf(node.moduleReference) === "TSExternalModuleReference") {
            reportSource(
              node,
              (node.moduleReference as TSESTree.TSExternalModuleReference).expression,
            )
          }
        },
        // A source that is a variable, or a template with a `${}`, cannot be read statically, so it never matches.
        ImportExpression(node) {
          const specifier = getFsSpecifier(getStaticValue(node.source))
          if (specifier !== undefined) {
            context.report({ node, messageId: "noNodeFs", data: { specifier } })
          }
        },
        CallExpression(node) {
          if (!getLoadsModule(node.callee)) return
          const specifier = getFsSpecifier(getStaticValue(node.arguments[0]))
          if (specifier !== undefined) {
            context.report({ node, messageId: "noNodeFs", data: { specifier } })
          }
        },
      }
    },
  }
}
