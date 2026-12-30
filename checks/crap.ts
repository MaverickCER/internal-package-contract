// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `Crap`: no function is both complex and poorly covered.
 *
 * Reads: `src/`, which IPC's own self-contract retargets at the trees its `scope.mjs` names, and
 * `coverage/coverage-final.json`, which `Tests` wrote, through `@danibram/crap4ts`. crap4ts reads
 * `.ts`, `.tsx`, `.js` and `.jsx` files and skips `.mjs`, `.cjs`, `.mts` and `.cts`, so functions in
 * those files get no CRAP score; Coverage and Mutation judge them. The result names how many such files
 * the scanned paths hold, when there are any. Its JSON goes
 * to `reports/crap.json` rather than stdout: crap4ts exits before a large report drains through a
 * pipe. `src/_ipc/**` is ignored: those managed copies are covered and mutation-tested in this
 * repository. Declares `dependsOn: ["Coverage"]`.
 *
 * Fails on a function above {@link CRAP_THRESHOLD} (30) or above {@link MAX_COMPLEXITY} (20). Fails
 * on an unreadable score, and when no report was written although `Tests` passed. Warns, not
 * evaluated, when `Tests` failed. Under `--scope affected` only functions in the affected sources
 * are judged. With no affected test file it passes without measuring.
 *
 * Exceptions: none. Split the function, or cover its branches.
 *
 * Runs in the consumer `contract` job and in IPC's own self-contract. The pre-commit hook runs it
 * narrowed; the pre-push hook skips it by name.
 */
import { existsSync, globSync, statSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { readNarrowedScope } from "./scope.js"
import { describeAbnormalTermination, combineOutput } from "./shared.js"

const CRAP_REPORT_PATH = path.join("reports", "crap.json")

/**
 * @param file - a path crap4ts reported, relative to the working directory or absolute.
 * @returns the same file relative to the repository, with forward slashes.
 */
function getRepoRelative(file: string): string {
  return path.relative(process.cwd(), path.resolve(process.cwd(), file)).split(path.sep).join("/")
}

/** Source extensions crap4ts does not read: it reads `.ts`, `.tsx`, `.js` and `.jsx` only. */
export const SKIPPED_EXTENSIONS = [".mjs", ".cjs", ".mts", ".cts"] as const

/**
 * @param args - crap4ts's arguments: the scan paths, then flags, each `--ignore` followed by a glob.
 * @param cwd - the folder the scan paths are relative to.
 * @returns how many files under the scan paths crap4ts skips for their extension. Declaration files,
 *   `node_modules` and the `--ignore` globs are left out, as they hold nothing crap4ts would score.
 */
export function countSkippedSources(args: readonly string[], cwd: string): number {
  const firstFlag = args.findIndex((arg) => arg.startsWith("-"))
  const roots = firstFlag === -1 ? args : args.slice(0, firstFlag)
  const ignores = args.filter((_, at) => args[at - 1] === "--ignore")
  const getSkipped = (file: string) =>
    SKIPPED_EXTENSIONS.some((extension) => file.endsWith(extension)) &&
    !/\.d\.[mc]ts$/u.test(file) &&
    !file.split("/").includes("node_modules") &&
    !ignores.some((glob) => path.matchesGlob(file, glob))
  const found = new Set<string>()
  for (const root of roots) {
    const absolute = path.resolve(cwd, root)
    if (!existsSync(absolute)) continue
    const files = statSync(absolute).isDirectory()
      ? globSync("**/*", { cwd: absolute }).map((file) => path.join(root, file))
      : [root]
    for (const file of files) {
      const relative = path.relative(cwd, path.resolve(cwd, file)).split(path.sep).join("/")
      if (getSkipped(relative)) found.add(relative)
    }
  }
  return found.size
}

/**
 * @param count - what `countSkippedSources` returned.
 * @returns the line naming the files crap4ts skips, or none when there are none.
 */
function getSkippedNote(count: number): string[] {
  return count === 0
    ? []
    : [
        `Not scored: ${String(count)} .mjs, .cjs, .mts or .cts file(s) under the scanned paths, because crap4ts reads only .ts, .tsx, .js and .jsx. Coverage and Mutation judge them.`,
      ]
}

/** CRAP ceiling. Above this a function is too risky for its coverage. */
export const CRAP_THRESHOLD = 30
/** Raw cyclomatic-complexity ceiling: CRAP collapses toward plain complexity as coverage approaches 100%, so this keeps pressure on a fully-covered but deeply-branchy function. */
export const MAX_COMPLEXITY = 20

interface CrapFunction {
  readonly file: string
  readonly name: string
  readonly startLine: number
  readonly complexity: number
  readonly crap: number
}
interface CrapReport {
  readonly functions?: readonly CrapFunction[]
}

export const CRAP_CHECK: CheckDefinitionConfig = {
  run: [
    "crap4ts",
    "src",
    // Managed copies of this package's runtime modules are covered and mutation-tested here, not in the
    // consumer, so scoring them against the consumer's (excluded) coverage would only report them as untested.
    // The leading `**/` matters: crap4ts does not match `src/_ipc/**` against paths that begin with `src`.
    "--ignore",
    "**/_ipc/**",
    "--coverage",
    "coverage/coverage-final.json",
    "--threshold",
    String(CRAP_THRESHOLD),
    "--reporter",
    "json",
    "--output",
    CRAP_REPORT_PATH,
  ],
  policy: async (ctx): Promise<PolicyResult> => {
    const { result, evidence } = ctx
    // A narrowed run executed only the tests a change affects. Only the files those tests exercise
    // have coverage worth weighing complexity against; the rest would read as untested.
    const narrowed = readNarrowedScope(ctx)
    if (narrowed?.tests.length === 0) {
      return {
        outcome: "pass",
        rationale: "CRAP: no test file is affected, so no function was measured.",
      }
    }
    const terminated = describeAbnormalTermination(result, "crap4ts")
    if (terminated) return { outcome: "fail", rationale: terminated }

    let value: unknown
    try {
      // Stryker disable next-line StringLiteral: see coverage.ts's identical, already-verified
      // justification for this exact pattern.
      const raw = await readFile(path.join(process.cwd(), CRAP_REPORT_PATH), "utf8")
      value = JSON.parse(raw)
    } catch {
      const testsExit = evidence.checks["Tests"]?.exitCode
      if (testsExit !== undefined && testsExit !== 0) {
        return {
          outcome: "warn",
          rationale:
            "CRAP: not evaluated, because the `Tests` run did not pass, so there is no coverage to weight complexity against (see `Tests`). Fix `Tests` first, then run the check again.",
        }
      }
      const printed = combineOutput(result)
      return {
        outcome: "fail",
        rationale: `CRAP: crap4ts wrote no readable ${CRAP_REPORT_PATH} (no coverage/coverage-final.json?). Run \`Tests\` with coverage on, then run the check again.${printed ? `\n${printed}` : ""}`,
      }
    }

    const reported = (value as CrapReport | null)?.functions
    if (!Array.isArray(reported)) {
      return {
        outcome: "fail",
        rationale:
          "CRAP: crap4ts wrote a report with no functions list. Delete reports/crap.json and run the check again; if it repeats, the installed crap4ts does not match this standard, so run npm install.",
      }
    }
    const functions =
      narrowed === undefined
        ? reported
        : reported.filter((fn) => new Set(narrowed.sources).has(getRepoRelative(fn.file)))

    const unreadable = functions.filter(
      (fn) => !Number.isFinite(fn.crap) || !Number.isFinite(fn.complexity),
    )
    if (unreadable.length > 0) {
      return {
        outcome: "fail",
        rationale: [
          `CRAP: ${String(unreadable.length)} function(s) with an unreadable CRAP/complexity score. Run \`Tests\` with coverage on, then run the check again:`,
          ...unreadable.map((fn) => `- ${fn.file}:${String(fn.startLine)} ${fn.name}`),
        ].join("\n"),
      }
    }

    const crapOffenders = functions
      .filter((fn) => fn.crap > CRAP_THRESHOLD)
      .sort((a, b) => b.crap - a.crap)
    const complexityOffenders = functions
      .filter((fn) => fn.complexity > MAX_COMPLEXITY)
      .sort((a, b) => b.complexity - a.complexity)

    const note = getSkippedNote(countSkippedSources(result.args, process.cwd()))
    if (crapOffenders.length === 0 && complexityOffenders.length === 0) {
      return {
        outcome: "pass",
        rationale: [
          `CRAP: no function above CRAP ${String(CRAP_THRESHOLD)} or complexity ${String(MAX_COMPLEXITY)} (${String(functions.length)} analyzed${narrowed === undefined ? "" : " in the affected files"}).`,
          ...note,
        ].join("\n"),
      }
    }

    const sections: string[] = []
    if (crapOffenders.length > 0) {
      sections.push(
        `CRAP threshold (${String(CRAP_THRESHOLD)}) exceeded by ${String(crapOffenders.length)} function(s):`,
        ...crapOffenders.map(
          (fn) => `- ${fn.file}:${String(fn.startLine)} ${fn.name}: CRAP ${String(fn.crap)}`,
        ),
      )
    }
    if (complexityOffenders.length > 0) {
      sections.push(
        `Complexity ceiling (${String(MAX_COMPLEXITY)}) exceeded by ${String(complexityOffenders.length)} function(s):`,
        ...complexityOffenders.map(
          (fn) =>
            `- ${fn.file}:${String(fn.startLine)} ${fn.name}: complexity ${String(fn.complexity)}`,
        ),
      )
    }

    return {
      outcome: "fail",
      rationale: [...sections, ...note, "Split or add tests for each function listed above."].join(
        "\n",
      ),
    }
  },
}
