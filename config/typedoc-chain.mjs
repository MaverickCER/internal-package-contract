// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// How a TypeDoc configuration's options come out once its `extends` are read, as TypeDoc 0.28 reads them: each
// extended file first, in order, then the file's own options, and a list option replaces the list before it. Both
// `TypeDocConfig` (scripts/check-typedoc-config.mjs) and the Markdown API report's options
// (config/typedoc-markdown.mjs) read options through here, so the two agree on what a package's TypeDoc loads.
//
// The Markdown report needs typedoc-plugin-markdown in its `plugin` list, and TypeDoc has no way to add to a list.
// So the report's options are computed: the plugins the package's typedoc.json ends with, then the Markdown plugin.

import { existsSync, readFileSync, realpathSync, statSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"

const CONFIG_DIR = path.dirname(fileURLToPath(import.meta.url))

/** The Markdown report's options file, which an `extends` names through the `./config/typedoc-markdown` export. */
export const MARKDOWN_CONFIG = path.join(CONFIG_DIR, "typedoc-markdown.mjs")
/** The plugin that makes TypeDoc write Markdown. */
export const MARKDOWN_PLUGIN = "typedoc-plugin-markdown"
/** The Markdown report's own options, besides its `plugin` list. */
export const MARKDOWN_OPTIONS = Object.freeze({
  disableSources: true,
  outputFileStrategy: "modules",
  hidePageHeader: true,
  hideBreadcrumbs: true,
  useCodeBlocks: true,
  expandObjects: true,
  parametersFormat: "table",
  // The report leaves out what a build with stripInternal leaves out of the types, as the site does.
  excludeInternal: true,
  // The report diffs the API surface, so it leaves out the guides the HTML site publishes as project documents: a
  // guide edit would otherwise change the report.
  projectDocuments: [],
})

/**
 * The bundled plugins that work on TypeDoc's HTML pages, which the Markdown report leaves out:
 * `typedoc-a11y-landmarks` rewrites each page's markup and stops on a page that is not TypeDoc's HTML layout, and
 * `typedoc-a11y-search-label` adds a script to the HTML body. `typedoc-legal-notice` works on the comments, so the
 * Markdown report keeps it.
 */
export const HTML_ONLY_PLUGINS = Object.freeze([
  "typedoc-a11y-landmarks",
  "typedoc-a11y-search-label",
])

/**
 * @param {unknown} entry - one `plugin` entry, a package path or a file resolved against the file that names it.
 * @returns {boolean} whether it names a bundled HTML-only plugin: through this package's `config/` export, under the
 *   scoped or the unscoped name, or as the file itself.
 */
export function getIsHtmlOnly(entry) {
  if (typeof entry !== "string") return false
  const spec = entry.replaceAll("\\", "/")
  return HTML_ONLY_PLUGINS.some(
    (name) =>
      [name, `${name}.mjs`].some((leaf) =>
        `/${spec}`.endsWith(`/internal-package-contract/config/${leaf}`),
      ) || getReal(entry) === getReal(path.join(CONFIG_DIR, `${name}.mjs`)),
  )
}

/**
 * @param {string} file - an existing file, or one that may not exist.
 * @returns {string} its real path, or the path itself when it cannot be resolved.
 */
export function getReal(file) {
  try {
    return realpathSync(file)
  } catch {
    // Not there: compare the path as written.
    return file
  }
}

/**
 * @param {string} spec - a path or package name, as a configuration writes it.
 * @param {string} from - the configuration file that writes it.
 * @returns {string | undefined} the file it names, resolved as TypeDoc resolves it, or undefined when there is none.
 */
export function resolveFrom(spec, from) {
  if (spec.startsWith(".") || path.isAbsolute(spec)) {
    const file = path.resolve(path.dirname(from), spec)
    return existsSync(file) ? file : undefined
  }
  try {
    return createRequire(from).resolve(spec)
  } catch {
    // Not installed, or not an export of the package it names.
  }
  return undefined
}

/** How many files deep `extends` is followed: far past any real configuration, so a mistake ends in a message. */
const MAX_DEPTH = 100

/**
 * @typedef {{ list: unknown[], file: string }} SetList - a list option and the file that set it last.
 * @typedef {{ value: boolean, file: string }} SetFlag - a true-or-false option and the file that set it last.
 * @typedef {{ plugin?: SetList, blockTags?: SetList, projectDocuments?: SetList, modifierTags?: SetList,
 *   excludeInternal?: SetFlag }} Effective
 * @typedef {{ name: (file: string) => string, root: string }} ReadContext - how a problem names a file, and the
 *   folder TypeDoc runs in, whose typedoc.json the Markdown report's options read.
 */

/**
 * @param {string} file - a TypeDoc configuration file.
 * @param {string[]} open - the real paths of the files being read that lead to this one, nearest last; `[]` to start.
 * @param {string[]} problems - collects what cannot be read.
 * @param {ReadContext} context
 * @returns {Effective} its effective `plugin`, `blockTags`, `projectDocuments`, `modifierTags` and
 *   `excludeInternal`, each with the file that set it.
 */
export function getEffective(file, open, problems, context) {
  if (open.length === MAX_DEPTH) {
    problems.push(
      `${context.name(file)}: is extended through ${String(MAX_DEPTH)} other files, which is more than this package follows. Extend it from a file nearer the first one.`,
    )
    return {}
  }
  open.push(getReal(file))
  const effective = readEffective(file, open, problems, context)
  open.pop()
  return effective
}

/** Reads one file for {@link getEffective}, which takes and gives the same. */
function readEffective(file, open, problems, context) {
  const { name } = context
  let text
  try {
    text = readFileSync(file, "utf8")
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code
    problems.push(
      `${name(file)} cannot be read (${String(code)}), so the check cannot read its plugins and tags. Make it a file you can read, then run the contract again.`,
    )
    return {}
  }
  // Only the name: TypeScript throws on a Windows path when the text is not JSON.
  const parsed = ts.parseConfigFileTextToJson(path.basename(file), text)
  // TypeScript gives an empty configuration beside the error, never null, so the error alone decides.
  if (parsed.error !== undefined) {
    problems.push(
      `${name(file)} is not JSON, so the check cannot read its plugins and tags. Fix it and run the contract again.`,
    )
    return {}
  }
  const options = parsed.config
  /** @type {Effective} */
  const result = Object.create(null)
  const extended = options.extends === undefined ? [] : [options.extends].flat()
  for (const spec of extended) {
    const target = resolveFrom(String(spec), file)
    if (target === undefined) {
      problems.push(
        `${name(file)}: extends "${String(spec)}", which cannot be found from there. Fix the path or install the package it names.`,
      )
      continue
    }
    if (statSync(target).isDirectory()) {
      const inside = `${String(spec).replace(/\/?$/u, "/")}typedoc.json`
      problems.push(
        `${name(file)}: extends "${String(spec)}", which is a folder. Name the configuration file inside it, such as "${inside}".`,
      )
      continue
    }
    if (open.includes(getReal(target))) {
      problems.push(
        `${name(file)}: extends "${String(spec)}", which extends it again. Remove the loop.`,
      )
      continue
    }
    if (getReal(target) === getReal(MARKDOWN_CONFIG)) {
      const typedocJson = path.join(context.root, "typedoc.json")
      if (open.includes(getReal(typedocJson))) {
        problems.push(
          `${name(file)}: extends "${String(spec)}", whose plugins come from typedoc.json, which extends it. Remove that "extends" from typedoc.json.`,
        )
        continue
      }
      result.plugin = {
        list: getMarkdownPlugins(typedocJson, open, problems, context),
        file: target,
      }
      result.excludeInternal = { value: MARKDOWN_OPTIONS.excludeInternal, file: target }
      continue
    }
    Object.assign(result, getEffective(target, open, problems, context))
  }
  for (const key of /** @type {const} */ ([
    "plugin",
    "blockTags",
    "projectDocuments",
    "modifierTags",
  ]))
    if (Array.isArray(options[key])) result[key] = { list: options[key], file }
  if (typeof options.excludeInternal === "boolean")
    result.excludeInternal = { value: options.excludeInternal, file }
  return result
}

/**
 * @param {string} typedocJson - the package's typedoc.json.
 * @param {string[]} open - the files being read that lead to it, as {@link getEffective} takes them.
 * @param {string[]} problems - collects what cannot be read.
 * @param {ReadContext} context
 * @returns {unknown[]} the plugins it ends with but the HTML-only ones ({@link HTML_ONLY_PLUGINS}), a relative one
 *   resolved against the file that names it (as TypeDoc resolves it), then the Markdown plugin, once.
 */
export function getMarkdownPlugins(typedocJson, open, problems, context) {
  const { list, file } = getEffective(typedocJson, open, problems, context).plugin ?? {
    list: [],
    file: typedocJson,
  }
  const own = list.map((entry) =>
    typeof entry === "string" && entry.startsWith(".")
      ? path.resolve(path.dirname(file), entry)
      : entry,
  )
  return [
    ...own.filter((entry) => entry !== MARKDOWN_PLUGIN && !getIsHtmlOnly(entry)),
    MARKDOWN_PLUGIN,
  ]
}

/**
 * @param {string} typedocJson - the typedoc.json of the folder TypeDoc runs in.
 * @returns {Record<string, unknown>} the Markdown report's options: its own, and the `plugin` list `getMarkdownPlugins` gives.
 * @throws {Error} when there is no typedoc.json there, or it cannot be read.
 */
export function getMarkdownOptions(typedocJson) {
  if (!existsSync(typedocJson))
    throw new Error(
      `The Markdown API report keeps the plugins typedoc.json loads, and there is no typedoc.json at ${typedocJson}. Run TypeDoc from the package's root, where typedoc.json is.`,
    )
  const problems = []
  const root = path.dirname(typedocJson)
  const plugin = getMarkdownPlugins(typedocJson, [], problems, {
    name: (file) => path.relative(root, file).split(path.sep).join("/") || file,
    root,
  })
  if (problems.length > 0)
    throw new Error(
      `The Markdown API report cannot read its plugins. Fix each problem, then run TypeDoc again: ${problems.join(" ")}`,
    )
  return { ...MARKDOWN_OPTIONS, plugin }
}
