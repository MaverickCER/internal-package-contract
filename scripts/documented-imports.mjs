// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The rule behind the `DocumentedImports` check (checks/documented-imports.ts): every import of the package's own name
// that its documentation shows resolves through package.json "exports". An example that names a subpath the package
// does not export fails for every reader who copies it.
//
// The forms read: `from "<spec>"` (so `import … from`, `import type … from`, `export … from` and `export * from`), a
// side-effect `import "<spec>"`, `import("<spec>")` and `require("<spec>")`, in any quote style. Resolution follows
// Node's "exports" rules: an exact key, else the `*` pattern with the longest prefix; a null target is missing; a
// string "exports" is "." alone; no "exports" at all is "." alone. The require form needs a target under `require` or
// `default`; every other form needs one under `import` or `default`. A string target serves both.
//
// This module reads no file; scripts/check-documented-imports.mjs gathers the text.

/** The forms, each with the condition it needs. `from` covers import, import type, export … from and export * from. */
const FORMS = [
  { pattern: /\bfrom\s*(["'`])([^"'`\s]+)\1/gu, form: "import" },
  { pattern: /(?:^|[^\w.$])import\s*(["'`])([^"'`\s]+)\1/gu, form: "import" },
  { pattern: /\bimport\(\s*(["'`])([^"'`\s]+)\1/gu, form: "import" },
  { pattern: /\brequire\(\s*(["'`])([^"'`\s]+)\1/gu, form: "require" },
]

/**
 * @param {string} text - one line.
 * @param {string} name - the package's own name.
 * @returns {{ specifier: string, form: "import" | "require" }[]} each import of `name` or `name/<subpath>` on the line,
 * leaving out one with a placeholder in angle brackets.
 */
export function ownImports(text, name) {
  const found = []
  for (const { pattern, form } of FORMS) {
    for (const match of text.matchAll(pattern)) {
      const specifier = String(match[2])
      // Read as standing for any subpath. Node allows an export with that literal name, which goes unchecked.
      if (/<[^<>]*>/u.test(specifier)) continue
      if (specifier === name || specifier.startsWith(`${name}/`))
        found.push({ specifier, form: /** @type {"import" | "require"} */ (form) })
    }
  }
  return found
}

/**
 * @param {string} text - a JavaScript or TypeScript file.
 * @returns {Set<number>} the 1-based numbers of the lines inside a `/** … *\/` doc comment.
 */
export function getDocCommentLines(text) {
  const lines = new Set()
  const all = text.split("\n")
  let inside = false
  for (const [index, line] of all.entries()) {
    if (!inside) {
      const open = line.indexOf("/**")
      if (open === -1) continue
      inside = !line.slice(open + 3).includes("*/")
      lines.add(index + 1)
      continue
    }
    lines.add(index + 1)
    if (line.includes("*/")) inside = false
  }
  return lines
}

/**
 * @param {string} text - a Markdown file.
 * @returns {{ open: number, before: boolean, lines: Set<number> }[]} each fenced code block (``` or ~~~, three or
 *   more): the 1-based line of its opening fence, whether its info string has the word `before` (the code a
 *   migration moves away from), and the lines inside it.
 */
export function getFenceBlocks(text) {
  const blocks = []
  let block
  let fence
  for (const [index, line] of text.split("\n").entries()) {
    // The marker alone: a pattern that also matched the info string could trade characters between the two and
    // backtrack. The word `before` in the info string follows the marker or a space.
    const marker = /^\s{0,3}(`{3,}|~{3,})/u.exec(line)?.[1]
    if (fence === undefined) {
      if (marker !== undefined) {
        fence = marker
        block = {
          open: index + 1,
          before: /[`~\s]before(?:\s|$)/u.test(line),
          lines: new Set(),
        }
        blocks.push(block)
      }
      continue
    }
    if (
      marker !== undefined &&
      marker[0] === fence[0] &&
      marker.length >= fence.length &&
      line.trim() === marker
    ) {
      fence = undefined
      continue
    }
    block.lines.add(index + 1)
  }
  return blocks
}

/**
 * @param {string} text - a Markdown file.
 * @returns {Set<number>} the 1-based numbers of the lines inside a fenced code block (``` or ~~~, three or more).
 */
export function getFencedLines(text) {
  return new Set(getFenceBlocks(text).flatMap((block) => [...block.lines]))
}

/**
 * @param {unknown} target - an "exports" target: a string, an array, a conditions object or null.
 * @param {"import" | "require"} form
 * @returns {boolean} whether the target gives the form a file: a string does; an array when one element does; an
 * object when its `import` (or `require`) or `default` does, or any other condition nests one that does.
 */
function getServes(target, form) {
  if (typeof target === "string") return true
  if (Array.isArray(target)) return target.some((each) => getServes(each, form))
  // `Object` gives null no conditions, so it serves nothing.
  return Object.entries(Object(target)).some(([condition, value]) =>
    condition === form || condition === "default"
      ? getServes(value, form)
      : typeof value !== "string" && !Array.isArray(value) && getServes(value, form),
  )
}

/**
 * @param {unknown} exports - package.json "exports".
 * @returns {Record<string, unknown>} the subpath map: none, a string, an array or a conditions object is "." alone.
 */
function getSubpathMap(exports) {
  // `Object` gives null and undefined no keys, and no key of a string or an array starts with a dot.
  const keys = Object.keys(Object(exports))
  return keys.length > 0 && keys.every((key) => key.startsWith(".")) ? exports : { ".": exports }
}

/**
 * Resolves a subpath the way Node does: an exact key first, else the `*` pattern with the longest prefix before `*`,
 * and of two with the same prefix the longer key.
 * @param {unknown} exports - package.json "exports".
 * @param {string} subpath - `.` or `./<subpath>`.
 * @returns {{ key: string, target: unknown } | undefined} the key that matched and its target, or undefined.
 */
export function matchExport(exports, subpath) {
  const map = getSubpathMap(exports)
  if (Object.hasOwn(map, subpath)) return { key: subpath, target: map[subpath] }
  const [best] = Object.keys(map)
    .filter((key) => {
      const parts = /^([^*]*)\*([^*]*)$/u.exec(key)
      if (parts === null || subpath.length < key.length) return false
      return subpath.startsWith(String(parts[1])) && subpath.endsWith(String(parts[2]))
    })
    .sort((a, b) => b.indexOf("*") - a.indexOf("*") || b.length - a.length)
  return best === undefined ? undefined : { key: best, target: map[best] }
}

/**
 * @param {object} input
 * @param {string} input.name - the package's own name.
 * @param {unknown} input.exports - its package.json "exports".
 * @param {string} input.file - the file the import is in, relative to the package root.
 * @param {number} input.line - its line.
 * @param {string} input.specifier - what it imports: `name` or `name/<subpath>`.
 * @param {"import" | "require"} input.form
 * @returns {string | undefined} what is wrong, with the fix, or undefined when it resolves.
 */
export function importProblem({ name, exports, file, line, specifier, form }) {
  const subpath = specifier === name ? "." : `./${specifier.slice(name.length + 1)}`
  const match = matchExport(exports, subpath)
  const where = `${file}:${String(line)}`
  if (match === undefined || match.target === null) {
    return `${where}: imports "${specifier}", but package.json "exports" has no "${subpath}". Add the export, or change the import to one the package exports.`
  }
  if (exports === undefined || getServes(match.target, form)) return undefined
  return `${where}: ${form === "require" ? "requires" : "imports"} "${specifier}", but package.json "exports" "${match.key}" has no "${form}" or "default" condition. Add one, or change the import to one the package exports.`
}

/**
 * Whether a tracked file is read, and how much of it.
 * @param {string} file - a path relative to the package root, with `/` separators.
 * @returns {"doc-comments" | "all" | "fences" | undefined} doc comments of a JS or TS file; every line of a Markdown
 * file; only the fenced code of MIGRATING.md and of an ADR (under `specs/adr/` or a `decisions/` folder); undefined
 * for a file that is not read.
 */
export function readMode(file) {
  const parts = file.split("/")
  const base = String(parts.at(-1))
  if (parts.some((part) => part === "node_modules" || part === "dist" || part === "fixtures"))
    return undefined
  if (/\.(?:[cm]?[jt]s|[jt]sx)$/u.test(base) && !/\.d\.[cm]?ts$/u.test(base)) return "doc-comments"
  if (!base.endsWith(".md")) return undefined
  if (base === "CHANGELOG.md") return undefined
  if (file === ".changeset/README.md") return undefined
  if (base === "MIGRATING.md") return "fences"
  if (file.startsWith("specs/adr/") || parts.includes("decisions")) return "fences"
  return "all"
}

/**
 * Every documented import of the package's own name that does not resolve.
 * @param {object} input
 * @param {{ name?: unknown, private?: unknown, exports?: unknown }} input.manifest - package.json.
 * @param {readonly { file: string, text: string }[]} input.files - tracked files, relative to the package root.
 * @returns {{ state: "exempt", reason: string } | { state: "checked", files: number, imports: number, problems: string[] }}
 */
export function getDocumentedImportProblems({ manifest, files }) {
  if (typeof manifest.name !== "string" || manifest.name === "")
    return { state: "exempt", reason: "package.json has no name, so no import names this package" }
  if (manifest.private === true)
    return { state: "exempt", reason: "this package is private, so no reader installs it by name" }
  const name = manifest.name
  const problems = []
  let read = 0
  let imports = 0
  for (const { file, text } of files) {
    const mode = readMode(file)
    if (mode === undefined) continue
    read += 1
    const lines = text.split("\n")
    const blocks = getFenceBlocks(text)
    // A `before` fence shows the code a migration moves away from: MIGRATING.md and an ADR skip it, and anywhere
    // else it fails, since a reader there would copy it.
    if (mode === "all") {
      for (const block of blocks.filter((each) => each.before)) {
        problems.push(
          `${file}:${String(block.open)}: a "before" fence shows code from an earlier version, which only MIGRATING.md and an ADR show. Move the block there, or take "before" out of the fence's info string.`,
        )
      }
    }
    const chosen =
      mode === "all"
        ? undefined
        : mode === "fences"
          ? new Set(blocks.filter((block) => !block.before).flatMap((block) => [...block.lines]))
          : getDocCommentLines(text)
    for (const [index, line] of lines.entries()) {
      if (chosen !== undefined && !chosen.has(index + 1)) continue
      for (const { specifier, form } of ownImports(line, name)) {
        imports += 1
        const problem = importProblem({
          name,
          exports: manifest.exports,
          file,
          line: index + 1,
          specifier,
          form,
        })
        if (problem !== undefined) problems.push(problem)
      }
    }
  }
  return { state: "checked", files: read, imports, problems }
}
