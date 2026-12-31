// Runs the floor half of the scaffolded node-floor job (template/contract.yml) the way GitHub Actions would: every
// `run` step after the setup-node step that takes the floor version, with `${{ steps.floor.outputs.version }}` and
// `${{ steps.floor.outputs.consumer }}` filled in, through bash with `-e`. The node and npm used are the first on
// PATH, so a caller sets up the floor by putting that version's bin folder first. The test of the template uses the
// running Node.js; the red evidence puts Node.js 22.0.0 first.
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import path from "node:path"
import { parse } from "yaml"

interface Step {
  readonly name?: string
  readonly id?: string
  readonly run?: string
  readonly uses?: string
  readonly with?: Record<string, string>
  readonly "working-directory"?: string
}

const TEMPLATE = path.resolve(import.meta.dirname, "../../template/contract.yml")

/** @returns the steps of the template's node-floor job, in order. */
export function listNodeFloorSteps(): Step[] {
  const workflow = parse(readFileSync(TEMPLATE, "utf8")) as {
    jobs: Record<string, { steps: Step[] }>
  }
  return workflow.jobs["node-floor"]?.steps ?? []
}

/** The outcome of one step: its name or command, the exit status and what it printed. */
export interface StepOutcome {
  readonly step: string
  readonly status: number | null
  readonly output: string
}

/**
 * Runs each `run` step after the floor's setup-node step, stopping at the first that fails.
 * @param input - the checkout (the steps' default working folder), the floor version and the consumer folder (the
 *   `version` and `consumer` lines node-floor wrote), and the PATH to run under.
 * @returns each step that ran, the last one being the first that failed, if any did; none when the job has no
 *   setup-node step that takes the floor version.
 */
export function runFloorSteps(input: {
  checkout: string
  consumer: string
  version: string
  pathValue: string
}): StepOutcome[] {
  const steps = listNodeFloorSteps()
  const start = steps.findIndex((step) =>
    (step.with?.["node-version"] ?? "").includes("steps.floor.outputs.version"),
  )
  // A job without that step runs nothing here, which the callers' exact expectations then fail on.
  if (start === -1) return []
  const fill = (text: string) =>
    text
      .replaceAll("${{ steps.floor.outputs.consumer }}", input.consumer)
      .replaceAll("${{ steps.floor.outputs.version }}", input.version)
  const outcomes: StepOutcome[] = []
  for (const step of steps.slice(start + 1)) {
    if (step.run === undefined) continue
    const result = spawnSync("bash", ["-e", "-c", fill(step.run)], {
      cwd:
        step["working-directory"] === undefined ? input.checkout : fill(step["working-directory"]),
      env: { ...process.env, PATH: input.pathValue },
      encoding: "utf8",
    })
    outcomes.push({
      step: step.name ?? step.run,
      status: result.status,
      output: `${result.stdout}${result.stderr}`,
    })
    if (result.status !== 0) break
  }
  return outcomes
}
