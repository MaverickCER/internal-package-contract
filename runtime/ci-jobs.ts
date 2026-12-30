// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Reads a GitHub Actions workflow and names the jobs the `required` aggregator does not wait for.
 *
 * The ruleset `init` applies requires two contexts, `contract` and `required` (scripts/github-repo.mjs).
 * `required` is the one job that `needs` every other gate job and fails unless each succeeded. A job added to
 * the workflow but not to `required.needs` is advisory from that day on, and nothing says so. This is what says
 * so. A package carries it as a managed copy (`test/_ipc/ci-jobs.ts`) with the test that runs it
 * (`test/ci-jobs.test.ts`).
 *
 * It is not a YAML parser. It reads the layout every scaffolded workflow uses: job ids as two-space-indented keys
 * under a top-level `jobs:`, `needs:` inline (`[a, b]`) or as a block list, and `continue-on-error: true` as a
 * job's own key. A workflow it cannot read that way is reported as a problem, never as green. The package.json
 * section `"internal-package-contract": { "ciJobs": { ... } }` overrides the aggregator, exempt and advisory lists.
 */

/**
 * One job of a workflow, as {@link parseJobs} reads it.
 *
 * @remarks
 * `needs` holds the entries of both the inline form (`[a, b]`) and the block-list form, with YAML quotes
 * removed.
 *
 * @example
 * ```ts
 * import type { CiJob } from "./_ipc/ci-jobs.js"
 *
 * const job: CiJob = { id: "test", needs: ["build"], continueOnError: false }
 * console.log(job.needs.includes("build")) // true
 * ```
 *
 * @see {@link parseJobs}
 */
export interface CiJob {
  /** The job's key under `jobs:`. */
  readonly id: string
  /** The jobs this one waits for. */
  readonly needs: readonly string[]
  /** Whether a failure of this job is tolerated by the workflow (`continue-on-error: true` on the job). */
  readonly continueOnError: boolean
}

/**
 * Which job aggregates the others, and which jobs it need not wait for.
 *
 * @remarks
 * {@link readCiJobsOptions} fills each field from {@link DEFAULT_CI_JOBS_OPTIONS} when the manifest leaves it
 * out. {@link auditCiJobs} skips the aggregator, every `exempt` job and every `advisory` job when it looks
 * for gate jobs the aggregator does not wait for.
 *
 * @example
 * ```ts
 * import { auditCiJobs, type CiJobsOptions } from "./_ipc/ci-jobs.js"
 *
 * const options: CiJobsOptions = { aggregator: "gate", exempt: ["lint"], advisory: [], nodeLines: false }
 * console.log(auditCiJobs("jobs:\n  lint:\n    runs-on: ubuntu-latest\n  gate:\n    needs: []\n", options)) // []
 * ```
 *
 * @see {@link DEFAULT_CI_JOBS_OPTIONS}
 * @see {@link readCiJobsOptions}
 */
export interface CiJobsOptions {
  /**
   * The aggregator job; `required`.
   * @defaultValue `"required"`
   */
  readonly aggregator: string
  /**
   * Jobs the aggregator need not wait for: the two the ruleset requires itself, the aggregator, and jobs that
   * publish or decorate rather than gate.
   * @defaultValue `["contract", "lint", "required", "badges", "deploy", "pages-content", "pr-title"]`
   */
  readonly exempt: readonly string[]
  /**
   * Jobs that are allowed to fail, and must say so with `continue-on-error: true` (a preview of the next
   * Node).
   * @defaultValue `["verify-current"]`
   */
  readonly advisory: readonly string[]
  /** Whether {@link auditNodeLines} holds the workflow to the Node.js release schedule; on by default. */
  readonly nodeLines: boolean
}

/**
 * The fleet's own layout: what every scaffolded `contract.yml` and the three public packages' `ci.yml` use.
 *
 * @remarks
 * The object and its two lists are frozen. {@link readCiJobsOptions} returns these same lists, by reference,
 * for any field a manifest does not set, so a caller that needs a changed list builds a new one.
 *
 * @example
 * ```ts
 * import { DEFAULT_CI_JOBS_OPTIONS } from "./_ipc/ci-jobs.js"
 *
 * console.log(DEFAULT_CI_JOBS_OPTIONS.aggregator) // "required"
 * console.log(Object.isFrozen(DEFAULT_CI_JOBS_OPTIONS.exempt)) // true
 * ```
 *
 * @see {@link CiJobsOptions}
 * @see {@link readCiJobsOptions}
 */
export const DEFAULT_CI_JOBS_OPTIONS: CiJobsOptions = Object.freeze({
  aggregator: "required",
  exempt: Object.freeze([
    "contract",
    "lint",
    "required",
    "badges",
    "deploy",
    "pages-content",
    "pr-title",
  ]),
  advisory: Object.freeze(["verify-current"]),
  nodeLines: true,
})

/**
 * Reads the CI jobs options from a package's manifest, falling back to {@link DEFAULT_CI_JOBS_OPTIONS} for each
 * one it does not set.
 *
 * @remarks
 * Each field falls back on its own: a manifest that sets only `aggregator` keeps the default `exempt` and
 * `advisory` lists. The values are not validated, so a field of the wrong type passes through as given. A
 * list the manifest sets is returned as the same array, not a copy. Nothing is read from disk.
 * @param manifest - a parsed `package.json`.
 * @returns the options, with whatever `"internal-package-contract": { "ciJobs": { ... } }` overrides.
 * @throws TypeError when `manifest` is `null` or `undefined`. Pass the parsed object, or `{}` for none.
 * @example
 * ```ts
 * import { readCiJobsOptions } from "./_ipc/ci-jobs.js"
 *
 * const options = readCiJobsOptions({ "internal-package-contract": { ciJobs: { aggregator: "gate" } } })
 * console.log(options.aggregator) // "gate"
 * console.log(options.advisory) // ["verify-current"]
 * ```
 * @see {@link DEFAULT_CI_JOBS_OPTIONS}
 * @see {@link auditCiJobs}
 */
export function readCiJobsOptions(manifest: unknown): CiJobsOptions {
  const section = (
    manifest as { "internal-package-contract"?: { ciJobs?: Partial<CiJobsOptions> } }
  )["internal-package-contract"]?.ciJobs
  return {
    aggregator: section?.aggregator ?? DEFAULT_CI_JOBS_OPTIONS.aggregator,
    exempt: section?.exempt ?? DEFAULT_CI_JOBS_OPTIONS.exempt,
    advisory: section?.advisory ?? DEFAULT_CI_JOBS_OPTIONS.advisory,
    nodeLines: section?.nodeLines ?? DEFAULT_CI_JOBS_OPTIONS.nodeLines,
  }
}

const JOB_ID = /^ {2}([A-Za-z_][\w-]*):\s*$/
const JOB_KEY = /^ {4}([\w-]+):/
// The item starts on a character that is not a space and ends on a non-space, so the spaces around it are read
// once (linear time).
const LIST_ITEM = /^ {6,}- *([^ ](?:.*\S)?)\s*$/

/** @param item - one trimmed scalar. @returns it without the quotes YAML allows around it. */
// Stryker disable next-line Regex: equivalent: a job id holds no quote, so the anchors are only precision.
const getUnquote = (item: string): string => item.replace(/^['"]|['"]$/g, "")

/** @param text - a trimmed inline YAML flow sequence or scalar. @returns its items, unquoted. */
function getInlineList(text: string): string[] {
  // Stryker disable next-line Regex: equivalent: a job id holds no bracket, so the anchors are only precision.
  const inner = text.replace(/^\[|\]$/g, "")
  return inner
    .split(",")
    .map((item) => getUnquote(item.trim()))
    .filter((item) => item !== "")
}

/**
 * Reads the jobs of a workflow file: each id, what it `needs`, and whether it may fail.
 *
 * @remarks
 * Only the layout the class comment describes is read. A job id is a two-space-indented key under a
 * top-level `jobs:`, a job's own keys sit at four spaces, and a block-list item sits at six spaces or more.
 * A job id written with quotes, a flow mapping or other indentation is not recognised as a job. Any
 * unindented line ends the `jobs:` section, so a later top-level key does not leak jobs into the result.
 * `continue-on-error` counts only when its value is exactly `true`; an expression such as
 * `${{ matrix.experimental }}` reads as `false`. Comments are not stripped. The function is pure: it reads
 * no file and never throws.
 * @param workflow - the text of a workflow file.
 * @returns every job, in order; empty when the file has no `jobs:` section.
 * @example
 * ```ts
 * import { parseJobs } from "./_ipc/ci-jobs.js"
 *
 * const workflow = ["jobs:", "  test:", "    runs-on: ubuntu-latest", "  required:", "    needs: [test]", ""]
 * console.log(parseJobs(workflow.join("\n")).map((job) => [job.id, job.needs])) // [["test",[]],["required",["test"]]]
 * ```
 * @see {@link CiJob}
 * @see {@link auditCiJobs}
 */
export function parseJobs(workflow: string): CiJob[] {
  /** Each job as it is read; `inNeeds` is whether the lines being read are the items of its `needs:` block. */
  const jobs: { id: string; needs: string[]; continueOnError: boolean; inNeeds: boolean }[] = []
  let inJobs = false
  for (const line of workflow.split("\n")) {
    if (/^\S/.test(line)) {
      inJobs = line.trimEnd() === "jobs:"
      continue
    }
    if (!inJobs) continue
    const id = JOB_ID.exec(line)
    if (id?.[1] !== undefined) {
      jobs.push({ id: id[1], needs: [], continueOnError: false, inNeeds: false })
      continue
    }
    const current = jobs[jobs.length - 1]
    if (current === undefined) continue
    const key = JOB_KEY.exec(line)
    if (key?.[1] !== undefined) {
      // The text after the first colon, which the key pattern requires to follow the name.
      const value = line.slice(line.indexOf(":") + 1).trim()
      current.inNeeds = key[1] === "needs" && value === ""
      if (key[1] === "needs") current.needs.push(...getInlineList(value))
      else if (key[1] === "continue-on-error" && value === "true") current.continueOnError = true
      continue
    }
    const item = current.inNeeds ? LIST_ITEM.exec(line) : null
    if (item?.[1] !== undefined) current.needs.push(...getInlineList(item[1]))
  }
  return jobs.map(({ id, needs, continueOnError }) => ({ id, needs, continueOnError }))
}

/**
 * Names each gate job the aggregator does not wait for, each `needs` entry that is not a job, and each advisory
 * job that does not say it may fail.
 *
 * @remarks
 * Problems come in a fixed order: gate jobs missing from `needs` (in file order), then `needs` entries that
 * name no job, then advisory jobs without `continue-on-error: true`. Two cases return one problem at once
 * and skip the rest: a workflow with no readable `jobs:` section, and a workflow with no job named
 * `options.aggregator`. An advisory job that is not in the workflow is not a problem. The function is pure:
 * it reads no file and never throws on text input.
 * @param workflow - the text of the workflow file.
 * @param options - which job aggregates, which are exempt, which are advisory.
 * Defaults to {@link DEFAULT_CI_JOBS_OPTIONS}.
 * @returns every problem, each a sentence; none when every gate job is waited for.
 * @example
 * ```ts
 * import { auditCiJobs } from "./_ipc/ci-jobs.js"
 *
 * const workflow = ["jobs:", "  test:", "    runs-on: ubuntu-latest", "  docs:", "    runs-on: ubuntu-latest"]
 * workflow.push("  required:", "    needs: [test]", "")
 * console.log(auditCiJobs(workflow.join("\n"))) // ["`docs` is not in `required.needs`, so its result does not block a merge"]
 * ```
 * @see {@link parseJobs}
 * @see {@link CiJobsOptions}
 */
export function auditCiJobs(
  workflow: string,
  options: CiJobsOptions = DEFAULT_CI_JOBS_OPTIONS,
): string[] {
  const jobs = parseJobs(workflow)
  if (jobs.length === 0) return ["the workflow has no `jobs:` section this audit can read"]
  const ids = new Set(jobs.map((job) => job.id))
  const aggregator = jobs.find((job) => job.id === options.aggregator)
  if (aggregator === undefined) return [`the workflow has no \`${options.aggregator}\` job`]
  const problems: string[] = []
  const skip = new Set([...options.exempt, ...options.advisory, options.aggregator])
  for (const job of jobs) {
    if (!skip.has(job.id) && !aggregator.needs.includes(job.id)) {
      problems.push(
        `\`${job.id}\` is not in \`${options.aggregator}.needs\`, so its result does not block a merge`,
      )
    }
  }
  for (const needed of aggregator.needs) {
    if (!ids.has(needed)) {
      problems.push(`\`${options.aggregator}.needs\` names \`${needed}\`, which is not a job`)
    }
  }
  for (const id of options.advisory) {
    const job = jobs.find((candidate) => candidate.id === id)
    if (job !== undefined && !job.continueOnError) {
      problems.push(`\`${id}\` is advisory but does not carry \`continue-on-error: true\``)
    }
  }
  return problems
}

/** One Node.js release line, with the dates of its phases as `YYYY-MM-DD`. */
export interface NodeReleaseLine {
  /** The major version. */
  readonly major: number
  /** The first release of the line: Current from this day. */
  readonly start: string
  /** The day it became Active LTS; absent for a line that never does. */
  readonly lts?: string
  /** The day it moved to Maintenance. */
  readonly maintenance?: string
  /** The last day it is supported. */
  readonly end: string
}

/**
 * The Node.js release schedule, as recorded on `readOn` from `source` (whose bytes hash to `sha256`). It decides
 * which lines a package's CI must test on, so the list does not drift as lines move between phases. Each release
 * of this package carries a fresh record.
 */
export const NODE_RELEASE_SCHEDULE = Object.freeze({
  readOn: "2026-12-23",
  source: "https://raw.githubusercontent.com/nodejs/Release/main/schedule.json",
  sha256: "50fe35a4df02398f741fdffbc666aceca323fcdb7f46d05af93145bf610d0049",
  lines: Object.freeze<NodeReleaseLine[]>([
    {
      major: 22,
      start: "2024-04-24",
      lts: "2024-10-29",
      maintenance: "2025-10-21",
      end: "2027-04-30",
    },
    {
      major: 24,
      start: "2025-05-06",
      lts: "2025-10-28",
      maintenance: "2026-10-20",
      end: "2028-04-30",
    },
    { major: 25, start: "2025-10-15", maintenance: "2026-04-01", end: "2026-06-01" },
    {
      major: 26,
      start: "2026-05-05",
      lts: "2026-10-28",
      maintenance: "2027-10-20",
      end: "2029-04-30",
    },
    { major: 27, start: "2027-04-22", lts: "2027-10-20", end: "2030-04-30" },
  ]),
})

/** Stands in for a phase a release line has no date for: later than any day. */
const NO_DATE_YET = "9999-12-31"

/**
 * Sorts the release lines supported on a day into the two kinds a CI tests differently.
 * @param on - the day, `YYYY-MM-DD`; the schedule's own `readOn` by default, so the answer does not change
 *   with the calendar between releases of this package.
 * @param lines - the release lines; {@link NODE_RELEASE_SCHEDULE}'s by default.
 * @returns `lts`: the lines in Active LTS or Maintenance after LTS, which a merge must pass on; `current`: the
 *   lines released and neither LTS nor in maintenance yet, which an advisory job previews. An odd-numbered line in
 *   its maintenance months is in neither list.
 * @example
 * ```ts
 * import { listNodeLines } from "./_ipc/ci-jobs.js"
 *
 * console.log(listNodeLines("2026-12-23")) // {"lts":[22,24,26],"current":[]}
 * ```
 */
export function listNodeLines(
  on: string = NODE_RELEASE_SCHEDULE.readOn,
  lines: readonly NodeReleaseLine[] = NODE_RELEASE_SCHEDULE.lines,
): { lts: number[]; current: number[] } {
  const live = lines.filter((line) => line.start <= on && on <= line.end)
  return {
    lts: live.filter((line) => (line.lts ?? NO_DATE_YET) <= on).map((line) => line.major),
    current: live
      .filter((line) => on < (line.lts ?? NO_DATE_YET) && on < (line.maintenance ?? NO_DATE_YET))
      .map((line) => line.major),
  }
}

/** A job's id where its block starts. The spaces after it stay on its line. */
const JOB_START = /^ {2}(?=[A-Za-z_][\w-]*:[ \t\r]*$)/mu
/** One `key: value` line and the block list right under it. The value is trimmed in code (linear time). */
const KEY = /^( +)([\w-]+):([^\n]*)((?:\n +-[^\n]+)*)/gmu
const MATRIX_REFERENCE = /^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/

/** @param value - one version as a workflow writes it. @returns its major version, or undefined. */
function getMajorOf(value: string): number | undefined {
  const major = /^v?(\d+)/.exec(getUnquote(value.trim()))?.[1]
  return major === undefined ? undefined : Number(major)
}

/**
 * Reads the Node.js versions each job sets up: literal `node-version:` values, inline or as a block list, and a
 * `node-version: ${{ matrix.<key> }}` resolved through the job's own `strategy.matrix`.
 * @param workflow - the text of a workflow file.
 * @returns each job's id and the major versions it runs on; a job that sets none has an empty list.
 * @example
 * ```ts
 * import { listNodeVersionsByJob } from "./_ipc/ci-jobs.js"
 *
 * const workflow = ["jobs:", "  test:", "    strategy:", "      matrix:", "        node: [22.x, 24.x]"]
 * workflow.push("    steps:", "      - uses: actions/setup-node@v6", "        with:")
 * workflow.push("          node-version: ${{ matrix.node }}", "")
 * console.log(listNodeVersionsByJob(workflow.join("\n"))) // [{"id":"test","majors":[22,24]}]
 * ```
 */
export function listNodeVersionsByJob(workflow: string): { id: string; majors: number[] }[] {
  let inJobs = false
  const section = workflow.split("\n").filter((line) => {
    if (/^\S/.test(line)) inJobs = line.trimEnd() === "jobs:"
    return inJobs
  })
  // What comes before the first job's start is the `jobs:` line itself.
  const blocks = section.join("\n").split(JOB_START).slice(1)
  return blocks.map((block) => {
    const keys = [...block.matchAll(KEY)].map(([, indent, name, value, items]) => {
      const text = String(value).trim()
      const list = String(items)
        .split("\n")
        .map((item) => item.replace("-", ""))
      return {
        depth: String(indent).length,
        name,
        text,
        values: text === "" ? list : getInlineList(text),
      }
    })
    /** Each matrix key's values: the keys deeper than `matrix:`, up to the first that is not. */
    const matrix = new Map<string | undefined, string[]>()
    let matrixDepth = Infinity
    for (const { depth, name, values } of keys) {
      if (name === "matrix") matrixDepth = depth
      else if (depth > matrixDepth) matrix.set(name, values)
      else matrixDepth = Infinity
    }
    const majors = keys
      .filter(({ name }) => name === "node-version")
      // A reference to a key the matrix lacks is read as it is written, which names no version.
      .flatMap(({ text, values }) => matrix.get(MATRIX_REFERENCE.exec(text)?.[1]) ?? values)
      .map(getMajorOf)
      .filter((major): major is number => major !== undefined)
    return {
      id: block.slice(0, block.indexOf(":")),
      majors: [...new Set(majors)].sort((a, b) => a - b),
    }
  })
}

/**
 * What {@link auditNodeLines} reads.
 *
 * @see {@link auditNodeLines}
 */
export interface AuditNodeLinesOptions {
  /** The text of the workflow file. */
  readonly workflow: string
  /** The parsed `package.json`, for its `engines.node` floor. */
  readonly manifest: unknown
  /**
   * Which jobs are advisory, and whether the check is on.
   * @defaultValue {@link DEFAULT_CI_JOBS_OPTIONS}
   */
  readonly options?: CiJobsOptions
  /**
   * The day to read the schedule for, as `YYYY-MM-DD`.
   * @defaultValue the day the recorded release schedule was read, {@link listNodeLines}'s default
   */
  readonly on?: string
}

/**
 * Names each supported Node.js line a workflow does not test the way the release schedule asks: every line in
 * Active LTS or Maintenance from the package's `engines.node` floor up must run in a job that blocks a merge
 * (not an advisory one, and not `continue-on-error`), and a Current line, when there is one, in an advisory job.
 * @param input - the workflow, the manifest and, optionally, the options and the day.
 * @returns every problem, each a sentence that says what to add; none when the lines are covered.
 * @throws TypeError when `input` is not one options object, as when a JavaScript caller still passes the
 *   workflow text first. The message gives the call form.
 * @example
 * ```ts
 * import { auditNodeLines } from "./_ipc/ci-jobs.js"
 *
 * const workflow = ["jobs:", "  test:", "    strategy:", "      matrix:", "        node: [22.x, 24.x]"]
 * workflow.push("    steps:", "      - with:", "          node-version: ${{ matrix.node }}", "")
 * console.log(auditNodeLines({ workflow: workflow.join("\n"), manifest: { engines: { node: ">=22" } } }).length) // 1
 * ```
 */
export function auditNodeLines(input: AuditNodeLinesOptions): string[] {
  // A JavaScript caller can still pass the positional form, so the check reads the argument as unknown.
  const value: unknown = input
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new TypeError(
      "auditNodeLines takes one options object: auditNodeLines({ workflow, manifest, options, on }).",
    )
  const {
    workflow,
    manifest,
    options = DEFAULT_CI_JOBS_OPTIONS,
    on = NODE_RELEASE_SCHEDULE.readOn,
  } = input
  if (!options.nodeLines) return []
  const engines = (manifest as { engines?: { node?: unknown } } | undefined)?.engines?.node
  // The first number in the range; a package that states none supports every line.
  const floor = Number(/\d+/.exec(String(engines))?.[0] ?? 0)
  const gating = new Set(
    parseJobs(workflow)
      .filter((job) => !job.continueOnError && !options.advisory.includes(job.id))
      .map((job) => job.id),
  )
  const versions = listNodeVersionsByJob(workflow)
  const blocking = new Set(
    versions.filter((job) => gating.has(job.id)).flatMap((job) => job.majors),
  )
  const anywhere = new Set(versions.flatMap((job) => job.majors))
  const { lts, current } = listNodeLines(on)
  const record = `the Node.js release schedule read ${NODE_RELEASE_SCHEDULE.readOn}`
  const problems: string[] = []
  for (const major of lts.filter((line) => line >= floor && !blocking.has(line))) {
    problems.push(
      `no job that blocks a merge runs Node.js ${String(major)}, which is in LTS support on ${on} (${record}); add ${String(major)}.x to a gate job, such as the test matrix`,
    )
  }
  for (const major of current.filter((line) => line >= floor && !anywhere.has(line))) {
    problems.push(
      `no job runs Node.js ${String(major)}, the Current line on ${on} (${record}); add ${String(major)}.x to the advisory \`${options.advisory[0] ?? "verify-current"}\` job`,
    )
  }
  return problems
}
