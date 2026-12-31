// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The script behind the `ApiContract` check; checks/api-contract.ts runs it with `tsx` and `--release-tag=public`.
//
// It reads the consumer's `typedoc.json` entry points (one target each, see targets.ts), the built declarations
// under `dist/.dts/` that API Extractor needs, each target's committed baseline under
// `.repo-contract/api-contract/<target>/` as git `HEAD` has it, `package.json`, and the pending `.changeset/*.md`.
//
// Only the JSON evidence goes to stdout, so the check can parse it. Everything API Extractor prints is sent to
// stderr by extractor-adapter.ts.
//
// A target with no baseline yet gets one written now and reports `initialBaseline`. Every other target is
// classified: the public-API diff, the release level it requires, and whether the branch's changesets declare it.
// A `version` literal left unchanged while its interface changed makes the target `breaking`; no record or
// setting opts out of that rule (schema-version-consistency.ts). Below 1.0.0 a breaking change requires only
// `minor` and a widening change only `patch` (levels.ts). Changes below the `--release-tag` floor are
// reported for information and never change the verdict.
//
// This script decides nothing. The pass, warn or fail verdict is the policy's, in checks/api-contract.ts.

import { readFile, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"

import type { ApiItem, Excerpt } from "@microsoft/api-extractor-model"
import {
  ApiParameterListMixin,
  ApiPropertyItem,
  ApiReturnTypeMixin,
  ApiTypeAlias,
  ApiVariable,
} from "@microsoft/api-extractor-model"

import {
  getBaselinesAtHead,
  readBaseline,
  readPackageJson,
  readSchemaVersion,
  getSha256,
  writeBaselineFiles,
} from "./baseline-store.js"
import type { AssignabilityQuery, ResolveAssignability } from "./compatibility-classifier.js"
import { classifyContractChanges } from "./compatibility-classifier.js"
import { getDeclaredLevelFromChangesets } from "./changesets.js"
import { getMaxLevel, rankAtLeast, getRequiredLevelFor } from "./levels.js"
import type {
  ApiContractEvidence,
  ApiContractSnapshot,
  ApiContractTargetResult,
  ContractImpact,
  RequiredReleaseLevel,
} from "./evidence-types.js"
import {
  getApiExtractorVersion,
  loadApiModel,
  removeCurrentApi,
  runApiExtractorForTarget,
} from "./extractor-adapter.js"
import type { ReleaseTagLevel } from "./model-normalizer.js"
import { normalizeApiPackage } from "./model-normalizer.js"
import { getRemovalsWithoutDeprecation } from "./deprecation.js"
import { detectSchemaVersionDrift } from "./schema-version-consistency.js"
import { computeMinimumRequiredVersion, parseVersion } from "./semver.js"
import { summarizeChanges, summarizeInitialBaseline } from "./summarize-changes.js"
import type { ApiContractTarget } from "./targets.js"
import { readTargets } from "./targets.js"
import { getBaselinesEditedWithoutRelease } from "../baseline-guard.mjs"
import {
  buildItemIndex,
  buildReferenceIndex,
  checkAssignability,
  getFreeTypeParameterNamesFor,
} from "./type-assignability.js"
import { getIsEntryPoint } from "../entry-point.mjs"

const RELEASE_TAG_FLAG = "--release-tag="

/**
 * @param argv - The command-line arguments to scan.
 * @returns The `--release-tag` argument's value if it's "beta" or "alpha", otherwise "public".
 */
export function parseReleaseTagArg(argv: readonly string[]): ReleaseTagLevel {
  const value = argv.find((arg) => arg.startsWith(RELEASE_TAG_FLAG))?.slice(RELEASE_TAG_FLAG.length)
  return value === "beta" || value === "alpha" ? value : "public"
}

/**
 * @param item - The API item (baseline or current side) to read a type excerpt from.
 * @param position - Which type-bearing position on `item` to read.
 * @param parameterIndex - The parameter's index, required when `position` is "parameter".
 * @returns The excerpt at that position, or `undefined` if `item` doesn't carry one there.
 */
function getExcerptForPosition(
  item: ApiItem,
  position: AssignabilityQuery["position"],
  parameterIndex: number | undefined,
): Excerpt | undefined {
  switch (position) {
    case "parameter":
      return ApiParameterListMixin.isBaseClassOf(item)
        ? item.parameters[Number(parameterIndex)]?.parameterTypeExcerpt
        : undefined
    case "return":
      return ApiReturnTypeMixin.isBaseClassOf(item) ? item.returnTypeExcerpt : undefined
    case "property":
      return item instanceof ApiPropertyItem ? item.propertyTypeExcerpt : undefined
    case "variable":
      return item instanceof ApiVariable ? item.variableTypeExcerpt : undefined
    default:
      return item instanceof ApiTypeAlias ? item.typeExcerpt : undefined
  }
}

/**
 * `ApiModel.loadPackage` only accepts a file path: the committed baseline text (read from git
 * HEAD, never the working tree) is written to a scratch temp file outside the repo, loaded, then
 * removed.
 * @param text - The baseline's raw API JSON text, as read from git `HEAD`.
 * @returns The loaded model's `ApiPackage`.
 */
async function loadPackageFromText(text: string) {
  const tmpPath = path.join(
    os.tmpdir(),
    `ipc-api-contract-baseline-${String(process.pid)}-${String(Date.now())}.api.json`,
  )
  await writeFile(tmpPath, text)
  try {
    return loadApiModel(tmpPath).pkg
  } finally {
    await rm(tmpPath)
  }
}

/** Everything an assignability query is answered from: both sides' declarations and indexes. */
export interface AssignabilityResolverContext {
  readonly baselineDts: string
  readonly currentDts: string
  readonly baselineRefIndex: ReadonlyMap<string, string>
  readonly currentRefIndex: ReadonlyMap<string, string>
  readonly baselineItemIndex: ReadonlyMap<string, ApiItem>
  readonly currentItemIndex: ReadonlyMap<string, ApiItem>
}

/**
 * Answers one classifier question (is the old type assignable to the new one, or the reverse)
 * by locating both sides' type excerpts and handing them to the TypeChecker probe.
 * @param context - Both sides' declaration text and reference/item indexes.
 * @param query - The classifier's question: which two items, which type position, which direction.
 * @returns The probe's verdict, or `"unknown"` when either side's item or type excerpt cannot be found.
 */
export function resolveAssignabilityQuery(
  context: AssignabilityResolverContext,
  query: AssignabilityQuery,
): ReturnType<ResolveAssignability> {
  const getSide = (item: ApiItem | undefined) => {
    if (item === undefined) return undefined
    const excerpt = getExcerptForPosition(item, query.position, query.parameterIndex)
    return excerpt && { excerpt, typeParameters: getFreeTypeParameterNamesFor(item) }
  }
  const before = getSide(context.baselineItemIndex.get(query.oldCanonicalReference))
  const after = getSide(context.currentItemIndex.get(query.newCanonicalReference))
  if (!before || !after) return "unknown"

  return checkAssignability(
    {
      baselineDts: context.baselineDts,
      currentDts: context.currentDts,
      baselineRefIndex: context.baselineRefIndex,
      currentRefIndex: context.currentRefIndex,
      oldExcerpt: before.excerpt,
      newExcerpt: after.excerpt,
      freeTypeParameterNames: new Set([...before.typeParameters, ...after.typeParameters]),
    },
    query.direction,
  )
}

/**
 * Runs the full comparison for one target: extracts the current contract, reads (or bootstraps)
 * its committed baseline, and (unless this is the initial baseline) classifies every change.
 * @param root - Absolute path to the consumer's project root; must contain a built `dist/` and `tsconfig.json`.
 * @param releaseTag - The minimum release tag (`public`/`beta`/`alpha`) to include in the comparison.
 * @param target - The entry point being compared (see targets.ts).
 * @param packageName - The consumer's own `package.json` `name`, recorded on this target's snapshot.
 * @returns This target's complete result.
 */
async function runSingleTargetCheck(
  root: string,
  releaseTag: ReleaseTagLevel,
  target: ApiContractTarget,
  packageJson: { readonly name: string; readonly version: string },
): Promise<ApiContractTargetResult> {
  const extractResult = runApiExtractorForTarget(root, target)

  if (!extractResult.succeeded) {
    throw new Error(
      `API Extractor reported ${String(extractResult.errorCount)} error(s) for target "${target.name}"; see stderr above for details. Fix the reported errors, then run the check again.`,
    )
  }

  const [currentApiJsonText, currentDtsText] = await Promise.all([
    readFile(extractResult.apiJsonFilePath, "utf8"),
    readFile(extractResult.dtsRollupFilePath, "utf8"),
  ])
  const { pkg: currentPkg } = loadApiModel(extractResult.apiJsonFilePath)
  const apiExtractorVersion = getApiExtractorVersion()

  const currentSnapshot: ApiContractSnapshot = {
    packageName: packageJson.name,
    apiExtractorVersion,
    apiJsonSchemaVersion: readSchemaVersion(currentApiJsonText),
    apiJsonHash: getSha256(currentApiJsonText),
    apiReportPath: path.relative(root, extractResult.apiReportFilePath),
  }

  const baseline = await readBaseline(root, target.name)

  if (!baseline) {
    await writeBaselineFiles(root, target.name, {
      apiJsonText: currentApiJsonText,
      dtsText: currentDtsText,
      packageName: packageJson.name,
      packageVersion: packageJson.version,
      apiExtractorVersion,
      apiJsonSchemaVersion: currentSnapshot.apiJsonSchemaVersion,
    })

    return {
      target: target.name,
      initialBaseline: true,
      current: currentSnapshot,
      diff: [],
      lowerTierDiff: [],
      impact: "unchanged",
      requiredLevel: "none",
      minimumRequiredVersion: "0.1.0",
      summary: summarizeInitialBaseline(),
    }
  }

  const baselinePkg = await loadPackageFromText(baseline.apiJsonText)

  const currentNormalized = normalizeApiPackage(currentPkg, releaseTag)
  const baselineNormalized = normalizeApiPackage(baselinePkg, releaseTag)

  const currentRefIndex = buildReferenceIndex(currentPkg)
  const baselineRefIndex = buildReferenceIndex(baselinePkg)
  const currentItemIndex = buildItemIndex(currentPkg)
  const baselineItemIndex = buildItemIndex(baselinePkg)

  const resolveAssignability: ResolveAssignability = (query) =>
    resolveAssignabilityQuery(
      {
        baselineDts: baseline.dtsText,
        currentDts: currentDtsText,
        baselineRefIndex,
        currentRefIndex,
        baselineItemIndex,
        currentItemIndex,
      },
      query,
    )

  const { changes: classifierChanges, impact: classifierImpact } = classifyContractChanges(
    baselineNormalized,
    currentNormalized,
    { resolveAssignability },
  )
  const schemaVersionChanges = detectSchemaVersionDrift(baselineNormalized, currentNormalized)
  const diff = [...classifierChanges, ...schemaVersionChanges].sort((a, b) =>
    a.id.localeCompare(b.id),
  )

  // Informational-only pass at the lowest threshold (admits every release tier), so changes below
  // this target's own --release-tag floor aren't silently invisible. Never affects
  // impact/requiredLevel/minimumRequiredVersion below: those are derived from `diff` alone.
  const { changes: allTierChanges } = classifyContractChanges(
    normalizeApiPackage(baselinePkg, "internal"),
    normalizeApiPackage(currentPkg, "internal"),
    { resolveAssignability },
  )
  const publicIds = new Set(diff.map((change) => change.id))
  const lowerTierDiff = allTierChanges.filter((change) => !publicIds.has(change.id))

  const impact: ContractImpact = schemaVersionChanges.length > 0 ? "breaking" : classifierImpact
  const baselineVersion = parseVersion(baseline.meta.packageVersion)

  // Below 1.0.0 the required level is deflated: see `getRequiredLevelFor`.
  const preOne = parseVersion(packageJson.version)?.major === 0

  // A compatible change widens the public surface when it adds an export, member, overload or enum
  // member (`*-added`). A compatible `release-tag-changed` widens it too. Being compatible, it can
  // only mean a widened tag (`@beta` -> `@public`, for example), which newly exposes API.
  const widensSurface = diff.some(
    (change) => change.kind.endsWith("-added") || change.kind === "release-tag-changed",
  )
  const requiredLevel = getRequiredLevelFor(impact, widensSurface, preOne)

  const minimumRequiredVersion =
    requiredLevel === undefined
      ? undefined
      : computeMinimumRequiredVersion(baselineVersion, requiredLevel)

  const summary = summarizeChanges(diff, impact, false)
  const undeprecated = getRemovalsWithoutDeprecation(diff, baselineNormalized)

  return {
    target: target.name,
    initialBaseline: false,
    baseline: {
      packageName: baseline.meta.packageName,
      apiExtractorVersion: baseline.meta.apiExtractorVersion,
      apiJsonSchemaVersion: baseline.meta.apiJsonSchemaVersion,
      apiJsonHash: baseline.meta.apiJsonHash,
    },
    current: currentSnapshot,
    diff,
    lowerTierDiff,
    impact,
    requiredLevel,
    minimumRequiredVersion,
    baselineVersion: baseline.meta.packageVersion,
    summary,
    ...(undeprecated.length > 0 ? { removedWithoutDeprecation: undeprecated } : {}),
  }
}

/**
 * The check's full logic, factored out of the bottom-of-file script invocation so an integration
 * test can exercise the complete real path (source -> API Extractor -> API JSON -> historical
 * comparison -> evidence) in-process against a scratch fixture repository.
 * @param root - Path to the consumer's project folder; must contain `dist/` (already built), `tsconfig.json`, and `typedoc.json` (targets.ts's source of entry points).
 * @param releaseTag - The minimum release tag (`public`/`beta`/`alpha`) to include in the comparison.
 * @returns The complete evidence for this run: every target's snapshot/diff/impact/required level, the aggregate required level, and what the branch's changesets declare vs. that requirement.
 */
export async function runApiContractCheck(
  root: string,
  releaseTag: ReleaseTagLevel,
): Promise<ApiContractEvidence> {
  const [packageJson, targets] = await Promise.all([readPackageJson(root), readTargets(root)])

  const preOneRoot = parseVersion(packageJson.version)?.major === 0
  const targetResults: ApiContractTargetResult[] = []
  // Sequential, not `Promise.all`. Each target calls API Extractor's programmatic API, which
  // mutates shared compiler-host state, so two runs in one process are unsafe. The
  // report-targets.ts script in repo-contract looped its multi-target extraction for the same
  // reason.
  // Every target's last `current.*` goes first: a target that throws stops the loop, and a later
  // target's old file would otherwise be what BenchmarkCoverage reads.
  for (const target of targets) removeCurrentApi(root, target)
  for (const target of targets) {
    targetResults.push(await runSingleTargetCheck(root, releaseTag, target, packageJson))
  }

  // The aggregate required level across every target. "unknown" targets fold in by the same
  // worst-case rule a single target's impact ranking uses. See the doc comment on
  // `ApiContractEvidence.requiredLevel` in evidence-types.ts.
  const knownTargets = targetResults.filter((result) => result.impact !== "unknown")
  let requiredLevel = knownTargets
    .map((result) => result.requiredLevel)
    .reduce<RequiredReleaseLevel | undefined>(
      (worst, level) => getMaxLevel(worst, level),
      undefined,
    )
  if (
    knownTargets.length < targetResults.length &&
    requiredLevel !== (preOneRoot ? "minor" : "major")
  ) {
    requiredLevel = undefined
  }

  // All targets share one package.json version; pick baselineVersion from any target that has a
  // historical baseline (they should all agree) to compute the one minimumRequiredVersion.
  const baselineVersionText = targetResults.find(
    (result) => !result.initialBaseline,
  )?.baselineVersion
  const minimumRequiredVersion =
    requiredLevel === undefined
      ? undefined
      : computeMinimumRequiredVersion(
          baselineVersionText !== undefined ? parseVersion(baselineVersionText) : undefined,
          requiredLevel,
        )

  const { changesetCount, declaredLevel } = await getDeclaredLevelFromChangesets(
    root,
    packageJson.name,
  )

  const summary = targetResults.map((result) => `[${result.target}] ${result.summary}`).join("\n\n")

  // A version bump never declares a level on its own. Against a baseline the last release did not
  // refresh, any version past the minimum would excuse every later break. So a baseline recording
  // another version than package.json is reported, and the policy fails on it.
  const staleBaselines = targetResults
    .filter((result) => !result.initialBaseline && result.baselineVersion !== packageJson.version)
    .map((result) => `${result.target}@${String(result.baselineVersion)}`)

  // A baseline moves with a release. One this branch rewrote while keeping the base branch's version would
  // hide the branch's own API change; scripts/baseline-guard.mjs says which, against the merge base.
  const editedBaselines = getBaselinesEditedWithoutRelease({
    cwd: root,
    version: packageJson.version,
    baselines: await getBaselinesAtHead(root, targets),
  }).edited

  const removedWithoutDeprecation = targetResults.flatMap((result) =>
    (result.removedWithoutDeprecation ?? []).map((name) => `[${result.target}] ${name}`),
  )

  return {
    currentVersion: packageJson.version,
    targets: targetResults,
    requiredLevel,
    minimumRequiredVersion,
    summary,
    staleBaselines,
    editedBaselines,
    ...(removedWithoutDeprecation.length > 0 ? { removedWithoutDeprecation } : {}),
    changesets: {
      changesetCount,
      declaredLevel,
      satisfied: requiredLevel === undefined ? null : rankAtLeast(declaredLevel, requiredLevel),
    },
  }
}

/**
 * The script body: runs the check against `cwd` and writes its JSON evidence; and nothing else.
 * @param argv - The command-line arguments (`--release-tag=` is the only one read).
 * @param cwd - The consumer's project root.
 * @param write - Where the JSON evidence goes (stdout, when run as a script).
 */
export async function runMain(
  argv: readonly string[],
  cwd: string,
  write: (text: string) => void,
): Promise<void> {
  write(JSON.stringify(await runApiContractCheck(cwd, parseReleaseTagArg(argv))))
}

// Stryker disable BlockStatement, ConditionalExpression, CallExpression, StringLiteral, ArrowFunction, MethodExpression: process entry point, exercised only by spawning the script
if (getIsEntryPoint(import.meta.url)) {
  await runMain(process.argv, process.cwd(), (text) => process.stdout.write(text))
}
// Stryker restore BlockStatement, ConditionalExpression, CallExpression, StringLiteral, ArrowFunction, MethodExpression
