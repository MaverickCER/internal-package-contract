import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { readApiContractOptions, evaluateApiContractPolicy } from "../checks/api-contract.js"
import { getRemovalsWithoutDeprecation } from "../scripts/api-contract/deprecation.js"
import type {
  ApiContractChange,
  ApiContractEvidence,
} from "../scripts/api-contract/evidence-types.js"
import type { NormalizedMember } from "../scripts/api-contract/model-normalizer.js"

const getMember = (
  canonicalReference: string,
  over: Partial<NormalizedMember> = {},
): NormalizedMember => ({
  canonicalReference,
  name: canonicalReference,
  scopedName: canonicalReference,
  kind: "Function",
  isTopLevelExport: true,
  releaseTag: "public",
  isDeprecated: false,
  ...over,
})
const getRemoval = (
  reference: string,
  kind: ApiContractChange["kind"] = "export-removed",
): ApiContractChange => ({
  id: `${reference}#${kind}`,
  path: reference,
  kind,
  compatibility: "breaking",
  explanation: `Removed ${reference}.`,
})
const getBaselineOf = (...members: NormalizedMember[]) =>
  new Map(members.map((entry) => [entry.canonicalReference, entry]))

describe("getRemovalsWithoutDeprecation", () => {
  it("names no change that is not a removal, even for a member the last release did not deprecate", () => {
    const baseline = getBaselineOf(getMember("old"))
    expect(
      getRemovalsWithoutDeprecation([getRemoval("old", "return-type-changed")], baseline),
    ).toEqual([])
  })

  it("names a removed member the last release did not deprecate", () => {
    const baseline = getBaselineOf(getMember("old"), getMember("older", { isDeprecated: true }))
    expect(
      getRemovalsWithoutDeprecation([getRemoval("old"), getRemoval("older")], baseline),
    ).toEqual(["old"])
  })

  it("counts a deprecated parent as deprecating what it holds", () => {
    const baseline = getBaselineOf(
      getMember("Klass", { kind: "Class", isDeprecated: true }),
      getMember("Klass.run", {
        kind: "Method",
        parentCanonicalReference: "Klass",
        isTopLevelExport: false,
      }),
      getMember("Other", { kind: "Class" }),
      getMember("Other.run", {
        kind: "Method",
        parentCanonicalReference: "Other",
        isTopLevelExport: false,
      }),
    )
    const diff = [
      getRemoval("Klass.run", "property-removed"),
      getRemoval("Other.run", "property-removed"),
    ]
    expect(getRemovalsWithoutDeprecation(diff, baseline)).toEqual(["Other.run"])
  })

  it("covers enum members and ignores changes that remove nothing", () => {
    const baseline = getBaselineOf(
      getMember("E.A", { kind: "EnumMember", isTopLevelExport: false }),
    )
    const diff = [
      getRemoval("E.A", "enum-member-removed"),
      { ...getRemoval("x"), kind: "deprecation-changed" as const },
    ]
    expect(getRemovalsWithoutDeprecation(diff, baseline)).toEqual(["E.A"])
  })

  it("stops on a loop of parents", () => {
    const baseline = getBaselineOf(
      getMember("a", { parentCanonicalReference: "b" }),
      getMember("b", { parentCanonicalReference: "a" }),
    )
    expect(getRemovalsWithoutDeprecation([getRemoval("a")], baseline)).toEqual(["a"])
  })
})

const getEvidence = (over: Partial<ApiContractEvidence> = {}): ApiContractEvidence => ({
  currentVersion: "0.3.0",
  targets: [],
  requiredLevel: "minor",
  minimumRequiredVersion: "0.4.0",
  summary: "[index] 1 breaking change.",
  staleBaselines: [],
  editedBaselines: [],
  changesets: { changesetCount: 1, declaredLevel: "minor", satisfied: true },
  ...over,
})

describe("ApiContract and the deprecation path", () => {
  it("fails a removal no release deprecated, naming it and the way out", () => {
    const result = evaluateApiContractPolicy({
      evidence: getEvidence({ removedWithoutDeprecation: ["[index] old", "[cli] gone"] }),
    })
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      "removes 2 member(s) that the last release did not mark `@deprecated`",
    )
    expect(result.rationale).toContain("- `[index] old`")
    expect(result.rationale).toContain("- `[cli] gone`")
    expect(result.rationale).toContain("add a `@deprecated` tag to each that names its replacement")
    expect(result.rationale).toContain('"requireDeprecation": false')
    expect(result.rationale?.split("\n").slice(3, 5)).toEqual([
      "",
      "A removal follows a release that deprecates the member, so users see the notice first.",
    ])
  })

  it("fails even when the changeset declares the break", () => {
    const result = evaluateApiContractPolicy({
      evidence: getEvidence({
        removedWithoutDeprecation: ["[index] old"],
        changesets: { changesetCount: 1, declaredLevel: "major", satisfied: true },
      }),
    })
    expect(result.outcome).toBe("fail")
  })

  it("passes a deprecated member's removal, and a package that opted out", () => {
    expect(evaluateApiContractPolicy({ evidence: getEvidence() }).outcome).toBe("pass")
    expect(
      evaluateApiContractPolicy({
        evidence: getEvidence({ removedWithoutDeprecation: ["[index] old"] }),
        requireDeprecation: false,
      }).outcome,
    ).toBe("pass")
  })
})

describe("readApiContractOptions", () => {
  let dir: string | undefined
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
    dir = undefined
  })
  const getManifest = (body: unknown): string => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-api-options-"))
    writeFileSync(path.join(dir, "package.json"), JSON.stringify(body))
    return dir
  }

  it("turns the rule off only for the boolean false", () => {
    const off = { "internal-package-contract": { apiContract: { requireDeprecation: false } } }
    expect(readApiContractOptions(getManifest(off))).toEqual({ requireDeprecation: false })
    for (const value of ["false", 0, null, true]) {
      const other = { "internal-package-contract": { apiContract: { requireDeprecation: value } } }
      expect(readApiContractOptions(getManifest(other))).toEqual({})
    }
    for (const none of [{}, null, { "internal-package-contract": {} }])
      expect(readApiContractOptions(getManifest(none))).toEqual({})
  })

  it("leaves the rule on when package.json is missing or not JSON", () => {
    const empty = mkdtempSync(path.join(tmpdir(), "ipc-api-options-"))
    dir = empty
    expect(readApiContractOptions(empty)).toEqual({})
    writeFileSync(path.join(empty, "package.json"), "{")
    expect(readApiContractOptions(empty)).toEqual({})
  })
})
