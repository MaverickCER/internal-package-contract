import { describe, expect, it } from "vitest"
import type { NormalizedMember } from "../scripts/api-contract/model-normalizer.js"
import { detectSchemaVersionDrift } from "../scripts/api-contract/schema-version-consistency.js"

const getInterfaceOf = (name: string, extra: Partial<NormalizedMember> = {}): NormalizedMember => ({
  canonicalReference: `fx!${name}:interface`,
  name,
  scopedName: name,
  kind: "Interface",
  isTopLevelExport: true,
  releaseTag: "public",
  isDeprecated: false,
  ...extra,
})

const getChild = (
  parent: string,
  name: string,
  type: string,
  extra: Partial<NormalizedMember> = {},
): NormalizedMember => ({
  canonicalReference: `fx!${parent}#${name}:member`,
  name,
  scopedName: `${parent}.${name}`,
  kind: "PropertySignature",
  parentCanonicalReference: `fx!${parent}:interface`,
  isTopLevelExport: false,
  releaseTag: "public",
  isDeprecated: false,
  propertyTypeExcerptText: type,
  ...extra,
})

const getToMap = (members: readonly NormalizedMember[]) =>
  new Map(members.map((m) => [m.canonicalReference, m]))
const getDrift = (baseline: readonly NormalizedMember[], current: readonly NormalizedMember[]) =>
  detectSchemaVersionDrift(getToMap(baseline), getToMap(current))

const getVersioned = (
  name = "Doc",
  version = "1",
  extra: NormalizedMember[] = [],
  file?: string,
) => [
  getInterfaceOf(name, file ? { fileUrlPath: file } : {}),
  getChild(name, "version", version),
  ...extra,
]

describe("detectSchemaVersionDrift()", () => {
  it("reports a changed shape under an unchanged version literal, counting each kind of change", () => {
    const baseline = getVersioned("Doc", "1", [
      getChild("Doc", "gone1", "string"),
      getChild("Doc", "gone2", "string"),
      getChild("Doc", "kept1", "string"),
      getChild("Doc", "kept2", "string"),
      getChild("Doc", "kept3", "string"),
      getChild("Doc", "same", "string"),
    ])
    const current = getVersioned("Doc", "1", [
      getChild("Doc", "new1", "string"),
      getChild("Doc", "kept1", "number"),
      getChild("Doc", "kept2", "number"),
      getChild("Doc", "kept3", "number"),
      getChild("Doc", "same", "string"),
    ])
    expect(getDrift(baseline, current)).toEqual([
      {
        id: "fx!Doc:interface#schema-version-literal",
        path: "Doc",
        kind: "schema-version-literal-stale",
        compatibility: "breaking",
        explanation:
          "Doc changed shape (6 member(s) added/removed/changed) but its `version` literal is still 1; bump it to reflect the new schema shape.",
      },
    ])
  })

  it("counts a lone addition, removal or change as one", () => {
    const base = [getChild("Doc", "a", "string")]
    const count = (current: NormalizedMember[]) =>
      getDrift(
        getVersioned("Doc", "1", base),
        getVersioned("Doc", "1", current),
      )[0]?.explanation.match(/\((\d+) member/)?.[1]
    expect(count([...base, getChild("Doc", "b", "string")])).toBe("1")
    expect(count([])).toBe("1")
    expect(count([getChild("Doc", "a", "number")])).toBe("1")
  })

  it("names the file the interface lives in", () => {
    const result = getDrift(
      getVersioned("Doc", "1", [], "src/doc.ts"),
      getVersioned("Doc", "1", [getChild("Doc", "x", "string")], "src/doc.ts"),
    )
    expect(result[0]?.explanation).toBe(
      "Doc in src/doc.ts changed shape (1 member(s) added/removed/changed) but its `version` literal is still 1; bump it to reflect the new schema shape.",
    )
  })

  it("is silent when the literal moved, nothing else changed, or only a file moved", () => {
    expect(
      getDrift(
        getVersioned("Doc", "1"),
        getVersioned("Doc", "2", [getChild("Doc", "x", "string")]),
      ),
    ).toEqual([])
    expect(
      getDrift(
        getVersioned("Doc", "1", [getChild("Doc", "x", "string")]),
        getVersioned("Doc", "1", [getChild("Doc", "x", "string")]),
      ),
    ).toEqual([])
    expect(
      getDrift(
        getVersioned("Doc", "1", [getChild("Doc", "x", "string", { fileUrlPath: "a.ts" })]),
        getVersioned("Doc", "1", [getChild("Doc", "x", "string", { fileUrlPath: "b.ts" })]),
      ),
    ).toEqual([])
  })

  it("recognises string and negative numeric literals as version literals, and nothing wider", () => {
    for (const literal of ['"v1"', "'v1'", "-1", "12"]) {
      const result = getDrift(
        getVersioned("Doc", literal),
        getVersioned("Doc", literal, [getChild("Doc", "x", "string")]),
      )
      expect(result, literal).toHaveLength(1)
      expect(result[0]?.explanation, literal).toContain(`is still ${literal};`)
    }
    for (const type of ["number", "string", "1.5", "1 | 2", '"a" | "b"', ""]) {
      expect(
        getDrift(
          getVersioned("Doc", type),
          getVersioned("Doc", type, [getChild("Doc", "x", "string")]),
        ),
        type,
      ).toEqual([])
    }
  })

  it("only treats a member named exactly version as the version literal", () => {
    const getNamed = (name: string) => [getInterfaceOf("Doc"), getChild("Doc", name, "1")]
    expect(
      getDrift(getNamed("versions"), [...getNamed("versions"), getChild("Doc", "x", "string")]),
    ).toEqual([])
    expect(getDrift(getNamed("ver"), [...getNamed("ver"), getChild("Doc", "x", "string")])).toEqual(
      [],
    )
  })

  it("skips a member with no property type, however it is named", () => {
    const getNoType = (extra: NormalizedMember[]) => [
      getInterfaceOf("Doc"),
      getChild("Doc", "version", "1", { propertyTypeExcerptText: undefined }),
      ...extra,
    ]
    expect(getDrift(getNoType([]), getNoType([getChild("Doc", "x", "string")]))).toEqual([])
  })

  it("needs the interface in both snapshots, as an interface, with the version literal on both sides", () => {
    const getAsClass = (members: NormalizedMember[]) =>
      members.map((m) => (m.kind === "Interface" ? { ...m, kind: "Class" } : m))
    const grown = getVersioned("Doc", "1", [getChild("Doc", "x", "string")])
    expect(getDrift(getAsClass(getVersioned("Doc", "1")), getAsClass(grown))).toEqual([])
    expect(getDrift(getVersioned("Doc", "1"), getAsClass(grown))).toEqual([])
    expect(getDrift(getAsClass(getVersioned("Doc", "1")), grown)).toEqual([])
    expect(getDrift([], grown)).toEqual([])
    expect(getDrift(getVersioned("Doc", "1"), grown)).toHaveLength(1)

    const noVersion = [getInterfaceOf("Doc"), getChild("Doc", "y", "string")]
    expect(getDrift(noVersion, grown)).toEqual([])
    expect(
      getDrift(getVersioned("Doc", "1"), [...noVersion, getChild("Doc", "x", "string")]),
    ).toEqual([])
    expect(getDrift(noVersion, [...noVersion, getChild("Doc", "x", "string")])).toEqual([])
  })

  it("sorts by id", () => {
    const getGrown = (name: string) => getVersioned(name, "1", [getChild(name, "x", "string")])
    const result = getDrift(
      [...getVersioned("Zed"), ...getVersioned("Alpha")],
      [...getGrown("Zed"), ...getGrown("Alpha")],
    )
    expect(result.map((change) => change.path)).toEqual(["Alpha", "Zed"])
  })
})
