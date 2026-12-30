// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The secret scan behind the `SecuritySecrets` check and `commit-stage`: secretlint, through its Node API.
//
// The files, unless some are named: the ones git tracks, the untracked ones git does not ignore, and the ones
// `npm publish` would send. Build output is ignored by git and still reaches every user, so a key a build wrote into
// `dist/` counts. secretlint's own command line is not used: it skips a file `.gitignore` names even when that file is
// committed, reads names as globs, and takes only as many as a command line holds. Lockfiles are left out: their
// integrity hashes are random text by design.
//
// The rules: the bundled ones, plus what the package's own config adds (`secret-rules.mjs`).
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { parseArgs } from "node:util"
import { loadConfigDescriptor } from "@secretlint/config-loader"
import { createEngine } from "@secretlint/node"
import { sync as spawnSync } from "cross-spawn"
import { getSecretRuleProblems, withBundledPatterns } from "./secret-rules.mjs"
import { writeFileAtomic } from "./write-file-atomic.mjs"

const BUNDLED_CONFIG = path.join(import.meta.dirname, "..", "config", "secretlint.config.json")
const LOCKFILES = new Set([
  "npm-shrinkwrap.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
])

/**
 * Runs a command that lists files.
 * @param {typeof spawnSync} spawn - how to run it.
 * @param {string} command - the command.
 * @param {string[]} args - its arguments.
 * @param {string} cwd - the package root.
 * @returns {string} what it printed.
 */
function getOutput(spawn, command, args, cwd) {
  const { status, stdout, stderr } = spawn(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: Infinity,
  })
  // A list cut short by a failure would leave files unscanned.
  if (status !== 0)
    throw new Error(
      `\`${command} ${args[0]}\` failed (exit ${String(status)}), so the files to scan are not known. Run it in the package folder and fix what it prints.\n${String(stderr)}`,
    )
  return stdout
}

/**
 * @param {string} cwd - the package root.
 * @param {typeof spawnSync} [spawn] - a test seam for git.
 * @returns {string[]} the files git tracks, and the untracked ones it does not ignore.
 */
export function listRepositoryFiles(cwd, spawn = spawnSync) {
  const args = ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]
  return getOutput(spawn, "git", args, cwd).split("\0").filter(Boolean)
}

/**
 * @param {string} cwd - the package root.
 * @param {typeof spawnSync} [spawn] - a test seam for npm.
 * @returns {string[]} the files `npm publish` would send; none for a private package or a folder with no manifest.
 */
export function listPublishedFiles(cwd, spawn = spawnSync) {
  const manifest = path.join(cwd, "package.json")
  if (!existsSync(manifest) || JSON.parse(readFileSync(manifest).toString()).private === true)
    return []
  const args = ["pack", "--dry-run", "--json", "--ignore-scripts"]
  const [{ files }] = JSON.parse(getOutput(spawn, "npm", args, cwd))
  return files.map((file) => file.path)
}

/**
 * @param {string} cwd - the package root.
 * @param {string[]} names - paths from the package root.
 * @returns {string[]} the absolute path of each one to scan, once: no lockfile, and no file deleted but still listed.
 */
export function listScannedFiles(cwd, names) {
  return [...new Set(names.map((name) => path.resolve(cwd, name)))]
    .filter((file) => !LOCKFILES.has(path.basename(file)) && existsSync(file))
    .sort()
}

/**
 * @param {string} cwd - the package root.
 * @param {string | undefined} own - the package's own config.
 * @returns {Promise<any>} the config to scan with.
 */
export async function getScanConfig(cwd, own) {
  const bundled = JSON.parse(readFileSync(BUNDLED_CONFIG).toString())
  if (own === undefined) return bundled
  const { configDescriptor } = await loadConfigDescriptor({ cwd, configFilePath: own })
  const problems = getSecretRuleProblems(configDescriptor)
  if (problems.length > 0)
    throw new Error(
      [
        `${path.basename(own)} turns off part of the secret scan, so nothing was scanned. Fix each one:`,
        ...problems,
      ].join("\n- "),
    )
  return withBundledPatterns(configDescriptor, bundled)
}

/**
 * @param {string[]} argv - the arguments `run-secretlint.mjs` documents.
 * @param {string} cwd - the package root.
 * @param {(text: string) => void} print - where findings and problems go.
 * @returns {Promise<number>} the exit code.
 */
export async function runSecretlint(argv, cwd, print) {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { output: { type: "string" }, secretlintrc: { type: "string" } },
    })
    const named =
      positionals.length > 0
        ? positionals
        : [...listRepositoryFiles(cwd), ...listPublishedFiles(cwd)]
    const engine = await createEngine({
      cwd,
      configFileJSON: await getScanConfig(cwd, values.secretlintrc),
      formatter: values.output === undefined ? "stylish" : "json",
    })
    const { ok, output } = await engine.executeOnFiles({
      filePathList: listScannedFiles(cwd, named),
    })
    if (values.output !== undefined) {
      const report = path.resolve(cwd, values.output)
      mkdirSync(path.dirname(report), { recursive: true })
      writeFileAtomic(report, output)
      return 0
    }
    print(output)
    return ok ? 0 : 1
  } catch (error) {
    print(`${/** @type {Error} */ (error).message}\n`)
    return 1
  }
}
