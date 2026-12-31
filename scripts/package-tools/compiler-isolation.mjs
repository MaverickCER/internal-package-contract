// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The bundled TypeScript compiler (`bundleDependencies`) belongs to the build-time scanner and to nothing else.
//
// A consumer who only imports the runtime must never load, or pay for the bytes of, a compiler. This walks the
// static import graph of every built entry point in `dist/`. It fails in three cases.
//
//   - A client entry can reach the compiler loader, the bundled package, or `node:module` (the
//     loader's `createRequire`). Every exported entry point except `./build` and the CLI is a
//     client. `node:module` counts wherever its name appears. A compiler package counts where code could load it:
//     as an import or require specifier, as a literal argument of a call (a loader such as
//     `tryLoad(load, "@typescript/typescript6")`), or anywhere at all when the same closure also loads a module by a
//     computed name. Its name as an object's value, such as `name:` in a list of bundled dependencies, does not count.
//     A quoted name between commas, as in an array, reads like a call argument and does count.
//   - A client entry imports `typescript` itself. The ESLint plugin is exempt: it runs inside the consumer's
//     own ESLint/typescript-eslint process and takes the consumer's `typescript` by design.
//   - The build entry does NOT reach the bundled compiler (which would make this check vacuous).
//
// Run after the build. It works on the built output, so it also covers whatever chunk-splitting the bundler
// decides to share between entries. A built file that is missing fails with "build the package first".

import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

/** What a client entry must never be able to reach. */
export const COMPILER_MARKERS = Object.freeze([
  "@typescript/typescript6",
  "@typescript/old",
  "node:module",
])
/** The markers that count only where code could load them; their names may appear in data. */
const LOADABLE_MARKERS = new Set(["@typescript/typescript6", "@typescript/old"])

/** @param {string} text @returns {string} the text, escaped for use inside a regular expression. */
const getEscaped = (text) => text.replace(/[\\^$.*+?()[\]{}|/]/gu, "\\$&")

/**
 * @param {string} source - a built file's text.
 * @param {string} name - a module name.
 * @returns {boolean} whether the file loads `name` by a literal: an import or require specifier, a dynamic import, or
 *   a quoted argument of any call. A quoted name between commas in an array matches too: text alone cannot tell it
 *   from an argument, and the check errs on the strict side.
 */
export function getLoadsLiterally(source, name) {
  const quoted = `["'\`]${getEscaped(name)}["'\`]`
  return new RegExp(
    `\\bfrom\\s*${quoted}|\\bimport\\s*\\(?\\s*${quoted}|\\brequire(?:\\.resolve)?\\(\\s*${quoted}|[(,]\\s*${quoted}\\s*[,)]`,
  ).test(source)
}

/** @param {string} source - a built file's text. @returns {boolean} whether it imports or requires a computed name. */
export function getLoadsComputedName(source) {
  return /\b(?:import|require)\(\s*[^\s"'`)]/u.test(source)
}

/**
 * @param {Map<string, string>} files - a closure's files and their text.
 * @param {string} marker
 * @returns {{ file: string, computed?: string } | undefined} the file through which the closure reaches the marker,
 *   and, when it does so by a computed name, the file that loads one.
 */
function reach(files, marker) {
  const entries = [...files.entries()]
  if (!LOADABLE_MARKERS.has(marker)) {
    const hit = entries.find(([, source]) => source.includes(marker))
    return hit && { file: hit[0] }
  }
  const literal = entries.find(([, source]) => getLoadsLiterally(source, marker))
  if (literal !== undefined) return { file: literal[0] }
  const named = entries.find(([, source]) => source.includes(marker))
  const computed = entries.find(([, source]) => getLoadsComputedName(source))
  return named && computed && { file: named[0], computed: computed[0] }
}

/** Entries that legitimately import the consumer's own `typescript`. */
const MAY_IMPORT_TYPESCRIPT = new Set(["./eslint-plugin"])

/** @param {string} root @param {string} file @returns {string} the file relative to the package, written with `/` on every platform. */
const getShown = (root, file) => path.relative(root, file).split(path.sep).join("/")

/**
 * @param {unknown} entry - one `exports` entry, however it is shaped.
 * @returns {string[]} the built JS files it resolves to (`import` and `require`, never `.d.ts`).
 */
export function getEntryFiles(entry) {
  if (typeof entry === "string") return /\.[cm]?js$/.test(entry) ? [entry] : []
  return Object.entries(entry ?? {}).flatMap(([condition, target]) =>
    condition === "types" || condition.startsWith("types@") ? [] : getEntryFiles(target),
  )
}

/**
 * @param {string} source - a built file's text.
 * @returns {string[]} every module it imports, by any of the three import forms.
 */
export function getSpecifiers(source) {
  return [
    ...[...source.matchAll(/\bfrom\s*["']([^"']+)["']/g)].map((m) => m[1]),
    ...[...source.matchAll(/\bimport\s*["']([^"']+)["']/g)].map((m) => m[1]),
    ...[...source.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]),
  ]
}

/**
 * @param {string} start - a built file.
 * @returns {{ files: Map<string, string>, external: Set<string> }} every file reachable from it through relative
 *   imports, and every bare or node specifier seen on the way.
 */
export function getClosure(start) {
  const files = new Map()
  const external = new Set()
  // A set, so a file reached again through a cycle is not visited twice.
  const queue = new Set([start])
  for (const file of queue) {
    const source = readFileSync(file).toString()
    files.set(file, source)
    for (const spec of getSpecifiers(source)) {
      if (!spec.startsWith(".")) external.add(spec)
      else if (existsSync(path.resolve(path.dirname(file), spec))) {
        queue.add(path.resolve(path.dirname(file), spec))
      }
    }
  }
  return { files, external }
}

/**
 * @param {string} root - the package's root.
 * @param {{ bin?: string | Record<string, string>, exports: Record<string, unknown> }} pkg
 * @returns {{ problems: string[], clients: number }} what is wrong, and how many client entry files were checked.
 */
export function inspectIsolation(root, pkg) {
  const problems = []
  const resolveEntries = (name) =>
    getEntryFiles(pkg.exports[name]).map((rel) => ({ name, file: path.join(root, rel) }))
  const binFiles = typeof pkg.bin === "string" ? [pkg.bin] : Object.values(pkg.bin ?? {})
  const buildEntries = [
    ...resolveEntries("./build"),
    ...binFiles.map((rel) => ({ name: "bin", file: path.join(root, rel) })),
  ]
  const clientEntries = Object.keys(pkg.exports)
    .filter(
      (name) =>
        name !== "./build" && !name.includes("package.json") && !name.startsWith("./schema"),
    )
    .flatMap(resolveEntries)

  for (const { name, file } of [...buildEntries, ...clientEntries]) {
    if (!existsSync(file)) {
      problems.push(`${name}: ${getShown(root, file)} is missing; build the package first`)
    }
  }
  if (problems.length > 0) return { problems, clients: clientEntries.length }

  const buildReachesCompiler = buildEntries
    .filter((entry) => entry.name === "./build")
    .some(({ file }) => reach(getClosure(file).files, "@typescript/typescript6") !== undefined)
  if (!buildReachesCompiler) {
    problems.push(
      "the ./build entry never reaches @typescript/typescript6, so this check proves nothing. Did the loader move? Point the check at the loader that imports the compiler.",
    )
  }

  for (const { name, file } of clientEntries) {
    const { files, external } = getClosure(file)
    for (const marker of COMPILER_MARKERS) {
      const hit = reach(files, marker)
      if (hit?.computed !== undefined) {
        problems.push(
          `${name} (${getShown(root, file)}) can reach "${marker}" via ${getShown(root, hit.file)}, and ${getShown(root, hit.computed)} loads a module by a computed name; the compiler may only be used by the build entry. Load modules by literal names in client code, or move the loader behind the build entry.`,
        )
      } else if (hit !== undefined) {
        problems.push(
          `${name} (${getShown(root, file)}) can reach "${marker}" via ${getShown(root, hit.file)}; the compiler may only be used by the build entry. Remove the import or move it behind the build entry.`,
        )
      }
    }
    if (!MAY_IMPORT_TYPESCRIPT.has(name) && external.has("typescript")) {
      problems.push(
        `${name} (${getShown(root, file)}) imports "typescript"; only the build entry may. Remove the import or move it behind the build entry.`,
      )
    }
  }
  return { problems, clients: clientEntries.length }
}

/**
 * @param {readonly string[]} _argv
 * @param {string} cwd - the package's root.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} io
 * @returns {number} the exit code.
 */
export function run(_argv, cwd, io) {
  const pkg = JSON.parse(readFileSync(path.join(cwd, "package.json")).toString())
  const { problems, clients } = inspectIsolation(cwd, pkg)
  if (problems.length > 0) {
    io.writeError(`compiler-isolation: FAIL\n  ${problems.join("\n  ")}\n`)
    return 1
  }
  io.writeOut(
    `compiler-isolation: OK: ${String(clients)} client entry file(s) cannot reach the bundled compiler; the build entry does\n`,
  )
  return 0
}
