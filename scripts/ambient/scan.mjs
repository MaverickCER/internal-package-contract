// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// What a published package may acquire on its own. A library can take its filesystem, its way to
// start a process and its environment from the caller. A consumer then sees, and can replace, what
// it touches. A supply-chain scanner such as socket.dev flags every package that reaches them
// itself.
//
// A package lists, in package.json under "internal-package-contract"."ambientCapabilities", which
// of these it must never reach. It also lists the entry points that are the exception (its `bin`,
// an export such as `./node`). Nothing written means DEFAULT_CONFIG: everything forbidden, except
// that a `bin` may touch files. This reads the tarball npm would publish, because that is what a
// consumer receives. A source-level lint rule cannot see what a bundler pulled in.
//
// Textual defense in depth, not a proof. It finds a stray `require("child_process")`, a
// `process.env` reference or a forbidden dependency, also when the name is built from literal pieces
// (fold.mjs joins them: concatenation, template parts, String.fromCharCode, a bracket access or
// computed property with a literal key). It cannot show that no other evasion exists: a name that
// comes from a variable or a call is out of reach. Nothing under `node_modules/` is read: npm packs
// it only for bundled packages and their own dependencies. Files larger than LARGEST_SOURCE are not
// read either.
//
// Text that a child process runs is the one governed exception: a package lists the span under
// "governedText" (governed.mjs), and the scan reports it instead of skipping it.

import { fold } from "./fold.mjs"
import { getEntrySpans, normalizeGoverned } from "./governed.mjs"

/** What each capability looks like in shipped code. */
export const CAPABILITIES = Object.freeze({
  child_process: Object.freeze({
    needles: [
      "node:child_process",
      'require("child_process")',
      "require('child_process')",
      'import("child_process")',
      "import('child_process')",
      'from "child_process"',
      "from 'child_process'",
    ],
  }),
  fs: Object.freeze({
    needles: [
      "node:fs",
      'require("fs/promises")',
      "require('fs/promises')",
      'require("fs")',
      "require('fs')",
      'import("fs")',
      "import('fs')",
      'from "fs"',
      "from 'fs'",
    ],
  }),
  env: Object.freeze({
    pattern: /\bprocess\.env\b/,
    // `const { env } = process`, however the key was written.
    destructured: /\{[^{}]*\benv\b[^{}]*\}\s*=\s*(?:globalThis\s*\.\s*)?process\b/,
  }),
})

/** What a check that is switched on without saying more forbids: everything, except that a `bin` may touch files. */
export const DEFAULT_CONFIG = Object.freeze({
  child_process: [],
  env: [],
  fs: ["bin"],
  forbiddenDependencies: [],
})

const CODE_EXTENSIONS = new Set([".js", ".cjs", ".mjs"])
/** A file larger than this is an asset, never a source bundle. */
const LARGEST_SOURCE = 8 * 1024 * 1024

/**
 * @param {unknown} raw - what the package wrote under `"ambientCapabilities"`, if anything.
 * @returns {{ config: { child_process?: string[], fs?: string[], env?: string[], forbiddenDependencies: string[], governedText?: object[] }, problems: string[] }}
 *   what to enforce, and what is wrong with the way it was written. Nothing written means the defaults.
 */
export function normalizeConfig(raw) {
  if (raw === undefined) return { config: structuredClone(DEFAULT_CONFIG), problems: [] }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      config: { forbiddenDependencies: [] },
      problems: ['"ambientCapabilities" must be an object.'],
    }
  }
  const known = new Set([...Object.keys(CAPABILITIES), "forbiddenDependencies", "governedText"])
  const problems = []
  const config = { forbiddenDependencies: [] }
  for (const [key, value] of Object.entries(raw)) {
    if (!known.has(key)) {
      problems.push(
        `"ambientCapabilities.${key}" is not one of ${[...known].join(", ")}. Rename it to one of those or remove it.`,
      )
    } else if (key === "governedText") {
      const governed = normalizeGoverned(value, Object.keys(CAPABILITIES))
      config.governedText = governed.entries
      problems.push(...governed.problems)
    } else if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
      problems.push(
        `"ambientCapabilities.${key}" must be a list of strings: ${key === "forbiddenDependencies" ? "dependency names" : 'the entry points ("bin", "./node") that may use it'}. Write it as a list of strings.`,
      )
    } else {
      config[key] = value
    }
  }
  return { config, problems }
}

/**
 * @param {unknown} entry - one `package.json#exports` entry, however it is shaped.
 * @returns {string | undefined} the file the `import` condition (else `default`) points to.
 */
function exportTarget(entry) {
  if (typeof entry === "string") return entry
  if (entry !== null && typeof entry === "object") {
    return exportTarget(entry.import ?? entry.default)
  }
  return undefined
}

/**
 * @param {string} file - a path as `package.json` writes it.
 * @returns {string[]} that file's path as the tarball lists it, and the files that always travel with it: its
 *   source map, and (tsup writes both) its CommonJS sibling and that sibling's map.
 */
function wrapWithCompanions(file) {
  const plain = file.replace(/^\.\//, "")
  const sibling = plain.replace(/\.js$/, ".cjs")
  return [plain, `${plain}.map`, sibling, `${sibling}.map`]
}

/**
 * @param {{ bin?: unknown, exports?: Record<string, unknown> }} manifest - the packed `package.json`.
 * @param {readonly string[]} entries - `"bin"` or an export key such as `"./node"`.
 * @returns {Set<string>} the tarball paths of those entry points. Derived from the manifest, never from a glob, so
 *   a stray module next to one gets no free pass.
 */
export function getExemptFiles(manifest, entries) {
  const exempt = new Set()
  for (const entry of entries) {
    const targets =
      entry === "bin"
        ? typeof manifest.bin === "string"
          ? [manifest.bin]
          : Object.values(manifest.bin ?? {})
        : [exportTarget(manifest.exports?.[entry])]
    for (const target of targets) {
      if (typeof target === "string")
        for (const file of wrapWithCompanions(target)) exempt.add(file)
    }
  }
  return exempt
}

/**
 * @param {string} text
 * @param {string} needle - text on one line.
 * @returns {number[]} each line (from 1) that holds `needle`.
 */
function getLinesOf(text, needle) {
  return [...text.split("\n").entries()]
    .filter(([, line]) => line.includes(needle))
    .map(([index]) => index + 1)
}

/**
 * @param {string} text - a file's text.
 * @param {"child_process" | "fs" | "env"} capability
 * @returns {{ hit: string, line: number }[]} what in it reaches the capability, as written or built from literal pieces, and where.
 */
export function findHits(text, capability) {
  const found = CAPABILITIES[capability]
  const hits = new Map()
  for (const view of [text, fold(text)]) {
    const matches = []
    if ("needles" in found) {
      for (const needle of found.needles) {
        for (const line of getLinesOf(view, needle)) matches.push({ hit: needle, line })
      }
    } else {
      for (const pattern of Object.values(found)) {
        const global = new RegExp(pattern.source, "g")
        for (const match of view.matchAll(global)) {
          const line = view.slice(0, match.index).split("\n").length
          matches.push({ hit: "process.env", line })
        }
      }
    }
    for (const match of matches) hits.set(`${match.hit}@${String(match.line)}`, match)
  }
  return [...hits.values()]
}

/**
 * @param {object[]} entries - the well formed `governedText` entries.
 * @param {{ name: string, content: Buffer }[]} files - the tarball's files.
 * @param {Record<string, Set<string>>} exempt - the allowed entry points of each forbidden capability.
 * @returns {{ governed: object[], stale: object[] }}
 */
function resolveGoverned(entries, files, exempt) {
  const governed = []
  const stale = []
  for (const entry of entries) {
    const name = entry.file.replace(/^\.\//, "")
    const spanText =
      entry.marker === undefined ? `lines ${entry.lines.join("-")}` : `marker ${entry.marker}`
    const fail = (problem, fix) =>
      stale.push({ file: name, span: spanText, capability: entry.capability, problem, fix })
    const file = files.find((candidate) => candidate.name === name)
    if (
      file === undefined ||
      name.startsWith("node_modules/") ||
      !CODE_EXTENSIONS.has(name.slice(name.lastIndexOf(".")))
    ) {
      fail(
        "no JavaScript file of that name is in the package.",
        `Give the file as the tarball lists it, or remove this "governedText" entry.`,
      )
      continue
    }
    if (exempt[entry.capability] === undefined) {
      fail(
        `"${entry.capability}" is not forbidden for this package, so nothing here needs governing.`,
        `Remove this "governedText" entry, or add "${entry.capability}" to "ambientCapabilities".`,
      )
      continue
    }
    if (exempt[entry.capability].has(name)) {
      fail(
        `${name} is already an allowed entry point for "${entry.capability}".`,
        `Remove this "governedText" entry.`,
      )
      continue
    }
    const text = file.content.toString()
    const { spans, problem } = getEntrySpans(entry, text)
    if (problem !== undefined) {
      fail(
        problem,
        entry.marker === undefined
          ? "Correct the line range to the span in the shipped file."
          : "Put the begin and end comments around the text in the source, and keep comments in the build.",
      )
      continue
    }
    const hits = findHits(text, entry.capability)
    for (const [first, last] of spans) {
      const inside = hits.filter(({ line }) => line >= first && line <= last)
      const span = `${String(first)}-${String(last)}`
      if (inside.length === 0) {
        stale.push({
          file: name,
          span,
          capability: entry.capability,
          problem: `lines ${span} hold no read of "${entry.capability}".`,
          fix: "Remove this governed entry, or move it to the lines that hold the read.",
        })
      } else {
        governed.push({
          file: name,
          span,
          capability: entry.capability,
          target: entry.target,
          reason: entry.reason,
          hits: [...new Set(inside.map(({ hit }) => hit))],
        })
      }
    }
  }
  return { governed, stale }
}

/**
 * @param {object} input
 * @param {{ name: string, content: Buffer }[]} input.files - the tarball's files.
 * @param {{ bin?: unknown, exports?: Record<string, unknown>, dependencies?: Record<string, string> }} input.manifest
 * @param {{ child_process?: string[], fs?: string[], env?: string[], forbiddenDependencies?: string[], governedText?: object[] }} input.config
 * @returns {{ violations: { file: string, capability: string, hit: string }[], governed: object[], stale: object[], exempt: Record<string, string[]>, checked: number }}
 *   `governed` lists each span a package declared as text a child process runs, with its reason; the scan
 *   does not count those lines as clean. `stale` lists each declared span that matches nothing.
 */
export function scanFiles({ files, manifest, config }) {
  const forbidden = Object.keys(CAPABILITIES).filter(
    (capability) => config[capability] !== undefined,
  )
  const exempt = Object.fromEntries(
    forbidden.map((capability) => [capability, getExemptFiles(manifest, config[capability])]),
  )
  const { governed, stale } = resolveGoverned(config.governedText ?? [], files, exempt)
  const getCovered = (name, capability, line) =>
    governed.some((span) => {
      const [first, last] = span.span.split("-").map(Number)
      return span.file === name && span.capability === capability && line >= first && line <= last
    })
  const violations = []
  let checked = 0
  for (const { name, content } of files) {
    // npm packs `node_modules/` only for bundled packages, and with them their own dependencies,
    // whether or not `bundleDependencies` names them. None of it is this package's code.
    if (name.startsWith("node_modules/")) continue
    if (!CODE_EXTENSIONS.has(name.slice(name.lastIndexOf(".")))) continue
    if (content.length > LARGEST_SOURCE) continue
    checked += 1
    for (const capability of forbidden) {
      if (exempt[capability].has(name)) continue
      const hit = findHits(content.toString(), capability).find(
        ({ line }) => !getCovered(name, capability, line),
      )
      if (hit !== undefined) violations.push({ file: name, capability, hit: hit.hit })
    }
  }
  // Stryker disable next-line ArrayDeclaration: equivalent -- a placeholder name is not a dependency.
  for (const name of config.forbiddenDependencies ?? []) {
    if (manifest.dependencies?.[name] !== undefined) {
      violations.push({ file: "package.json", capability: "dependencies", hit: name })
    }
  }
  return {
    violations,
    governed,
    stale,
    exempt: Object.fromEntries(
      forbidden.map((capability) => [capability, [...exempt[capability]].sort()]),
    ),
    checked,
  }
}
