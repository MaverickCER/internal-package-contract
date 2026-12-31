// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * The checks a package turns on by name instead of getting by default: `AgentSkill`,
 * `AmbientCapabilities`, `QuickStart` and `UpdateFrames`.
 *
 * Reads: package.json `"internal-package-contract"."checks"`. A name that is not an optional check
 * throws when the contract is assembled, naming the ones that exist. A typo therefore never runs
 * nothing in silence.
 *
 * An optional check is placed before `Mutation`, which must stay last and isolated. It waits on
 * what `OPTIONAL_CHECKS` says it depends on. `add check <Name>` writes the entry.
 *
 * In a release run (`IPC_RELEASE=1` in the env the consumer passes), a package that has `docs/skill.json` but leaves
 * `AgentSkill` off gets an `AgentSkill` that fails, naming `add check AgentSkill`: nothing else compares its skill
 * files with the version being released.
 */
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import type { CheckDefinitionConfig } from "repo-contract"
import { createAgentSkillCheck } from "./agent-skill.js"
import { createAmbientCapabilitiesCheck } from "./ambient-capabilities.js"
import { createQuickStartCheck } from "./quick-start.js"
import type { Env } from "./shared.js"
import { getIsReleaseRun } from "./unverified.js"
import { createUpdateFramesCheck } from "./update-frames.js"

/**
 * The checks a package may turn on, by the name it lists them under. Each has the check, where it
 * waits, and `turnedOnBy`: one line saying what turns it on and what that needs. The README's
 * "Optional checks" table repeats each line word for word (`test/optional-checks.test.ts`).
 */
export const OPTIONAL_CHECKS: Readonly<
  Record<
    string,
    {
      readonly check: () => CheckDefinitionConfig
      readonly dependsOn: readonly string[]
      readonly turnedOnBy: string
    }
  >
> = {
  // Reads source files only, so it waits for nothing.
  AgentSkill: {
    check: createAgentSkillCheck,
    dependsOn: [],
    turnedOnBy: "Run `add check AgentSkill`; it reads `docs/skill.json`.",
  },
  // The packed tarball is what is read, so the build it packs must be done: `Tests` runs after `Build`.
  AmbientCapabilities: {
    check: createAmbientCapabilitiesCheck,
    dependsOn: ["Tests"],
    turnedOnBy:
      "Run `add check AmbientCapabilities`; the `ambientCapabilities` block of package.json lists what each entry point may use.",
  },
  // Packs the build too. Waiting on `Tests` also keeps its pack from racing a test that packs.
  QuickStart: {
    check: createQuickStartCheck,
    dependsOn: ["Tests"],
    turnedOnBy: "Run `add check QuickStart`; the README marks the commands to run.",
  },
  // Reads package.json, the lockfile and the npm registry, so it waits for nothing.
  UpdateFrames: {
    check: createUpdateFramesCheck,
    dependsOn: [],
    turnedOnBy: "Run `add check UpdateFrames`; it needs no setting.",
  },
}

/** The `AgentSkill` a release run gets when docs/skill.json exists and the package left the check off. */
const AGENT_SKILL_OFF: CheckDefinitionConfig & { readonly dependsOn: readonly string[] } = {
  run: ["node", "-e", ""],
  dependsOn: [],
  policy: () => ({
    outcome: "fail",
    rationale:
      "AgentSkill: docs/skill.json is here but the check is off, so nothing compared the skill files with this release. Run `add check AgentSkill`, then `internal-package-contract skill`, and commit the result.",
  }),
}

/**
 * @param cwd - the package's root.
 * @param env - the environment the consumer passes; in a release run a package with docs/skill.json gets `AgentSkill`.
 * @returns the optional checks its package.json turns on, as the contract's check definitions.
 * @throws if it names a check that does not exist, naming the ones that do.
 */
export function createOptionalChecks(
  cwd: string,
  env: Env = {},
): Record<string, CheckDefinitionConfig & { readonly dependsOn: readonly string[] }> {
  const file = path.join(cwd, "package.json")
  if (!existsSync(file)) return {}
  const named: unknown = (
    JSON.parse(readFileSync(file).toString()) as {
      "internal-package-contract"?: { checks?: unknown }
    }
  )["internal-package-contract"]?.checks
  const list: readonly unknown[] = Array.isArray(named) ? named : []
  const skillOff =
    getIsReleaseRun(env) &&
    existsSync(path.join(cwd, "docs", "skill.json")) &&
    !list.includes("AgentSkill")
  return {
    ...getTurnedOn(list),
    ...(skillOff ? { AgentSkill: AGENT_SKILL_OFF } : {}),
  }
}

/**
 * @param named - the names package.json lists.
 * @returns each as the contract's check definition.
 * @throws if one names a check that does not exist, naming the ones that do.
 */
function getTurnedOn(
  named: readonly unknown[],
): Record<string, CheckDefinitionConfig & { readonly dependsOn: readonly string[] }> {
  return Object.fromEntries(
    named.map((name: unknown) => {
      const found = Object.hasOwn(OPTIONAL_CHECKS, String(name))
        ? OPTIONAL_CHECKS[String(name)]
        : undefined
      if (found === undefined) {
        throw new Error(
          `package.json turns on a check that does not exist: ${String(name)}. Available: ${Object.keys(OPTIONAL_CHECKS).join(", ")}. Remove the name or fix its spelling in package.json.`,
        )
      }
      const { check, dependsOn } = found
      return [String(name), { ...check(), dependsOn }]
    }),
  )
}

/**
 * @param standard - the standard checks, in schedule order, `Mutation` last.
 * @param optional - the optional ones to add.
 * @returns every check, with the optional ones just before `Mutation`, which is isolated and must run last.
 */
export function addOptionalChecks<T>(
  standard: Record<string, T>,
  optional: Record<string, T>,
): Record<string, T> {
  const { Mutation: last, ...rest } = standard
  return last === undefined
    ? { ...standard, ...optional }
    : { ...rest, ...optional, Mutation: last }
}
