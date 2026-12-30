// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Gate parity: every command a required CI job runs either runs in the local gate (the pre-commit hook's
 * `npm run contract`) or is named in `ci/gate-parity.json` with the reason only CI runs it. A required job is one
 * the default branch's ruleset lists, or one such a job needs. Otherwise a required job can fail on a command no
 * local run ever tried, and the first anyone hears of it is a red CI badge after the push.
 *
 * - An npm script (`npm run <name>`, `npm test`) is in the gate when it is the gate's own script or when a check
 *   of the gate runs its command (the check's command starts with the script's words).
 * - Any other command (`node <file>`, `docker ...`) is in the gate never: its job must be listed, with the command.
 * - A job on another Node.js line than the gate's, or on a Windows or macOS runner, must be listed, even when
 *   every command it runs is in the gate.
 * - `npm ci`, `npm install` and `test ...` lines are not commands to match: the first install what the others
 *   run, and a `test` line asserts what an earlier step did.
 *
 * Each listed job names its commands exactly, so a command added to a listed job fails until it is named too, and
 * a listed command or job that no longer exists fails as stale.
 *
 * It is repository tooling, not shipped: `test/ci-gate-parity.test.ts` runs it over `.github/workflows/`.
 */

/** One step of a workflow job, as YAML parses it. */
export interface WorkflowStep {
  readonly run?: string
  readonly uses?: string
  readonly with?: Readonly<Record<string, unknown>>
}

/** One workflow job, as YAML parses it. */
export interface WorkflowJob {
  readonly "runs-on"?: unknown
  readonly needs?: string | readonly string[]
  readonly steps?: readonly WorkflowStep[]
}

/** A parsed workflow file and its path. */
export interface WorkflowFile {
  readonly file: string
  readonly jobs: Readonly<Record<string, WorkflowJob>>
}

/** A job only CI runs: why, and every command of it the gate does not run. */
export interface CiOnlyJob {
  readonly job: string
  readonly reason: string
  readonly commands: readonly string[]
}

/** `ci/gate-parity.json`. */
export interface GateParityList {
  readonly required: readonly string[]
  readonly ciOnly: readonly CiOnlyJob[]
}

/** What the local gate runs: its npm scripts, and the Node.js major it runs on. */
export interface GateRuns {
  readonly scripts: ReadonlySet<string>
  readonly nodeMajor: number
}

const NPM_SCRIPT = /^npm\s+(?:run(?:-script)?\s+([\w:.@/-]+)|(test|t)(?=\s|$))/u
const NOT_A_COMMAND = /^(?:npm\s+(?:ci|install|i)(?=\s|$)|test\s)/u
const OTHER_RUNNER = /\b(?:windows|macos)\b/iu

/**
 * Splits a step's `run` text into commands: one per line, a line ending in `\` joined to the next, blank lines and
 * comment lines left out.
 * @param run the step's `run` text.
 * @returns the commands, trimmed.
 */
export function listCommands(run: string): string[] {
  const commands: string[] = []
  let pending = ""
  for (const raw of run.split("\n")) {
    const line = raw.trim()
    if (line.endsWith("\\")) {
      pending += `${line.slice(0, -1).trim()} `
      continue
    }
    const command = `${pending}${line}`.trim()
    pending = ""
    if (command !== "" && !command.startsWith("#")) commands.push(command)
  }
  if (pending.trim() !== "") commands.push(pending.trim())
  return commands
}

/**
 * @param command one command.
 * @returns the npm script it runs (`test` for `npm test`), or undefined when it runs none.
 */
export function getNpmScript(command: string): string | undefined {
  const match = NPM_SCRIPT.exec(command)
  return match === null ? undefined : (match[1] ?? "test")
}

/**
 * The npm scripts the gate runs: its own script, and each script whose words begin a command a check of the gate
 * runs.
 * @param input `scripts` is package.json's; `gateScript` the script the hook runs; `checkRuns` each check's command.
 * @returns the script names.
 */
export function listGateScripts(input: {
  readonly scripts: Readonly<Record<string, string>>
  readonly gateScript: string
  readonly checkRuns: readonly (readonly string[])[]
}): Set<string> {
  const found = new Set([input.gateScript])
  for (const [name, text] of Object.entries(input.scripts)) {
    const words = text.trim().split(/\s+/u)
    if (input.checkRuns.some((run) => words.every((word, index) => run[index] === word)))
      found.add(name)
  }
  return found
}

/**
 * Every required job: those the list names, and every job they need, in any workflow file.
 * @param files the parsed workflow files.
 * @param required the job names the ruleset requires.
 * @returns each required job with its file, and the required names no workflow has.
 */
export function listRequiredJobs(
  files: readonly WorkflowFile[],
  required: readonly string[],
): { jobs: { file: string; id: string; job: WorkflowJob }[]; missing: string[] } {
  const jobs: { file: string; id: string; job: WorkflowJob }[] = []
  const missing: string[] = []
  for (const name of required) {
    const file = files.find((candidate) => Object.hasOwn(candidate.jobs, name))
    if (file === undefined) {
      missing.push(name)
      continue
    }
    const queue = [name]
    while (queue.length > 0) {
      const id = queue.shift() as string
      if (jobs.some((seen) => seen.file === file.file && seen.id === id)) continue
      const job = file.jobs[id]
      if (job === undefined) {
        missing.push(`${id} (needed by a required job in ${file.file})`)
        continue
      }
      jobs.push({ file: file.file, id, job })
      const needs =
        job.needs === undefined ? [] : typeof job.needs === "string" ? [job.needs] : job.needs
      queue.push(...needs)
    }
  }
  return { jobs, missing }
}

/**
 * @param job a workflow job.
 * @param nodeMajor the gate's Node.js major.
 * @returns why the job runs where the gate does not (another Node.js line, another OS), or undefined.
 */
export function getOtherPlace(job: WorkflowJob, nodeMajor: number): string | undefined {
  const runner = JSON.stringify(job["runs-on"] ?? "")
  if (OTHER_RUNNER.test(runner)) return `it runs on ${runner}`
  for (const step of job.steps ?? []) {
    if (step.uses?.startsWith("actions/setup-node@") !== true) continue
    const version = String(step.with?.["node-version"] ?? "")
    if (!new RegExp(`^${String(nodeMajor)}(?:\\.x)?$`, "u").test(version))
      return `it sets up Node.js ${version}, not the gate's ${String(nodeMajor)}`
  }
  return undefined
}

/**
 * Judges every required job against what the gate runs and the CI-only list.
 * @param input the workflow files, the list, and what the gate runs.
 * @returns one problem per line, each naming its job and what to do; empty when every command is matched.
 */
export function judgeGateParity(input: {
  readonly files: readonly WorkflowFile[]
  readonly list: GateParityList
  readonly gate: GateRuns
}): string[] {
  const problems: string[] = []
  const { jobs, missing } = listRequiredJobs(input.files, input.list.required)
  for (const name of missing)
    problems.push(
      `${name}: the list requires it, but no workflow has a job by that name. Fix "required".`,
    )
  const used = new Map<string, Set<string>>()
  for (const { file, id, job } of jobs) {
    const listed = input.list.ciOnly.find((entry) => entry.job === id)
    const where = getOtherPlace(job, input.gate.nodeMajor)
    if (where !== undefined && listed === undefined)
      problems.push(
        `${file} ${id}: ${where}, so the gate never runs it. List the job in ci/gate-parity.json with why.`,
      )
    const seen = new Set<string>()
    used.set(id, seen)
    for (const step of job.steps ?? []) {
      for (const command of listCommands(step.run ?? "")) {
        if (NOT_A_COMMAND.test(command)) continue
        const script = getNpmScript(command)
        if (script !== undefined && input.gate.scripts.has(script)) continue
        if (listed?.commands.includes(command) === true) {
          seen.add(command)
          continue
        }
        problems.push(
          script === undefined
            ? `${file} ${id}: \`${command}\` runs only in CI. Run it in the gate, or list it under this job in ci/gate-parity.json with why.`
            : `${file} ${id}: \`${command}\` runs the npm script "${script}", which the gate does not run. Run it in the gate, or list it under this job in ci/gate-parity.json with why.`,
        )
      }
    }
  }
  for (const entry of input.list.ciOnly) {
    const seen = used.get(entry.job)
    if (seen === undefined) {
      problems.push(
        `${entry.job}: listed as CI-only, but it is not a required job. Remove it from ci/gate-parity.json.`,
      )
      continue
    }
    if (entry.reason.trim() === "")
      problems.push(`${entry.job}: listed as CI-only with no reason. Say why only CI runs it.`)
    for (const command of entry.commands)
      if (!seen.has(command))
        problems.push(
          `${entry.job}: lists \`${command}\`, which the job does not run. Remove it from ci/gate-parity.json.`,
        )
  }
  return problems
}
