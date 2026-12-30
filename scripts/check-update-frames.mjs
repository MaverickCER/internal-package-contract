// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// `UpdateFrames`'s tool: asks the npm registry about each dependency the package ships and prints one JSON envelope,
// `{ ok: true, problems }` or `{ ok: false, error }`. The rule is scripts/update-frames.mjs. A lookup that fails is
// `ok: false`, never a pass: the frames cannot be judged without the release dates.
//
//   node node_modules/@maverickcer/internal-package-contract/scripts/check-update-frames.mjs

import { execFile, spawnSync } from "node:child_process"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { promisify } from "node:util"
import { mapWithLimit } from "./accessibility-pages.mjs"
import {
  getActionPins,
  getActionProblems,
  getLookupReleases,
  getUnjudgedActions,
} from "./action-pins.mjs"
import { QUERY_LIMIT_MS } from "./command-limits.mjs"
import { DECLINED_PATH, getFrameProblems, getLookupPlan, readDeclined } from "./update-frames.mjs"

const LOOKUPS_AT_ONCE = 4
const EXEC_FILE_ASYNC = promisify(execFile)
const ROOT = process.cwd()
const emit = (envelope) => process.stdout.write(JSON.stringify(envelope))

const MANIFEST = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"))
const LOCK_PATH = path.join(ROOT, "package-lock.json")
const LOCK = existsSync(LOCK_PATH) ? JSON.parse(readFileSync(LOCK_PATH, "utf8")) : undefined
const DECLINED_FILE = path.join(ROOT, DECLINED_PATH)
const { declined, problems: declinedProblems } = readDeclined(
  existsSync(DECLINED_FILE) ? readFileSync(DECLINED_FILE, "utf8") : undefined,
)

/** The workflows the package ships, as their path and text. */
const WORKFLOW_DIRECTORY = path.join(ROOT, ".github", "workflows")
const WORKFLOWS = existsSync(WORKFLOW_DIRECTORY)
  ? readdirSync(WORKFLOW_DIRECTORY)
      .filter((name) => /\.ya?ml$/u.test(name))
      .sort()
      .map((name) => ({
        file: `.github/workflows/${name}`,
        text: readFileSync(path.join(WORKFLOW_DIRECTORY, name), "utf8"),
      }))
  : []
const PINS = getActionPins(WORKFLOWS)

const NAMES = Object.keys(MANIFEST.dependencies ?? {})
const { installed, lookup, outside, unknown } = getLookupPlan(MANIFEST, LOCK)

if (declinedProblems.length > 0) {
  emit({ ok: true, problems: declinedProblems, outside })
} else if (LOCK === undefined && NAMES.length > 0) {
  emit({
    ok: false,
    error:
      "There is no package-lock.json, so the installed versions are unknown. Run `npm install`, then the check again.",
  })
} else if (unknown.length > 0) {
  emit({
    ok: false,
    error: `package-lock.json has no installed version of ${unknown.join(", ")}. Run \`npm install\`, then the check again.`,
  })
} else {
  const registry = Object.create(null)
  const failed = []
  await mapWithLimit(Object.keys(installed), LOOKUPS_AT_ONCE, async (name) => {
    try {
      const { stdout } = await EXEC_FILE_ASYNC(
        "npm",
        ["view", lookup[name], "time", "dist-tags", "--json"],
        {
          maxBuffer: Infinity,
          timeout: QUERY_LIMIT_MS,
        },
      )
      const answer = JSON.parse(stdout)
      const latest = answer?.["dist-tags"]?.latest
      if (typeof latest !== "string" || answer.time === null || typeof answer.time !== "object") {
        failed.push(name)
        return
      }
      registry[name] = { latest, time: answer.time }
    } catch {
      failed.push(name)
    }
  })
  // The Actions the workflows pin are asked of GitHub, through `gh`, under the same frames.
  const actionNames = [
    ...new Set(PINS.filter((pin) => pin.version !== undefined).map((pin) => pin.name)),
  ].sort()
  const releases =
    failed.length === 0 && actionNames.length > 0
      ? getLookupReleases(actionNames, (args) =>
          spawnSync("gh", args, {
            encoding: "utf8",
            timeout: QUERY_LIMIT_MS,
            maxBuffer: Infinity,
          }),
        )
      : { registry: {}, none: [], failed: [] }
  if (failed.length > 0) {
    emit({
      ok: false,
      error: `The npm registry did not say when ${failed.sort().join(", ")} were released. Check that this machine can reach registry.npmjs.org and that \`npm view <name>\` finds each one there, then run the check again.`,
    })
  } else if (releases.failed.length > 0) {
    emit({
      ok: false,
      error: `GitHub did not list the releases of ${releases.failed.join(", ")}. Check that \`gh auth status\` is signed in (in Actions, pass GH_TOKEN) and that each action exists, then run the check again.`,
    })
  } else {
    const now = Date.now()
    emit({
      ok: true,
      problems: [
        ...getFrameProblems({ installed, registry, declined, now }),
        ...getActionProblems({ pins: PINS, registry: releases.registry, declined, now }),
      ],
      outside,
      unjudgedActions: getUnjudgedActions(PINS, releases.none),
    })
  }
}
