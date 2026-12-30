// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `internal-package-contract release-files`: writes every file that carries the package's version, in a fixed order,
// after `changeset version` has bumped it. The template's `version` script runs it last, after the build:
//
//   update-baseline   the API and surface baselines (ApiContract, SurfaceContract)
//   generate          the generated regions, documentation.json and its object, CITATION.cff, llms.txt
//                     (GeneratedRegions)
//   skill             the agent skill, when docs/skill.json exists (AgentSkill)
//   site              the landing page, when docs/site.json exists (LandingPage)
//
// Each step is this package's own command, run as a child process in the package with the environment passed in,
// one after another, each line it prints passed through. The first step that fails stops the rest: the command
// prints which step failed and exits 1, so the version commit holds no mix of new and stale files. Each check named
// above fails a run whose files are not what this command writes now (AgentSkill once a package turns it on, and in a
// release run whenever docs/skill.json exists), so a release that skipped this command fails its own pull request.

import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import path from "node:path"

const USAGE = "Usage: internal-package-contract release-files\n"

/**
 * @param {string} cwd - the package.
 * @returns {string[]} the commands to run, in order: `update-baseline`, `generate`, then `skill` and `site` when the
 *   package has their JSON.
 */
export function releaseSteps(cwd) {
  return [
    "update-baseline",
    "generate",
    ...(existsSync(path.join(cwd, "docs", "skill.json")) ? ["skill"] : []),
    ...(existsSync(path.join(cwd, "docs", "site.json")) ? ["site"] : []),
  ]
}

/**
 * @param {object} options
 * @param {string[]} options.argv - the arguments after the command; none are taken.
 * @param {string} options.cwd - the package.
 * @param {{ writeOut: (text: string) => void, writeError: (text: string) => void }} options.io - where its own lines go.
 * @param {{ bin: string, env: Record<string, string | undefined>, spawn?: typeof spawnSync }} options.seams - this package's
 *   CLI, the environment the steps get, and a test seam for starting them.
 * @returns {number} the exit code: 0 when every step passed, 1 when one failed, 2 for an argument.
 */
export function run({ argv, cwd, io, seams: { bin, env, spawn = spawnSync } }) {
  if (argv.length > 0) {
    io.writeError(`release-files: unknown argument ${String(argv[0])}.\n${USAGE}`)
    return 2
  }
  for (const step of releaseSteps(cwd)) {
    io.writeOut(`[release-files] ${step}\n`)
    const result = spawn(process.execPath, [bin, step], { cwd, env, stdio: "inherit" })
    if (result.status !== 0) {
      io.writeError(
        `[release-files] ${step} failed (${result.error === undefined ? `exit ${String(result.status)}` : result.error.message}), so the steps after it did not run. Fix what it printed, then run \`internal-package-contract release-files\` again.\n`,
      )
      return 1
    }
  }
  io.writeOut("[release-files] every versioned file is current\n")
  return 0
}
