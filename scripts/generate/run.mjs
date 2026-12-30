// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract generate [--check]`: rewrites the generated regions in a package's documents.
//
//   internal-package-contract generate           rewrite every generated region that is stale
//   internal-package-contract generate --check   write nothing; exit 1 and name what is stale
//
// Only the documents in documents.mjs are read, and only the text between a region's markers is replaced. The
// result is formatted with the package's own Prettier settings, so a rerun changes nothing and `Format` still
// passes. The output is the same bytes on every machine for the same inputs: a region takes the line ending its
// document already has (LF unless the document's first line break is CRLF), a whole generated file is always LF,
// and the `endOfLine` setting never changes either. The regions are `action-inputs` (from `action.yml`),
// `dependencies`, `entry-points`, `standards`, `supported-versions` and `works-with` (from `package.json`;
// `works-with` reads its "internal-package-contract.ecosystem" block), and `review-checklist` (from this package's
// review rubric, scripts/review/rubric.mjs). A package that has a `CITATION.cff` also has it
// rewritten from `package.json`, and one that has an `llms.txt` has it rewritten from `package.json` and the README
// (llms.mjs); `--check` prints that file's diff. `dependencies`, `entry-points` and `standards` also read
// `docs/surface.json`, for what only a person can say. A region that cannot be generated is reported as
// `file:line: message`, nothing is written, and the exit code is 1. That covers bad markers, an unknown name, a missing or inconsistent source,
// and a cited test outside the package. An unknown argument exits 2. With no region anywhere the command does
// nothing and exits 0; the `GeneratedRegions` check, which runs `--check`, then passes as "absent".

import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import path from "node:path"
import { format, resolveConfig } from "prettier"
import { getActionInputsRegion } from "./action-inputs.mjs"
import { CITATION_FILE, getCitationFile } from "./citation.mjs"
import { LLMS_FILE, getLlmsFile } from "./llms.mjs"
import { DOCUMENTS } from "./documents.mjs"
import { getDependencyRegion } from "./dependencies.mjs"
import { getWorksWithRegion } from "./ecosystem.mjs"
import { getEntryPointRows, getToTable } from "./entry-points.mjs"
import { reviewChecklistRegion } from "../review/rubric.mjs"
import { getStandardsRegion } from "./standards.mjs"
import { getSupportedVersionsRegion } from "./supported-versions.mjs"
import { findRegions, getLineEnding, replaceRegions } from "./regions.mjs"
import { buildManifest, getInsidePackage, getManifestTarget } from "../documentation/manifest.mjs"
import { getObjectTargets, renderDocumentationObject } from "../documentation/object.mjs"
import { getUnifiedDiff } from "../managed-files/sync.mjs"
import { writeFileAtomic } from "../write-file-atomic.mjs"

export { DOCUMENTS }
const SURFACE = "docs/surface.json"
const USAGE = "Usage: internal-package-contract generate [--check]\n"

/**
 * The generator for each region name. What only a person can say lives once in `docs/surface.json`; everything
 * derivable comes from the package itself.
 * @type {Record<string, (sources: { pkg: any, surface: unknown, action: string | undefined }, exists: (file: string) => boolean) => { problems: string[], markdown: string }>}
 */
// Listed alphabetically: the order is the one an unknown-region problem names them in.
const GENERATORS = {
  "action-inputs": ({ action }) => getActionInputsRegion(action),
  dependencies: ({ pkg, surface }) => getDependencyRegion(pkg, surface),
  "entry-points": ({ pkg, surface }) => {
    const { problems, rows } = getEntryPointRows(pkg, surface)
    // With problems nothing is written, so a table built from a half-valid source is never used.
    return { problems, markdown: getToTable(rows) }
  },
  "review-checklist": () => reviewChecklistRegion(),
  standards: ({ surface }, exists) => getStandardsRegion(surface, exists),
  "supported-versions": ({ pkg }) => getSupportedVersionsRegion(pkg),
  "works-with": ({ pkg }) => getWorksWithRegion(pkg),
}

/**
 * @param {unknown} value
 * @returns {boolean} whether it can hold fields: false for undefined, null and every other primitive.
 */
const getIsObject = (value) => Object(value) === value

/** The regions that read only the package's own files, never `docs/surface.json`. */
const SURFACE_FREE = new Set([
  "action-inputs",
  "review-checklist",
  "supported-versions",
  "works-with",
])

/**
 * @param {string} cwd - the package root.
 * @param {string[]} needs - the region names being generated, for the message when the sources are missing.
 * @returns {{ pkg: any, surface: unknown, action: string | undefined, problems: string[] }} the parsed sources, and what is wrong with them.
 */
function readSources(cwd, needs) {
  /** @type {string[]} */
  const problems = []
  let pkg
  try {
    pkg = JSON.parse(readFileSync(path.join(cwd, "package.json")).toString())
  } catch {
    problems.push("package.json is missing or is not valid JSON. Fix or add it.")
  }
  if (pkg !== undefined && (typeof pkg !== "object" || pkg === null || Array.isArray(pkg))) {
    problems.push("package.json is not a JSON object. Write it as one.")
    pkg = undefined
  }
  const actionFile = ["action.yml", "action.yaml"].find((file) => existsSync(path.join(cwd, file)))
  const action =
    actionFile === undefined ? undefined : readFileSync(path.join(cwd, actionFile)).toString()
  let surface
  const surfaceNeeds = needs.filter((name) => !SURFACE_FREE.has(name))
  if (surfaceNeeds.length === 0) {
    surface = null
  } else if (!existsSync(path.join(cwd, SURFACE))) {
    const names = surfaceNeeds.map((name) => `"${name}"`).join(", ")
    problems.push(
      `${SURFACE} not found; it holds what only a person can say for the ${names} region${surfaceNeeds.length === 1 ? "" : "s"}. Write it.`,
    )
  } else {
    try {
      surface = JSON.parse(readFileSync(path.join(cwd, SURFACE)).toString())
    } catch {
      problems.push(`${SURFACE} is not valid JSON. Fix its syntax.`)
    }
  }
  return { pkg, surface, action, problems }
}

/**
 * @param {object} options
 * @param {readonly string[]} options.argv
 * @param {string} options.cwd - the package root.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} options.io
 * @param {{ formatOptions?: (file: string) => Promise<object> }} [options.hooks] - where the Prettier options come from;
 *   `init` passes the defaults, because the package's own configuration imports this one, which is not installed yet.
 * @returns {Promise<number>} the exit code.
 */
export async function run({ argv, cwd, io, hooks = {} }) {
  const check = argv.includes("--check")
  if (argv.some((arg) => arg !== "--check")) {
    io.writeError(`[generate] unknown argument: ${argv.find((arg) => arg !== "--check")}\n${USAGE}`)
    return 2
  }
  const documents = DOCUMENTS.filter((file) => existsSync(path.join(cwd, file))).map((file) => ({
    file,
    text: readFileSync(path.join(cwd, file)).toString(),
  }))
  const scanned = documents.map((document) => ({ ...document, ...findRegions(document.text) }))
  // A package that exports `./documentation.json` gets its documentation manifest written beside the regions, and one
  // that exports `./documentation` the browsable object built from the same manifest.
  let manifestPkg
  try {
    manifestPkg = JSON.parse(readFileSync(path.join(cwd, "package.json")).toString())
  } catch {
    // No package.json, or no JSON in it: `manifestPkg` stays undefined and nothing is exported.
  }
  const manifestFile = getManifestTarget(manifestPkg)
  const objectFiles = getObjectTargets(manifestPkg)
  const citationPresent = existsSync(path.join(cwd, CITATION_FILE))
  const llmsPresent = existsSync(path.join(cwd, LLMS_FILE))
  if (
    manifestFile === undefined &&
    objectFiles === undefined &&
    !citationPresent &&
    !llmsPresent &&
    scanned.every((document) => document.regions.length === 0 && document.problems.length === 0)
  ) {
    io.writeOut("[generate] no generated regions here; nothing to do.\n")
    return 0
  }

  /** @type {string[]} */
  const problems = []
  for (const { file, problems: found } of scanned) {
    for (const { line, message } of found)
      problems.push(`${file}:${String(line)}: ${message} Fix the marker.`)
  }
  const names = [...new Set(scanned.flatMap((document) => document.regions.map((r) => r.name)))]
  const known = names.filter((name) => Object.hasOwn(GENERATORS, name)).sort()
  for (const { file, regions } of scanned) {
    for (const region of regions) {
      if (!Object.hasOwn(GENERATORS, region.name)) {
        problems.push(
          `${file}: region "${region.name}" has no generator. Available: ${Object.keys(GENERATORS).join(", ")}. Rename the region to one of those or remove it.`,
        )
      }
    }
  }
  /** @type {Record<string, string>} */
  const bodies = Object.create(null)
  if (known.length > 0) {
    const sources = readSources(cwd, known)
    problems.push(...sources.problems)
    if (sources.pkg !== undefined && sources.surface !== undefined) {
      // A cited test must be a regular file inside this package, symlinks resolved. A path that
      // climbs out (`../other/x.test.ts`, an absolute path, a link to elsewhere) is then never
      // presented as its test.
      const root = realpathSync(cwd)
      const getExists = (file) => {
        if (path.isAbsolute(file)) return false
        const target = path.resolve(root, file)
        if (!existsSync(target)) return false
        const real = realpathSync(target)
        return real.startsWith(root + path.sep) && statSync(real).isFile()
      }
      for (const name of known) {
        const { problems: found, markdown } = GENERATORS[name](sources, getExists)
        problems.push(...found)
        bodies[name] = markdown
      }
    }
  }
  /** @type {{ file: string, text: string, parser: string | undefined }[]} */
  const wholeFiles = []
  const outside = [manifestFile, objectFiles?.js, objectFiles?.dts].filter(
    (file) => file !== undefined && !getInsidePackage(file),
  )
  for (const file of outside)
    problems.push(
      `package.json "exports": the target ${JSON.stringify(file)} is not a path inside the package, so generate does not write it. Write it as "./<path>" with no ".." or node_modules segment.`,
    )
  if (manifestFile !== undefined || objectFiles !== undefined) {
    const built = buildManifest(cwd, manifestPkg)
    problems.push(...built.problems)
    if (built.manifest !== undefined) {
      if (manifestFile !== undefined)
        wholeFiles.push({
          file: manifestFile,
          text: JSON.stringify(built.manifest),
          parser: "json",
        })
      if (objectFiles !== undefined) {
        const object = renderDocumentationObject(built.manifest)
        wholeFiles.push({ file: objectFiles.js, text: object.js, parser: "babel" })
        wholeFiles.push({ file: objectFiles.dts, text: object.dts, parser: "typescript" })
      }
    }
  }
  if (citationPresent) {
    if (!getIsObject(manifestPkg)) {
      problems.push(
        `package.json is missing or is not a JSON object, and ${CITATION_FILE} is written from it. Make package.json a JSON object.`,
      )
    } else {
      const cited = getCitationFile(manifestPkg)
      problems.push(...cited.problems)
      // Written as is: the text is already YAML, so no formatter's settings can make it differ.
      // With a problem nothing is written, so a file built from a half-valid source is never used.
      wholeFiles.push({ file: CITATION_FILE, text: cited.text, parser: undefined })
    }
  }
  if (llmsPresent) {
    if (!getIsObject(manifestPkg)) {
      problems.push(
        `package.json is missing or is not a JSON object, and ${LLMS_FILE} is written from it. Make package.json a JSON object.`,
      )
    } else {
      const readmeFile = path.join(cwd, "README.md")
      const readme = existsSync(readmeFile) ? readFileSync(readmeFile).toString() : undefined
      const llms = getLlmsFile(manifestPkg, readme)
      problems.push(...llms.problems)
      // Written as is: Prettier has no parser for .txt, and the text is already in the proposal's layout.
      wholeFiles.push({ file: LLMS_FILE, text: llms.text, parser: undefined })
    }
  }
  if (problems.length > 0) {
    io.writeError(
      `[generate] nothing was written:\n${problems.map((problem) => `- ${problem}`).join("\n")}\n`,
    )
    return 1
  }

  const stale = []
  for (const { file, text, regions } of scanned) {
    // Stryker disable next-line ConditionalExpression: equivalent -- a document with no regions comes back unchanged from `replaceRegions`, so formatting for it only costs time.
    if (regions.length === 0) continue
    const eol = getLineEnding(text)
    let options
    try {
      options = hooks.formatOptions
        ? await hooks.formatOptions(file)
        : await resolveConfig(path.join(cwd, file))
    } catch (error) {
      io.writeError(
        `[generate] could not load this package's Prettier configuration (${error instanceof Error ? error.message.split("\n")[0] : String(error)}). Run \`npm install\` first.\n`,
      )
      return 1
    }
    // Only reached with no problems, so every region here has a body.
    /** @type {Record<string, string>} */
    const formatted = Object.create(null)
    for (const name of new Set(regions.map((region) => region.name))) {
      // The body is formatted with LF whatever `endOfLine` the package's Prettier settings name, then takes the
      // line ending the document already has, so the result never depends on the machine or on that setting.
      formatted[name] = (
        await format(bodies[name], { ...options, endOfLine: "lf", parser: "markdown" })
      )
        .trimEnd()
        .replace(/\n/g, eol)
    }
    const next = replaceRegions(text, regions, (name) => formatted[name], eol)
    // The region is rewritten as blank line, body, blank line; compare the whole document, not the region.
    if (next !== text) stale.push({ file, next })
  }
  for (const { file, text, parser } of wholeFiles) {
    let options
    try {
      options = hooks.formatOptions
        ? await hooks.formatOptions(file)
        : await resolveConfig(path.join(cwd, file))
    } catch (error) {
      io.writeError(
        `[generate] could not load this package's Prettier configuration (${error instanceof Error ? error.message.split("\n")[0] : String(error)}). Run \`npm install\` first.\n`,
      )
      return 1
    }
    // Whole generated files are written with LF on every machine, whatever `endOfLine` the package's Prettier settings
    // name. A file with no Prettier parser (`llms.txt`) is written as built, and it is built with LF.
    const next =
      parser === undefined ? text : await format(text, { ...options, endOfLine: "lf", parser })
    const current = existsSync(path.join(cwd, file))
      ? readFileSync(path.join(cwd, file)).toString()
      : undefined
    if (next !== current) stale.push({ file, next })
  }
  if (check) {
    if (stale.length > 0) {
      io.writeError(
        `[generate] stale: ${stale.map((entry) => entry.file).join(", ")}. Run \`npx internal-package-contract generate\` and commit the result.\n`,
      )
      // llms.txt is often written by hand first, so its reader sees each line generate would change. It is there:
      // generate writes it only for a package that has one.
      for (const { file, next } of stale)
        if (file === LLMS_FILE) {
          const current = readFileSync(path.join(cwd, file)).toString()
          io.writeError(
            `[generate] ${file} differs from what generate writes:\n${getUnifiedDiff(next, current)}`,
          )
        }
      return 1
    }
    io.writeOut("[generate] every generated region is current.\n")
    return 0
  }
  for (const { file, next } of stale) {
    mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true })
    writeFileAtomic(path.join(cwd, file), next)
  }
  io.writeOut(
    stale.length === 0
      ? "[generate] every generated region was already current.\n"
      : `[generate] rewrote ${stale.map((entry) => entry.file).join(", ")}.\n`,
  )
  return 0
}
