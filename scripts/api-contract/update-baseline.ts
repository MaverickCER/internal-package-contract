// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The code behind `internal-package-contract update-baseline` (bin/update-baseline.mjs). It is the one normal
// way a target's `.repo-contract/api-contract/<target>/baseline.*` changes once it exists; the `ApiContract`
// check writes only a target's first baseline (check.ts). The surface baseline `SurfaceContract` compares
// against moves in the same run (scripts/surface-contract/run.ts), so both land in one commit.
//
// It reads `typedoc.json` for the targets, `package.json` for the version, each committed baseline, and the
// built declarations API Extractor extracts from. A package with no `typedoc.json` has no API targets; only its
// surface baseline is updated. Files are written to the working tree for a person, or the CI job on the
// Changesets "Version Packages" branch, to review and commit.
//
// Intended order:
// 1. A public-API change merges with a changeset declaring the right bump (`ApiContract` fails otherwise).
// 2. The Version Packages pull request bumps `package.json`.
// 3. The release publishes.
// 4. This command runs, and the new baseline is committed.
//
// Per-target outcomes, of which only `updated` and `current` exit 0.
//   updated   Regenerates and writes. Either there is no baseline yet for this target (bootstrap), or
//             package.json's version is strictly greater than the committed baseline's. Or the version
//             is unchanged but the public API contents differ (an API-changing commit that merged while
//             the Release PR was open).
//   current   Writes nothing. The baseline already carries package.json's version AND its contents
//             match. Every Release-PR `synchronize` after the first sync sees this, so it must not
//             fail.
//   refused   package.json's version is unparseable, or older than the committed baseline's (regenerating
//             would roll the baseline backwards). Or the committed baseline records an unparseable version.
//   failed    API Extractor reported errors for this target.
//
// The command's exit code is 1 when any target's outcome is `refused` or `failed`, else 0.

import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"

import {
  readBaseline,
  readPackageJson,
  readSchemaVersion,
  getSha256,
  writeBaselineFiles,
} from "./baseline-store.js"
import { getApiExtractorVersion, runApiExtractorForTarget } from "./extractor-adapter.js"
import { compareVersions, parseVersion } from "./semver.js"
import { type ApiContractTarget, readTargets } from "./targets.js"
import { runSurfaceUpdate } from "../surface-contract/run.js"
import { getIsEntryPoint } from "../entry-point.mjs"

export interface TargetUpdateOutcome {
  readonly target: string
  readonly status: "updated" | "current" | "refused" | "failed"
  readonly message: string
}

/**
 * Runs the guardrail/regenerate logic for one target.
 * @param root - Absolute path to the consumer's project root.
 * @param target - The target to update (see targets.ts).
 * @param packageJson - The consumer's own `package.json` `name`/`version`.
 * @returns This target's outcome: see the file header for the full matrix.
 */
async function updateOneTarget(
  root: string,
  target: { readonly name: string; readonly mainEntryPointFilePath: string },
  packageJson: { readonly name: string; readonly version: string },
): Promise<TargetUpdateOutcome> {
  const currentVersion = parseVersion(packageJson.version)
  if (!currentVersion) {
    return {
      target: target.name,
      status: "refused",
      message: `Refusing to update: could not parse package.json's version "${packageJson.version}" as major.minor.patch. Fix package.json before running this again.`,
    }
  }

  const existingBaseline = await readBaseline(root, target.name)

  /** The committed baseline, when it records this same version. */
  let sameVersion: typeof existingBaseline
  if (existingBaseline) {
    const baselineVersion = parseVersion(existingBaseline.meta.packageVersion)
    if (!baselineVersion) {
      return {
        target: target.name,
        status: "refused",
        message: `Refusing to update: the committed baseline records an unparseable version "${existingBaseline.meta.packageVersion}". Regenerate it from a known-good commit.`,
      }
    }

    const versionDelta = compareVersions(currentVersion, baselineVersion)
    if (versionDelta < 0) {
      return {
        target: target.name,
        status: "refused",
        message: `Refusing to update: package.json declares version ${packageJson.version}, older than the committed baseline's ${existingBaseline.meta.packageVersion}; regenerating now would roll the baseline backwards. Bump package.json (normally via the Version Packages PR) first.`,
      }
    }
    if (versionDelta === 0) sameVersion = existingBaseline
  }

  const extractResult = runApiExtractorForTarget(root, target)

  if (!extractResult.succeeded) {
    return {
      target: target.name,
      status: "failed",
      message: `API Extractor reported ${String(extractResult.errorCount)} error(s); see stderr above for details.`,
    }
  }

  const [apiJsonText, dtsText] = await Promise.all([
    readFile(extractResult.apiJsonFilePath, "utf8"),
    readFile(extractResult.dtsRollupFilePath, "utf8"),
  ])

  if (
    sameVersion &&
    getSha256(apiJsonText) === sameVersion.meta.apiJsonHash &&
    getSha256(dtsText) === sameVersion.meta.dtsHash
  ) {
    return {
      target: target.name,
      status: "current",
      message: `Baseline is already at version ${packageJson.version} with matching contents; nothing to do.`,
    }
  }

  const apiJsonSchemaVersion = readSchemaVersion(apiJsonText)

  await writeBaselineFiles(root, target.name, {
    apiJsonText,
    dtsText,
    packageName: packageJson.name,
    packageVersion: packageJson.version,
    apiExtractorVersion: getApiExtractorVersion(),
    apiJsonSchemaVersion,
  })

  return {
    target: target.name,
    status: "updated",
    message: sameVersion
      ? `Baseline contents refreshed at version ${packageJson.version}: the public API changed without a version bump. Review .repo-contract/api-contract/${target.name}/baseline.* and commit.`
      : `Baseline updated to version ${packageJson.version}. Review .repo-contract/api-contract/${target.name}/baseline.* and commit.`,
  }
}

/**
 * A package with no `typedoc.json` documents no TypeScript entry point, so it has no API baseline
 * to update. Only its CLI, schema and action surface remain (this repository is one). With a
 * `typedoc.json`, its entry points are the targets, and a `typedoc.json` that cannot be read is the
 * error `readTargets` reports.
 * @param root - Absolute path to the consumer's project root.
 * @returns The API-contract targets to update, possibly none.
 */
async function getApiTargets(root: string): Promise<readonly ApiContractTarget[]> {
  return existsSync(path.join(root, "typedoc.json")) ? readTargets(root) : []
}

/**
 * Factored out of the bottom-of-file CLI invocation so a test can exercise the real guardrail
 * logic in-process against a scratch fixture repository.
 * @param root - Absolute path to the consumer's project root whose baselines are being updated.
 * @returns Every target's outcome: see the file header for the full matrix.
 */
export async function runUpdateBaseline(root: string): Promise<readonly TargetUpdateOutcome[]> {
  const [packageJson, targets] = await Promise.all([readPackageJson(root), getApiTargets(root)])

  const outcomes: TargetUpdateOutcome[] = []
  for (const target of targets) {
    outcomes.push(await updateOneTarget(root, target, packageJson))
  }
  // The CLI / schema / action baseline moves with the API baselines, in the same commit.
  const surface = await runSurfaceUpdate(root)
  if (surface !== undefined) outcomes.push({ target: "surface", ...surface })
  return outcomes
}

/**
 * The command's body: updates every target and reports each outcome; `updated`/`current` on
 * stdout, `refused`/`failed` on stderr.
 * @param root - Absolute path to the consumer's project root whose baselines are being updated.
 * @param io - Where the per-target lines go.
 * @param io.stdout - Receives the line for each target that was updated or already current.
 * @param io.stderr - Receives the line for each target that was refused or failed.
 * @returns The process exit code: non-zero iff any target was refused or failed.
 */
export async function runMain(
  root: string,
  io: {
    readonly writeStdout: (text: string) => void
    readonly writeStderr: (text: string) => void
  },
): Promise<number> {
  const outcomes = await runUpdateBaseline(root)
  const lines = outcomes.map((outcome) => ({
    ok: outcome.status === "updated" || outcome.status === "current",
    text: `[${outcome.target}] ${outcome.message}\n`,
  }))
  for (const line of lines) (line.ok ? io.writeStdout : io.writeStderr)(line.text)
  return lines.every((line) => line.ok) ? 0 : 1
}

// Stryker disable BlockStatement, ConditionalExpression, CallExpression, StringLiteral, ArrowFunction, LogicalOperator, MethodExpression, ObjectLiteral: process entry point, exercised only by spawning the script
if (getIsEntryPoint(import.meta.url)) {
  process.exitCode = await runMain(process.cwd(), {
    writeStdout: (text) => process.stdout.write(text),
    writeStderr: (text) => process.stderr.write(text),
  })
}
// Stryker restore BlockStatement, ConditionalExpression, CallExpression, StringLiteral, ArrowFunction, LogicalOperator, MethodExpression, ObjectLiteral
