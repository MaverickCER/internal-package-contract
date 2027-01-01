// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract node-floor --output <file>`: prepares the scaffolded node-floor job, which proves the
// package works on exactly the lowest Node.js that `engines.node` allows.
//
// It runs on the toolchain's Node.js, after the build, with the package checkout as the working folder. It reads the
// exact minimum from engines.node (scripts/engines/validate.mjs) and fails when it cannot. It packs the package into a
// fresh folder under the OS temp folder, and fails when a folder above it holds a node_modules, from which a package the
// consumer never installed could load. It writes a consumer there that depends on the tarball and on each
// `nodeFloor.consumerDependencies` entry at the version package-lock.json holds. It also writes `exports.mjs`, which
// loads every export but those `nodeFloor.skipExports` names. It appends `version=` and `consumer=` lines to the
// output file, GitHub's step output in the job. It checks
// that scripts/smoke-floor.mjs exists and prints the exact call. The job then sets up that version, installs the
// consumer, runs `node exports.mjs` in it and runs the smoke script from the checkout. Those steps are plain npm and
// node, because the standard itself needs a newer Node.js than most floors.

import { sync as spawnSync } from "cross-spawn"
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { getMinimumNodeVersion } from "../engines/validate.mjs"
import { writeFileAtomic } from "../write-file-atomic.mjs"

/** The package's own smoke script, which the job runs from the checkout on the floor. */
export const SMOKE_SCRIPT = "scripts/smoke-floor.mjs"
/** The keys `nodeFloor` may hold in package.json "internal-package-contract". */
export const NODE_FLOOR_KEYS = ["consumerDependencies", "skipExports"]

/**
 * Reads and checks the `nodeFloor` block of package.json "internal-package-contract".
 * @param {unknown} block - the block's value, or undefined when there is none.
 * @param {Record<string, unknown>} exportsMap - the package's `exports`, as {@link listExportEntries} reads it.
 * @returns {{ consumerDependencies: string[], skipExports: { export: string, reason: string }[] }} the settings.
 * @throws {Error} when the block, a key or an entry is not what the job can use; the message says what to write.
 */
export function getNodeFloorOptions(block, exportsMap) {
  if (block === undefined) return { consumerDependencies: [], skipExports: [] }
  const where = 'package.json "internal-package-contract".nodeFloor'
  if (block === null || typeof block !== "object" || Array.isArray(block))
    throw new Error(
      `${where} must be an object. Make it one, such as { "consumerDependencies": ["react"] }.`,
    )
  const unknown = Object.keys(block).filter((key) => !NODE_FLOOR_KEYS.includes(key))
  if (unknown.length > 0)
    throw new Error(
      `${where} has a key the job does not read: ${unknown.map((key) => JSON.stringify(key)).join(", ")}. Use ${NODE_FLOOR_KEYS.join(" or ")}, or remove it.`,
    )
  const { consumerDependencies = [], skipExports = [] } = /** @type {Record<string, unknown>} */ (
    block
  )
  if (
    !Array.isArray(consumerDependencies) ||
    consumerDependencies.some((name) => typeof name !== "string" || name === "")
  )
    throw new Error(
      `${where}.consumerDependencies must be a list of package names; each is installed at its package-lock.json version. Write it as ["react"].`,
    )
  if (!Array.isArray(skipExports))
    throw new Error(
      `${where}.skipExports must be a list. Write each entry as { "export": "./name", "reason": "why" }.`,
    )
  for (const entry of skipExports) {
    const name = entry?.export
    if (typeof name !== "string" || typeof entry.reason !== "string" || entry.reason.trim() === "")
      throw new Error(
        `${where}.skipExports needs an export and a reason in each entry; got ${JSON.stringify(entry)}. Write it as { "export": "./eslint-plugin", "reason": "eslint's own floor is higher" }.`,
      )
    if (!Object.hasOwn(exportsMap, name))
      throw new Error(
        `${where}.skipExports names ${JSON.stringify(name)}, which is not in the package's exports. Name one of: ${Object.keys(exportsMap).join(", ")}.`,
      )
  }
  return { consumerDependencies, skipExports }
}

/**
 * The package's export entries, keyed by subpath. A string `exports`, or none, is the single entry ".".
 * @param {Record<string, unknown>} manifest - the parsed package.json.
 * @returns {Record<string, unknown>} each subpath and its target or conditions.
 */
export function listExportEntries(manifest) {
  const exportsField = manifest.exports
  if (exportsField === undefined) return { ".": manifest.main ?? "./index.js" }
  // The keys of a string or an array are positions, so either is the single entry too.
  const keys = Object.keys(/** @type {object} */ (exportsField))
  return keys.length > 0 && keys.every((key) => key.startsWith("."))
    ? /** @type {Record<string, unknown>} */ (exportsField)
    : { ".": exportsField }
}

const IMPORT_CONDITIONS = ["import", "node", "default", "module-sync"]
/** The conditions inside a `require` entry, in the order Node.js reads them. */
const REQUIRE_CONDITIONS = ["require", "node", "default"]

/**
 * The file a target points at for one side: a string, the first array item, or the first matching condition, nested
 * conditions followed.
 * @param {unknown} target - an export target or conditions object.
 * @param {readonly string[]} conditions - the conditions that side takes, in order.
 * @returns {string | undefined} the path, or undefined when the side has none.
 */
function getTargetFile(target, conditions) {
  if (typeof target === "string") return target
  if (Array.isArray(target)) return getTargetFile(target[0], conditions)
  // Object() gives null, which excludes a subpath, no conditions.
  return Object.entries(Object(target))
    .filter(([name]) => conditions.includes(name))
    .map(([, nested]) => getTargetFile(nested, conditions))[0]
}

/**
 * Why plain Node.js cannot load a subpath, or undefined when it can. A pattern has no one file; package.json and
 * other JSON load by require only; TypeScript source, which Node.js does not strip under node_modules, and any other
 * file that is not JavaScript do not load at all.
 * @param {string} subpath - the export key.
 * @param {unknown} target - its target or conditions.
 * @returns {string | undefined} the reason, printed by the job.
 */
export function getNotLoadedReason(subpath, target) {
  if (subpath.includes("*")) return "a pattern, which names no one file"
  const file = getTargetFile(target, [...IMPORT_CONDITIONS, "require"])
  if (file === undefined) return "a types-only entry"
  if (/\.d\.[cm]?ts$/u.test(file)) return "a types-only entry"
  if (/\.[cm]?ts$/u.test(file))
    return "TypeScript source, which Node.js does not load from node_modules"
  if (!/(\.[cm]?js|\.json|\/[^./]+)$/u.test(file))
    return `${path.extname(file)} is not a file Node.js loads`
  return undefined
}

/**
 * How Node.js loads a subpath: by import, by require, or both for an entry with both conditions. JSON loads by
 * require, which needs no import attribute. None when {@link getNotLoadedReason} gives a reason.
 * @param {string} subpath - the export key.
 * @param {unknown} target - its target or conditions.
 * @returns {("import" | "require")[]} the ways the job loads it.
 */
export function listLoadKinds(subpath, target) {
  if (getNotLoadedReason(subpath, target) !== undefined) return []
  const kinds = /** @type {("import" | "require")[]} */ ([])
  const imported = getTargetFile(target, IMPORT_CONDITIONS)
  if (imported !== undefined && !imported.endsWith(".json")) kinds.push("import")
  // A plain string or array is one file for both sides; requiring an ES module fails before Node.js 22.12, so a string
  // loads by import (JSON aside).
  const required = Object.hasOwn(Object(target), "require")
    ? getTargetFile(/** @type {Record<string, unknown>} */ (target).require, REQUIRE_CONDITIONS)
    : undefined
  if (required !== undefined) kinds.push("require")
  else if (imported?.endsWith(".json")) kinds.push("require")
  return kinds
}

/**
 * The text of the consumer's `exports.mjs`, which loads each export on the floor and stops at the first that fails.
 * An entry with both an import and a require condition must export the same names both ways (leaving out `default`,
 * `module.exports` and `__esModule`), since a CommonJS-only or ESM-only export breaks the users of the other side.
 * The module uses only syntax and APIs from Node.js 14.8, so it reports the package's problem, not its own.
 * @param {{ name: string, entries: Record<string, unknown>, skipped: { export: string, reason: string }[] }} input
 * @returns {string} the module text.
 */
export function getExportsModule({ name, entries, skipped }) {
  const skip = new Map(skipped.map((entry) => [entry.export, entry.reason]))
  const lines = [
    "// Written by `internal-package-contract node-floor`. Loads every export of the package on this Node.js.",
    'import { createRequire } from "node:module"',
    "const require = createRequire(import.meta.url)",
    "function listNames(value, left) {",
    '  return Object.keys(value).filter((key) => !left.includes(key)).sort().join(", ")',
    "}",
  ]
  for (const [subpath, target] of Object.entries(entries)) {
    const specifier = JSON.stringify(`${name}${subpath.slice(1)}`)
    const kinds = listLoadKinds(subpath, target)
    const say = (/** @type {string} */ text) => `console.log(${JSON.stringify(text)})`
    if (skip.has(subpath)) {
      lines.push(say(`skipped ${subpath}: ${skip.get(subpath)}`))
      continue
    }
    if (kinds.length === 0)
      lines.push(say(`not loaded ${subpath}: ${getNotLoadedReason(subpath, target)}`))
    if (kinds.length === 2) {
      const message = `the import and require sides of ${subpath} export different names`
      lines.push(
        "{",
        `  const byImport = listNames(await import(${specifier}), ["default", "module.exports"])`,
        `  ${say(`loaded ${subpath} by import`)}`,
        `  const byRequire = listNames(require(${specifier}), ["default", "__esModule"])`,
        `  ${say(`loaded ${subpath} by require`)}`,
        "  if (byImport !== byRequire) {",
        `    console.error(${JSON.stringify(`${message}: by import [`)} + byImport + "], by require [" + byRequire + "]")`,
        "    process.exit(1)",
        "  }",
        "}",
      )
      continue
    }
    for (const kind of kinds) {
      lines.push(
        kind === "import" ? `await import(${specifier})` : `require(${specifier})`,
        say(`loaded ${subpath} by ${kind}`),
      )
    }
  }
  return `${lines.join("\n")}\n`
}

/**
 * The version package-lock.json holds for a package the root depends on.
 * @param {unknown} lock - the parsed package-lock.json.
 * @param {string} name - the package.
 * @returns {string | undefined} its version, or undefined when the lock has no such root entry.
 */
export function getLockedVersion(lock, name) {
  const entry = /** @type {{ packages?: Record<string, { version?: unknown }> }} */ (lock)
    ?.packages?.[`node_modules/${name}`]
  return typeof entry?.version === "string" ? entry.version : undefined
}

/**
 * The folders above `folder` that hold a `node_modules` entry (a folder, a file or a link, even a broken one). Node.js
 * resolves a package from any of them, so a package the consumer never installed could load there.
 * @param {string} folder - a real path.
 * @returns {string[]} each such `node_modules` path, nearest first.
 */
export function listParentModules(folder) {
  const names = path.relative(path.parse(folder).root, folder).split(path.sep)
  return names
    .map((_, depth) => path.join(folder, "../".repeat(depth + 1), "node_modules"))
    .filter((candidate) => lstatSync(candidate, { throwIfNoEntry: false }) !== undefined)
}

/**
 * Prepares the consumer the node-floor job installs and runs on the floor, in a fresh folder under the OS temp folder.
 * @param {{ argv: string[], cwd: string, io: { writeOut: (text: string) => void, writeError: (text: string) => void },
 *   hooks?: { npm?: string, tmpdir?: string } }} options - the arguments after `node-floor`, the package checkout,
 *   where to write, and for tests the npm executable (default `npm`, or `npm.cmd` on Windows) and the folder to make
 *   the consumer in (default the OS temp folder).
 * @returns {number} 0 when the consumer is ready, 1 when something is missing (the message says what), 2 for a usage
 *   error.
 */
export function run({ argv, cwd, io, hooks = {} }) {
  const output = argv[0] === "--output" && argv.length === 2 ? argv[1] : undefined
  if (output === undefined || output === "" || output.startsWith("--")) {
    io.writeError(
      'Usage: internal-package-contract node-floor --output <file>\nIn GitHub Actions: node-floor --output "$GITHUB_OUTPUT"\n',
    )
    return 2
  }
  const fail = (/** @type {string} */ text) => {
    io.writeError(`node-floor: ${text}\n`)
    return 1
  }
  const manifestPath = path.join(cwd, "package.json")
  if (!existsSync(manifestPath))
    return fail(`there is no package.json in ${cwd}. Run it from the package checkout.`)
  const manifest = JSON.parse(String(readFileSync(manifestPath)))
  const minimum = getMinimumNodeVersion(manifest.engines?.node)
  if (minimum === undefined)
    return fail(
      `package.json "engines.node" is ${JSON.stringify(manifest.engines?.node)}, which is not a range with a lower bound semver can read, so there is no floor to set up. Use a form such as ">=22.12.0".`,
    )
  const entries = listExportEntries(manifest)
  let settings
  try {
    settings = getNodeFloorOptions(manifest["internal-package-contract"]?.nodeFloor, entries)
  } catch (error) {
    return fail(/** @type {Error} */ (error).message)
  }
  if (!existsSync(path.join(cwd, SMOKE_SCRIPT)))
    return fail(
      `${SMOKE_SCRIPT} is missing. Write it: the job runs \`node ${SMOKE_SCRIPT} <consumer>\` from the checkout on Node.js ${minimum}, after installing the packed package into <consumer>, and it must load the package only through <consumer>/node_modules.`,
    )
  /** @type {Record<string, string>} */
  const versions = Object.create(null)
  if (settings.consumerDependencies.length > 0) {
    const lockPath = path.join(cwd, "package-lock.json")
    if (!existsSync(lockPath))
      return fail(
        "nodeFloor.consumerDependencies needs package-lock.json, which holds the version to install.",
      )
    const lock = JSON.parse(String(readFileSync(lockPath)))
    for (const name of settings.consumerDependencies) {
      const version = getLockedVersion(lock, name)
      if (version === undefined)
        return fail(
          `nodeFloor.consumerDependencies names ${JSON.stringify(name)}, which package-lock.json does not hold at node_modules/${name}. Add it to devDependencies, or remove it from the list.`,
        )
      versions[name] = version
    }
  }
  const folder = realpathSync(mkdtempSync(path.join(hooks.tmpdir ?? tmpdir(), "node-floor-")))
  const stray = listParentModules(folder)
  if (stray.length > 0) {
    rmSync(folder, { recursive: true })
    return fail(
      `a folder above the consumer holds ${stray.join(", ")}, so a package the consumer never installed could load from it and the smoke could pass falsely. Remove it, or point the OS temp folder elsewhere.`,
    )
  }
  const npm = hooks.npm ?? "npm"
  // `--workspaces=false` packs this package alone, even where an .npmrc turns workspaces on.
  const packed = spawnSync(npm, ["pack", "--workspaces=false", "--pack-destination", folder], {
    cwd,
  })
  if (packed.status !== 0)
    return fail(
      `npm pack failed:\n${packed.error?.message ?? `${String(packed.stderr)}${String(packed.stdout)}`}`,
    )
  // The folder is new, so the tarball is the one in it. npm's output also holds what the package's own scripts print.
  const tarball = readdirSync(folder).find((name) => name.endsWith(".tgz"))
  if (tarball === undefined)
    return fail(`npm pack printed no tarball name:\n${String(packed.stdout)}`)
  const consumer = {
    name: "node-floor-consumer",
    private: true,
    dependencies: { [manifest.name]: `file:./${tarball}`, ...versions },
  }
  writeFileAtomic(path.join(folder, "package.json"), `${JSON.stringify(consumer, null, 2)}\n`)
  writeFileAtomic(
    path.join(folder, "exports.mjs"),
    getExportsModule({ name: manifest.name, entries, skipped: settings.skipExports }),
  )
  appendFileSync(output, `version=${minimum}\nconsumer=${folder}\n`)
  const lines = [
    `Node.js floor: ${minimum} (engines.node ${JSON.stringify(manifest.engines.node)})`,
    `Consumer: ${folder}, with ${tarball}${
      Object.keys(versions).length === 0
        ? ""
        : ` and ${Object.entries(versions)
            .map(([name, version]) => `${name}@${version}`)
            .join(", ")}`
    }`,
    ...(settings.skipExports.length === 0
      ? ["Skipped exports: none"]
      : settings.skipExports.map((entry) => `Skipped export ${entry.export}: ${entry.reason}`)),
    `Smoke call, from the checkout on Node.js ${minimum}: node ${SMOKE_SCRIPT} ${JSON.stringify(folder)}`,
  ]
  io.writeOut(`${lines.join("\n")}\n`)
  return 0
}
