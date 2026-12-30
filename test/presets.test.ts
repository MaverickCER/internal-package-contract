import { describe, expect, it } from "vitest"
import { createStandardChecks } from "../checks/standard.js"
import { PRESET_NAMES, PRESETS, selectPresetChecks, listPresetIds } from "../checks/presets.js"

const IDS = Object.keys(createStandardChecks({}))

describe("presets", () => {
  it("names four presets", () => {
    expect([...PRESET_NAMES]).toEqual(["minimal", "library", "app", "docs-only"])
    expect(Object.keys(PRESETS)).toEqual([...PRESET_NAMES])
  })

  it.each(PRESET_NAMES)("%s names only checks the standard has", (name) => {
    const named = PRESETS[name].only ?? PRESETS[name].without ?? []
    for (const id of named) expect(IDS, id).toContain(id)
  })

  it("keeps the whole standard in `library`", () => {
    expect(listPresetIds("library", IDS)).toEqual(IDS)
    expect(Object.keys(selectPresetChecks("library", createStandardChecks({})))).toEqual(IDS)
  })

  it("keeps format, lint, types and tests in `minimal`", () => {
    expect(listPresetIds("minimal", IDS)).toEqual(["Lint", "Format", "Typecheck", "Tests"])
  })

  it("drops the API baseline and the packed consumer in `app`", () => {
    expect(listPresetIds("app", IDS)).toEqual(
      IDS.filter((id) => !["ApiContract", "BehaviorChanges", "PackedConsumer"].includes(id)),
    )
  })

  it("keeps the documentation checks in `docs-only`, in schedule order", () => {
    expect(listPresetIds("docs-only", IDS)).toEqual(
      IDS.filter((id) => PRESETS["docs-only"].only?.includes(id)),
    )
    expect(listPresetIds("docs-only", IDS)).toHaveLength(PRESETS["docs-only"].only?.length ?? -1)
  })

  it("drops a wait on a check the preset left out, and keeps the others", () => {
    const app = selectPresetChecks("app", createStandardChecks({})) as Record<
      string,
      { dependsOn?: readonly string[] }
    >
    expect(Object.keys(app)).toEqual(listPresetIds("app", IDS))
    expect(app["DocComments"]?.dependsOn).toEqual([])
    expect(app["BenchmarkCoverage"]?.dependsOn).toEqual([])
    expect(app["Crap"]?.dependsOn).toEqual(["Coverage"])
    expect(app["TypeResolution"]?.dependsOn).toEqual(["Tests"])
  })

  it("throws on an unknown preset, naming the ones that exist", () => {
    expect(() => listPresetIds("tiny", IDS)).toThrow(
      "Unknown preset: tiny. Use one of: minimal, library, app, docs-only.",
    )
  })

  it("throws when a preset names a check the registry lacks, saying what to do", () => {
    expect(() => listPresetIds("minimal", ["Lint"])).toThrow(
      /Preset minimal names a check that is not in the standard: Format, Typecheck, Tests\. Pick the checks from Object\.keys\(createStandardChecks\(process\.env\)\)\./,
    )
  })
})
