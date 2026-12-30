// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Workspaces: the packages inside one repository, found from the files the package managers read.
//
//   npm, yarn, bun   package.json "workspaces": ["packages/*"], or yarn's { "packages": ["packages/*"] }
//   pnpm             pnpm-workspace.yaml `packages:` list
//
// A pattern is a folder glob (`packages/*`, `apps/**`, `{apps,libs}/*`); a pattern that starts with `!` takes folders out. A matched
// folder counts only when it holds a package.json. `node_modules` is never searched. The root itself is never one
// of its own workspaces.
//
// The contract runs once per workspace package, with that package's folder as the working directory, so every
// per-package file (the API and surface baselines in `.repo-contract/`, exceptions, adoption mode, reports) lives
// in the package. The checks about the repository as a whole run once, at the root: REPOSITORY_CHECKS.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { parse } from "yaml"
import { getNearest } from "./contract-help.mjs"
import { getGlobToRegExp } from "./documentation/project-documents.mjs"

/**
 * The checks that judge the repository, not one package: git hooks, git hygiene, workflows, pins, branch
 * protection, code-scanning alerts, commit messages, review state, secrets in the tree and the files the standard
 * manages at the root. A workspace run executes each of them once, at the root, and leaves them out of every
 * package's run.
 */
export const REPOSITORY_CHECKS = [
  "BranchProtection",
  "CodeRabbit",
  "CodeScanning",
  "Commits",
  "GitHooks",
  "GitHygiene",
  "GithubActions",
  "LockfileAgreement",
  "ManagedFiles",
  "PinConsistency",
  "ScorecardWorkflow",
  "SecuritySecrets",
]

/**
 * @typedef {object} Workspace
 * @property {string} name - the package name, or its folder when package.json has none.
 * @property {string} dir - the folder relative to the root, written with `/`.
 * @property {string} path - the absolute folder.
 * @property {readonly string[]} dependencies - every package name it lists under dependencies, devDependencies, peerDependencies or optionalDependencies.
 */

/**
 * @typedef {object} WorkspaceDeclaration
 * @property {"npm" | "pnpm"} manager - `npm` stands for npm, yarn and bun, which share one declaration.
 * @property {readonly string[]} patterns - the folder globs, negations included.
 */

/**
 * @param {string} file
 * @returns {unknown} the parsed JSON, or `undefined` when the file is missing or not JSON.
 */
function readJson(file) {
  try {
    return JSON.parse(readFileSync(file).toString())
  } catch {
    // Missing or not JSON: there is no value to give.
  }
}

/**
 * @param {unknown} value
 * @returns {string[] | undefined} the list when every item is text.
 */
function getTextList(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined
}

/**
 * @param {string} root - the repository root.
 * @returns {WorkspaceDeclaration | undefined} what the root declares, or `undefined` when it declares no workspaces.
 * @throws {Error} when a declaration exists and is malformed; the message says what to write.
 */
export function readDeclaration(root) {
  const manifest = /** @type {any} */ (readJson(path.join(root, "package.json")))
  const declared = manifest?.workspaces
  if (declared !== undefined) {
    const patterns = getTextList(declared) ?? getTextList(declared?.packages)
    if (patterns === undefined) {
      throw Object.assign(
        new Error(
          'package.json "workspaces" must be a list of folder patterns, or { "packages": [...] }. Write it as ["packages/*"].',
        ),
        { usage: true },
      )
    }
    return { manager: "npm", patterns }
  }
  const pnpmFile = path.join(root, "pnpm-workspace.yaml")
  if (!existsSync(pnpmFile)) return undefined
  let document
  try {
    document = parse(readFileSync(pnpmFile).toString())
  } catch (error) {
    throw Object.assign(
      new Error(
        `pnpm-workspace.yaml is not valid YAML (${error instanceof Error ? error.message : String(error)}). Fix the file, then run again.`,
      ),
      { usage: true },
    )
  }
  const patterns = getTextList(document?.packages)
  if (patterns === undefined) {
    throw Object.assign(
      new Error(
        "pnpm-workspace.yaml needs a `packages:` list of folder patterns. Add one, such as `packages:\\n  - 'packages/*'`.",
      ),
      { usage: true },
    )
  }
  return { manager: "pnpm", patterns }
}

/**
 * @param {string} pattern - a folder glob written with `/`.
 * @returns {string} the pattern written with `/`, without a leading `./` or trailing `/`.
 */
function normalize(pattern) {
  return pattern.split("\\").join("/").replace(/^\.\//, "").replace(/\/+$/, "")
}

/**
 * @param {string} root
 * @param {number} maxDepth - how many folders down to look; `Infinity` when a pattern has `**`.
 * @returns {string[]} every folder under the root, relative and written with `/`, that holds a package.json.
 */
function getPackageFolders(root, maxDepth) {
  /** @type {string[]} */
  const found = []
  /** @param {string} relative @param {number} depth */
  const visit = (relative, depth) => {
    const here = path.join(root, relative)
    if (relative !== "" && existsSync(path.join(here, "package.json"))) found.push(relative)
    if (depth >= maxDepth) return
    for (const entry of readdirSync(here, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === "node_modules" || entry.name === ".git") continue
      visit(relative === "" ? entry.name : `${relative}/${entry.name}`, depth + 1)
    }
  }
  visit("", 0)
  return found
}

/**
 * Expands patterns to the folders they name.
 * @param {string} root - the repository root.
 * @param {readonly string[]} patterns - include globs and `!` exclusions.
 * @returns {string[]} relative folders (`/`-separated, sorted) that match an include and no exclusion and hold a package.json.
 */
export function expandPatterns(root, patterns) {
  const includes = patterns.filter((p) => !p.startsWith("!")).map(normalize)
  const excludes = patterns
    .filter((p) => p.startsWith("!"))
    .map((p) => normalize(p.slice(1)))
    .map(getGlobToRegExp)
  const include = includes.map(getGlobToRegExp)
  const maxDepth = includes.some((p) => p.includes("**"))
    ? Infinity
    : Math.max(0, ...includes.map((p) => p.split("/").length))
  return getPackageFolders(root, maxDepth)
    .filter((dir) => include.some((re) => re.test(dir)) && !excludes.some((re) => re.test(dir)))
    .sort()
}

/**
 * @param {string} root - the repository root.
 * @returns {Workspace[]} the workspace packages, by folder; empty when the root declares none.
 * @throws {Error} when the declaration is malformed.
 */
export function discoverWorkspaces(root) {
  const declaration = readDeclaration(root)
  if (declaration === undefined) return []
  return expandPatterns(root, declaration.patterns).map((dir) => {
    const manifest = /** @type {any} */ (readJson(path.join(root, dir, "package.json"))) ?? {}
    const dependencies = [
      "dependencies",
      "devDependencies",
      "peerDependencies",
      "optionalDependencies",
    ].flatMap((field) => Object.keys(manifest[field] ?? {}))
    return {
      name: typeof manifest.name === "string" ? manifest.name : dir,
      dir,
      path: path.join(root, ...dir.split("/")),
      dependencies,
    }
  })
}

/**
 * @param {string} root
 * @returns {boolean} whether the root declares workspaces and at least one package matches.
 */
export function getIsWorkspaceRoot(root) {
  return discoverWorkspaces(root).length > 0
}

/**
 * @param {readonly Workspace[]} workspaces
 * @param {string} query - a package name, or a folder relative to the root.
 * @returns {Workspace} the match.
 * @throws {Error} naming every valid choice when nothing matches.
 */
export function findWorkspace(workspaces, query) {
  const wanted = normalize(query)
  const found = workspaces.find((w) => w.name === query || w.dir === wanted)
  if (found !== undefined) return found
  const names = workspaces.flatMap((w) => [w.name, w.dir])
  const closest = getNearest(query, names)
  throw Object.assign(
    new Error(
      `No workspace package is called "${query}".${closest === undefined ? "" : ` Did you mean ${closest}?`} Name one of: ${workspaces.map((w) => (w.name === w.dir ? w.dir : `${w.name} (${w.dir})`)).join(", ") || "none found"}.`,
    ),
    { usage: true },
  )
}

/**
 * Maps changed files to the workspace packages they can affect: the package that holds each file, and every
 * package that depends on one of those, directly or through others. A file outside every workspace package
 * (the root's own files) can affect any of them.
 * @param {readonly string[]} files - changed files, relative to the root, written with `/`.
 * @param {readonly Workspace[]} workspaces
 * @returns {{ packages: Workspace[], outside: string[] }} the affected packages in folder order, and the files that belong to none.
 */
export function getAffectedWorkspaces(files, workspaces) {
  /** @type {Set<string>} */
  const names = new Set()
  /** @type {string[]} */
  const outside = []
  // The deepest folder wins, so a package nested in another owns its own files.
  const byDepth = [...workspaces].sort((a, b) => b.dir.length - a.dir.length)
  for (const file of files) {
    const owner = byDepth.find((w) => file === w.dir || file.startsWith(`${w.dir}/`))
    if (owner === undefined) outside.push(file)
    else names.add(owner.name)
  }
  // Dependents: a Set visits the names added while it is walked, so this reaches dependents of dependents too.
  for (const name of names) {
    for (const w of workspaces) if (w.dependencies.includes(name)) names.add(w.name)
  }
  return { packages: workspaces.filter((w) => names.has(w.name)), outside }
}
