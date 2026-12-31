// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Entry point for the `TypeDocConfig` check (see checks/typedoc-config.ts). Prints one JSON envelope: `absent` when
// the package has no TypeDoc configuration, `current` when each of its configurations loads every bundled plugin
// keeps the standard's block tags and leaves out exports tagged @internal, `problem` with each gap otherwise.
//
// TypeDoc reads a configuration's `extends` first and its own options after, and an option that holds a list
// replaces the list it extends. So a package's own `plugin` or `blockTags` silently drops the bundled entries. This
// check follows the chain the same way and names the file whose list drops them.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import {
  HTML_ONLY_PLUGINS,
  MARKDOWN_CONFIG,
  getEffective,
  getReal,
  resolveFrom,
} from "../config/typedoc-chain.mjs"
import {
  PROJECT_DOCUMENT_GLOBS,
  getLinksToNonDocuments,
  getMarkdownListing,
  getMatchesAny,
} from "./documentation/project-documents.mjs"

const CWD = process.cwd()
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
/** The bundled plugins, each with what the API site loses without it. */
const PLUGINS = [
  {
    spec: "@maverickcer/internal-package-contract/config/typedoc-a11y-search-label",
    file: "typedoc-a11y-search-label.mjs",
    loss: "the API site's search box has no accessible name and its section headings nest links in controls",
  },
  {
    spec: "@maverickcer/internal-package-contract/config/typedoc-a11y-landmarks",
    file: "typedoc-a11y-landmarks.mjs",
    loss: "the API site's pages have no main landmark or skip links, skip heading levels and do not name the package version",
  },
  {
    spec: "@maverickcer/internal-package-contract/config/typedoc-legal-notice",
    file: "typedoc-legal-notice.mjs",
    loss: 'the API site loses the line that ends each @legalConsiderations block ("This is not legal advice. Check your obligations with a qualified adviser.")',
  },
]

/** The block tags the standard's doc comments use. TypeDoc drops a block whose tag its `blockTags` does not list. */
const TAGS = [
  "@param",
  "@returns",
  "@example",
  "@remarks",
  "@defaultValue",
  "@deprecated",
  "@see",
  "@throws",
  "@typeParam",
  "@error",
  "@legalConsiderations",
  "@tradeoffs",
]
/** The standard's tags TypeDoc's own defaults leave out. */
const OWN_TAGS = ["@error", "@legalConsiderations", "@tradeoffs"]
/** The bundled configuration's `blockTags`: what a package keeps when it deletes a tsdoc.json. */
const BUNDLED_TAGS = new Set(
  JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "config", "typedoc.json"), "utf8")).blockTags,
)

const SCRIPT_FILES = ["typedoc.config", ".config/typedoc.config", ".config/typedoc"].flatMap(
  (base) => ["js", "cjs", "mjs", "ts", "cts", "mts"].map((extension) => `${base}.${extension}`),
)

/** @param {string} file */
const getRelative = (file) => path.relative(CWD, file).split(path.sep).join("/") || file

/** @typedef {import("../config/typedoc-chain.mjs").SetList} SetList */

/** How a problem names a file, and the folder whose typedoc.json the Markdown report's options read. */
const CONTEXT = { name: getRelative, root: CWD }

/**
 * @param {SetList} set - the effective plugin list.
 * @param {(typeof PLUGINS)[number]} plugin - a bundled plugin.
 * @returns {boolean} whether the list loads it, by name or by a path to its file.
 */
function getLoads(set, plugin) {
  const bundled = getReal(path.join(PACKAGE_ROOT, "config", plugin.file))
  return set.list.some((entry) => {
    const spec = String(entry)
    if (spec === plugin.spec || spec === `${plugin.spec}.mjs`) return true
    const file = resolveFrom(spec, set.file)
    return file !== undefined && getReal(file) === bundled
  })
}

/**
 * @param {string} root - one TypeDoc configuration a build reads.
 * @returns {string[]} what it drops of the bundled plugins and tags, each naming the file whose list drops it.
 */
function judge(root) {
  /** @type {string[]} */
  const problems = []
  const { plugin, blockTags, projectDocuments, modifierTags, excludeInternal } = getEffective(
    root,
    [],
    problems,
    CONTEXT,
  )
  if (problems.length > 0) return problems
  // The Markdown report's chain leaves out the plugins that work on HTML pages, so it is not asked for them.
  const markdown = plugin !== undefined && getReal(plugin.file) === getReal(MARKDOWN_CONFIG)
  for (const each of PLUGINS) {
    if (markdown && HTML_ONLY_PLUGINS.includes(each.file.replace(/\.mjs$/u, ""))) continue
    if (plugin === undefined)
      problems.push(
        `${getRelative(root)}: does not load "${each.spec}", so ${each.loss}. Extend the bundled configuration with "extends": ["@maverickcer/internal-package-contract/config/typedoc"].`,
      )
    else if (!getLoads(plugin, each))
      problems.push(
        `${getRelative(plugin.file)}: its "plugin" list replaces the bundled one and leaves out "${each.spec}", so ${each.loss}. Add it to the list.`,
      )
  }
  if (blockTags === undefined) {
    problems.push(
      `${getRelative(root)}: no "blockTags" list names ${OWN_TAGS.join(", ")}, so TypeDoc drops those blocks from the API site. Extend the bundled configuration with "extends": ["@maverickcer/internal-package-contract/config/typedoc"].`,
    )
  } else {
    const listed = new Set(blockTags.list.map(String))
    const missing = TAGS.filter((tag) => !listed.has(tag))
    if (missing.length > 0)
      problems.push(
        `${getRelative(blockTags.file)}: its "blockTags" list replaces the bundled one and leaves out ${missing.join(", ")}, so TypeDoc drops those blocks from the API site. Remove the list to keep the bundled one, or add them to it.`,
      )
  }
  if (excludeInternal === undefined)
    problems.push(
      `${getRelative(root)}: does not set "excludeInternal", so the API site and report publish every export tagged @internal. Extend the bundled configuration with "extends": ["@maverickcer/internal-package-contract/config/typedoc"].`,
    )
  else if (!excludeInternal.value)
    problems.push(
      `${getRelative(excludeInternal.file)}: sets "excludeInternal" to false, so the API site and report publish every export tagged @internal, as imports a build with stripInternal leaves out of the types. Remove it to keep the bundled true.`,
    )
  // TypeDoc leaves out an export only when its comment has the @internal modifier, which TypeDoc reads only while
  // "modifierTags" names it (its own list does; a list of the package's own replaces it).
  if (modifierTags !== undefined && !modifierTags.list.map(String).includes("@internal"))
    problems.push(
      `${getRelative(modifierTags.file)}: its "modifierTags" list replaces TypeDoc's own and leaves out @internal, so TypeDoc never reads the tag and "excludeInternal" leaves no export out. Add "@internal" to the list.`,
    )
  // The Markdown report diffs the API surface and leaves the guides out (MARKDOWN_OPTIONS sets no projectDocuments).
  if (!markdown) problems.push(...getProjectDocumentProblems(root, projectDocuments))
  problems.push(...getTsdocProblems(root))
  return problems
}

/**
 * @param {string} file - a TypeDoc configuration file.
 * @param {Set<string>} seen - the files already read, so an extends loop ends (`effective` reports the loop).
 * @returns {string | undefined} the `tsconfig` option the configuration ends with, resolved against the file that
 *   sets it, as TypeDoc resolves it; the last one set wins.
 */
function getTsconfigOption(file, seen = new Set()) {
  if (seen.has(getReal(file))) return undefined
  seen.add(getReal(file))
  const options = readJson(file)
  if (options === undefined) return undefined
  let found
  for (const spec of [options.extends ?? []].flat()) {
    const target = resolveFrom(String(spec), file)
    if (target !== undefined && statSync(target).isFile())
      found = getTsconfigOption(target, seen) ?? found
  }
  return typeof options.tsconfig === "string"
    ? path.resolve(path.dirname(file), options.tsconfig)
    : found
}

/**
 * @param {string} file - a JSON or JSONC file.
 * @returns {Record<string, unknown> | undefined} its object, or undefined when it cannot be read as one.
 */
function readJson(file) {
  try {
    const { config } = ts.parseConfigFileTextToJson(path.basename(file), readFileSync(file, "utf8"))
    return typeof config === "object" && config !== null ? config : undefined
  } catch {
    return undefined
  }
}

/**
 * TypeDoc reads a tsdoc.json beside the tsconfig it uses, warns that it overwrites the configuration's `blockTags`,
 * and sets the tags from tsdoc.json alone. So a build that treats warnings as errors cannot pass.
 * @param {string} root - one TypeDoc configuration a build reads.
 * @returns {string[]} the tsdoc.json TypeDoc would read for it, with the fix and any block tag it defines that the
 *   bundled list lacks.
 */
function getTsdocProblems(root) {
  const option = getTsconfigOption(root) ?? CWD
  const tsconfig =
    existsSync(option) && statSync(option).isDirectory()
      ? path.join(option, "tsconfig.json")
      : option
  // TypeDoc reads no tsdoc.json when it finds no tsconfig.
  const tsdoc = path.join(path.dirname(tsconfig), "tsdoc.json")
  if (!existsSync(tsconfig) || !existsSync(tsdoc)) return []
  const definitions = readJson(tsdoc)?.tagDefinitions
  const extra = (Array.isArray(definitions) ? definitions : [])
    .filter((each) => each?.syntaxKind === "block" && !BUNDLED_TAGS.has(each?.tagName))
    .map((each) => String(each.tagName))
  const fix = `${getRelative(tsdoc)}: TypeDoc replaces the "blockTags" list from its configuration with this file's tags and warns that it did, so a build that treats warnings as errors cannot pass. Delete it: the bundled "blockTags" list already holds ${OWN_TAGS.join(", ").replace(/, (?=[^,]*$)/u, " and ")}, and API Extractor reads its tags from this package's config/api-extractor-tsdoc.json.`
  return [
    extra.length === 0
      ? fix
      : `${fix} It also defines ${extra.join(", ")}, which the bundled list lacks: give typedoc.json a "blockTags" list that keeps every bundled tag and adds them.`,
  ]
}

/**
 * @param {string} root - one TypeDoc configuration a build reads.
 * @param {SetList | undefined} set - its effective `projectDocuments`, with the file that set it last.
 * @returns {string[]} each guide that exists and no glob covers, and each relative link from a project document to a
 *   file that is not one. TypeDoc resolves each glob against the folder of the file that declares it.
 */
function getProjectDocumentProblems(root, set) {
  const written = (set?.list ?? []).map(String)
  const globs = written.map((glob) => path.resolve(path.dirname(set?.file ?? root), glob))
  /** @type {string[]} */
  const problems = []
  const listing = getMarkdownListing(CWD)
  const label = (file) => path.relative(CWD, file).split(path.sep).join("/")
  const declared = getRelative(set?.file ?? root)
  // TypeDoc expands each glob on disk with no regard for .gitignore and no exclude list (getDocumentEntryPoints in
  // dist/node-utils.js), so a file git ignores, or a local TODO or BACKLOG file, under a glob is published whenever it
  // is there.
  const getCoveringGlob = (file) => written[globs.findIndex((glob) => getMatchesAny(file, [glob]))]
  const getLocal = (file) => LOCAL_ONLY.test(path.basename(file))
  for (const file of listing.ignored.filter((each) => getMatchesAny(each, globs)).sort())
    problems.push(
      `${declared}: the "projectDocuments" glob "${String(getCoveringGlob(file))}" covers ${label(file)}, which git ignores, so TypeDoc publishes it whenever it is on disk and the API site depends on the order commands ran. Move it out of the folder the glob covers, or list the files to publish in place of the glob.`,
    )
  for (const file of listing.files
    .filter((each) => getLocal(each) && getMatchesAny(each, globs))
    .sort())
    problems.push(
      `${declared}: the "projectDocuments" glob "${String(getCoveringGlob(file))}" covers ${label(file)}, a local TODO or BACKLOG file that is never published, so TypeDoc would publish it. Move it out of the folder the glob covers, or list the files to publish in place of the glob.`,
    )
  const outsideGit = listing.fromGit
    ? ""
    : " This folder is not a git repository, so every Markdown file on disk was read, ignored ones too."
  const guides = listing.files.filter((file) => {
    const inside = label(file)
    return (
      !getLocal(file) &&
      (/^(?:GUIDE|SECURITY|PRIVACY)\.md$/u.test(inside) ||
        /^docs\/(?:migrations\/)?[^/]+\.md$/u.test(inside))
    )
  })
  for (const file of guides.sort()) {
    if (getMatchesAny(file, globs)) continue
    const inside = path.relative(CWD, file).split(path.sep).join("/")
    const glob = inside.includes("/") ? PROJECT_DOCUMENT_GLOBS[1] : PROJECT_DOCUMENT_GLOBS[0]
    problems.push(
      `${declared}: no "projectDocuments" glob covers ${inside}, so the API site leaves it out. Add "${String(glob)}" to "projectDocuments" in ${declared}.${outsideGit}`,
    )
  }
  if (set !== undefined) problems.push(...getLinksToNonDocuments(CWD, globs))
  return problems
}

/** A local working file, never published, at any depth: TODO.md and BACKLOG.md. */
const LOCAL_ONLY = /^(?:TODO|BACKLOG)\.md$/iu

/** A TypeDoc JSON configuration's name: `typedoc.json`, `typedoc.markdown.json`, `typedoc.api.jsonc` and the like. */
const CONFIG_NAME = /^typedoc(?:\.[\w-]+)*\.jsonc?$/u

/**
 * @returns {string[]} every JSON configuration a build of this package can read: the one TypeDoc finds by default,
 *   every other `typedoc*.json` beside it or under `.config/`, and each file a package.json script passes with
 *   `--options`.
 */
function getConfigurations() {
  /** @type {string[]} */
  const found = []
  for (const dir of [CWD, path.join(CWD, ".config")]) {
    let names = []
    try {
      names = readdirSync(dir)
    } catch {
      // No such folder: nothing to read there.
    }
    for (const name of names.sort()) if (CONFIG_NAME.test(name)) found.push(path.join(dir, name))
  }
  let scripts = {}
  try {
    scripts = JSON.parse(readFileSync(path.join(CWD, "package.json"), "utf8")).scripts ?? {}
  } catch {
    // No readable package.json: its scripts pass no configuration.
  }
  for (const command of Object.values(scripts)) {
    for (const match of String(command).matchAll(/--options(?:=| +)["']?([^\s"'=]+\.jsonc?)/gu)) {
      const file = path.resolve(CWD, String(match[1]))
      if (existsSync(file)) found.push(file)
    }
  }
  return [...new Set(found.map(getReal))]
}

/** A command-line `--excludeInternal false`, which overrides every configuration file. */
const EXCLUDE_INTERNAL_OFF = /--excludeInternal(?:=| +)false\b/u

/**
 * @returns {string[]} each package.json script that turns `excludeInternal` off on the command line, which no
 *   configuration file shows.
 */
function getScriptProblems() {
  let scripts = {}
  try {
    scripts = JSON.parse(readFileSync(path.join(CWD, "package.json"), "utf8")).scripts ?? {}
  } catch {
    // No readable package.json: no script to read.
  }
  return Object.entries(scripts)
    .filter(([, command]) => EXCLUDE_INTERNAL_OFF.test(String(command)))
    .map(
      ([name]) =>
        `package.json: the ${JSON.stringify(name)} script passes --excludeInternal false, so the API site or report publishes every export tagged @internal. Remove the flag to keep the bundled true.`,
    )
}

/** The committed Markdown API report, where the template's typedoc.markdown.json writes it. */
const REPORT_DIR = path.join("docs", "api-report")
/** How typedoc-plugin-markdown writes the @internal modifier on an export's page. */
const INTERNAL_FLAG = "**`Internal`**"

/**
 * @returns {string[]} each page of the committed API report that publishes an export tagged @internal: the backstop
 *   for a report built before `excludeInternal` held, or by a configuration this check cannot read.
 */
function getReportProblems() {
  /** @type {string[]} */
  let pages
  try {
    pages = readdirSync(path.join(CWD, REPORT_DIR), { recursive: true, encoding: "utf8" })
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code
    if (code === "ENOENT" || code === "ENOTDIR") return []
    return [
      `${REPORT_DIR} cannot be read (${String(code)}), so the check cannot tell whether it publishes an export tagged @internal. Make it a folder you can read, then run the contract again.`,
    ]
  }
  /** @type {string[]} */
  const problems = []
  for (const page of pages.filter((name) => name.endsWith(".md")).sort()) {
    const file = path.join(REPORT_DIR, page)
    let text
    try {
      text = readFileSync(path.join(CWD, file), "utf8")
    } catch (error) {
      const code = /** @type {NodeJS.ErrnoException} */ (error).code
      if (code === "EISDIR") continue
      problems.push(
        `${file} cannot be read (${String(code)}), so the check cannot tell whether it publishes an export tagged @internal. Make it a file you can read, then run the contract again.`,
      )
      continue
    }
    if (text.includes(INTERNAL_FLAG))
      problems.push(
        `${file}: publishes an export tagged @internal (TypeDoc's ${INTERNAL_FLAG} flag), which a build with stripInternal leaves out of the types. Run the report again with the bundled "excludeInternal" and commit it.`,
      )
  }
  return problems
}

/** @returns {{ ok: true, state: string, file?: string, files?: string[], problems?: string[] }} the envelope. */
function inspect() {
  const files = getConfigurations()
  if (files.length === 0) {
    const script = SCRIPT_FILES.find((name) => existsSync(path.join(CWD, name)))
    if (script === undefined) return { ok: true, state: "absent" }
    return {
      ok: true,
      state: "problem",
      problems: [
        `${script}: the check reads TypeDoc options only from typedoc.json or typedoc.jsonc, so it cannot see whether the bundled plugins and tags are kept. Move the options into typedoc.json.`,
      ],
    }
  }
  // Each configuration is judged on its own: a second one's `plugin` list replaces the base, so one that passes
  // says nothing about another.
  const problems = [
    ...new Set([...files.flatMap(judge), ...getScriptProblems(), ...getReportProblems()]),
  ]
  const names = files.map(getRelative)
  return problems.length === 0
    ? { ok: true, state: "current", file: names.join(", "), files: names }
    : { ok: true, state: "problem", problems }
}

process.stdout.write(JSON.stringify(inspect()))
