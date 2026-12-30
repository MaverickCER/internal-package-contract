// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The documentation pages of every check: `docs/checks/<Check>.md` for each one, and `docs/checks.md` as the index.
// Each page is written from the doc comment at the top of the check's own file in `checks/`, so the page and the check
// cannot disagree. The comment is the single place a person edits; `npm run docs:checks` writes the pages and
// `npm run docs:checks:check` (and test/check-pages.test.ts) fails when a page is stale or a check has none.
//
// Which file holds a check comes from `checks/standard.ts` (the standard) and `checks/optional.ts` (the checks a
// package turns on by name), read as text because those files are TypeScript. The checks that `repo-contract`'s presets
// define have no comment here; PRESETS holds the rule each one applies.

import { existsSync, readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { format, resolveConfig } from "prettier"

/** The marker runtime/generated-banner.ts writes and looks for. */
const BANNER =
  "<!-- GENERATED FILE -- do not edit by hand. Run `npm run docs:checks` to regenerate. -->"

/** What the checks defined by `repo-contract`'s presets read and fail on: these have no comment in `checks/`. */
export const PRESETS = {
  Lint: { reads: "`eslint . --format json`.", fails: "Fails on any ESLint error. Warnings warn." },
  Format: { reads: "`prettier --check .`.", fails: "Fails on any unformatted file." },
  Typecheck: { reads: "`tsc --noEmit -p tsconfig.json`.", fails: "Fails on any type error." },
}

/**
 * @param {string} source - a TypeScript file.
 * @returns {string[]} the paragraphs of its first doc comment; a fenced block stays one paragraph, line breaks kept.
 */
export function getDocParagraphs(source) {
  const doc = /\/\*\*([\s\S]*?)\*\//.exec(source)?.[1] ?? ""
  const lines = doc.split("\n").map((line) => line.replace(/^\s*\* ?/, "").replace(/\s+$/, ""))
  /** @type {string[][]} */
  const paragraphs = []
  /** @type {string[]} */
  let current = []
  let fenced = false
  for (const line of lines) {
    if (line.trimStart().startsWith("```")) fenced = !fenced
    if (line === "" && !fenced) {
      if (current.length > 0) paragraphs.push(current)
      current = []
    } else current.push(line)
  }
  if (current.length > 0) paragraphs.push(current)
  return paragraphs.map((block) => {
    const text = block.join("\n")
    return text.startsWith("```") ? text : block.join(" ").replace(/\{@link ([^}]+)\}/g, "$1")
  })
}

/**
 * @param {string} paragraph - one paragraph of prose.
 * @returns {string[]} its sentences.
 */
function getSentences(paragraph) {
  return paragraph.split(/(?<=[.!?])\s+(?=[A-Z`])/)
}

/** @param {string} text @returns {string} the text with its first letter in upper case. */
function getCapitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * @param {string} root - the package root.
 * @param {string} file - a path under it.
 * @returns {string} the file's text.
 */
function readText(root, file) {
  return readFileSync(path.join(root, file), "utf8")
}

/**
 * @param {string} root - the package root.
 * @returns {{ id: string, file: string | undefined, optional: boolean, script: string | undefined }[]} every check in schedule order.
 */
export function listChecks(root) {
  const read = (/** @type {string} */ file) => readText(root, file)
  const getImportsOf = (source) =>
    new Map(
      [...source.matchAll(/^import \{ (\w+) \} from "\.\/([\w-]+)\.js"$/gm)].map((m) => [
        m[1],
        m[2],
      ]),
    )
  const standard = read("checks/standard.ts")
  const moduleOf = getImportsOf(standard)
  const body = standard.slice(standard.search(/export function createStandardChecks\(/u))
  const checks = [...body.matchAll(/^ {4}(\w+): (.*(?:\n {6}.*)*)/gm)].map((match) => {
    const id = /** @type {string} */ (match[1])
    const entry = /** @type {string} */ (match[2])
    const file = [...entry.matchAll(/\w+/g)]
      .filter(([word]) => word !== "wrapWithTimeLimit")
      .map(([word]) => moduleOf.get(word))
      .find((module) => module !== undefined)
    const script = /createNpmScriptCheck\(\{\s*script: "([^"]+)"/.exec(entry)?.[1]
    return { id, file, optional: false, script }
  })
  const optional = read("checks/optional.ts")
  const optionalModules = getImportsOf(optional)
  const named = [...optional.matchAll(/^ {2}(\w+): \{\s*check: (\w+),/gm)].map((m) => ({
    id: m[1],
    file: optionalModules.get(m[2]),
    optional: true,
    script: undefined,
  }))
  return [...checks, ...named]
}

/**
 * @param {{ id: string, file: string | undefined, optional: boolean, script: string | undefined }} check
 * @param {string} root
 * @returns {{ summary: string, sections: Record<string, string>, more: string[] }} what the page says.
 */
export function describeCheck(check, root) {
  /** @type {Record<string, string>} */
  const sections = {}
  /** @type {string[]} */
  const more = []
  if (check.file === undefined) {
    const preset = PRESETS[check.id]
    const summary = `The \`${check.id}\` rule of \`repo-contract\`'s presets, which this standard schedules.`
    sections.Reads = preset.reads
    sections["Fails when"] = preset.fails
    sections.Exceptions = "None recorded in this standard."
    return { summary, sections, more }
  }
  const paragraphs = getDocParagraphs(readText(root, `checks/${check.file}.ts`))
  const [first = "", ...rest] = paragraphs
  let summary = getCapitalize(first.replace(/^`[^`]+`:\s*/, ""))
  for (const paragraph of rest) {
    if (/^Reads\b/.test(paragraph))
      sections.Reads = getCapitalize(paragraph.slice(paragraph.indexOf(":") + 1).trimStart())
    else if (/^Exceptions:/.test(paragraph))
      sections.Exceptions = getCapitalize(
        paragraph.slice("Exceptions:".length).trimStart().replace(/^id /, "Record id "),
      )
    else if (/^(Runs in|Where each runs)/.test(paragraph)) sections["Runs where"] = paragraph
    else if (
      /^(Fails|Never fails|Warns)\b/.test(paragraph) &&
      sections["Fails when"] === undefined
    ) {
      const all = getSentences(paragraph)
      const passes = all.filter((sentence) => /^Passes\b/.test(sentence))
      sections["Fails when"] = all.filter((sentence) => !/^Passes\b/.test(sentence)).join(" ")
      if (passes.length > 0) sections["Passes when"] = passes.join(" ")
    } else more.push(paragraph)
  }
  if (check.script !== undefined) {
    summary = `Runs the package's own \`npm run ${check.script}\` script as a check.`
    const rest = getSentences(String(sections.Reads)).slice(1).join(" ")
    sections.Reads =
      `\`${check.script}\` in the \`scripts\` of the package's \`package.json\`, and the script's exit code and output. ${rest}`.trim()
  }
  return { summary, sections, more }
}

/** @param {string} id @returns {string} the sentence every page opens with. */
function getAudience(id) {
  return `For a maintainer whose \`contract\` run reports \`${id}\` and wants to know what it reads and why it fails.`
}

/**
 * @param {string} id
 * @param {{ summary: string, sections: Record<string, string>, more: string[] }} info
 * @param {boolean} optional
 * @returns {string} the page's Markdown, before formatting.
 */
function getPageText(id, info, optional) {
  const { sections } = info
  const fails = sections["Fails when"]
  const out = [BANNER, "", `# ${id}`, "", getAudience(id), "", info.summary, ""]
  if (optional)
    out.push(
      "It is off until the package names it: `internal-package-contract add check " + id + "`.",
      "",
    )
  const ordered = [
    ["Reads", sections.Reads],
    [/^Fails\b/.test(String(fails)) ? "Fails when" : "Outcome", fails],
    ["Passes when", sections["Passes when"] ?? "None of the conditions above holds."],
    ["Exceptions", sections.Exceptions ?? "None recorded in this standard."],
    [
      "Runs where",
      sections["Runs where"] ?? "[CI and the gates](../ci.md) lists where each gate runs.",
    ],
  ]
  for (const [heading, text] of ordered)
    if (text !== undefined) out.push(`## ${heading}`, "", text, "")
  if (info.more.length > 0)
    out.push("## Limits and examples", "", ...info.more.flatMap((paragraph) => [paragraph, ""]))
  out.push(
    "## Run it alone",
    "",
    "```sh",
    `npx internal-package-contract --checks ${id}`,
    "```",
    "",
  )
  out.push("**Next:** [Customizing](../customizing.md).", "")
  return out.join("\n")
}

/**
 * @param {string} root - the package root.
 * @returns {Promise<Map<string, string>>} every page, keyed by its path under the root, formatted as the repository formats Markdown.
 */
export async function renderCheckPages(root) {
  const checks = listChecks(root)
  /** @type {Map<string, string>} */
  const pages = new Map()
  const rows = []
  for (const check of checks) {
    const info = describeCheck(check, root)
    pages.set(`docs/checks/${check.id}.md`, getPageText(check.id, info, check.optional))
    rows.push(
      `| [\`${check.id}\`](checks/${check.id}.md) | ${check.optional ? "Optional" : "Standard"} | ${info.summary.replaceAll("|", "\\|")} |`,
    )
  }
  const index = [
    BANNER,
    "",
    "# Checks",
    "",
    "For a maintainer who wants to know what each check reads and when it fails.",
    "",
    `The standard holds ${String(checks.filter((check) => !check.optional).length)} checks, listed in the order they are scheduled, and ${String(checks.filter((check) => check.optional).length)} optional ones a package turns on by name. Each row links to the page written from the check's own doc comment. [Check reference](check-reference.md) groups them by phase.`,
    "",
    "| Check | Kind | What it decides |",
    "| --- | --- | --- |",
    ...rows,
    "",
    "**Next:** [Customizing](customizing.md).",
    "",
  ].join("\n")
  pages.set("docs/checks.md", index)
  const options = (await resolveConfig(path.join(root, "docs/checks.md"))) ?? {}
  const formatted = new Map()
  for (const [file, text] of pages)
    formatted.set(file, await format(text, { ...options, parser: "markdown" }))
  return formatted
}

/**
 * @param {string} root - the package root.
 * @param {Map<string, string>} pages - what `renderCheckPages` produced.
 * @returns {{ missing: string[], stale: string[], orphans: string[] }} the pages the checks have and the folder lacks,
 *   the pages whose text differs from what the doc comments produce, and the pages no check produces.
 */
export function comparePages(root, pages) {
  const missing = []
  const stale = []
  for (const [file, text] of pages) {
    const target = path.join(root, file)
    if (!existsSync(target)) missing.push(file)
    else if (readFileSync(target, "utf8") !== text) stale.push(file)
  }
  const folder = path.join(root, "docs/checks")
  const orphans = (existsSync(folder) ? readdirSync(folder) : [])
    .map((name) => `docs/checks/${name}`)
    .filter((file) => !pages.has(file))
  return { missing, stale, orphans }
}
