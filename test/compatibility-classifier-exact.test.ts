import { describe, expect, it } from "vitest"
import type { AssignabilityQuery } from "../scripts/api-contract/compatibility-classifier.js"
import { classifyContractChanges } from "../scripts/api-contract/compatibility-classifier.js"
import type { NormalizedMember } from "../scripts/api-contract/model-normalizer.js"

type Overrides = Partial<NormalizedMember> & { readonly canonicalReference: string }

const getMember = (overrides: Overrides): NormalizedMember => ({
  name: overrides.canonicalReference,
  scopedName: overrides.canonicalReference,
  kind: "Property",
  isTopLevelExport: false,
  releaseTag: "public",
  isDeprecated: false,
  ...overrides,
})

const getToMap = (members: readonly NormalizedMember[]) =>
  new Map(members.map((entry) => [entry.canonicalReference, entry]))

function classify(
  baseline: readonly NormalizedMember[],
  current: readonly NormalizedMember[],
  answer: "compatible" | "breaking" | "unknown" = "compatible",
) {
  const queries: AssignabilityQuery[] = []
  const result = classifyContractChanges(getToMap(baseline), getToMap(current), {
    resolveAssignability: (query) => {
      queries.push(query)
      return answer
    },
  })
  return { ...result, queries }
}

const getOnly = (result: ReturnType<typeof classify>) => {
  expect(result.changes).toHaveLength(1)
  const [change] = result.changes
  if (!change) throw new Error("no change")
  return change
}

const getFunc = (extra: Partial<NormalizedMember> = {}) =>
  getMember({
    canonicalReference: "pkg!f:function(1)",
    name: "f",
    scopedName: "f",
    kind: "Function",
    isTopLevelExport: true,
    overloadIndex: 1,
    parameters: [],
    returnTypeExcerptText: "void",
    ...extra,
  })

const getParam = (name: string, typeExcerptText: string, isOptional = false) => ({
  name,
  typeExcerptText,
  isOptional,
})

describe("members that are new or gone", () => {
  it("reports a top-level export added and removed", () => {
    const klass = getMember({
      canonicalReference: "pkg!A:class",
      scopedName: "A",
      kind: "Class",
      isTopLevelExport: true,
    })
    expect(classify([], [klass]).changes).toEqual([
      {
        id: "pkg!A:class#export-added",
        path: "A",
        kind: "export-added",
        compatibility: "compatible",
        explanation: "Added A.",
      },
    ])
    expect(classify([klass], []).changes).toEqual([
      {
        id: "pkg!A:class#export-removed",
        path: "A",
        kind: "export-removed",
        compatibility: "breaking",
        explanation: "Removed A.",
      },
    ])
  })

  it("reports an exported constant as an export, not as a property of something", () => {
    const constant = getMember({
      canonicalReference: "pkg!LIMIT:var",
      scopedName: "LIMIT",
      kind: "Variable",
      isTopLevelExport: true,
      propertyTypeExcerptText: "number",
    })
    expect(getOnly(classify([], [constant]))).toMatchObject({
      kind: "export-added",
      compatibility: "compatible",
      explanation: "Added LIMIT.",
    })
    expect(getOnly(classify([constant], []))).toMatchObject({
      kind: "export-removed",
      explanation: "Removed LIMIT.",
    })
  })

  it("reports a nested non-property member added and removed as an export", () => {
    const nested = getMember({
      canonicalReference: "pkg!A#m:member",
      scopedName: "A.m",
      kind: "Method",
    })
    expect(getOnly(classify([], [nested]))).toEqual({
      id: "pkg!A#m:member#export-added",
      path: "A.m",
      kind: "export-added",
      compatibility: "compatible",
      explanation: "Added A.m.",
    })
    expect(getOnly(classify([nested], []))).toEqual({
      id: "pkg!A#m:member#export-removed",
      path: "A.m",
      kind: "export-removed",
      compatibility: "breaking",
      explanation: "Removed A.m.",
    })
  })

  it("reports enum members added and removed", () => {
    const entry = getMember({
      canonicalReference: "pkg!E.X:member",
      scopedName: "E.X",
      kind: "EnumMember",
    })
    expect(getOnly(classify([], [entry]))).toEqual({
      id: "pkg!E.X:member#enum-member-added",
      path: "E.X",
      kind: "enum-member-added",
      compatibility: "compatible",
      explanation: "Added enum member E.X.",
    })
    expect(getOnly(classify([entry], []))).toEqual({
      id: "pkg!E.X:member#enum-member-removed",
      path: "E.X",
      kind: "enum-member-removed",
      compatibility: "breaking",
      explanation: "Removed enum member E.X.",
    })
  })

  it("reports a property added to an existing container by whether it is required", () => {
    const parent = getMember({
      canonicalReference: "pkg!I:interface",
      scopedName: "I",
      kind: "Interface",
      isTopLevelExport: true,
    })
    const required = getMember({
      canonicalReference: "pkg!I#p:member",
      scopedName: "I.p",
      parentCanonicalReference: "pkg!I:interface",
      propertyTypeExcerptText: "string",
      isOptional: false,
    })
    const optional = { ...required, isOptional: true }
    expect(getOnly(classify([parent], [parent, required]))).toEqual({
      id: "pkg!I#p:member#property-added",
      path: "I.p",
      kind: "property-added",
      compatibility: "breaking",
      explanation: "Added required property I.p.",
    })
    expect(getOnly(classify([parent], [parent, optional]))).toMatchObject({
      compatibility: "compatible",
      explanation: "Added optional property I.p.",
    })
  })

  it("does not call a required property breaking when its container is new too", () => {
    const parent = getMember({
      canonicalReference: "pkg!I:interface",
      scopedName: "I",
      kind: "Interface",
      isTopLevelExport: true,
    })
    const required = getMember({
      canonicalReference: "pkg!I#p:member",
      scopedName: "I.p",
      parentCanonicalReference: "pkg!I:interface",
      propertyTypeExcerptText: "string",
      isOptional: false,
    })
    const result = classify([], [parent, required])
    expect(result.changes.map((change) => change.kind)).toEqual(["export-added", "property-added"])
    expect(result.changes[1]).toMatchObject({
      compatibility: "compatible",
      explanation:
        "Added required property I.p (on a newly-added container, so not itself breaking).",
    })
    const orphan = { ...required, parentCanonicalReference: undefined }
    expect(getOnly(classify([], [orphan])).compatibility).toBe("breaking")
  })

  it("reports a removed property", () => {
    const prop = getMember({
      canonicalReference: "pkg!I#p:member",
      scopedName: "I.p",
      propertyTypeExcerptText: "string",
    })
    expect(getOnly(classify([prop], []))).toEqual({
      id: "pkg!I#p:member#property-removed",
      path: "I.p",
      kind: "property-removed",
      compatibility: "breaking",
      explanation: "Removed property I.p.",
    })
  })

  it("treats a non-overload kind with an overload index as an ordinary member", () => {
    const prop = getMember({
      canonicalReference: "pkg!I#p:member",
      scopedName: "I.p",
      kind: "Property",
      propertyTypeExcerptText: "string",
      overloadIndex: 1,
    })
    expect(getOnly(classify([prop], [])).kind).toBe("property-removed")
  })

  it("treats a function with no overload index as an ordinary member", () => {
    const plain = getMember({
      canonicalReference: "pkg!g:function",
      scopedName: "g",
      kind: "Function",
      isTopLevelExport: true,
    })
    expect(getOnly(classify([], [plain])).kind).toBe("export-added")
    expect(getOnly(classify([plain], [])).kind).toBe("export-removed")
  })
})

describe("metadata", () => {
  const base = getMember({ canonicalReference: "pkg!x:member", scopedName: "x" })

  it("ranks release tags: widening is compatible, narrowing is breaking, equal is silent", () => {
    const cases: [string, string, "compatible" | "breaking"][] = [
      ["beta", "public", "compatible"],
      ["alpha", "beta", "compatible"],
      ["internal", "alpha", "compatible"],
      ["public", "beta", "breaking"],
      ["beta", "alpha", "breaking"],
      ["alpha", "internal", "breaking"],
    ]
    for (const [from, to, compatibility] of cases) {
      const result = classify(
        [{ ...base, releaseTag: from as never }],
        [{ ...base, releaseTag: to as never }],
      )
      expect(getOnly(result), `${from} -> ${to}`).toEqual({
        id: "pkg!x:member#release-tag-changed",
        path: "x",
        kind: "release-tag-changed",
        compatibility,
        explanation: `x changed release tag from @${from} to @${to}.`,
      })
    }
    expect(classify([base], [base]).changes).toEqual([])
  })

  it("reports deprecation both ways", () => {
    expect(getOnly(classify([base], [{ ...base, isDeprecated: true }]))).toEqual({
      id: "pkg!x:member#deprecation-changed",
      path: "x",
      kind: "deprecation-changed",
      compatibility: "compatible",
      explanation: "x was marked @deprecated.",
    })
    expect(getOnly(classify([{ ...base, isDeprecated: true }], [base])).explanation).toBe(
      "x is no longer marked @deprecated.",
    )
  })

  it("flags a changed type-parameter list as unclassifiable", () => {
    expect(
      getOnly(
        classify(
          [{ ...base, typeParameterNames: ["T"] }],
          [{ ...base, typeParameterNames: ["T", "U"] }],
        ),
      ),
    ).toEqual({
      id: "pkg!x:member#generic-parameter-changed",
      path: "x",
      kind: "generic-parameter-changed",
      compatibility: "unknown",
      explanation:
        "x's type parameters changed from [T] to [T, U]; generic parameter changes are not safely classified automatically.",
    })
    expect(
      getOnly(
        classify(
          [{ ...base, typeParameterNames: ["T", "U"] }],
          [{ ...base, typeParameterNames: ["T"] }],
        ),
      ).explanation,
    ).toContain("from [T, U] to [T];")
    expect(
      getOnly(classify([base], [{ ...base, typeParameterNames: ["T"] }])).explanation,
    ).toContain("from [] to [T]")
    expect(
      classify([{ ...base, typeParameterNames: ["T"] }], [{ ...base, typeParameterNames: ["T"] }])
        .changes,
    ).toEqual([])
  })

  it("flags a changed extends or implements clause, ignoring only the order of implements", () => {
    const heritage = {
      id: "pkg!x:member#heritage-changed",
      path: "x",
      kind: "heritage-changed",
      compatibility: "unknown",
      explanation:
        "x's extends/implements clause changed; inheritance changes are not safely classified automatically.",
    }
    expect(
      getOnly(
        classify(
          [{ ...base, extendsExcerptTexts: ["A"] }],
          [{ ...base, extendsExcerptTexts: ["B"] }],
        ),
      ),
    ).toEqual(heritage)
    expect(getOnly(classify([base], [{ ...base, extendsExcerptTexts: ["A"] }]))).toEqual(heritage)
    expect(
      getOnly(
        classify(
          [{ ...base, implementsExcerptTexts: ["A"] }],
          [{ ...base, implementsExcerptTexts: ["B"] }],
        ),
      ),
    ).toEqual(heritage)
    expect(getOnly(classify([base], [{ ...base, implementsExcerptTexts: ["A"] }]))).toEqual(
      heritage,
    )
    expect(
      getOnly(
        classify(
          [{ ...base, extendsExcerptTexts: ["A"], implementsExcerptTexts: ["B"] }],
          [{ ...base, extendsExcerptTexts: ["B"], implementsExcerptTexts: ["A"] }],
        ),
      ),
    ).toEqual(heritage)
    expect(
      getOnly(
        classify(
          [{ ...base, extendsExcerptTexts: ["A", "B"] }],
          [{ ...base, extendsExcerptTexts: ["B", "A"] }],
        ),
      ),
    ).toEqual(heritage)
    expect(
      classify(
        [{ ...base, implementsExcerptTexts: ["A", "B"] }],
        [{ ...base, implementsExcerptTexts: ["B", "A"] }],
      ).changes,
    ).toEqual([])
    expect(
      classify(
        [{ ...base, implementsExcerptTexts: ["B", "A"] }],
        [{ ...base, implementsExcerptTexts: ["A", "B"] }],
      ).changes,
    ).toEqual([])
  })
})

describe("enum members and type aliases", () => {
  it("reports a changed enum value, naming a missing one", () => {
    const entry = getMember({
      canonicalReference: "pkg!E.X:member",
      scopedName: "E.X",
      kind: "EnumMember",
      initializerExcerptText: "1",
    })
    expect(getOnly(classify([entry], [{ ...entry, initializerExcerptText: "2" }]))).toEqual({
      id: "pkg!E.X:member#enum-member-changed",
      path: "E.X",
      kind: "enum-member-changed",
      compatibility: "breaking",
      explanation: "Enum member E.X changed value from 1 to 2.",
    })
    expect(
      getOnly(classify([entry], [{ ...entry, initializerExcerptText: undefined }])).explanation,
    ).toBe("Enum member E.X changed value from 1 to (none).")
    expect(
      getOnly(classify([{ ...entry, initializerExcerptText: undefined }], [entry])).explanation,
    ).toBe("Enum member E.X changed value from (none) to 1.")
    expect(classify([entry], [entry]).changes).toEqual([])
  })

  it("ignores an initializer change on anything that is not an enum member", () => {
    const prop = getMember({ canonicalReference: "pkg!p:member", initializerExcerptText: "1" })
    expect(classify([prop], [{ ...prop, initializerExcerptText: "2" }]).changes).toEqual([])
  })

  it("asks the resolver about a changed alias, invariantly, and reports its verdict", () => {
    const alias = getMember({
      canonicalReference: "pkg!T:type",
      scopedName: "T",
      kind: "TypeAlias",
      typeAliasExcerptText: "string",
    })
    for (const verdict of ["compatible", "breaking", "unknown"] as const) {
      const result = classify([alias], [{ ...alias, typeAliasExcerptText: "number" }], verdict)
      expect(getOnly(result)).toEqual({
        id: "pkg!T:type#type-alias-changed",
        path: "T",
        kind: "type-alias-changed",
        compatibility: verdict,
        explanation: "Type alias T changed from `string` to `number`.",
      })
      expect(result.queries).toEqual([
        {
          oldCanonicalReference: "pkg!T:type",
          newCanonicalReference: "pkg!T:type",
          position: "type-alias",
          direction: "invariant",
        },
      ])
    }
    expect(classify([alias], [alias]).changes).toEqual([])
  })

  it("compares an alias only when both sides have one", () => {
    const alias = getMember({ canonicalReference: "pkg!T:type", typeAliasExcerptText: "string" })
    const none = getMember({ canonicalReference: "pkg!T:type" })
    expect(classify([alias], [none])).toMatchObject({ changes: [], queries: [] })
    expect(classify([none], [alias])).toMatchObject({ changes: [], queries: [] })
  })
})

describe("properties and variables", () => {
  const prop = getMember({
    canonicalReference: "pkg!I#p:member",
    scopedName: "I.p",
    propertyTypeExcerptText: "string",
    isOptional: false,
    isReadonly: false,
  })

  it("reports optionality and mutability both ways", () => {
    expect(getOnly(classify([prop], [{ ...prop, isOptional: true }]))).toEqual({
      id: "pkg!I#p:member#property-optionality-changed",
      path: "I.p",
      kind: "property-optionality-changed",
      compatibility: "compatible",
      explanation: "Property I.p became optional.",
    })
    expect(getOnly(classify([{ ...prop, isOptional: true }], [prop]))).toMatchObject({
      compatibility: "breaking",
      explanation: "Property I.p became required.",
    })
    expect(getOnly(classify([prop], [{ ...prop, isReadonly: true }]))).toEqual({
      id: "pkg!I#p:member#property-readonly-changed",
      path: "I.p",
      kind: "property-readonly-changed",
      compatibility: "compatible",
      explanation: "Property I.p became readonly.",
    })
    expect(getOnly(classify([{ ...prop, isReadonly: true }], [prop]))).toMatchObject({
      compatibility: "breaking",
      explanation: "Property I.p became mutable.",
    })
  })

  it("asks the resolver about a changed property type: covariantly when readonly, invariantly otherwise", () => {
    const mutable = classify([prop], [{ ...prop, propertyTypeExcerptText: "number" }], "breaking")
    expect(getOnly(mutable)).toEqual({
      id: "pkg!I#p:member#property-type-changed",
      path: "I.p",
      kind: "property-type-changed",
      compatibility: "breaking",
      explanation: "Property I.p changed from `string` to `number`.",
    })
    expect(mutable.queries).toEqual([
      {
        oldCanonicalReference: "pkg!I#p:member",
        newCanonicalReference: "pkg!I#p:member",
        position: "property",
        direction: "invariant",
      },
    ])
    const readonly = classify(
      [{ ...prop, isReadonly: true }],
      [{ ...prop, isReadonly: true, propertyTypeExcerptText: "number" }],
    )
    expect(readonly.queries[0]?.direction).toBe("covariant")
    expect(classify([prop], [prop]).changes).toEqual([])
  })

  it("compares a property only when both sides carry a type", () => {
    const untyped = getMember({ canonicalReference: "pkg!I#p:member", isOptional: true })
    expect(classify([prop], [{ ...untyped }])).toMatchObject({ changes: [], queries: [] })
    expect(classify([{ ...untyped }], [prop])).toMatchObject({ changes: [], queries: [] })
  })

  it("reports a changed variable type, as a property-type change with the variable's wording", () => {
    const variable = getMember({
      canonicalReference: "pkg!V:variable",
      scopedName: "V",
      kind: "Variable",
      isTopLevelExport: true,
      variableTypeExcerptText: "string",
      isReadonly: false,
    })
    const result = classify(
      [variable],
      [{ ...variable, variableTypeExcerptText: "number" }],
      "unknown",
    )
    expect(getOnly(result)).toEqual({
      id: "pkg!V:variable#property-type-changed",
      path: "V",
      kind: "property-type-changed",
      compatibility: "unknown",
      explanation: "Variable V changed from `string` to `number`.",
    })
    expect(result.queries).toEqual([
      {
        oldCanonicalReference: "pkg!V:variable",
        newCanonicalReference: "pkg!V:variable",
        position: "variable",
        direction: "invariant",
      },
    ])
    const constant = classify(
      [{ ...variable, isReadonly: true }],
      [{ ...variable, isReadonly: true, variableTypeExcerptText: "number" }],
    )
    expect(constant.queries[0]?.direction).toBe("covariant")
    const untyped = getMember({ canonicalReference: "pkg!V:variable" })
    expect(classify([variable], [untyped])).toMatchObject({ changes: [], queries: [] })
    expect(classify([untyped], [variable])).toMatchObject({ changes: [], queries: [] })
  })
})

describe("signatures", () => {
  it("reports parameters added, removed, made optional or required, and retyped, each under its own index", () => {
    const baseline = getFunc({ parameters: [getParam("a", "string"), getParam("b", "number")] })
    const added = classify(
      [baseline],
      [
        getFunc({
          parameters: [getParam("a", "string"), getParam("b", "number"), getParam("c", "boolean")],
        }),
      ],
    )
    expect(getOnly(added)).toEqual({
      id: "pkg!f:function(1)#parameter-added#param-2",
      path: "f",
      kind: "parameter-added",
      compatibility: "breaking",
      explanation: "Added required parameter `c` to f.",
    })
    const addedOptional = classify(
      [baseline],
      [
        getFunc({
          parameters: [
            getParam("a", "string"),
            getParam("b", "number"),
            getParam("c", "boolean", true),
          ],
        }),
      ],
    )
    expect(getOnly(addedOptional)).toMatchObject({
      compatibility: "compatible",
      explanation: "Added optional parameter `c` to f.",
    })

    const removed = classify([baseline], [getFunc({ parameters: [getParam("a", "string")] })])
    expect(getOnly(removed)).toEqual({
      id: "pkg!f:function(1)#parameter-removed#param-1",
      path: "f",
      kind: "parameter-removed",
      compatibility: "breaking",
      explanation: "Removed parameter `b` from f.",
    })
    const removedTwo = classify([baseline], [getFunc({ parameters: [] })])
    expect(removedTwo.changes.map((change) => change.id)).toEqual([
      "pkg!f:function(1)#parameter-removed#param-0",
      "pkg!f:function(1)#parameter-removed#param-1",
    ])

    const optional = classify(
      [baseline],
      [getFunc({ parameters: [getParam("a", "string", true), getParam("b", "number")] })],
    )
    expect(getOnly(optional)).toEqual({
      id: "pkg!f:function(1)#parameter-optionality-changed#param-0",
      path: "f",
      kind: "parameter-optionality-changed",
      compatibility: "compatible",
      explanation: "Parameter `a` of f became optional.",
    })
    const required = classify(
      [getFunc({ parameters: [getParam("a", "string", true)] })],
      [getFunc({ parameters: [getParam("a", "string")] })],
    )
    expect(getOnly(required)).toMatchObject({
      compatibility: "breaking",
      explanation: "Parameter `a` of f became required.",
    })

    const retyped = classify(
      [baseline],
      [getFunc({ parameters: [getParam("a", "string"), getParam("b", "bigint")] })],
      "breaking",
    )
    expect(getOnly(retyped)).toEqual({
      id: "pkg!f:function(1)#parameter-type-changed#param-1",
      path: "f",
      kind: "parameter-type-changed",
      compatibility: "breaking",
      explanation: "Parameter `b` of f changed from `number` to `bigint`.",
    })
    expect(retyped.queries).toEqual([
      {
        oldCanonicalReference: "pkg!f:function(1)",
        newCanonicalReference: "pkg!f:function(1)",
        position: "parameter",
        parameterIndex: 1,
        direction: "contravariant",
      },
    ])
    expect(classify([baseline], [baseline]).changes).toEqual([])
  })

  it("reports both an optionality and a type change on the same parameter", () => {
    const result = classify(
      [getFunc({ parameters: [getParam("a", "string")] })],
      [getFunc({ parameters: [getParam("a", "number", true)] })],
    )
    expect(result.changes.map((change) => change.kind)).toEqual([
      "parameter-optionality-changed",
      "parameter-type-changed",
    ])
  })

  it("asks the resolver about a changed return type, covariantly", () => {
    const result = classify([getFunc()], [getFunc({ returnTypeExcerptText: "string" })], "unknown")
    expect(getOnly(result)).toEqual({
      id: "pkg!f:function(1)#return-type-changed",
      path: "f",
      kind: "return-type-changed",
      compatibility: "unknown",
      explanation: "f's return type changed from `void` to `string`.",
    })
    expect(result.queries).toEqual([
      {
        oldCanonicalReference: "pkg!f:function(1)",
        newCanonicalReference: "pkg!f:function(1)",
        position: "return",
        direction: "covariant",
      },
    ])
  })

  it("compares parameters and return types only when both sides carry them", () => {
    const bare = getFunc({ parameters: undefined, returnTypeExcerptText: undefined })
    const full = getFunc({ parameters: [getParam("a", "string")] })
    expect(classify([bare], [full])).toMatchObject({ changes: [], queries: [] })
    expect(classify([full], [bare])).toMatchObject({ changes: [], queries: [] })
    expect(
      classify(
        [getFunc({ parameters: undefined })],
        [getFunc({ parameters: undefined, returnTypeExcerptText: "string" })],
      ).changes,
    ).toHaveLength(1)
    expect(classify([bare], [getFunc()])).toMatchObject({ changes: [], queries: [] })
    expect(classify([getFunc()], [bare])).toMatchObject({ changes: [], queries: [] })
  })
})

describe("overload sets", () => {
  const getOverload = (
    index: number,
    parameters: ReturnType<typeof getParam>[],
    extra: Partial<NormalizedMember> = {},
  ) =>
    getFunc({
      canonicalReference: `pkg!f:function(${String(index)})`,
      overloadIndex: index,
      parameters,
      ...extra,
    })

  it("reports a wholly new or wholly removed overload set once", () => {
    const one = getOverload(1, [getParam("a", "string")])
    const two = getOverload(2, [getParam("a", "number")])
    expect(classify([], [one, two]).changes).toEqual([
      {
        id: "pkg!f:function(1)#export-added",
        path: "f",
        kind: "export-added",
        compatibility: "compatible",
        explanation: "Added f.",
      },
    ])
    expect(classify([one, two], []).changes).toEqual([
      {
        id: "pkg!f:function(1)#export-removed",
        path: "f",
        kind: "export-removed",
        compatibility: "breaking",
        explanation: "Removed f.",
      },
    ])
  })

  it("matches overloads by parameter signature, reporting those removed and added", () => {
    const a = getOverload(1, [getParam("a", "string"), getParam("b", "number", true)])
    const b = getOverload(2, [getParam("a", "number")])
    const c = getOverload(2, [getParam("a", "boolean")])
    const result = classify([a, b], [a, c])
    expect(result.changes).toEqual([
      {
        id: "pkg!f:function(2)#overload-added",
        path: "f",
        kind: "overload-added",
        compatibility: "compatible",
        explanation: "Added overload f(a:boolean).",
      },
      {
        id: "pkg!f:function(2)#overload-removed",
        path: "f",
        kind: "overload-removed",
        compatibility: "breaking",
        explanation: "Removed overload f(a:number).",
      },
    ])
    expect(classify([a, b], [a, b]).changes).toEqual([])
    const signed = classify([a, b], [b])
    expect(getOnly(signed).explanation).toBe("Removed overload f(a:string,b?:number).")
  })

  it("compares a matched overload in full, not only its return type", () => {
    const a = getOverload(1, [getParam("a", "string")])
    const b = getOverload(2, [getParam("a", "number")])
    const result = classify([a, b], [a, { ...b, isDeprecated: true }])
    expect(getOnly(result).kind).toBe("deprecation-changed")
    const widened = classify([a, b], [a, { ...b, returnTypeExcerptText: "string" }])
    expect(getOnly(widened).kind).toBe("return-type-changed")
  })

  it("compares the lone overload on each side as an ordinary member", () => {
    const result = classify(
      [getOverload(1, [getParam("a", "string")])],
      [getOverload(1, [getParam("a", "number")])],
    )
    expect(getOnly(result).kind).toBe("parameter-type-changed")
  })

  it("does not compare a single overload with a pair as though it were one", () => {
    const a = getOverload(1, [getParam("a", "string")])
    const b = getOverload(2, [getParam("a", "number")])
    const result = classify([a, b], [getOverload(1, [getParam("a", "boolean")])])
    expect(result.changes.map((change) => change.kind).sort()).toEqual([
      "overload-added",
      "overload-removed",
      "overload-removed",
    ])
  })

  it("treats one overload against two as a set comparison, whichever side has the pair", () => {
    const a = getOverload(1, [getParam("a", "string")])
    const b = getOverload(2, [getParam("a", "number")])
    const grown = classify([a], [a, b])
    expect(getOnly(grown)).toMatchObject({
      kind: "overload-added",
      explanation: "Added overload f(a:number).",
    })
    const shrunk = classify([a, b], [a])
    expect(getOnly(shrunk)).toMatchObject({
      kind: "overload-removed",
      explanation: "Removed overload f(a:number).",
    })
  })

  it("matches signatures of members with and without a parameter list as the same empty signature", () => {
    const getBare = (suffix: string, parameters: ReturnType<typeof getParam>[] | undefined) =>
      getMember({
        canonicalReference: `pkg!A:call(${suffix})`,
        name: undefined,
        scopedName: "A",
        kind: "CallSignature",
        overloadIndex: 1,
        parameters,
      })
    const named = getBare("2", [getParam("a", "string")])
    expect(classify([getBare("1", undefined), named], [getBare("1", []), named]).changes).toEqual(
      [],
    )
  })

  it("does not group functions that have no overload index", () => {
    const getPlain = (suffix: string, type: string) =>
      getMember({
        canonicalReference: `pkg!f:function(${suffix})`,
        name: "f",
        scopedName: "f",
        kind: "Function",
        isTopLevelExport: true,
        parameters: [getParam("a", type)],
        returnTypeExcerptText: "void",
      })
    const result = classify(
      [getPlain("1", "string"), getPlain("2", "number")],
      [getPlain("1", "boolean")],
    )
    expect(result.changes.map((change) => change.kind)).toEqual([
      "parameter-type-changed",
      "export-removed",
    ])
  })

  it("keeps overload sets with different parents, names or kinds apart", () => {
    const getMethod = (parent: string | undefined, name: string, kind: string) =>
      getMember({
        canonicalReference: `${parent ?? "root"}!${name}:${kind}(1)`,
        name,
        scopedName: name,
        kind,
        parentCanonicalReference: parent,
        overloadIndex: 1,
        parameters: [getParam("a", "string")],
      })
    const sets = [
      getMethod("A", "m", "Method"),
      getMethod("B", "m", "Method"),
      getMethod("A", "n", "Method"),
      getMethod("A", "m", "MethodSignature"),
      getMethod(undefined, "m", "Method"),
    ]
    expect(classify([], sets).changes).toHaveLength(5)
    expect(classify(sets, []).changes).toHaveLength(5)
    const getUnnamed = (suffix: string) =>
      getMember({
        canonicalReference: `pkg!A:call(${suffix})`,
        name: undefined,
        scopedName: "A",
        kind: "CallSignature",
        overloadIndex: 1,
        parameters: undefined,
      })
    expect(classify([], [getUnnamed("1")]).changes).toHaveLength(1)
    const withoutParams = classify(
      [getUnnamed("1"), getUnnamed("2")],
      [getUnnamed("1"), getUnnamed("2")],
    )
    expect(withoutParams.changes).toEqual([])
  })
})

describe("the result", () => {
  it("lists changes sorted by id, whatever order the maps came in", () => {
    const z = getMember({
      canonicalReference: "pkg!z:class",
      scopedName: "z",
      kind: "Class",
      isTopLevelExport: true,
    })
    const a = getMember({
      canonicalReference: "pkg!a:class",
      scopedName: "a",
      kind: "Class",
      isTopLevelExport: true,
    })
    const b = getMember({
      canonicalReference: "pkg!b:class",
      scopedName: "b",
      kind: "Class",
      isTopLevelExport: true,
    })
    expect(classify([], [z, a, b]).changes.map((change) => change.id)).toEqual([
      "pkg!a:class#export-added",
      "pkg!b:class#export-added",
      "pkg!z:class#export-added",
    ])
    expect(classify([b], [z, a]).changes.map((change) => change.id)).toEqual([
      "pkg!a:class#export-added",
      "pkg!b:class#export-removed",
      "pkg!z:class#export-added",
    ])
  })

  it("takes the worst impact: breaking over unknown over compatible over unchanged", () => {
    const getKlass = (name: string) =>
      getMember({
        canonicalReference: `pkg!${name}:class`,
        scopedName: name,
        kind: "Class",
        isTopLevelExport: true,
      })
    const generic = getMember({
      canonicalReference: "pkg!g:member",
      scopedName: "g",
      typeParameterNames: ["T"],
    })
    const genericChanged = { ...generic, typeParameterNames: ["T", "U"] }
    expect(classify([], []).impact).toBe("unchanged")
    expect(classify([], [getKlass("a")]).impact).toBe("compatible")
    expect(classify([generic], [genericChanged]).impact).toBe("unknown")
    expect(classify([generic], [genericChanged, getKlass("a")]).impact).toBe("unknown")
    expect(classify([generic, getKlass("a")], [genericChanged]).impact).toBe("breaking")
    expect(classify([getKlass("a")], []).impact).toBe("breaking")
    expect(classify([getKlass("a")], [getKlass("b")]).impact).toBe("breaking")
  })
})
