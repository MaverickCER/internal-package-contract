// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/**
 * Named presets: which of the standard's checks a package runs. `library` is the whole standard.
 * The others are lists of check ids, tested against the real registry in `test/presets.test.ts`.
 *
 * ```ts
 * import { createStandardChecks } from "@maverickcer/internal-package-contract/checks/standard"
 * import { selectPresetChecks } from "@maverickcer/internal-package-contract/checks/presets"
 *
 * export default defineRepoContract({ ...rest, checks: selectPresetChecks("minimal", createStandardChecks(process.env)) })
 * ```
 *
 * A check that waits on a check the preset leaves out loses that wait; it still runs.
 */
import type * as Standard from "./standard.js"

/** A preset: the ids it keeps (`only`), or the ids it drops from the standard (`without`). */
export interface Preset {
  readonly only?: readonly string[]
  readonly without?: readonly string[]
}

/** The preset names, in the order the README lists them. */
export const PRESET_NAMES = ["minimal", "library", "app", "docs-only"] as const

/** One of {@link PRESET_NAMES}. */
export type PresetName = (typeof PRESET_NAMES)[number]

/**
 * What each preset keeps.
 * - `minimal`: format, lint, types and tests.
 * - `library`: the whole standard, for a package that publishes.
 * - `app`: the standard without the API baseline (`ApiContract`), the changeset a changed behavior needs
 *   (`BehaviorChanges`) and the packed-tarball install (`PackedConsumer`), the three checks about what a consumer of
 *   the package gets.
 * - `docs-only`: the README, the Markdown, its links and its prose.
 */
export const PRESETS: Readonly<Record<PresetName, Preset>> = {
  minimal: { only: ["Format", "Lint", "Typecheck", "Tests"] },
  library: {},
  app: { without: ["ApiContract", "BehaviorChanges", "PackedConsumer"] },
  "docs-only": {
    only: [
      "Format",
      "DocsMarkdown",
      "DocsLinks",
      "DocsFragments",
      "Prose",
      "ReadmeStructure",
      "GeneratedRegions",
      "LandingPage",
    ],
  },
}

/**
 * The standard's factory, as the message below names it. A type-only reference: `satisfies` fails the typecheck here
 * (TS1360) when the function is renamed, and nothing of checks/standard.ts is loaded at run time.
 */
const STANDARD_FACTORY = "createStandardChecks" satisfies keyof typeof Standard

/**
 * @param name - a preset name.
 * @param available - the ids of the checks to choose from, in schedule order.
 * @returns the ids the preset keeps, in the order of `available`.
 * @throws if `name` is not a preset, naming the ones that exist, or if the preset names an id that
 *   `available` lacks, naming it.
 */
export function listPresetIds(name: string, available: readonly string[]): string[] {
  if (!Object.hasOwn(PRESETS, name)) {
    throw new Error(`Unknown preset: ${name}. Use one of: ${PRESET_NAMES.join(", ")}.`)
  }
  const preset = PRESETS[name as PresetName]
  const named = preset.only ?? preset.without ?? []
  const missing = named.filter((id) => !available.includes(id))
  if (missing.length > 0) {
    throw new Error(
      `Preset ${name} names a check that is not in the standard: ${missing.join(", ")}. Pick the checks from Object.keys(${STANDARD_FACTORY}(process.env)).`,
    )
  }
  return available.filter((id) =>
    preset.only === undefined ? !named.includes(id) : named.includes(id),
  )
}

/**
 * @param name - a preset name.
 * @param checks - the checks to choose from, such as `createStandardChecks(process.env)`, in schedule order.
 * @returns the preset's checks in the same order. A `dependsOn` entry that names a check the preset
 *   left out is dropped.
 * @throws as {@link listPresetIds} does.
 */
export function selectPresetChecks<T extends object>(
  name: string,
  checks: Record<string, T>,
): Record<string, T> {
  const kept = new Set(listPresetIds(name, Object.keys(checks)))
  return Object.fromEntries(
    Object.entries(checks)
      .filter(([id]) => kept.has(id))
      .map(([id, check]) => {
        // Only some checks wait on another, so the field is read from the check as it may be.
        const { dependsOn } = check as { readonly dependsOn?: readonly string[] }
        return [
          id,
          dependsOn === undefined
            ? check
            : { ...check, dependsOn: dependsOn.filter((dep) => kept.has(dep)) },
        ]
      }),
  )
}
