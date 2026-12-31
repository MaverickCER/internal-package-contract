// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * `BuiltChunks`: an app that loads several of the package's entries carries each function and class once.
 *
 * Reads: package.json `exports` (or `main`), the built files they reach by relative imports, and
 * `.repo-contract/built-chunks.json` when it exists, through `scripts/check-built-chunks.mjs`. It judges each set
 * of conditions the exports offer, resolved as Node resolves them, so a `workerd` build and a `node` build are
 * never compared with each other.
 *
 * Fails on a top-level function or class of more than 200 characters that two files one app loads both define,
 * a bundler's renamed copy included. A copy costs bundle size, and a class built twice is two classes, so
 * `instanceof` fails between them. Fails on a configuration it cannot use, and on a package.json that is not
 * JSON. Fails when an export points at a built file that does not exist: build first. Never warns. Passes
 * when no export points at built code (`.js`, `.mjs`, `.cjs`): nothing built ships.
 *
 * Skips a repeated helper the bundler writes into every chunk by design, and counts the copies it skipped in the
 * result: rollup's `_interopNamespace`, `_interopNamespaceDefault`, `_interopNamespaceDefaultOnly`,
 * `_interopDefault` and `_interopDefaultCompat`, and esbuild's `__toESM`, `__toCommonJS`, `__copyProps`,
 * `__export`, `__reExport`, `__commonJS` and `__esm`. No setting removes those copies. A package function given one of those names is skipped
 * too: the names are the bundlers' own, so the check accepts that trade.
 *
 * Configuration: `.repo-contract/built-chunks.json`. `{ "apart": [["./docs", "./cli"]] }` names groups of exports
 * built in their own pass, such as a command-line tool. Each group is judged on its own, and the other exports
 * together. Build every other entry an app bundles in one pass with code splitting on for every format.
 *
 * Exceptions: `upstream` records a copy inside a bundled dependency, which only its maintainers can remove:
 * `{ "upstream": [{ "name", "dependency", "reason", "link"?, "review": "YYYY-MM-DD" }] }`. A finding with a recorded
 * name is reported as recorded and does not fail. Records match by name alone, so a record also covers a copy of
 * the package's own that has the same name. A record fails when its name is no longer found, when its review
 * day has passed or is more than `REVIEW_MAX_DAYS` days ahead (the 90-day patch frame UpdateFrames uses), when its
 * name, dependency or reason is empty, or when it has a key a record does not take.
 *
 * Runs in the consumer `contract` job and in both git hooks. It runs after `Build`. IPC's own self-contract leaves
 * it out: this package has no `dist/`.
 */
import path from "node:path"
import type { CheckDefinitionConfig, PolicyResult } from "repo-contract"
import { getIsRealDay } from "./remediation.js"
import { PACKAGE_ROOT, parseToolEnvelope } from "./shared.js"

const SCRIPT_PATH = path.join(PACKAGE_ROOT, "scripts", "check-built-chunks.mjs")
interface Finding {
  readonly conditions: readonly string[]
  readonly name: string
  readonly files: readonly string[]
}
interface BuiltChunksReport {
  readonly ok: boolean
  readonly built?: boolean
  readonly errors?: readonly string[]
  readonly sets?: number
  readonly findings?: readonly Finding[]
  /** Built files the exports point at that do not exist, relative to the package. */
  readonly missing?: readonly string[]
  /** The bundler helpers skipped: how many copies, under which names. */
  readonly helpers?: { readonly copies: number; readonly names: readonly string[] }
  /** The `upstream` records of `.repo-contract/built-chunks.json`, their shape already checked. */
  readonly upstream?: readonly UpstreamRecord[]
}

/** A copy inside a bundled dependency that only its maintainers can remove. */
export interface UpstreamRecord {
  readonly name: string
  readonly dependency: string
  readonly reason: string
  readonly link?: string
  readonly review: string
}

/** How far ahead a record's review day may be: the 90-day patch frame UpdateFrames uses (scripts/update-frames.mjs). */
export const REVIEW_MAX_DAYS = 90

const CONFIG = ".repo-contract/built-chunks.json"
const DAY_MS = 86_400_000

/**
 * What is wrong with the `upstream` records against this run's findings.
 * @param records - the recorded copies.
 * @param names - the names of this run's findings.
 * @param today - YYYY-MM-DD.
 * @returns one problem per broken record, each saying what to do.
 * @internal Exported for direct unit coverage.
 */
export function findUpstreamProblems(
  records: readonly UpstreamRecord[],
  names: ReadonlySet<string>,
  today: string,
): string[] {
  const latest = new Date(Date.parse(`${today}T00:00:00Z`) + REVIEW_MAX_DAYS * DAY_MS)
    .toISOString()
    .slice(0, 10)
  const problems: string[] = []
  for (const record of records) {
    const at = `${CONFIG} upstream "${record.name}" (${record.dependency})`
    if (!names.has(record.name)) {
      problems.push(`${at}: no built copy of ${record.name} is found any more. Delete the record.`)
    }
    if (!getIsRealDay(record.review)) {
      problems.push(`${at}: review ${record.review} is not a real day. Write it as YYYY-MM-DD.`)
    } else if (record.review < today) {
      problems.push(
        `${at}: its review day, ${record.review}, has passed. Check whether ${record.dependency} has removed the copy; if not, set review to a day no later than ${latest}.`,
      )
    } else if (record.review > latest) {
      problems.push(
        `${at}: review ${record.review} is more than ${String(REVIEW_MAX_DAYS)} days ahead. Set it to a day no later than ${latest}.`,
      )
    }
  }
  return problems
}

/**
 * @param helpers - the bundler helpers the script skipped.
 * @param found - the name of every finding.
 * @param records - the `upstream` records.
 * @returns the notes a result adds: the helper copies skipped, and the copies recorded as upstream.
 */
function getBuiltNotes(
  helpers: BuiltChunksReport["helpers"],
  found: ReadonlySet<string>,
  records: readonly UpstreamRecord[],
): string[] {
  const notes: string[] = []
  if (helpers !== undefined && helpers.copies > 0) {
    notes.push(
      `Skipped ${String(helpers.copies)} copies of helpers the bundler writes into each chunk (${helpers.names.join(", ")}).`,
    )
  }
  const entries = records
    .filter((record) => found.has(record.name))
    .map((record) => `${record.name} (${record.dependency}, review by ${record.review})`)
  if (entries.length > 0) {
    notes.push(`Recorded in ${CONFIG} as inside a bundled dependency: ${entries.join(", ")}.`)
  }
  return notes
}

/**
 * @param problems - what is wrong with the `upstream` records.
 * @param notes - the notes from {@link getBuiltNotes}.
 * @returns the failure when no finding fails but a record does.
 */
function recordProblemsFail(problems: readonly string[], notes: readonly string[]): PolicyResult {
  return {
    outcome: "fail",
    rationale: [
      `BuiltChunks: ${String(problems.length)} problem(s) with the upstream records. Fix each one in .repo-contract/built-chunks.json:`,
      ...problems.map((problem) => `- ${problem}`),
      ...notes,
    ].join("\n"),
  }
}

const ADVICE =
  'Build every entry an app bundles in one pass, with code splitting on for every format (tsup: one config holding every such entry, with `splitting: true`). Name the entries built in their own pass, such as a command-line tool, in .repo-contract/built-chunks.json. A helper copied by hand into two source files needs one shared source file instead. A copy inside a bundled dependency, which only its maintainers can remove, is recorded under "upstream" in .repo-contract/built-chunks.json with the dependency, the reason and a review day.'

/**
 * @param findings - the copies no `upstream` record covers.
 * @param problems - what is wrong with the `upstream` records.
 * @param notes - the notes from {@link getBuiltNotes}.
 * @returns the failure that lists the copies, with the advice on removing them.
 */
function getFindingsFail(
  findings: readonly Finding[],
  problems: readonly string[],
  notes: readonly string[],
): PolicyResult {
  const headline =
    findings.length === 1
      ? "1 function or class is built into more than one file that one app loads, so the app carries it more than once."
      : `${String(findings.length)} functions or classes are built into more than one file that one app loads, so the app carries each more than once.`
  return {
    outcome: "fail",
    rationale: [
      `${headline} Remove each copy listed below. ${ADVICE}`,
      ...findings.map(
        (f) =>
          `- ${f.name} [${f.conditions.length > 0 ? f.conditions.join(",") : "default"}]: ${f.files.join(", ")}`,
      ),
      ...problems.map((problem) => `- ${problem}`),
      ...notes,
    ].join("\n"),
  }
}

/**
 * @param options.now - the clock; defaults to now.
 * @returns the `BuiltChunks` check.
 */
export function createBuiltChunksCheck(
  options: { readonly getNow?: () => Date } = {},
): CheckDefinitionConfig {
  return {
    run: ["node", SCRIPT_PATH],
    output: { format: "json" },
    policy: ({ result }): PolicyResult => {
      const envelope = parseToolEnvelope<BuiltChunksReport>(
        result,
        "check-built-chunks",
        "Built chunks:",
      )
      if (!envelope.ok) return envelope.result

      const report = envelope.value
      const errors = report.errors ?? []
      if (errors.length > 0) {
        return {
          outcome: "fail",
          rationale: [
            "BuiltChunks cannot judge this package. Fix each problem:",
            ...errors.map((e) => `- ${e}`),
          ].join("\n"),
        }
      }
      const missing = report.missing ?? []
      if (missing.length > 0) {
        return {
          outcome: "fail",
          rationale: `BuiltChunks: package.json exports ${String(missing.length)} built file${missing.length === 1 ? "" : "s"} that do${missing.length === 1 ? "es" : ""} not exist (${missing.join(", ")}). Build the package, then run this check.`,
        }
      }
      if (report.built !== true) {
        return {
          outcome: "pass",
          rationale: "No export resolves to a built file, so nothing built ships.",
        }
      }
      const today = (options.getNow?.() ?? new Date()).toISOString().slice(0, 10)
      const records = report.upstream ?? []
      const all = report.findings ?? []
      const recordedNames = new Set(records.map((record) => record.name))
      const findings = all.filter((finding) => !recordedNames.has(finding.name))
      const found = new Set(all.map((finding) => finding.name))
      const problems = findUpstreamProblems(records, found, today)
      const notes = getBuiltNotes(report.helpers, found, records)
      if (findings.length === 0 && problems.length === 0) {
        const sets = report.sets ?? 0
        return {
          outcome: "pass",
          rationale: [
            `Each function and class is built once in what one app loads, under ${
              sets === 1 ? "the 1 set" : `each of the ${String(sets)} sets`
            } of conditions the exports offer.`,
            ...notes,
          ].join(" "),
        }
      }
      if (findings.length === 0) return recordProblemsFail(problems, notes)
      return getFindingsFail(findings, problems, notes)
    },
  }
}
