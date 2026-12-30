// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// What a package's agent skill is made of. Almost all of it is read from what the package already holds.
// That is its manifest, the entry points it documents in `docs/surface.json`, and its repository address. It
// is also the public API its committed baselines record (`.repo-contract/api-contract/<folder>/baseline.api.json`,
// `Public` and `Beta` members only). The rest is the few things only the author knows, written in
// `docs/skill.json`. Those are when the skill applies, one worked example, the rules the types cannot state,
// and the mistakes that matter. A file that is missing or not JSON reads as undefined; the caller decides.

import { readFileSync, statSync } from "node:fs"
import path from "node:path"

/** The author's own part. */
export const SKILL_FILE = "docs/skill.json"

/**
 * @param {string} file
 * @returns {any} the parsed JSON, or undefined when the file is not there or does not parse.
 */
// Stryker disable BlockStatement: equivalent -- leaving the catch without a return also gives undefined.
function readJson(file) {
  try {
    return JSON.parse(readFileSync(file).toString())
  } catch {
    // Not there, or not JSON: the caller decides what that means.
    return undefined
  }
}
// Stryker restore BlockStatement

/** @param {string} url @returns {string} a repository URL as a browsable address, without `git+` or `.git`. */
function getBrowsable(url) {
  return url.replace(/^git\+/, "").replace(/\.git$/, "")
}

/**
 * @param {string} subpath - a `package.json` export key, `.` or `./x/y`.
 * @param {Record<string, string> | undefined} aliases - `internal-package-contract.apiTargets`.
 * @returns {string} the folder under `.repo-contract/api-contract/` that records its API.
 */
export function getBaselineFolder(subpath, aliases) {
  const target = aliases?.[subpath]
  if (subpath === "." && target === undefined) return "index"
  if (target !== undefined) {
    // The same naming the API contract gives a target: its source path without `src/` and without `index.ts` or `.ts`.
    const name = target
      .replace(/^\.?\/?src\//, "")
      .replace(/\/index\.tsx?$/, "")
      .replace(/\.tsx?$/, "")
    return name === "" ? "index" : name
  }
  // A subpath is `./` and a name, which may itself be nested (`./runtime/cache` is the folder `runtime/cache`).
  return subpath.slice(2)
}

/**
 * The name each local is exported under, read from a target's rolled-up declarations. API Extractor renames a local
 * that collides with a global (`Selection` becomes `Selection_2`) and exports it under its own name
 * (`export { Selection_2 as Selection }`). The model keeps the local name, so a reader of the model alone would
 * publish `Selection_2`, a name the package does not export.
 * @param {string} text - a rolled-up `.d.ts`.
 * @returns {Map<string, string>} local name -> exported name, for every name the file exports at its top level.
 */
export function getExportedNames(text) {
  /** @type {Map<string, string>} */
  const names = new Map()
  const declared =
    /^export (?:declare )?(?:abstract )?(?:interface|class|type|function|const|let|var|enum|namespace) ([\w$]+)/gmu
  for (const [, name] of text.matchAll(declared)) names.set(String(name), String(name))
  for (const [, list] of text.matchAll(/^export\s*\{([^}]*)\}/gmu)) {
    for (const part of String(list).split(",")) {
      const spec = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/u.exec(part)
      if (spec !== null) names.set(String(spec[1]), String(spec[2] ?? spec[1]))
    }
  }
  return names
}

/**
 * The exported name of each shipped member of a target's model, from the rolled-up declarations written beside it
 * (`baseline.d.ts` beside `baseline.api.json`, `current.d.ts` beside `current.api.json`). It fails closed: with no
 * readable rollup, no name is taken from the model, since any of them could be a renamed local.
 * @param {string} cwd - the package.
 * @param {object} model - the model the members come from.
 * @param {string} model.folder - a folder under `.repo-contract/api-contract/`.
 * @param {"baseline" | "current"} model.which - which of its models.
 * @param {{ name: unknown }[]} model.members - the model's shipped top-level members.
 * @returns {{ names: Map<string, string>, problems: string[] }} each member's exported name by its model name, and
 *   why one cannot be named: no readable rollup, or a member the rollup does not export under any name.
 */
export function getPublicNames(cwd, { folder, which, members }) {
  const base = `.repo-contract/api-contract/${folder}`
  const rollup = `${base}/${which}.d.ts`
  /** @type {Map<string, string>} */
  const names = new Map()
  if (members.length === 0) return { names, problems: [] }
  let text
  try {
    text = readFileSync(path.join(cwd, rollup), "utf8")
  } catch (error) {
    const { code } = /** @type {NodeJS.ErrnoException} */ (error)
    return {
      names,
      problems: [
        `${rollup}: cannot be read (${code}), so the name each export of ${base}/${which}.api.json ships under is unknown: API Extractor renames one that collides with a global. Run ApiContract again to write it beside the model.`,
      ],
    }
  }
  const exported = getExportedNames(text)
  /** @type {string[]} */
  const problems = []
  for (const member of members) {
    const local = String(member.name)
    const name = exported.get(local)
    if (name === undefined) {
      problems.push(
        `${base}/${which}.api.json: lists "${local}", which ${rollup} does not export under any name, so the two do not come from one build. Run ApiContract again.`,
      )
    } else names.set(local, name)
  }
  return { names, problems }
}

/** @param {any} member @returns {boolean} whether the package ships it: a `Public` or `Beta` member. */
function getIsPublicOrBeta(member) {
  return ["Public", "Beta"].includes(member.releaseTag)
}

/**
 * @param {string} cwd - the package.
 * @param {string} folder - a folder under `.repo-contract/api-contract/`.
 * @returns {{ api: { name: string, kind: string, tag: string, signature: string }[], problems: string[] }} what the
 *   entry point exports publicly, each by the name it ships under and one line of its declaration (nothing when the
 *   package records no API for it), and why a name cannot be read.
 */
function getExportsOf(cwd, folder) {
  const model = readJson(
    path.join(cwd, ".repo-contract", "api-contract", folder, "baseline.api.json"),
  )
  // Stryker disable next-line ArrayDeclaration: equivalent -- a placeholder member has no release tag, so it is filtered out below.
  /** @type {any[]} */
  const members = model?.members?.[0]?.members ?? []
  const shipped = members.filter(getIsPublicOrBeta)
  const { names, problems } = getPublicNames(cwd, { folder, which: "baseline", members: shipped })
  if (problems.length > 0) return { api: [], problems }
  return {
    api: shipped.map((member) => ({
      name: String(names.get(String(member.name))),
      kind: String(member.kind),
      tag: String(member.releaseTag),
      signature: getSignatureOf(member),
    })),
    problems: [],
  }
}

/**
 * @param {{ excerptTokens: { text: string }[] }} member - an API Extractor model member.
 * @returns {string} its declaration on one line, without comments, `export`, `declare` or the closing `;`.
 */
export function getSignatureOf(member) {
  return member.excerptTokens
    .map((token) => token.text)
    .join("")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^export (?:declare )?/, "")
    .replace(/\s*;$/, "")
}

/**
 * @param {string} cwd - the package.
 * @returns {object | undefined} everything a skill is made of, with `problems` naming an export whose shipped name
 *   cannot be read; undefined when the package has no manifest.
 */
export function readFacts(cwd) {
  const manifest = readJson(path.join(cwd, "package.json"))
  if (manifest === undefined) return undefined
  const surface = readJson(path.join(cwd, "docs", "surface.json"))?.entries ?? {}
  const aliases = manifest["internal-package-contract"]?.apiTargets
  const subpaths = Object.keys(manifest.exports ?? {}).filter(
    (key) => key.startsWith(".") && !key.includes("*") && key !== "./package.json",
  )
  const repository = getBrowsable(
    String(
      manifest.repository?.url ?? readJson(path.join(cwd, "docs", "site.json"))?.repoUrl ?? "",
    ),
  )
  /** @type {string[]} */
  const problems = []
  const entries = subpaths.map((subpath) => {
    const exports = getExportsOf(cwd, getBaselineFolder(subpath, aliases))
    problems.push(...exports.problems)
    return {
      specifier:
        subpath === "." ? String(manifest.name) : `${String(manifest.name)}/${subpath.slice(2)}`,
      purpose: String(surface[subpath]?.purpose ?? ""),
      tier: String(surface[subpath]?.tier ?? ""),
      api: exports.api,
    }
  })
  return {
    name: String(manifest.name),
    version: String(manifest.version),
    description: String(manifest.description ?? ""),
    repository,
    entries,
    problems,
    skill: wrapWithFolders(cwd, readJson(path.join(cwd, SKILL_FILE))),
  }
}

/**
 * @param {string} cwd - the package.
 * @param {any} skill - docs/skill.json as written.
 * @returns {any} the same, each reference marked `folder` when its path is a folder, so its link uses `tree/`.
 */
function wrapWithFolders(cwd, skill) {
  if (!Array.isArray(skill?.references)) return skill
  return {
    ...skill,
    references: skill.references.map((/** @type {any} */ reference) => {
      const target = path.join(cwd, String(reference?.path).replace(/[#?].*/u, ""))
      const folder = statSync(target, { throwIfNoEntry: false })?.isDirectory() === true
      return folder ? { ...reference, folder } : reference
    }),
  }
}
