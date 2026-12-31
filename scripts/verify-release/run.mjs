// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract verify-release [--tag vX.Y.Z] [--built <prefix>]...`: after a release, the tarball the
// npm registry serves is compared with the tree the release tag names.
//
// `PackedConsumer` proves the tarball built from the working tree before a release. This is the same question asked of
// what was published: each file the registry's tarball holds is looked up in the tagged tree and compared byte for
// byte. A file under a `--built` prefix (`dist/` unless given) is build output, which the tag does not hold; it is
// counted and not compared. `package.json` is compared on the fields that decide what a consumer gets (name,
// version, entry points, dependencies, engines and the file list), because npm rewrites the rest. A file in the
// tarball that the tag lacks, or holds with other bytes, fails the run, and so does a registry that does not serve
// the version. Nothing is written to the repository or to the registry.

import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { QUERY_LIMIT_MS } from "../command-limits.mjs"
import { readTarball } from "../packed-consumer/plan.mjs"

const USAGE =
  "Usage: internal-package-contract verify-release [--tag vX.Y.Z] [--built <prefix>]...\n"

/** The manifest fields that decide what a consumer installs and runs. */
export const MANIFEST_FIELDS = [
  "name",
  "version",
  "type",
  "main",
  "module",
  "types",
  "bin",
  "exports",
  "files",
  "engines",
  "dependencies",
  "peerDependencies",
  "optionalDependencies",
  "bundledDependencies",
]

/** @param {Buffer} bytes @returns {string} its SHA-256, in hex. */
const getSha256 = (bytes) => createHash("sha256").update(bytes).digest("hex")

/** @param {unknown} value @returns {string} the value as JSON with every object's keys in order, so two equal values print alike. */
function getCanonical(value) {
  if (Array.isArray(value)) return `[${value.map(getCanonical).join(",")}]`
  if (value !== null && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${getCanonical(/** @type {any} */ (value)[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value) ?? "undefined"
}

/**
 * Compares what the registry serves with the tagged tree.
 * @param {object} input
 * @param {readonly { name: string, content: Buffer }[]} input.published - the tarball's files, without `package/`.
 * @param {(file: string) => Buffer | undefined} input.tagged - a file of the tagged tree, or undefined when the tag lacks it.
 * @param {readonly string[]} input.built - prefixes of build output, which the tag does not hold.
 * @returns {{ problems: string[], compared: number, built: number }} each difference, and how many files were
 *   compared byte for byte and how many were build output.
 */
export function compareRelease({ published, tagged, built }) {
  /** @type {string[]} */
  const problems = []
  let compared = 0
  let buildOutput = 0
  for (const { name, content } of [...published].sort((a, b) => a.name.localeCompare(b.name))) {
    const tag = tagged(name)
    if (name === "package.json") {
      let served
      let tagManifest
      try {
        served = JSON.parse(content.toString())
        tagManifest = tag === undefined ? undefined : JSON.parse(tag.toString())
      } catch {
        problems.push(
          "package.json does not parse as JSON in the tarball or the tag. Make the next release from a tree whose package.json is valid.",
        )
        continue
      }
      if (tagManifest === undefined) {
        problems.push(
          "package.json is in the tarball but the tag has none. Point --tag at the commit the release was packed from, then run this again.",
        )
        continue
      }
      for (const field of MANIFEST_FIELDS) {
        if (getCanonical(served[field]) !== getCanonical(tagManifest[field])) {
          problems.push(
            `package.json "${field}" differs: the tarball has ${getCanonical(served[field])}, the tag has ${getCanonical(tagManifest[field])}. Make the next release from the tagged commit, so the two agree.`,
          )
        }
      }
      compared += 1
      continue
    }
    if (tag !== undefined) {
      compared += 1
      if (getSha256(tag) !== getSha256(content)) {
        problems.push(
          `${name} differs from the tagged file (tarball sha256 ${getSha256(content).slice(0, 12)}, tag ${getSha256(tag).slice(0, 12)}). Make the next release from the tagged commit, so the two agree.`,
        )
      }
      continue
    }
    if (built.some((prefix) => name.startsWith(prefix))) {
      buildOutput += 1
      continue
    }
    problems.push(
      `${name} is in the tarball but not in the tagged tree, and is not under a built prefix (${built.join(", ")}). Pass --built <prefix> if it is build output; otherwise make the next release from the tagged commit.`,
    )
  }
  return { problems, compared, built: buildOutput }
}

/**
 * The real sources: the registry through `npm pack`, the tag through `git`. Each call stops at the query limit.
 * @param {string} cwd - the package's repository.
 * @param {typeof execFileSync} [execute] - runs one command; what a test replaces.
 * @returns {{ published: (name: string, version: string) => { name: string, content: Buffer }[] | { error: string }, tagged: (tag: string) => ((file: string) => Buffer | undefined) | { error: string } }}
 */
export function getRealSources(cwd, execute = execFileSync) {
  return {
    published(name, version) {
      const scratch = mkdtempSync(path.join(tmpdir(), "ipc-verify-release-"))
      try {
        const out = execute(
          "npm",
          [
            "pack",
            `${name}@${version}`,
            "--pack-destination",
            scratch,
            "--json",
            "--ignore-scripts",
          ],
          {
            cwd: scratch,
            encoding: "utf8",
            timeout: QUERY_LIMIT_MS,
            stdio: ["ignore", "pipe", "pipe"],
          },
        )
        const [{ filename }] = JSON.parse(out)
        return readTarball(readFileSync(path.join(scratch, filename)))
      } catch (error) {
        const { stderr, message } = /** @type {Error & { stderr?: string }} */ (error)
        return { error: stderr ?? message }
      } finally {
        rmSync(scratch, { recursive: true })
      }
    },
    tagged(tag) {
      try {
        execute("git", ["rev-parse", "--verify", "-q", `${tag}^{commit}`], {
          cwd,
          stdio: "ignore",
          timeout: QUERY_LIMIT_MS,
        })
      } catch {
        return {
          error: `the tag ${tag} does not exist here. Fetch it with \`git fetch --tags\`, or pass the right --tag.`,
        }
      }
      return (file) => {
        try {
          return execute("git", ["show", `${tag}:${file}`], {
            cwd,
            maxBuffer: 1 << 28,
            timeout: QUERY_LIMIT_MS,
            stdio: ["ignore", "pipe", "ignore"],
          })
        } catch {
          // The tag holds no such file.
        }
        return undefined
      }
    },
  }
}

/**
 * @param {object} options
 * @param {string[]} options.argv - the arguments after the command.
 * @param {string} options.cwd - the package's repository.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} options.io
 * @param {ReturnType<typeof getRealSources>} [options.sources] - what a test replaces.
 * @returns {number} the exit code: 0 identical, 1 different, 2 could not be compared.
 */
export function run({ argv, cwd, io, sources = getRealSources(cwd) }) {
  /** @type {string | undefined} */
  let tag
  /** @type {string[]} */
  const built = []
  /** @param {string} problem @returns {2} the exit code, once the problem and the usage are printed. */
  const refuse = (problem) => {
    io.writeError(`verify-release: ${problem}.\n${USAGE}`)
    return 2
  }
  // One iterator for both reads, so a flag's value is never read again as a flag.
  const words = argv.values()
  for (const arg of words) {
    if (arg !== "--tag" && arg !== "--built") return refuse(`unknown argument ${arg}`)
    const { value } = words.next()
    if (value === undefined) return refuse(`${arg} needs a value`)
    if (arg === "--tag") tag = value
    else built.push(value)
  }
  let manifest
  try {
    manifest = JSON.parse(String(readFileSync(path.join(cwd, "package.json"))))
  } catch {
    io.writeError(
      "verify-release: there is no readable package.json here. Run it from the package's root.\n",
    )
    return 2
  }
  const version = tag === undefined ? String(manifest.version) : tag.replace(/^v/, "")
  const wanted = tag ?? `v${version}`
  const prefixes = (built.length === 0 ? ["dist/"] : built).map((prefix) =>
    prefix.endsWith("/") ? prefix : `${prefix}/`,
  )
  const tagged = sources.tagged(wanted)
  if (typeof tagged !== "function") {
    io.writeError(`verify-release: ${tagged.error}\n`)
    return 2
  }
  const published = sources.published(String(manifest.name), version)
  if (!Array.isArray(published)) {
    io.writeError(
      `verify-release: the registry did not give ${String(manifest.name)}@${version}: ${published.error.trim()}\nA release can take a minute to appear. Check the name and version, wait, and run it again.\n`,
    )
    return 2
  }
  const result = compareRelease({ published, tagged, built: prefixes })
  if (result.problems.length > 0) {
    io.writeError(
      `verify-release: ${String(manifest.name)}@${version} does not match ${wanted}:\n${result.problems.map((problem) => `- ${problem}`).join("\n")}\nThe published tarball holds something the tag does not. Find how it was packed, then publish a corrected patch release and deprecate this one.\n`,
    )
    return 1
  }
  io.writeOut(
    `[verify-release] ${String(manifest.name)}@${version} matches ${wanted}: ${String(result.compared)} files identical; ${String(result.built)} built file${result.built === 1 ? "" : "s"} not compared.\n`,
  )
  return 0
}
