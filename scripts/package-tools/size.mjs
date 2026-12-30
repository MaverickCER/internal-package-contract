// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Guards a package's promise that its consumer-facing entry points stay small. The budgets are the package's
// own, in `ci/size-budgets.mjs` (a module, so each raise can say why); it exports a default list of
// `{ label, file, maxGzipBytes }`. Each file is measured as an app's bundler ships it: bundled with every chunk it
// imports at once, every export kept, tree-shaken, minified, other packages left out. The gzip of that is compared
// with its budget. A build with code splitting moves shared code out of the entry files, so the entry file alone would
// undercount. What an entry loads later, through `import()`, is reported beside it and not held to the budget. A missing file means the package is not built, and fails too; so does a file the bundler cannot read.
// The `Size` check runs the package's `size` script (checks/standard.ts).
//
//   size                    check every entry point against its budget
//   size --json <file>      also write the measured sizes, which `badges` reads

import { existsSync, mkdirSync, realpathSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"
import { build } from "esbuild"
import { writeFileAtomic } from "../write-file-atomic.mjs"

export const BUDGETS_PATH = "ci/size-budgets.mjs"

/**
 * @param {string} cwd - the package's root.
 * @returns {Promise<{ label: string, file: string, maxGzipBytes: number }[]>} the package's budgets.
 */
export async function loadBudgets(cwd) {
  const file = path.join(cwd, BUDGETS_PATH)
  if (!existsSync(file))
    throw new Error(`${BUDGETS_PATH} is missing. Add it and list each entry point's budget there.`)
  const { default: budgets } = await import(pathToFileURL(file).href)
  if (!Array.isArray(budgets))
    throw new Error(
      `${BUDGETS_PATH} must export a list of budgets as its default. Set the default export to an array.`,
    )
  // An empty list would measure nothing and pass, so it is refused like a missing file.
  if (budgets.length === 0)
    throw new Error(
      `${BUDGETS_PATH} lists no budgets. Add each entry point the package ships as { label, file, maxGzipBytes }.`,
    )
  const bad = budgets.findIndex((budget) => !getIsBudget(budget))
  if (bad !== -1)
    throw new Error(
      `${BUDGETS_PATH} entry ${String(bad + 1)} must be { label, file, maxGzipBytes }: label and file non-empty strings, maxGzipBytes a whole number of bytes above 0. Fix that entry.`,
    )
  return budgets
}

/**
 * @param {unknown} budget - one entry of the budgets list.
 * @returns {boolean} whether it names a label, a file and a byte budget the check can compare against.
 */
function getIsBudget(budget) {
  // Object() gives an entry that is null or undefined no fields, so it names nothing.
  const { label, file, maxGzipBytes } = /** @type {Record<string, unknown>} */ (Object(budget))
  return (
    typeof label === "string" &&
    label !== "" &&
    typeof file === "string" &&
    file !== "" &&
    Number.isSafeInteger(maxGzipBytes) &&
    /** @type {number} */ (maxGzipBytes) > 0
  )
}

/** Thrown when the bundler cannot read the built files; `problems` names each file and why. */
export class BundleError extends Error {
  /** @param {string[]} problems */
  constructor(problems) {
    super(problems.join("\n"))
    this.problems = problems
  }
}

/**
 * @param {string} cwd
 * @param {string[]} files - built entry files that exist, relative to `cwd`.
 * @returns {Promise<Map<string, { gzipBytes: number, files: number, lazyGzipBytes: number, lazyFiles: number }>>} for each
 *   file, the gzip bytes of what it loads at once (the entry and every chunk its static imports reach, each file
 *   gzipped on its own, as a browser receives it) and how many built files went into that; then the same for what it
 *   loads later, through `import()`. Each entry is bundled on its own, with code splitting.
 */
async function getShipped(cwd, files) {
  /** @type {Map<string, { gzipBytes: number, files: number, lazyGzipBytes: number, lazyFiles: number }>} */
  const sizes = new Map()
  // esbuild reports output paths under the real folder; a symlinked one (macOS's /var, /tmp) would match nothing.
  const root = realpathSync(cwd)
  /** @type {string[]} */
  const problems = []
  // One pass per entry: an app that imports one entry tree-shakes the code it shares with the others, so entries
  // measured together would each be charged the union. Splitting keeps what `import()` loads in chunks of its own.
  for (const file of files) {
    let result
    try {
      result = await build({
        entryPoints: [file],
        absWorkingDir: root,
        outdir: path.join(root, ".size-out"),
        outbase: root,
        bundle: true,
        format: "esm",
        splitting: true,
        platform: "neutral",
        packages: "external",
        treeShaking: true,
        // Minified, as an app's production build ships it and as size-limit measures it.
        minify: true,
        metafile: true,
        write: false,
        logLevel: "silent",
      })
    } catch (error) {
      const errors =
        /** @type {{ errors?: { text: string, location?: { file: string } | null }[] }} */ (error)
          .errors
      problems.push(
        ...(errors ?? [{ text: String(error) }]).map(
          (each) =>
            `${each.location?.file ?? file}: ${each.text}. Fix this import, then build the package again.`,
        ),
      )
      continue
    }
    const outputs =
      /** @type {Record<string, { entryPoint?: string, inputs: Record<string, unknown>, imports: { path: string, kind: string }[] }>} */ (
        result.metafile.outputs
      )
    /** @type {Map<string, number>} */
    const gzipOf = new Map()
    for (const output of result.outputFiles) {
      gzipOf.set(
        path.relative(root, output.path).split(path.sep).join("/"),
        gzipSync(output.contents).length,
      )
    }
    const entry = Object.entries(outputs).find(
      ([, meta]) =>
        meta.entryPoint !== undefined && path.normalize(meta.entryPoint) === path.normalize(file),
    )
    if (entry === undefined) continue
    const now = reach(outputs, [entry[0]], STATIC_KINDS, new Set())
    const later = reach(outputs, getLazyStarts(outputs, now), LOADED_KINDS, now)
    sizes.set(path.normalize(file), {
      gzipBytes: getTotal(gzipOf, now),
      files: getInputCount(outputs, now),
      lazyGzipBytes: getTotal(gzipOf, later),
      lazyFiles: getInputCount(outputs, later),
    })
  }
  if (problems.length > 0) throw new BundleError(problems)
  return sizes
}

/** The import kinds a file needs before it runs. */
const STATIC_KINDS = new Set(["import-statement", "require-call"])
/** Every import kind that loads code, now or later. */
const LOADED_KINDS = new Set(["import-statement", "require-call", "dynamic-import"])

/**
 * @param {Record<string, { imports: { path: string, kind: string }[] }>} outputs
 * @param {readonly string[]} starts - output files to begin from.
 * @param {ReadonlySet<string>} kinds - the import kinds followed.
 * @param {ReadonlySet<string>} counted - output files already counted elsewhere, left out.
 * @returns {Set<string>} every output file reached, the starts included.
 */
function reach(outputs, starts, kinds, counted) {
  const seen = new Set(starts.filter((start) => !counted.has(start)))
  // A set's loop also visits what is added to it on the way, each once. What another package holds is no output, so it
  // adds nothing to follow and has no size.
  for (const file of seen)
    for (const each of Object.values(outputs[file]?.imports ?? {}))
      if (kinds.has(each.kind) && !counted.has(each.path)) seen.add(each.path)
  return seen
}

/**
 * @param {Record<string, { imports: { path: string, kind: string }[] }>} outputs
 * @param {ReadonlySet<string>} now - what an entry loads at once.
 * @returns {string[]} the files those load through `import()`.
 */
function getLazyStarts(outputs, now) {
  return [...now].flatMap((file) =>
    Object.values(outputs[file]?.imports ?? {})
      .filter((each) => each.kind === "dynamic-import")
      .map((each) => each.path),
  )
}

/** @param {ReadonlyMap<string, number>} gzipOf @param {ReadonlySet<string>} files @returns {number} their gzip bytes. */
function getTotal(gzipOf, files) {
  let sum = 0
  for (const file of files) sum += gzipOf.get(file) ?? 0
  return sum
}

/**
 * @param {Record<string, { inputs: Record<string, unknown> }>} outputs
 * @param {ReadonlySet<string>} files
 * @returns {number} how many built files went into them.
 */
function getInputCount(outputs, files) {
  const inputs = new Set()
  for (const file of files)
    for (const input of Object.keys(outputs[file]?.inputs ?? {})) inputs.add(input)
  return inputs.size
}

/**
 * @param {string} cwd
 * @param {{ label: string, file: string, maxGzipBytes: number }[]} budgets
 * @returns {Promise<{ label: string, file: string, gzipBytes: number | null, files: number, lazyGzipBytes: number, lazyFiles: number, maxGzipBytes: number }[]>}
 *   each budget with what its entry ships at once and later; `gzipBytes` is null for a file that is not built.
 */
export async function measure(cwd, budgets) {
  const built = [...new Set(budgets.map(({ file }) => file))].filter((file) =>
    existsSync(path.join(cwd, file)),
  )
  const sizes = await getShipped(cwd, built)
  return budgets.map(({ label, file, maxGzipBytes }) => {
    const size = sizes.get(path.normalize(file))
    return {
      label,
      file,
      gzipBytes: size?.gzipBytes ?? null,
      files: size?.files ?? 0,
      lazyGzipBytes: size?.lazyGzipBytes ?? 0,
      lazyFiles: size?.lazyFiles ?? 0,
      maxGzipBytes,
    }
  })
}

/**
 * @param {readonly string[]} argv
 * @param {string} cwd - the package's root.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} io
 * @returns {Promise<number>} the exit code.
 */
export async function run(argv, cwd, io) {
  let budgets
  try {
    budgets = await loadBudgets(cwd)
  } catch (error) {
    io.writeError(`[size] ${error.message}\n`)
    return 1
  }
  let entries
  try {
    entries = await measure(cwd, budgets)
  } catch (error) {
    if (!(error instanceof BundleError)) throw error
    io.writeError(
      `[size] The built files cannot be bundled as an app would bundle them, so their size is unknown:\n${error.problems.map((problem) => `- ${problem}`).join("\n")}\nBuild the package again. If the build is current, fix the import named above. Then run this check.\n`,
    )
    return 1
  }
  const getWidest = (key) => Math.max(...entries.map((entry) => entry[key].length))
  let failed = false
  for (const { label, file, gzipBytes, files, lazyGzipBytes, lazyFiles, maxGzipBytes } of entries) {
    if (gzipBytes === null) {
      io.writeError(`[size] ${file} does not exist; build the package first.\n`)
      failed = true
      continue
    }
    const status = gzipBytes <= maxGzipBytes ? "OK" : "OVER BUDGET"
    io.writeOut(
      `[size] ${label.padEnd(getWidest("label"))} ${file.padEnd(getWidest("file"))} gzip=${String(gzipBytes)}B with ${String(files)} file${files === 1 ? "" : "s"} (budget ${String(maxGzipBytes)}B) ${status}${lazyFiles > 0 ? `; ${String(lazyGzipBytes)}B more in ${String(lazyFiles)} file${lazyFiles === 1 ? "" : "s"} loaded later through import()` : ""}\n`,
    )
    if (gzipBytes > maxGzipBytes) failed = true
  }
  if (failed)
    io.writeError(
      "\n[size] One or more entry points exceeded their gzip budget. Make the entry smaller, or raise its maxGzipBytes in ci/size-budgets.mjs and give the reason in a comment beside it.\n",
    )
  else io.writeOut("\n[size] All budgets met.\n")

  const flag = argv.indexOf("--json")
  if (flag !== -1) {
    const target = argv[flag + 1]
    if (target === undefined) {
      io.writeError("[size] --json requires a file path.\n")
      return 1
    }
    const outPath = path.resolve(cwd, target)
    mkdirSync(path.dirname(outPath), { recursive: true })
    writeFileAtomic(
      outPath,
      JSON.stringify({ generatedAt: new Date().toISOString(), entries }, null, 2),
    )
  }
  return failed ? 1 : 0
}
