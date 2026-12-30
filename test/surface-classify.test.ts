import { describe, expect, it } from "vitest"
import {
  classifySurface,
  flattenSchema,
  type Surface,
} from "../scripts/surface-contract/classify.js"

const EMPTY: Surface = { cli: {}, schemas: {}, action: null }
const getCli = (help: string, exitCode: number | null = 0) => ({ exitCode, help })
const getKinds = (a: Surface, b: Surface) =>
  classifySurface(a, b).map((c) => `${c.kind}:${c.impact}`)

describe("flattenSchema", () => {
  it("turns nested objects into pointer entries and arrays of scalars into sets", () => {
    const { structure, docs } = flattenSchema({
      type: "object",
      description: "top",
      required: ["b", "a"],
      properties: { a: { type: "string", title: "A" }, title: { type: "number" } },
    })
    expect(structure).toEqual({
      "/type": '"object"',
      '/required#"a"': "",
      '/required#"b"': "",
      "/properties/a/type": '"string"',
      "/properties/title/type": '"number"',
    })
    expect(docs).toEqual({ "/description": '"top"', "/properties/a/title": '"A"' })
  })
  it("keeps arrays of objects index-addressed and records an empty array", () => {
    const { structure } = flattenSchema({ anyOf: [{ type: "string" }, { type: "null" }], enum: [] })
    expect(structure).toEqual({
      "/anyOf/0/type": '"string"',
      "/anyOf/1/type": '"null"',
      "/enum": "[]",
    })
  })
})

describe("classifySurface: nothing changed", () => {
  it("reports no changes for identical surfaces", () => {
    const s: Surface = {
      cli: { x: getCli("--a") },
      schemas: { "./s": { type: "object" } },
      action: null,
    }
    expect(classifySurface(s, structuredClone(s))).toEqual([])
  })
})

describe("classifySurface: CLIs", () => {
  it("treats a removed CLI as breaking and an added CLI as widening", () => {
    const withCli: Surface = { ...EMPTY, cli: { x: getCli("Usage: x --a") } }
    expect(getKinds(withCli, EMPTY)).toEqual(["cli-removed:breaking"])
    const added = classifySurface(EMPTY, withCli)
    expect(added).toEqual([
      expect.objectContaining({
        id: "cli:x",
        kind: "cli-added",
        impact: "compatible",
        widens: true,
      }),
    ])
  })
  it("treats a removed flag as breaking and an added flag as widening", () => {
    const a: Surface = { ...EMPTY, cli: { x: getCli("Usage: x --alpha --beta-two") } }
    const b: Surface = { ...EMPTY, cli: { x: getCli("Usage: x --alpha --gamma") } }
    expect(classifySurface(a, b).map((c) => [c.id, c.kind, c.impact, c.widens])).toEqual([
      ["cli:x:--beta-two", "cli-flag-removed", "breaking", false],
      ["cli:x:--gamma", "cli-flag-added", "compatible", true],
    ])
  })
  it("treats an exit-code change as breaking", () => {
    expect(
      getKinds({ ...EMPTY, cli: { x: getCli("h", 0) } }, { ...EMPTY, cli: { x: getCli("h", 2) } }),
    ).toEqual(["cli-exit-code-changed:breaking"])
  })
  it("treats help text that changed without any flag change as a compatible, non-widening change", () => {
    const r = classifySurface(
      { ...EMPTY, cli: { x: getCli("--a  old") } },
      { ...EMPTY, cli: { x: getCli("--a  new") } },
    )
    expect(r).toEqual([
      expect.objectContaining({
        id: "cli:x",
        kind: "cli-help-changed",
        impact: "compatible",
        widens: false,
      }),
    ])
  })
  it("does not also report help text when a flag change already explains it", () => {
    expect(
      getKinds(
        { ...EMPTY, cli: { x: getCli("--a") } },
        { ...EMPTY, cli: { x: getCli("--a --b") } },
      ),
    ).toEqual(["cli-flag-added:compatible"])
  })
  it("does not mistake a hyphenated word or a single dash for a flag", () => {
    const r = classifySurface(
      { ...EMPTY, cli: { x: getCli("a - b") } },
      { ...EMPTY, cli: { x: getCli("a - c") } },
    )
    expect(r.map((c) => c.kind)).toEqual(["cli-help-changed"])
    expect(
      classifySurface(
        { ...EMPTY, cli: { x: getCli("e.g. --Foo") } },
        { ...EMPTY, cli: { x: getCli("e.g. --Foo --x1-y") } },
      ).map((c) => c.id),
    ).toEqual(["cli:x:--x1-y"])
  })
})

describe("classifySurface: commands", () => {
  const wrapWithCommands = (
    commands: Record<string, { exitCode: number | null; help: string }>,
  ): Surface => ({
    ...EMPTY,
    cli: { x: { exitCode: 0, help: "Usage: x <command>", commands } },
  })
  it("treats a removed command as breaking and an added one as widening, by full name", () => {
    const r = classifySurface(
      wrapWithCommands({ init: { exitCode: 0, help: "i" }, sync: { exitCode: 0, help: "s" } }),
      wrapWithCommands({ init: { exitCode: 0, help: "i" }, new: { exitCode: 0, help: "n" } }),
    )
    expect(r.map((c) => [c.id, c.kind, c.impact, c.widens, c.explanation])).toEqual([
      ["cli:x new", "cli-command-added", "compatible", true, "`x new` was added."],
      ["cli:x sync", "cli-command-removed", "breaking", false, "`x sync` was removed."],
    ])
  })
  it("judges a command's own flags and exit code like a CLI's", () => {
    const r = classifySurface(
      wrapWithCommands({ init: { exitCode: 0, help: "--name --force" } }),
      wrapWithCommands({ init: { exitCode: 1, help: "--name" } }),
    )
    expect(r.map((c) => [c.id, c.kind, c.impact])).toEqual([
      ["cli:x init", "cli-exit-code-changed", "breaking"],
      ["cli:x init:--force", "cli-flag-removed", "breaking"],
    ])
  })
  it("compares only the top-level help against a baseline taken before commands were collected", () => {
    const old: Surface = { ...EMPTY, cli: { x: { exitCode: 0, help: "Usage: x <command>" } } }
    expect(classifySurface(old, wrapWithCommands({ init: { exitCode: 0, help: "i" } }))).toEqual([])
  })
  it("reads every command as removed when the current help lists none", () => {
    const current: Surface = { ...EMPTY, cli: { x: { exitCode: 0, help: "Usage: x <command>" } } }
    expect(getKinds(wrapWithCommands({ init: { exitCode: 0, help: "i" } }), current)).toEqual([
      "cli-command-removed:breaking",
    ])
  })
})

describe("classifySurface: schemas", () => {
  const getS = (schema: unknown): Surface => ({ ...EMPTY, schemas: { "./schema": schema } })
  const base = { type: "object", required: ["a"], properties: { a: { type: "string" } } }

  it("treats a removed or added schema file as breaking or widening", () => {
    expect(getKinds(getS(base), EMPTY)).toEqual(["schema-removed:breaking"])
    expect(classifySurface(EMPTY, getS(base))).toEqual([
      expect.objectContaining({ id: "schema:./schema", kind: "schema-added", widens: true }),
    ])
  })
  it("treats a new optional property as compatible and widening", () => {
    const next = { ...base, properties: { ...base.properties, b: { type: "number" } } }
    expect(classifySurface(getS(base), getS(next))).toEqual([
      expect.objectContaining({
        id: "schema:./schema:/properties/b",
        kind: "schema-property-added",
        impact: "compatible",
        widens: true,
      }),
    ])
  })
  it("treats a newly required property as breaking, and a relaxed one as compatible", () => {
    const stricter = {
      ...base,
      required: ["a", "b"],
      properties: { ...base.properties, b: { type: "number" } },
    }
    expect(getKinds(getS(base), getS(stricter))).toEqual([
      "schema-property-added:compatible",
      "schema-required-added:breaking",
    ])
    expect(getKinds(getS(stricter), getS(base))).toEqual([
      "schema-property-removed:breaking",
      "schema-required-removed:compatible",
    ])
  })
  it("treats a changed type, a removed constraint and a new constraint as breaking", () => {
    expect(getKinds(getS(base), getS({ ...base, properties: { a: { type: "number" } } }))).toEqual([
      "schema-changed:breaking",
    ])
    expect(
      getKinds(
        getS(base),
        getS({
          type: "object",
          properties: { a: { type: "string" } },
          required: ["a"],
          additionalProperties: false,
        }),
      ),
    ).toEqual(["schema-constraint-added:breaking"])
    expect(getKinds(getS({ ...base, minProperties: 1 }), getS(base))).toEqual([
      "schema-constraint-removed:breaking",
    ])
  })
  it("treats any change to a set-valued keyword, such as enum, as breaking in both directions", () => {
    const a = getS({ enum: ["x", "y"] })
    const b = getS({ enum: ["x", "y", "z"] })
    expect(getKinds(a, b)).toEqual(["schema-set-member-added:breaking"])
    expect(getKinds(b, a)).toEqual(["schema-set-member-removed:breaking"])
  })
  it("treats description, title and examples changes as one compatible documentation change", () => {
    const r = classifySurface(
      getS({ ...base, description: "old", title: "T" }),
      getS({ ...base, description: "new", examples: [{ a: "x" }] }),
    )
    expect(r).toEqual([
      expect.objectContaining({
        id: "schema:./schema",
        kind: "schema-docs-changed",
        impact: "compatible",
        widens: false,
      }),
    ])
  })
  it("does not treat a property literally named like a documentation keyword as documentation", () => {
    const a = getS({ properties: { title: { type: "string" } } })
    const b = getS({ properties: { title: { type: "number" } } })
    expect(getKinds(a, b)).toEqual(["schema-changed:breaking"])
  })
})

describe("classifySurface: action", () => {
  const act = (
    inputs: Record<string, { required: boolean; default: string | null }>,
    outputs: string[] = [],
  ): Surface => ({
    ...EMPTY,
    action: { inputs, outputs },
  })
  it("treats a removed action as breaking and a new one as widening", () => {
    expect(getKinds(act({}), EMPTY)).toEqual(["action-removed:breaking"])
    expect(classifySurface(EMPTY, act({}))[0]).toMatchObject({ kind: "action-added", widens: true })
  })
  it("treats removed inputs and outputs as breaking and added optional ones as widening", () => {
    const before = act({ a: { required: false, default: "1" } }, ["o"])
    const after = act({ b: { required: false, default: null } }, ["p"])
    expect(classifySurface(before, after).map((c) => [c.id, c.kind, c.impact, c.widens])).toEqual([
      ["action:input:a", "action-input-removed", "breaking", false],
      ["action:input:b", "action-input-added", "compatible", true],
      ["action:output:o", "action-output-removed", "breaking", false],
      ["action:output:p", "action-output-added", "compatible", true],
    ])
  })
  it("treats a new required input, a newly required input and a changed default as breaking", () => {
    const none = act({})
    expect(getKinds(none, act({ a: { required: true, default: null } }))).toEqual([
      "action-input-added:breaking",
    ])
    const opt = act({ a: { required: false, default: "1" } })
    expect(getKinds(opt, act({ a: { required: true, default: "1" } }))).toEqual([
      "action-input-required:breaking",
    ])
    expect(getKinds(act({ a: { required: true, default: "1" } }), opt)).toEqual([
      "action-input-optional:compatible",
    ])
    expect(getKinds(opt, act({ a: { required: false, default: "2" } }))).toEqual([
      "action-input-default-changed:breaking",
    ])
  })
})

describe("classifySurface: reusable workflows", () => {
  const getWf = (workflows: NonNullable<Surface["workflows"]>): Surface => ({ ...EMPTY, workflows })
  const base = { inputs: { size: { required: true, default: null } }, outputs: ["out"] }
  it("judges a workflow's inputs, secrets and outputs like an Action's, under the workflow's name", () => {
    const r = classifySurface(
      getWf({ "r.yml": base }),
      getWf({
        "r.yml": {
          inputs: { "secrets.TOKEN": { required: true, default: null } },
          outputs: ["out", "more"],
        },
      }),
    )
    expect(r.map((c) => [c.id, c.kind, c.impact, c.explanation])).toEqual([
      [
        "workflow:r.yml:input:secrets.TOKEN",
        "workflow-input-added",
        "breaking",
        "Workflow r.yml input secrets.TOKEN was added and is required.",
      ],
      [
        "workflow:r.yml:input:size",
        "workflow-input-removed",
        "breaking",
        "Workflow r.yml input size was removed.",
      ],
      [
        "workflow:r.yml:output:more",
        "workflow-output-added",
        "compatible",
        "Workflow r.yml output more was added.",
      ],
    ])
  })
  it("treats a removed workflow as breaking and an added one as widening", () => {
    expect(getKinds(getWf({ "r.yml": base }), getWf({}))).toEqual(["workflow-removed:breaking"])
    expect(classifySurface(getWf({}), getWf({ "n.yml": base }))).toEqual([
      expect.objectContaining({
        id: "workflow:n.yml",
        kind: "workflow-added",
        impact: "compatible",
        widens: true,
      }),
    ])
  })
  it("names the added or removed workflow file in the explanation", () => {
    expect(classifySurface(getWf({ "r.yml": base }), getWf({ "n.yml": base }))).toEqual([
      {
        id: "workflow:n.yml",
        kind: "workflow-added",
        impact: "compatible",
        widens: true,
        explanation: "The reusable workflow n.yml was added.",
      },
      {
        id: "workflow:r.yml",
        kind: "workflow-removed",
        impact: "breaking",
        widens: false,
        explanation: "The reusable workflow r.yml was removed.",
      },
    ])
  })
  it("compares nothing about workflows against a baseline taken before they were collected", () => {
    expect(classifySurface(EMPTY, getWf({ "n.yml": base }))).toEqual([])
    expect(classifySurface(getWf({ "r.yml": base }), { ...EMPTY })).toEqual([
      expect.objectContaining({ kind: "workflow-removed" }),
    ])
  })
})

describe("classifySurface: generated-document headings", () => {
  it("treats a removed heading as breaking and an added one as widening", () => {
    const r = classifySurface(
      { ...EMPTY, documents: ["## A", "## B"] },
      { ...EMPTY, documents: ["## B", "## C"] },
    )
    expect(r.map((c) => [c.id, c.kind, c.impact, c.widens, c.explanation])).toEqual([
      [
        "document:## A",
        "document-heading-removed",
        "breaking",
        false,
        'Generated documents no longer contain the heading "## A".',
      ],
      [
        "document:## C",
        "document-heading-added",
        "compatible",
        true,
        'Generated documents gained the heading "## C".',
      ],
    ])
  })
  it("compares nothing against a baseline without headings, and reads dropped renderers as every heading removed", () => {
    expect(classifySurface(EMPTY, { ...EMPTY, documents: ["## A"] })).toEqual([])
    expect(classifySurface({ ...EMPTY, documents: ["## A"] }, EMPTY)).toEqual([
      expect.objectContaining({
        id: "document:## A",
        kind: "document-heading-removed",
        impact: "breaking",
      }),
    ])
  })
})
