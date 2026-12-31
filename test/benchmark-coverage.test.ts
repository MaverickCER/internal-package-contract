import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createBenchmarkCoverageCheck } from "../checks/benchmark-coverage.js"
import { MIN_REASON, parseAccounting } from "../scripts/benchmark/coverage/accounting.mjs"
import { getCoverageFindings } from "../scripts/benchmark/coverage/findings.mjs"
import {
  API_CONTRACT_DIR,
  getPackageName,
  readApi,
  scanCoverage,
} from "../scripts/benchmark/coverage/scan.mjs"
import { createStandardChecks } from "../checks/standard.js"
import {
  getKeysOf,
  getLiteralKeys,
  getParametersOf,
  getSignaturesOf,
  getSignaturesOfTargets,
} from "../scripts/benchmark/coverage/signatures.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")

// ---- an API baseline, as api-extractor writes it ----

const getTokens = (...texts: string[]) => texts.map((text) => ({ kind: "Content", text }))
const getProperty = (name: string) => ({
  kind: "PropertySignature",
  name,
  excerptTokens: getTokens(`${name}: string;`),
})
const getIface = (name: string, keys: string[], extendsTypes: string[] = []) => ({
  kind: "Interface",
  name,
  excerptTokens: getTokens(`export interface ${name} `, ...extendsTypes),
  extendsTokenRanges: extendsTypes.map((_, index) => ({
    startIndex: 1 + index,
    endIndex: 2 + index,
  })),
  releaseTag: "Public",
  members: keys.map(getProperty),
})
const getAlias = (name: string, type: string) => ({
  kind: "TypeAlias",
  name,
  excerptTokens: getTokens(`export type ${name} = `, type),
  typeTokenRange: { startIndex: 1, endIndex: 2 },
  releaseTag: "Public",
})
/** A function as api-extractor writes it: a header token, then `name: ` and the type's tokens for each parameter. */
const getFn = (name: string, parameters: [string, string | string[]][], releaseTag = "Public") => {
  const excerptTokens = [{ kind: "Content", text: `export declare function ${name}(` }]
  const ranges = parameters.map(([parameterName, type]) => {
    excerptTokens.push({ kind: "Content", text: `${parameterName}: ` })
    const startIndex = excerptTokens.length
    for (const text of typeof type === "string" ? [type] : type)
      excerptTokens.push({ kind: "Content", text })
    excerptTokens.push({ kind: "Content", text: ", " })
    return { startIndex, endIndex: excerptTokens.length - 1 }
  })
  return {
    kind: "Function",
    name,
    releaseTag,
    excerptTokens,
    parameters: parameters.map(([parameterName], index) => ({
      parameterName,
      parameterTypeTokenRange: ranges[index],
    })),
  }
}
const getPkg = (...members: object[]) => ({
  kind: "Package",
  members: [{ kind: "EntryPoint", members }],
})

describe("getLiteralKeys", () => {
  it("reads the top-level keys of an object type, however it is written", () => {
    expect(getLiteralKeys("{ a: string; b?: number, readonly c: boolean }")).toEqual([
      "a",
      "b",
      "c",
    ])
    expect(getLiteralKeys("{\n  a: string\n  b: number\n}")).toEqual(["a", "b"])
    expect(getLiteralKeys("{ \"quoted-key\": 1; 'other': 2 }")).toEqual(["quoted-key", "other"])
    expect(getLiteralKeys("{ run(): void; value: string }")).toEqual(["run", "value"])
  })
  it("does not read into a nested type, a generic, a tuple or an arrow function", () => {
    expect(
      getLiteralKeys(
        "{ a: { x: 1; y: 2 }; b: Map<string, number>; c: [number, string]; d: (n: number) => void }",
      ),
    ).toEqual(["a", "b", "c", "d"])
    expect(getLiteralKeys("{ a: () => void; b: string }")).toEqual(["a", "b"])
  })
  it("reads a key after any whitespace, including a newline and two spaces after readonly", () => {
    expect(getLiteralKeys("{\n\n   readonly  a: string;\n\t b: string }")).toEqual(["a", "b"])
  })
  it("ignores comments, whatever words they hold", () => {
    expect(
      getLiteralKeys(
        "{\n  /** Used by every caller, or mirroring another; even this. */\n  a: string; // trailing: note\n  /* b: 1 */\n  c: number\n}",
      ),
    ).toEqual(["a", "c"])
  })
  it("reads a literal with whitespace around its braces", () => {
    expect(getLiteralKeys("  { a: 1; b: 2 }\n")).toEqual(["a", "b"])
  })
  it("skips a member that is not a named one", () => {
    expect(getLiteralKeys("{ [key: string]: number; a: string; (x: number): void }")).toEqual(["a"])
  })
  it("has no keys when there are none", () => {
    expect(getLiteralKeys("{}")).toEqual([])
    expect(getLiteralKeys("{ }")).toEqual([])
  })
})

describe("getKeysOf", () => {
  const declared = new Map<string, object>(
    [
      getIface("Base", ["id"]),
      getIface("Options", ["a", "b"], ["Base"]),
      getAlias("Literal", "{ x: number; y: number }"),
      getAlias("Alias", "Options"),
      getAlias("Union", "string | number"),
    ].map((member) => [member.name, member]),
  )
  it("finds an interface's own keys and the keys it extends", () => {
    expect(getKeysOf("Options", declared).sort()).toEqual(["a", "b", "id"])
    expect(getKeysOf("Base", declared)).toEqual(["id"])
  })
  it("sees through Readonly, Partial and Required, an alias, and an inline object", () => {
    expect(getKeysOf("Readonly<Options>", declared).sort()).toEqual(["a", "b", "id"])
    expect(getKeysOf("Partial<Base>", declared)).toEqual(["id"])
    expect(getKeysOf("Required<Literal>", declared)).toEqual(["x", "y"])
    expect(getKeysOf("Alias", declared).sort()).toEqual(["a", "b", "id"])
    expect(getKeysOf("Literal", declared)).toEqual(["x", "y"])
    expect(getKeysOf("{ p: 1; q: 2 }", declared)).toEqual(["p", "q"])
    expect(getKeysOf("  Base  ", declared)).toEqual(["id"])
    // A reference is followed under the name it is declared by, whichever package it names when none are given.
    const renamed = new Map<string, object>([
      ["Local", { typeText: "{ a: 1; b: 2 }", kind: "TypeAlias" }],
      [
        "Pointer",
        {
          kind: "TypeAlias",
          excerptTokens: [
            { kind: "Reference", text: "Local_2", canonicalReference: "pkg!Local:type" },
          ],
          typeTokenRange: { startIndex: 0, endIndex: 1 },
        },
      ],
    ])
    expect(getKeysOf("Pointer", renamed)).toEqual(["a", "b"])
    expect(getKeysOf("Pointer", renamed, new Set(["pkg"]))).toEqual(["a", "b"])
    expect(getKeysOf("Pointer", renamed, new Set(["other"]))).toEqual([])
  })
  it("follows a generic type by its own name, ignoring what it is applied to", () => {
    expect(getKeysOf("Options<TChecks>", declared).sort()).toEqual(["a", "b", "id"])
    expect(getKeysOf("Options<A, B<C>>", declared).sort()).toEqual(["a", "b", "id"])
    expect(getKeysOf("Readonly<Options<T>>", declared).sort()).toEqual(["a", "b", "id"])
    expect(getKeysOf("Promise<Options>", declared)).toEqual([])
  })
  it("has no keys for a scalar, a union, a generic, a function or a type from elsewhere", () => {
    for (const type of [
      "string",
      "Union",
      "Map<string, number>",
      "(a: number) => void",
      "Unknown",
      "A | B",
      "",
    ]) {
      expect(getKeysOf(type, declared), type).toEqual([])
    }
  })
  it("treats a declaration with no members or no extends as empty, and skips an unnamed member", () => {
    const bare = new Map<string, object>([
      ["Empty", { kind: "Interface", name: "Empty", excerptTokens: [] }],
      [
        "Mixed",
        {
          kind: "Interface",
          name: "Mixed",
          excerptTokens: [],
          members: [
            { kind: "IndexSignature" },
            getProperty("k"),
            { kind: "MethodSignature", name: "m" },
          ],
        },
      ],
    ])
    expect(getKeysOf("Empty", bare)).toEqual([])
    expect(getKeysOf("Mixed", bare)).toEqual(["k", "m"])
  })
  it("follows a type once, even when two bases share it", () => {
    const diamond = new Map<string, object>(
      [
        getIface("Top", ["t"]),
        getIface("Left", ["l"], ["Top"]),
        getIface("Right", ["r"], ["Top"]),
        getIface("Both", ["b"], ["Left", "Right"]),
      ].map((member) => [member.name, member]),
    )
    expect(getKeysOf("Both", diamond).sort()).toEqual(["b", "l", "r", "t"])
  })
})

describe("getSignaturesOf", () => {
  const api = getPkg(
    getIface("Options", ["cache", "strict"]),
    getFn("one", [["value", "string"]]),
    getFn("two", [
      ["schema", "object"],
      ["options", "string"],
    ]),
    getFn("keyed", [["options", "Options"]]),
    getFn(
      "hidden",
      [
        ["a", "string"],
        ["b", "string"],
      ],
      "Internal",
    ),
    getFn(
      "beta",
      [
        ["a", "string"],
        ["b", "string"],
      ],
      "Beta",
    ),
    { kind: "Class", name: "Thing", releaseTag: "Public" },
  )
  it("lists the public functions, with each parameter, or each key of an object that has several", () => {
    const signatures = getSignaturesOf([api])
    expect(signatures.get("one")).toEqual({ paths: ["value"], multiInput: false })
    expect(signatures.get("two")).toEqual({ paths: ["schema", "options"], multiInput: true })
    expect(signatures.get("keyed")).toEqual({
      paths: ["options.cache", "options.strict"],
      multiInput: true,
    })
    expect(signatures.get("beta")?.multiInput).toBe(true)
  })
  it("leaves out what is not public, and what is not a function", () => {
    const names = [...getSignaturesOf([api]).keys()]
    expect(names).not.toContain("hidden")
    expect(names).not.toContain("Thing")
    expect(names).not.toContain("Options")
  })
  it("joins the tokens of a type, and ignores the ones around it", () => {
    const api = getPkg(
      getIface("Options", ["x", "y"]),
      getFn("wrapped", [
        ["first", "string"],
        ["o", ["Readonly<", "Options", ">"]],
      ]),
    )
    expect(getSignaturesOf([api]).get("wrapped")?.paths).toEqual(["first", "o.x", "o.y"])
  })
  it("takes an object with a single key as the parameter itself", () => {
    const single = getPkg(getIface("One", ["only"]), getFn("f", [["options", "One"]]))
    expect(getSignaturesOf([single]).get("f")).toEqual({ paths: ["options"], multiInput: false })
  })
  it("merges overloads and entry points, and reads a package with no members", () => {
    const merged = getSignaturesOf([
      getPkg(getFn("f", [["a", "string"]])),
      getPkg(
        getFn("f", [
          ["a", "string"],
          ["b", "number"],
        ]),
      ),
    ])
    expect(merged.get("f")).toEqual({ paths: ["a", "b"], multiInput: true })
    expect(getSignaturesOf([{ members: [{ members: [] }] }]).size).toBe(0)
    expect(getSignaturesOf([]).size).toBe(0)
  })
  it("follows an alias, and ignores a declaration that is neither an interface nor an alias", () => {
    const api = getPkg(
      getAlias("Opts", "{ a: number; b: number }"),
      {
        kind: "Class",
        name: "Thing",
        excerptTokens: [],
        members: [getProperty("p"), getProperty("q")],
      },
      getFn("viaAlias", [["o", "Opts"]]),
      getFn("viaClass", [["o", "Thing"]]),
    )
    const signatures = getSignaturesOf([api])
    expect(signatures.get("viaAlias")?.paths).toEqual(["o.a", "o.b"])
    expect(signatures.get("viaClass")?.paths).toEqual(["o"])
  })
  it("resolves a parameter's type across entry points", () => {
    const merged = getSignaturesOf([
      getPkg(getIface("Shared", ["x", "y"])),
      getPkg(getFn("f", [["o", "Shared"]])),
    ])
    expect(merged.get("f")?.paths).toEqual(["o.x", "o.y"])
  })
})

describe("getSignaturesOf, with locals API Extractor renamed", () => {
  /** A function taking one parameter whose type is a reference, as api-extractor writes it. */
  const getTakes = (name: string, text: string, canonicalReference: string) => ({
    kind: "Function",
    name,
    releaseTag: "Public",
    excerptTokens: [
      { kind: "Content", text: `export declare function ${name}(options: ` },
      { kind: "Reference", text, canonicalReference },
      { kind: "Content", text: "): void;" },
    ],
    parameters: [
      { parameterName: "options", parameterTypeTokenRange: { startIndex: 1, endIndex: 2 } },
    ],
  })
  const ROLLUP = [
    "declare interface Cache_2 {\n    a: number;\n    b: string;\n}",
    "export { Cache_2 as Cache }",
    "declare interface Result {\n    x: number;\n    y: number;\n}",
    "declare function fetch_2(options: Cache_2): void;",
    "export { fetch_2 as fetch }",
    "",
  ].join("\n")

  it("finds a renamed local through the reference, and lists a renamed function under the name it ships as", () => {
    const api = {
      kind: "Package",
      name: "pkg",
      members: [
        {
          kind: "EntryPoint",
          members: [
            getTakes("useCache", "Cache", "pkg!Cache_2:interface"),
            getTakes("fetch_2", "Cache", "pkg!Cache_2:interface"),
          ],
        },
      ],
    }
    const signatures = getSignaturesOf([api], [ROLLUP])
    expect(signatures.get("useCache")).toEqual({
      paths: ["options.a", "options.b"],
      multiInput: true,
    })
    expect(signatures.get("fetch")).toEqual({ paths: ["options.a", "options.b"], multiInput: true })
    expect([...signatures.keys()]).toEqual(["useCache", "fetch"])
  })

  it("keeps the text of a reference into another package, so it never reads as a local of the same name", () => {
    // The package imports `Result` from elsewhere as `R`; its own `Result` is another type.
    const api = {
      kind: "Package",
      name: "pkg",
      members: [{ kind: "EntryPoint", members: [getTakes("run", "R", "other!Result:type")] }],
    }
    expect(getSignaturesOf([api], [ROLLUP]).get("run")).toEqual({
      paths: ["options"],
      multiInput: false,
    })
  })
})

describe("getSignaturesOfTargets", () => {
  // Two targets each declare their own `Options`: one in its rolled-up `.d.ts`, one in its model.
  const express = {
    model: getPkg(getFn("express", [["options", "Options"]])),
    declaration: "declare interface Options {\n  app: string;\n  path: string;\n}\n",
  }
  const memory = {
    model: getPkg(getIface("Options", ["limit", "ttl"]), getFn("memory", [["options", "Options"]])),
  }
  it("resolves each function's types in its own target, in either order", () => {
    for (const targets of [
      [express, memory],
      [memory, express],
    ]) {
      const signatures = getSignaturesOfTargets(targets)
      expect(signatures.get("express")).toEqual({
        paths: ["options.app", "options.path"],
        multiInput: true,
      })
      expect(signatures.get("memory")).toEqual({
        paths: ["options.limit", "options.ttl"],
        multiInput: true,
      })
    }
  })
  it("merges a function two targets both export, as overloads are merged", () => {
    const one = { model: getPkg(getFn("shared", [["a", "string"]])) }
    const other = { model: getPkg(getFn("shared", [["b", "string"]])) }
    expect(getSignaturesOfTargets([one, other]).get("shared")).toEqual({
      paths: ["a", "b"],
      multiInput: true,
    })
    expect(getSignaturesOfTargets([one]).get("shared")).toEqual({ paths: ["a"], multiInput: false })
  })
  it("has nothing for no targets", () => {
    expect(getSignaturesOfTargets([]).size).toBe(0)
  })
})

describe("getParametersOf", () => {
  it("lists parameters by name and type, however they are written", () => {
    expect(getParametersOf("a: string, b?: number, ...rest: Validator<T>[]")).toEqual([
      { name: "a", type: "string" },
      { name: "b", type: "number" },
      { name: "rest", type: "Validator<T>[]" },
    ])
  })
  it("does not split inside a generic, a function type, an object or a tuple", () => {
    expect(
      getParametersOf(
        "map: Map<string, number>, fn: (a: number, b: number) => void, o: { x: 1, y: 2 }, t: [number, string]",
      ).map((p) => p.name),
    ).toEqual(["map", "fn", "o", "t"])
    expect(getParametersOf("f: (a) => void, g: string")).toHaveLength(2)
  })
  it("reads a parameter whatever the spacing around its colon", () => {
    expect(getParametersOf("a:string, b  :  number,   c?  : boolean")).toEqual([
      { name: "a", type: "string" },
      { name: "b", type: "number" },
      { name: "c", type: "boolean" },
    ])
  })
  it("skips a destructured parameter, which has no name of its own", () => {
    expect(getParametersOf("{ a: 1 }: Opts, b: string")).toEqual([{ name: "b", type: "string" }])
  })
  it("has no parameters for an empty list", () => {
    expect(getParametersOf("")).toEqual([])
  })
})

describe("functions held by a public object", () => {
  const getHolder = (name: string, type: string, releaseTag = "Public") => ({
    kind: "Variable",
    name,
    releaseTag,
    excerptTokens: [
      { kind: "Content", text: `${name}: ` },
      { kind: "Content", text: type },
    ],
    variableTypeTokenRange: { startIndex: 1, endIndex: 2 },
  })
  const declarations = [
    [
      "declare function range(minimum: number, maximum: number): Validator<number>;",
      "declare function one(value: string): Validator<string>;",
      "declare function all<T>(...validators: Validator<T>[]): Validator<T>;",
      "export declare function opts<T extends object>(options: Options, extra?: string): void;",
      "declare function length_2(expected: number): Validator<string>;",
    ].join("\n"),
  ]
  const api = getPkg(
    getIface("Options", ["cache", "strict"]),
    getHolder(
      "validators",
      "{ range: typeof range; one: typeof one; all: typeof all; len: typeof length_2; missing: typeof nowhere }",
    ),
    getHolder("tools", "{ opts: typeof opts }"),
    getHolder("hidden", "{ range: typeof range }", "Internal"),
  )
  it("reads them from the rolled-up declarations, naming each after its object", () => {
    const signatures = getSignaturesOf([api], declarations)
    expect(signatures.get("validators.range")).toEqual({
      paths: ["minimum", "maximum"],
      multiInput: true,
    })
    expect(signatures.get("validators.one")).toEqual({ paths: ["value"], multiInput: false })
    expect(signatures.get("validators.all")).toEqual({ paths: ["validators"], multiInput: false })
    expect(signatures.get("validators.len")?.paths).toEqual(["expected"])
  })
  it("reads past a function's own generics, and expands an object parameter", () => {
    expect(getSignaturesOf([api], declarations).get("tools.opts")).toEqual({
      paths: ["options.cache", "options.strict", "extra"],
      multiInput: true,
    })
  })
  it("leaves out a member with no declaration, an object that is not public, and everything without declarations", () => {
    const signatures = getSignaturesOf([api], declarations)
    expect(signatures.has("validators.missing")).toBe(false)
    expect(signatures.has("hidden.range")).toBe(false)
    expect([...getSignaturesOf([api]).keys()]).toEqual([])
  })
})

describe("types declared only in the rolled-up declarations", () => {
  const dts = [
    "declare interface Base { root: string; fs: string }",
    "declare interface Options<T> extends Base, Other { include: T; exclude?: T }",
    "declare interface Other {",
    "  readonly extra: number;",
    "  nested: { a: 1; b: 2 };",
    "}",
    "export declare interface Shown { x: 1; y: 2 }",
    "declare type Alias = { p: 1; q: 2 };",
    "declare type Chain = Alias;",
    "declare type Generic<T> = Base;",
    "declare function viaInterface(options: Options<string>): void;",
    "declare function viaAlias(a: Alias, b: Chain): void;",
    "declare function viaGeneric(g: Generic<number>): void;",
    "declare function plain(only: string): void;",
  ].join("\n")
  const holder = {
    kind: "Variable",
    name: "tools",
    releaseTag: "Public",
    excerptTokens: [
      { kind: "Content", text: "tools: " },
      {
        kind: "Content",
        text: "{ viaInterface: typeof viaInterface; viaAlias: typeof viaAlias; viaGeneric: typeof viaGeneric; plain: typeof plain }",
      },
    ],
    variableTypeTokenRange: { startIndex: 1, endIndex: 2 },
  }
  const getSignaturesOfDts = () =>
    getSignaturesOf([getPkg(holder, getFn("shown", [["o", "Shown"]]))], [dts])
  const more = [
    "declare interface Tight{ a: 1; b: 2 }",
    "// declare interface Fake { a: 1; b: 2 }",
    "// declare function hidden(a: string, b: string): void;",
    "export declare type Exported = { p: 1; q: 2 };",
    "declare type Tight2={ r: 1; s: 2 };",
    "declare interface Single { only: 1 }",
    "declare interface Edge{a: 1;b}",
    "declare interface Arrow<F = () => void> extends Edge { k1: F; k2: F }",
    "declare type Gen<T>= Edge;",
    "declare function lit(p: { m: 1; n: 2 }, a: Arrow<1>, g: Gen<2>): void;",
    "declare interface Wide<T>  extends  Single ,  Edge  { w: T; v: T }",
    "declare function edgy(e: Edge, w: Wide<1>): void;",
    "declare function spaced <T> (x: T, y: T): void;",
    "// declare interface Fake { f1: 1; f2: 2 }",
    "declare function fakeFn(f: Fake): void;",
    "declare function tightFn(a: Tight, b: Exported, c: Tight2, d: Single): void;",
  ].join("\n")
  const getHolderTwo = (releaseTag: string) => ({
    kind: "Variable",
    name: "kit",
    releaseTag,
    excerptTokens: [
      { kind: "Content", text: "kit: " },
      {
        kind: "Content",
        text: "{spaced:typeof  spaced; hidden: typeof hidden; tight: typeof tightFn; edgy: typeof edgy; lit: typeof lit; fake: typeof fakeFn}",
      },
    ],
    variableTypeTokenRange: { startIndex: 1, endIndex: 2 },
  })
  it("reads declarations written without the usual spacing, and ignores a mention in a comment", () => {
    const found = getSignaturesOf([getPkg(getHolderTwo("Beta"))], [more])
    expect(found.get("kit.spaced")?.paths).toEqual(["x", "y"])
    expect(found.has("kit.hidden")).toBe(false)
    expect(found.get("kit.edgy")?.paths).toEqual([
      "e.a",
      "e.b",
      "w.only",
      "w.a",
      "w.b",
      "w.w",
      "w.v",
    ])
    expect(found.get("kit.lit")?.paths).toEqual([
      "p.m",
      "p.n",
      "a.a",
      "a.b",
      "a.k1",
      "a.k2",
      "g.a",
      "g.b",
    ])
    expect(found.get("kit.fake")?.paths).toEqual(["f"])
    expect(found.get("kit.tight")?.paths).toEqual(["a.a", "a.b", "b.p", "b.q", "c.r", "c.s", "d"])
  })
  it("leaves out a held function whose object is not public, even with declarations", () => {
    expect(getSignaturesOf([getPkg(getHolderTwo("Internal"))], [more]).size).toBe(0)
  })
  it("reads an interface's keys, and the keys of every base it extends, however many", () => {
    expect(getSignaturesOfDts().get("tools.viaInterface")?.paths.sort()).toEqual(
      [
        "options.exclude",
        "options.extra",
        "options.fs",
        "options.include",
        "options.nested",
        "options.root",
      ].sort(),
    )
  })
  it("reads a type alias, one that names another, and a generic alias", () => {
    expect(getSignaturesOfDts().get("tools.viaAlias")?.paths).toEqual(["a.p", "a.q", "b.p", "b.q"])
    expect(getSignaturesOfDts().get("tools.viaGeneric")?.paths).toEqual(["g.root", "g.fs"])
  })
  it("leaves a plain parameter, and prefers the model's own declaration of an exported type", () => {
    expect(getSignaturesOfDts().get("tools.plain")?.paths).toEqual(["only"])
    expect(getSignaturesOfDts().get("shown")?.paths).toEqual(["o.x", "o.y"])
  })
})

describe("parseAccounting", () => {
  it("reads each of the five forms", () => {
    expect(parseAccounting("swept")).toEqual({ kind: "swept" })
    expect(parseAccounting("see sweep: width")).toBeUndefined()
    expect(parseAccounting("so variant: cold")).toBeUndefined()
    expect(parseAccounting("note fixed: a long enough reason")).toBeUndefined()
    expect(parseAccounting(" sweep: width ")).toEqual({ kind: "sweep", name: "width" })
    expect(parseAccounting("variant:cold")).toEqual({ kind: "variant", name: "cold" })
    expect(parseAccounting("fixed: held at ten on purpose")).toEqual({
      kind: "fixed",
      reason: "held at ten on purpose",
    })
    expect(parseAccounting("not covered:  only changes the message text ")).toEqual({
      kind: "not covered",
      reason: "only changes the message text",
    })
  })
  it("rejects anything else, and a reason that says nothing", () => {
    for (const value of [
      "",
      "sweep:",
      "sweep: a b",
      "fixed:",
      "fixed: short",
      "maybe",
      3,
      null,
      undefined,
      "swept now",
    ]) {
      expect(parseAccounting(value), String(value)).toBeUndefined()
    }
    expect(MIN_REASON).toBe(10)
    expect(parseAccounting(`fixed: ${"x".repeat(MIN_REASON)}`)?.kind).toBe("fixed")
    expect(parseAccounting(`fixed: ${"x".repeat(MIN_REASON - 1)}`)).toBeUndefined()
  })
})

describe("getCoverageFindings", () => {
  const signatures = new Map([
    ["multi", { paths: ["a", "b.x", "b.y"], multiInput: true }],
    ["single", { paths: ["a"], multiInput: false }],
    ["skipped", { paths: ["a", "b"], multiInput: true }],
  ])
  const getBench = (covers: Record<string, Record<string, string>>) => ({
    suite: "s",
    benchmark: "f",
    covers,
  })
  it("asks for a benchmark of a function with several inputs, naming them", () => {
    expect(getCoverageFindings(signatures, [], { skipped: "x" })).toEqual([
      {
        kind: "unbenchmarked",
        function: "multi",
        message:
          "`multi` takes 3 inputs (a, b.x, b.y) and no benchmark exercises it. Benchmark it, or say why not under `notBenchmarked`.",
      },
    ])
  })
  it("asks for every input to be accounted for, in whichever benchmark covers it", () => {
    const findings = getCoverageFindings(
      signatures,
      [
        getBench({ multi: { a: "swept" } }),
        { suite: "s", benchmark: "g", covers: { multi: { "b.x": "swept" } } },
      ],
      { skipped: "x" },
    )
    expect(findings).toEqual([
      {
        kind: "unaccounted",
        function: "multi",
        path: "b.y",
        message:
          "`multi`: `b.y` is not accounted for. In the benchmark that covers it, say whether it is swept, a variant, fixed (and why) or not covered (and why).",
      },
    ])
  })
  it("asks for a benchmark when only other functions are benchmarked", () => {
    const findings = getCoverageFindings(signatures, [getBench({ other: { a: "swept" } })], {
      skipped: "x",
    })
    expect(findings.filter((f) => f.kind === "unbenchmarked").map((f) => f.function)).toEqual([
      "multi",
    ])
  })
  it("is satisfied when every input is accounted for, or the function is listed as not benchmarked", () => {
    expect(
      getCoverageFindings(
        signatures,
        [getBench({ multi: { a: "swept", "b.x": "swept", "b.y": "swept" } })],
        {
          skipped: "x",
        },
      ),
    ).toEqual([])
    expect(getCoverageFindings(signatures, [], { multi: "x", skipped: "y" })).toEqual([])
  })
  it("does not ask about a function with a single input", () => {
    expect(getCoverageFindings(signatures, [], { multi: "x", skipped: "y" })).toEqual([])
  })
  it("calls a name that is not a public function, or a path it does not take, stale", () => {
    const findings = getCoverageFindings(
      signatures,
      [
        getBench({
          ghost: { a: "swept" },
          multi: { a: "swept", "b.x": "swept", "b.y": "swept", "b.z": "swept" },
        }),
      ],
      { skipped: "x", phantom: "y" },
    )
    expect(findings).toEqual([
      {
        kind: "stale",
        function: "ghost",
        message: "s / f covers `ghost`, which is not a public function of this package.",
      },
      {
        kind: "stale",
        function: "multi",
        path: "b.z",
        message: "s / f accounts for `multi`: `b.z`, which that function does not take.",
      },
      {
        kind: "stale",
        function: "phantom",
        message:
          "`notBenchmarked` names `phantom`, which is not a public function of this package.",
      },
    ])
  })
})

describe("scanCoverage", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-coverage-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const put = (file: string, value: unknown) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    writeFileSync(path.join(dir, file), JSON.stringify(value))
  }
  const getBaseline = (entry: string, api: object) =>
    put(`${API_CONTRACT_DIR}/${entry}/baseline.api.json`, api)
  const api = getPkg(
    getFn("load", [
      ["a", "string"],
      ["b", "number"],
    ]),
    getFn("solo", [["a", "string"]]),
  )

  it("has nothing to cover without an API target", () => {
    expect(scanCoverage(dir)).toEqual({
      state: "no-api",
      suites: [],
      functions: 0,
      findings: [],
      stale: [],
    })
    mkdirSync(path.join(dir, API_CONTRACT_DIR, "empty"), { recursive: true })
    expect(scanCoverage(dir).state).toBe("no-api")
  })
  it("reads every entry point's baseline and declarations, in order, ignoring a folder without one", () => {
    getBaseline("b", getPkg(getFn("x", [["p", "string"]])))
    getBaseline("a", getPkg(getFn("y", [["p", "string"]])))
    mkdirSync(path.join(dir, API_CONTRACT_DIR, "c"))
    writeFileSync(
      path.join(dir, API_CONTRACT_DIR, "a", "baseline.d.ts"),
      "declare function y(): void",
    )
    const { targets } = readApi(dir)
    expect(
      targets.map(
        ({ model }) =>
          (model as { members: { members: { name: string }[] }[] }).members[0]?.members[0]?.name,
      ),
    ).toEqual(["y", "x"])
    expect(targets.map((target) => target.declaration)).toEqual([
      "declare function y(): void",
      undefined,
    ])
  })
  const getCurrent = (entry: string, api: object) =>
    put(`${API_CONTRACT_DIR}/${entry}/current.api.json`, api)
  const getText = (file: string, value: string) => {
    mkdirSync(path.dirname(path.join(dir, API_CONTRACT_DIR, file)), { recursive: true })
    writeFileSync(path.join(dir, API_CONTRACT_DIR, file), value)
  }
  /** The name of every function each target's model declares, target by target. */
  const getNames = (targets: { model: object }[]) =>
    targets.map(({ model }) =>
      (model as { members: { members: { name: string }[] }[] }).members.flatMap((entry) =>
        entry.members.map((member) => member.name),
      ),
    )
  const getCovering = (covers: Record<string, Record<string, string>>) =>
    put("benchmarks/s/results.json", {
      analysis: { coverage: { benchmarks: [{ id: "b", covers }] } },
    })
  const load = getFn("load", [
    ["a", "string"],
    ["b", "number"],
  ])
  const solo = getFn("solo", [["a", "string"]])
  const createAuth = getFn("createAuth", [
    ["store", "string"],
    ["policy", "string"],
  ])

  it("judges a function the branch adds, which only the current API lists", () => {
    getBaseline("index", getPkg(load, solo))
    getCurrent("index", getPkg(load, solo, createAuth))
    getCovering({
      load: { a: "swept", b: "swept" },
      createAuth: { store: "swept", policy: "fixed: one policy is enough" },
    })
    expect(scanCoverage(dir)).toMatchObject({ state: "checked", functions: 2, findings: [] })
  })
  it("reports a function the branch removes as stale while a benchmark still covers it", () => {
    getBaseline("index", getPkg(load, solo))
    getCurrent("index", getPkg(solo))
    getCovering({ load: { a: "swept", b: "swept" } })
    expect(scanCoverage(dir).findings).toEqual([
      {
        kind: "stale",
        function: "load",
        message: "s / b covers `load`, which is not a public function of this package.",
      },
    ])
  })
  it("reads targets at any depth, in sorted order, each from its current API where it has one", () => {
    getBaseline("store/memory", getPkg(getFn("memory", [])))
    getText("store/memory/baseline.d.ts", "M")
    getCurrent("adapters/express", getPkg(getFn("express", [])))
    getText("adapters/express/current.d.ts", "E")
    getBaseline("index", getPkg(getFn("old", [])))
    getText("index/baseline.d.ts", "old I")
    getCurrent("index", getPkg(getFn("index", [])))
    getText("index/current.d.ts", "I")
    getBaseline("runtime", getPkg(getFn("runtime", [])))
    getBaseline("runtime/cache", getPkg(getFn("cache", [])))
    mkdirSync(path.join(dir, API_CONTRACT_DIR, "empty", "deeper"), { recursive: true })
    getText("notes.txt", "a file beside the targets")
    const { targets } = readApi(dir)
    expect(getNames(targets)).toEqual([["express"], ["index"], ["runtime"], ["cache"], ["memory"]])
    expect(targets.map((target) => target.declaration)).toEqual([
      "E",
      "I",
      undefined,
      undefined,
      "M",
    ])
  })
  it("falls back to the baseline where a target has no current API", () => {
    getBaseline("index", getPkg(load))
    getText("index/baseline.d.ts", "B")
    getText("index/current.d.ts", "a current.d.ts without its current.api.json")
    const { targets } = readApi(dir)
    expect(getNames(targets)).toEqual([["load"]])
    expect(targets.map((target) => target.declaration)).toEqual(["B"])
    getCovering({ load: { a: "swept", b: "swept" } })
    expect(scanCoverage(dir)).toMatchObject({ state: "checked", functions: 1, findings: [] })
  })
  it("resolves each function's parameter types in its own target, when two targets name a type alike", () => {
    getCurrent("adapters/express", getPkg(getFn("express", [["options", "Options"]])))
    getText(
      "adapters/express/current.d.ts",
      "declare interface Options {\n  app: string;\n  path: string;\n}\n",
    )
    getCurrent(
      "store/memory",
      getPkg(
        getIface("Options", ["limit", "ttl", "clock"]),
        getFn("memory", [["options", "Options"]]),
      ),
    )
    const scan = scanCoverage(dir)
    expect(scan.findings.map((finding: { message: string }) => finding.message)).toEqual([
      "`express` takes 2 inputs (options.app, options.path) and no benchmark exercises it. Benchmark it, or say why not under `notBenchmarked`.",
      "`memory` takes 3 inputs (options.limit, options.ttl, options.clock) and no benchmark exercises it. Benchmark it, or say why not under `notBenchmarked`.",
    ])
  })
  it("does not follow a symbolic link, so a link back up the tree cannot loop", () => {
    getBaseline("index", getPkg(load))
    // A junction on Windows needs no privilege; elsewhere the type is ignored.
    symlinkSync(
      path.join(dir, API_CONTRACT_DIR),
      path.join(dir, API_CONTRACT_DIR, "index", "loop"),
      "junction",
    )
    expect(getNames(readApi(dir).targets)).toEqual([["load"]])
  })
  it("reports every multi-input function when there are no suites", () => {
    getBaseline("main", api)
    const scan = scanCoverage(dir)
    expect(scan.state).toBe("checked")
    expect(scan.functions).toBe(1)
    expect(scan.findings.map((f: { kind: string }) => f.kind)).toEqual(["unbenchmarked"])
  })
  it("reads what each suite covers, and what it leaves out", () => {
    getBaseline("main", api)
    put("benchmarks/one/results.json", {
      analysis: {
        coverage: { benchmarks: [{ id: "load", covers: { load: { a: "swept", b: "swept" } } }] },
      },
    })
    put("benchmarks/two/results.json", {
      analysis: { coverage: { notBenchmarked: { other: "x" } } },
    })
    const scan = scanCoverage(dir)
    expect(scan.suites).toEqual(["one", "two"])
    expect(scan.findings).toEqual([expect.objectContaining({ kind: "stale", function: "other" })])
  })
  it("reads the functions a public object holds from the entry point's declarations", () => {
    getBaseline(
      "main",
      getPkg({
        kind: "Variable",
        name: "validators",
        releaseTag: "Public",
        excerptTokens: [
          { kind: "Content", text: "validators: " },
          { kind: "Content", text: "{ range: typeof range }" },
        ],
        variableTypeTokenRange: { startIndex: 1, endIndex: 2 },
      }),
    )
    writeFileSync(
      path.join(dir, API_CONTRACT_DIR, "main", "baseline.d.ts"),
      "declare function range(minimum: number, maximum: number): void;\n",
    )
    put("benchmarks/s/results.json", {
      analysis: {
        coverage: {
          benchmarks: [
            { id: "range", covers: { "validators.range": { minimum: "swept", maximum: "swept" } } },
          ],
        },
      },
    })
    expect(scanCoverage(dir)).toMatchObject({ state: "checked", functions: 1, findings: [] })
    put("benchmarks/s/results.json", { analysis: { coverage: { benchmarks: [] } } })
    expect(scanCoverage(dir).findings.map((f: { function: string }) => f.function)).toEqual([
      "validators.range",
    ])
  })
  it("names the suites whose results do not say what they cover", () => {
    getBaseline("main", api)
    put("benchmarks/old/results.json", { analysis: {} })
    put("benchmarks/new/results.json", { analysis: { coverage: { benchmarks: [] } } })
    const scan = scanCoverage(dir)
    expect(scan).toMatchObject({ state: "no-coverage", stale: ["old"], findings: [] })
  })
  it("reads a suite with no results yet from its own declaration", () => {
    getBaseline("main", api)
    const suite = path.join(dir, "benchmarks", "first", "suite.mjs")
    mkdirSync(path.dirname(suite), { recursive: true })
    writeFileSync(
      suite,
      'export default { functions: [{ id: "load", covers: { load: { a: "swept", b: "swept" } } }, { id: "plain" }], notBenchmarked: { other: "x" } }\n',
    )
    const scan = scanCoverage(dir)
    expect(scan.suites).toEqual(["first"])
    expect(scan.findings).toEqual([expect.objectContaining({ kind: "stale", function: "other" })])
  })
  it("reports a suite with no results that cannot be loaded, naming the error", () => {
    getBaseline("main", api)
    const suite = path.join(dir, "benchmarks", "broken", "suite.mjs")
    mkdirSync(path.dirname(suite), { recursive: true })
    writeFileSync(suite, 'throw new TypeError("no such export")\n')
    const [first, ...rest] = scanCoverage(dir).findings
    expect(first).toEqual({
      kind: "unloadable",
      function: "broken",
      message:
        "The suite `benchmarks/broken/suite.mjs` has no results yet and could not be loaded to read what it covers: TypeError: no such export",
    })
    expect(rest.map((f: { kind: string }) => f.kind)).toEqual(["unbenchmarked"])
  })
  it("joins the lines of a load error that ends its lines the Windows way", () => {
    getBaseline("main", api)
    const suite = path.join(dir, "benchmarks", "broken", "suite.mjs")
    mkdirSync(path.dirname(suite), { recursive: true })
    writeFileSync(suite, 'throw new Error("two problems:\\r\\n- one\\r\\n- two\\r\\nend")\n')
    expect(scanCoverage(dir).findings[0]).toMatchObject({
      message: expect.stringMatching(/read what it covers: Error: two problems: - one - two$/u),
    })
  })
  const COVERED = {
    analysis: {
      coverage: { benchmarks: [{ id: "load", covers: { load: { a: "swept", b: "swept" } } }] },
    },
  }
  it("reports a suite that cannot be loaded even when it has results, and never reads the results in its place", () => {
    getBaseline("main", api)
    put("benchmarks/s/results.json", COVERED)
    writeFileSync(path.join(dir, "benchmarks", "s", "suite.mjs"), 'throw new Error("not read")\n')
    mkdirSync(path.join(dir, "benchmarks", "notes"), { recursive: true })
    const scan = scanCoverage(dir)
    expect(scan.state).toBe("checked")
    expect(scan.suites).toEqual(["s"])
    expect(scan.findings).toEqual([
      {
        kind: "unloadable",
        function: "s",
        message:
          "The suite `benchmarks/s/suite.mjs` could not be loaded, so what it covers is unknown; its committed results are not read in its place: Error: not read",
      },
      // The results cover `load`; they were not read, so `load` is a gap.
      expect.objectContaining({ kind: "unbenchmarked", function: "load" }),
    ])
  })
  it("reads the results of a suite folder that has results and no suite.mjs", () => {
    getBaseline("main", api)
    put("benchmarks/s/results.json", COVERED)
    expect(scanCoverage(dir)).toMatchObject({ state: "checked", suites: ["s"], findings: [] })
  })
  // A suite written the way a package writes one, through the kit's defineSuite, with one sentence of `words` words.
  const writeKitSuite = (suite: string, words: number) => {
    const kit = pathToFileURL(path.join(ROOT, "scripts", "benchmark", "kit", "index.mjs")).href
    const why = `${Array.from({ length: words - 1 }, () => "word").join(" ")} end.`
    const reason = "A sufficiently long and honest explanation."
    const swept = { name: "items", how: "swept", description: "The tier axis." }
    const file = path.join(dir, "benchmarks", suite, "suite.mjs")
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(
      file,
      [
        `import { defineSuite } from ${JSON.stringify(kit)}`,
        `const reason = ${JSON.stringify(reason)}`,
        `const swept = ${JSON.stringify(swept)}`,
        "export default defineSuite({",
        '  package: { name: "demo" },',
        '  workload: { unit: "item", description: "One item processed per unit of n." },',
        "  endToEnd: {",
        "    purpose: reason,",
        "    baseline: { description: reason, setup: (n) => n, run: (n) => n },",
        "    withPackage: { description: reason, setup: (n) => n, run: (n) => n },",
        "    variables: [swept],",
        "  },",
        "  functions: [{",
        `    id: "sum", why: ${JSON.stringify(why)}, poorPerformanceMeans: reason, expectedComplexity: "linear",`,
        "    complexityReason: reason, variables: [swept],",
        '    inEndToEnd: { callsPerOperation: 1, description: "Called once per operation." },',
        "    setup: (n) => n, run: (n) => n,",
        "  }],",
        "})",
        "",
      ].join("\n"),
    )
  }
  it("reports a suite that defineSuite refuses for a sentence over 25 words, though committed results exist", () => {
    getBaseline("main", api)
    put("benchmarks/s/results.json", COVERED)
    writeKitSuite("s", 25)
    expect(scanCoverage(dir).findings.map((f: { kind: string }) => f.kind)).not.toContain(
      "unloadable",
    )
    writeKitSuite("s", 26)
    const [first] = scanCoverage(dir).findings as {
      kind: string
      function: string
      message: string
    }[]
    expect(first?.kind).toBe("unloadable")
    expect(first?.function).toBe("s")
    expect(first?.message).toMatch(/SuiteDefinitionError: .*sentence of 26 words/u)
  })
  it("reports an unloadable suite in a package with no API, and in one whose results must be re-rendered", () => {
    mkdirSync(path.join(dir, "benchmarks", "s"), { recursive: true })
    writeFileSync(path.join(dir, "benchmarks", "s", "suite.mjs"), 'throw new Error("broken")\n')
    expect(scanCoverage(dir)).toEqual({
      state: "no-api",
      suites: ["s"],
      functions: 0,
      findings: [
        {
          kind: "unloadable",
          function: "s",
          message:
            "The suite `benchmarks/s/suite.mjs` has no results yet and could not be loaded to read what it covers: Error: broken",
        },
      ],
      stale: [],
    })
    getBaseline("main", api)
    put("benchmarks/old/results.json", { analysis: {} })
    expect(scanCoverage(dir)).toMatchObject({
      state: "no-coverage",
      stale: ["old"],
      findings: [expect.objectContaining({ kind: "unloadable", function: "s" })],
    })
  })
  it("prefers a suite's declaration to results measured before it was edited", () => {
    getBaseline("main", api)
    // The committed results predate the benchmark's `b` entry; the suite declares it.
    put("benchmarks/s/results.json", {
      analysis: { coverage: { benchmarks: [{ id: "load", covers: { load: { a: "swept" } } }] } },
    })
    writeFileSync(
      path.join(dir, "benchmarks", "s", "suite.mjs"),
      'export default { functions: [{ id: "load", covers: { load: { a: "swept", b: "fixed: one value is enough" } } }] }\n',
    )
    expect(scanCoverage(dir)).toMatchObject({ state: "checked", suites: ["s"], findings: [] })
    // And a suite that drops a benchmark is judged without it, whatever the results still say.
    writeFileSync(
      path.join(dir, "benchmarks", "s", "suite.mjs"),
      "export default { functions: [] }\n",
    )
    expect(scanCoverage(dir).findings.map((f: { kind: string }) => f.kind)).toEqual([
      "unbenchmarked",
    ])
  })
  it("loads the package a suite imports by name from the working tree, never a stale installed copy", () => {
    getBaseline("main", api)
    put("package.json", { name: "pkg", type: "module", exports: { "./covers": "./covers.mjs" } })
    writeFileSync(
      path.join(dir, "covers.mjs"),
      'export const covers = { load: { a: "swept", b: "swept" } }\n',
    )
    // An older release installed at the root: it has no `./covers` export, so loading it would fail.
    put("node_modules/pkg/package.json", { name: "pkg", type: "module", exports: {} })
    const suite = path.join(dir, "benchmarks", "s", "suite.mjs")
    mkdirSync(path.dirname(suite), { recursive: true })
    writeFileSync(
      suite,
      'import { covers } from "pkg/covers"\nexport default { functions: [{ id: "load", covers }] }\n',
    )
    expect(scanCoverage(dir)).toMatchObject({ state: "checked", suites: ["s"], findings: [] })
  })
  it("reads the package name only from a package.json that has one", () => {
    expect(getPackageName('{"name":"pkg"}')).toBe("pkg")
    expect(getPackageName('{"name":7}')).toBe("")
    expect(getPackageName("{}")).toBe("")
    expect(getPackageName("null")).toBe("")
    expect(getPackageName("not json")).toBe("")
  })
  it("reads a declaration even when the results predate coverage", () => {
    getBaseline("main", api)
    put("benchmarks/s/results.json", { analysis: {} })
    writeFileSync(
      path.join(dir, "benchmarks", "s", "suite.mjs"),
      'export default { functions: [{ id: "load", covers: { load: { a: "swept", b: "swept" } } }] }\n',
    )
    expect(scanCoverage(dir)).toMatchObject({ state: "checked", stale: [], findings: [] })
  })
  it("tolerates results with no analysis at all", () => {
    getBaseline("main", api)
    put("benchmarks/bare/results.json", {})
    put("benchmarks/null/results.json", null)
    expect(scanCoverage(dir)).toMatchObject({ state: "no-coverage", stale: ["bare", "null"] })
  })
})

describe("createBenchmarkCoverageCheck (policy)", () => {
  const judge = (value: unknown) =>
    createBenchmarkCoverageCheck().policy(makeContext(makeJsonResult(value)))
  it("runs the bundled script and asks for JSON", () => {
    const check = createBenchmarkCoverageCheck()
    const command = check.run as readonly string[]
    expect(command[0]).toBe("node")
    expect(command[1]).toMatch(/scripts[\\/]check-benchmark-coverage\.mjs$/)
    expect(check.output).toEqual({ format: "json" })
  })
  // Built while the file is collected, as test/parts.test.ts does: calling it inside a test would cover every
  // line of the standard here, and only this one line is asserted.
  const wired = createStandardChecks({}).BenchmarkCoverage
  it("runs after ApiContract, which writes the current API it reads", () => {
    expect(wired.dependsOn).toEqual(["ApiContract"])
  })
  it("passes a package with no API target", async () => {
    expect(await judge({ ok: true, state: "no-api" })).toEqual({
      outcome: "pass",
      rationale:
        "BenchmarkCoverage: this package has no API under `.repo-contract/api-contract/`, so it has no public functions to cover.",
    })
  })
  it("fails a package with no API when a suite cannot be loaded", async () => {
    const unloadable = {
      kind: "unloadable",
      message: "The suite `benchmarks/s/suite.mjs` could not be loaded: x",
    }
    expect(await judge({ ok: true, state: "no-api", findings: [unloadable] })).toEqual({
      outcome: "fail",
      rationale:
        "BenchmarkCoverage: 1 benchmark suite(s) could not be loaded. Fix each so `node --input-type=module -e 'await import(\"./benchmarks/<name>/suite.mjs\")'` loads it:\n- The suite `benchmarks/s/suite.mjs` could not be loaded: x",
    })
  })
  it("passes a package with no API whatever other finding is reported", async () => {
    const finding = { kind: "uncovered", message: "one" }
    expect((await judge({ ok: true, state: "no-api", findings: [finding] })).outcome).toBe("pass")
  })
  it("counts a suite that cannot be loaded among the gaps once there are functions to cover", async () => {
    const finding = { kind: "unloadable", message: "one" }
    const { outcome, rationale } = await judge({ ok: true, state: "checked", findings: [finding] })
    expect(outcome).toBe("fail")
    expect(rationale).toMatch(/^BenchmarkCoverage: 1 gap\(s\) between/u)
  })
  it("passes a checked package whose report lists no findings", async () => {
    const value = { ok: true, state: "checked", functions: 1, suites: ["a"] }
    expect((await judge(value)).outcome).toBe("pass")
  })
  it("fails with the unloadable suites and the suites to re-render together", async () => {
    const unloadable = { kind: "unloadable", message: "one" }
    const result = await judge({
      ok: true,
      state: "no-coverage",
      stale: ["a"],
      findings: [unloadable],
    })
    expect(result.outcome).toBe("fail")
    expect(result.rationale.split("\n").slice(1)).toEqual([
      "- one",
      "- benchmarks/a/results.json does not say what it covers: re-render it with `benchmark --render`",
    ])
  })
  it("fails, naming the suites to re-render", async () => {
    expect(await judge({ ok: true, state: "no-coverage", stale: ["a", "b"] })).toEqual({
      outcome: "fail",
      rationale:
        "BenchmarkCoverage: 2 benchmark suite(s) have committed results that do not say what they cover. Re-render them with `benchmark --render` (no measuring) and commit the result:\n- benchmarks/a/results.json\n- benchmarks/b/results.json",
    })
  })
  it("fails with every gap", async () => {
    expect(
      await judge({
        ok: true,
        state: "checked",
        findings: [{ message: "one" }, { message: "two" }],
      }),
    ).toEqual({
      outcome: "fail",
      rationale:
        "BenchmarkCoverage: 2 gap(s) between the public functions that take several inputs and the benchmarks that cover them. Add a benchmark for each, or record why it is not covered:\n- one\n- two",
    })
  })
  it("passes when everything is covered", async () => {
    expect(
      await judge({ ok: true, state: "checked", functions: 3, suites: ["a", "b"], findings: [] }),
    ).toEqual({
      outcome: "pass",
      rationale:
        "BenchmarkCoverage: all 3 public function(s) with several inputs are benchmarked, and every one of their inputs is accounted for (2 suite(s)).",
    })
  })
  it("fails closed on output that is not the envelope or a run that did not finish", async () => {
    const bad = await createBenchmarkCoverageCheck().policy(
      makeContext(makeResult({ stdout: "oops" })),
    )
    expect(bad.rationale).toBe(
      "BenchmarkCoverage: output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\noops",
    )
    const stuck = await createBenchmarkCoverageCheck().policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(stuck.rationale).toBe(
      "check-benchmark-coverage did not run to completion (status: timed_out).",
    )
  })
})
