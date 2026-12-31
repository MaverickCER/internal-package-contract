import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  MANIFEST_VERSION,
  buildManifest,
  getManifestTarget,
  parseDocComment,
  getProse,
} from "../scripts/documentation/manifest.mjs"
import { run } from "../scripts/generate/run.mjs"
import {
  getEntryKey,
  getObjectTargets,
  renderDocumentationObject,
} from "../scripts/documentation/object.mjs"
import { getDocCommentProblems } from "../scripts/documentation/check.mjs"
import {
  RUNNABLE_LANGUAGES,
  listDocumentationExamples,
} from "../scripts/documentation/examples.mjs"
import { createDocCommentsCheck } from "../checks/doc-comments.js"
import { spawnSync } from "node:child_process"
import { makeContext, makeJsonResult, makeResult } from "./support.js"
import { writeModel } from "./support/api-model.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-documentation-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
const getIo = () => {
  const out: string[] = []
  const err: string[] = []
  return {
    out,
    err,
    io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
  }
}
const getToken = (text: string) => ({ kind: "Content", text })

const MAKE_WIDGET = [
  "/**",
  " * Makes a widget. See {@link Widget} and {@link Widget.size | its size}.",
  " *",
  " * A second paragraph,",
  " * over two lines.",
  " * @param size - How big, in pixels.",
  " * @returns The widget.",
  " * @error ACME.TOO_BIG - The size is over 100. [error-cap: id=acme.too_big; level=error; next=fix-input]",
  " * @example A small one",
  " * ```ts",
  " * // @param in code is code, not a tag",
  " * const w = makeWidget(3)",
  " * ```",
  " * @public",
  " */",
].join("\n")

/** A package with a root entry, a `./extra` entry, a schema file and the manifest export. */
const getProject = (exportsMore: Record<string, unknown> = {}) => {
  const pkg = {
    name: "@acme/widget",
    version: "0.2.0",
    exports: {
      ".": { import: { types: "./dist/index.d.ts", default: "./dist/index.js" } },
      "./extra": "./dist/extra.js",
      "./schema": "./schemas/report.schema.json",
      "./documentation.json": "./documentation.json",
      "./package.json": "./package.json",
      ...exportsMore,
    },
  }
  write("package.json", JSON.stringify(pkg))
  write(
    "docs/surface.json",
    JSON.stringify({ entries: { ".": { purpose: "Widgets." } }, legalSurface: [] }),
  )
  writeModel(
    dir,
    ".repo-contract/api-contract/index/baseline.api.json",
    JSON.stringify({
      members: [
        {
          members: [
            {
              kind: "Function",
              name: "makeWidget",
              releaseTag: "Public",
              docComment: MAKE_WIDGET,
              fileUrlPath: "src/widget.ts",
              excerptTokens: [
                getToken("export declare function makeWidget(size: number): "),
                getToken("Widget"),
                getToken(";"),
              ],
            },
            {
              kind: "Interface",
              name: "Widget",
              releaseTag: "Beta",
              docComment: "/**\n * A widget.\n * @beta\n */\n",
              excerptTokens: [getToken("export interface Widget ")],
              members: [
                {
                  kind: "PropertySignature",
                  name: "size",
                  docComment: "/**\n * Its size.\n * @defaultValue 3\n */\n",
                  excerptTokens: [getToken("readonly size: number;")],
                },
              ],
            },
            {
              kind: "Function",
              name: "hidden",
              releaseTag: "Internal",
              excerptTokens: [getToken("export declare function hidden(): void;")],
            },
          ],
        },
      ],
    }),
  )
  writeModel(
    dir,
    ".repo-contract/api-contract/extra/baseline.api.json",
    JSON.stringify({ members: [{ members: [] }] }),
  )
  return pkg
}

describe("prose", () => {
  it("writes links as their text, joins lines in a paragraph, and keeps fenced code as it is", () => {
    expect(getProse("See {@link A} and {@link B.c | the c}.\nMore.\n\nNext.")).toBe(
      "See A and the c. More.\n\nNext.",
    )
    expect(getProse("Before\n```ts\nconst a = 1\n  const b = 2\n```\nafter")).toBe(
      "Before\n\n```ts\nconst a = 1\n  const b = 2\n```\n\nafter",
    )
    expect(getProse("{@linkcode X}")).toBe("X")
  })
})

describe("parseDocComment", () => {
  it("reads the summary, params, returns, errors without error-cap's mark, and examples by fence", () => {
    expect(parseDocComment(MAKE_WIDGET)).toEqual({
      summary: "Makes a widget. See Widget and its size.\n\nA second paragraph, over two lines.",
      params: [{ name: "size", text: "How big, in pixels." }],
      returns: "The widget.",
      errors: [{ code: "ACME.TOO_BIG", message: "The size is over 100." }],
      examples: [
        {
          title: "A small one",
          language: "ts",
          code: "// @param in code is code, not a tag\nconst w = makeWidget(3)",
        },
      ],
      see: [],
      throws: [],
    })
  })

  it("reads default values, deprecations, see and throws, and keeps an unknown tag as remarks", () => {
    const doc = parseDocComment(
      [
        "/**",
        " * Old.",
        " * @remarks Kept for now.",
        " * @defaultValue `true`",
        " * @deprecated Use {@link New}.",
        " * @see https://example.com",
        " * @throws Never.",
        " * @customTag something",
        " * @param plain no hyphen",
        " * @example",
        " * old()",
        " */",
      ].join("\n"),
    )
    expect(doc).toMatchObject({
      summary: "Old.",
      remarks: "Kept for now.\n\n@customTag something",
      defaultValue: "`true`",
      deprecated: "Use New.",
      see: ["https://example.com"],
      throws: ["Never."],
      params: [{ name: "plain", text: "no hyphen" }],
      examples: [{ code: "old()" }],
    })
  })

  it("answers an empty description for no comment", () => {
    expect(parseDocComment(undefined)).toEqual({
      summary: "",
      params: [],
      examples: [],
      errors: [],
      see: [],
      throws: [],
    })
  })
})

describe("getManifestTarget", () => {
  it("names the file the package exports as ./documentation.json, or nothing", () => {
    expect(getManifestTarget({ exports: { "./documentation.json": "./documentation.json" } })).toBe(
      "documentation.json",
    )
    expect(
      getManifestTarget({ exports: { "./documentation.json": { default: "./docs/d.json" } } }),
    ).toBe("docs/d.json")
    expect(getManifestTarget({ exports: { ".": "./i.js" } })).toBeUndefined()
    expect(getManifestTarget(undefined)).toBeUndefined()
  })
})

describe("buildManifest", () => {
  it("lists each code entry's public and beta exports with their docs, members and source", () => {
    const pkg = getProject()
    const { problems, manifest } = buildManifest(dir, pkg)
    expect(problems).toEqual([])
    expect(manifest).toEqual({
      schemaVersion: MANIFEST_VERSION,
      name: "@acme/widget",
      version: "0.2.0",
      entries: [
        {
          specifier: "@acme/widget",
          purpose: "Widgets.",
          exports: [
            {
              name: "makeWidget",
              kind: "Function",
              signature: "function makeWidget(size: number): Widget",
              ...parseDocCommentCompact(MAKE_WIDGET),
              source: "src/widget.ts",
            },
            {
              name: "Widget",
              kind: "Interface",
              signature: "interface Widget",
              summary: "A widget.",
              tag: "beta",
              members: [
                {
                  name: "size",
                  kind: "PropertySignature",
                  signature: "readonly size: number",
                  summary: "Its size.",
                  defaultValue: "3",
                },
              ],
            },
          ],
        },
        { specifier: "@acme/widget/extra", exports: [] },
      ],
    })
  })

  it("names a code entry with no baseline, and builds nothing", () => {
    const pkg = getProject({ "./more": "./dist/more.js" })
    const { problems, manifest } = buildManifest(dir, pkg)
    expect(manifest).toBeUndefined()
    expect(problems).toEqual([
      './documentation.json: no API baseline for "./more" (.repo-contract/api-contract/more/baseline.api.json). Run `npx internal-package-contract update-baseline` first.',
    ])
  })

  /** The root entry's model, with the rollup ApiContract wrote beside it given as text. */
  const INDEX = ".repo-contract/api-contract/index"
  const setModel = (members: unknown[], rollup: string | undefined) => {
    write(`${INDEX}/baseline.api.json`, JSON.stringify({ members: [{ members }] }))
    rmSync(path.join(dir, INDEX, "baseline.d.ts"), { force: true })
    if (rollup !== undefined) write(`${INDEX}/baseline.d.ts`, rollup)
  }
  /** API Extractor's model of `interface Cache`, renamed `Cache_2` since it collides with the DOM's `Cache`. */
  const CACHE = {
    kind: "Interface",
    name: "Cache_2",
    releaseTag: "Public",
    docComment: "/**\n * A cache.\n * @public\n */\n",
    excerptTokens: [getToken("export interface Cache ")],
  }

  it("names an export by the name it ships under, not the local API Extractor renamed for a global", () => {
    const pkg = getProject()
    setModel([CACHE], "declare interface Cache_2 {\n}\nexport { Cache_2 as Cache }\nexport { }\n")
    const { problems, manifest } = buildManifest(dir, pkg)
    expect(problems).toEqual([])
    expect(manifest?.entries[0]?.exports.map((item) => item["name"])).toEqual(["Cache"])
    expect(manifest?.entries[0]?.exports[0]?.["signature"]).toBe("interface Cache")
  })

  it("fails a shipped export its rollup does not export under any name, naming both files", () => {
    const pkg = getProject()
    setModel([{ ...CACHE, name: "Hidden_1" }], "declare interface Hidden_1 {\n}\nexport { }\n")
    expect(buildManifest(dir, pkg)).toEqual({
      problems: [
        './documentation.json: .repo-contract/api-contract/index/baseline.api.json: lists "Hidden_1", which .repo-contract/api-contract/index/baseline.d.ts does not export under any name, so the two do not come from one build. Run ApiContract again.',
      ],
    })
  })

  it("fails closed when the rollup beside the model cannot be read, since any name could be a renamed local", () => {
    const pkg = getProject()
    setModel([CACHE], undefined)
    expect(buildManifest(dir, pkg)).toEqual({
      problems: [
        "./documentation.json: .repo-contract/api-contract/index/baseline.d.ts: cannot be read (ENOENT), so the name each export of .repo-contract/api-contract/index/baseline.api.json ships under is unknown: API Extractor renames one that collides with a global. Run ApiContract again to write it beside the model.",
      ],
    })
  })

  it("leaves alone a declaration the rollup does not export, and an export the package does not ship", () => {
    const pkg = getProject()
    const internal = { ...CACHE, name: "helper", releaseTag: "Internal" }
    // `Options` is a type a signature reaches but the package does not export; `helper` is internal.
    setModel(
      [CACHE, internal],
      "declare interface Options {\n}\ndeclare interface Cache_2 {\n}\nexport { Cache_2 as Cache }\nexport { }\n",
    )
    const { problems, manifest } = buildManifest(dir, pkg)
    expect(problems).toEqual([])
    expect(manifest?.entries[0]?.exports.map((item) => item["name"])).toEqual(["Cache"])
  })
})

/** The compact doc text of a comment, as the manifest holds it: empty parts left out. */
function parseDocCommentCompact(comment: string) {
  return Object.fromEntries(
    Object.entries(parseDocComment(comment)).filter(([, value]) =>
      Array.isArray(value) ? value.length > 0 : value !== undefined && value !== "",
    ),
  )
}

describe("generate with a documentation export", () => {
  const formatOptions = async () => ({})

  it("writes the manifest, then reports it current, and --check names it when it goes stale", async () => {
    getProject()
    const first = getIo()
    expect(await run({ argv: [], cwd: dir, io: first.io, hooks: { formatOptions } })).toBe(0)
    expect(first.out.join("")).toBe("[generate] rewrote documentation.json.\n")
    const text = readFileSync(path.join(dir, "documentation.json"), "utf8")
    expect(text.endsWith("}\n"), "formatted, so it ends with a newline").toBe(true)
    expect(JSON.parse(text).entries[0].exports[0].name).toBe("makeWidget")

    const again = getIo()
    expect(await run({ argv: ["--check"], cwd: dir, io: again.io, hooks: { formatOptions } })).toBe(
      0,
    )

    write("documentation.json", "{}\n")
    const stale = getIo()
    expect(await run({ argv: ["--check"], cwd: dir, io: stale.io, hooks: { formatOptions } })).toBe(
      1,
    )
    expect(stale.err.join("")).toContain("stale: documentation.json")
    expect(readFileSync(path.join(dir, "documentation.json"), "utf8")).toBe("{}\n")
  })

  it.each([
    ["../outside.json", { "./documentation.json": "../outside.json" }],
    ["docs/../../outside.json", { "./documentation.json": "./docs/../../outside.json" }],
    ["/tmp/outside.json", { "./documentation.json": "/tmp/outside.json" }],
    [
      "node_modules/x/documentation.json",
      { "./documentation.json": "./node_modules/x/documentation.json" },
    ],
    [
      "../outside.d.ts",
      { "./documentation": { types: "../outside.d.ts", default: "./docs/documentation.js" } },
    ],
  ])(
    "refuses to write %s, a target outside the package, and writes nothing",
    async (target, more) => {
      getProject(more)
      const h = getIo()
      expect(await run({ argv: [], cwd: dir, io: h.io, hooks: { formatOptions } })).toBe(1)
      expect(h.err.join("")).toContain(
        `the target ${JSON.stringify(target)} is not a path inside the package`,
      )
      expect(existsSync(path.join(dir, "documentation.json"))).toBe(false)
    },
  )

  it("writes nothing and exits 1 when an entry has no baseline", async () => {
    getProject({ "./more": "./dist/more.js" })
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io, hooks: { formatOptions } })).toBe(1)
    expect(h.err.join("")).toContain('no API baseline for "./more"')
  })

  it("writes the browsable object alone when the package exports only that", async () => {
    const pkg = getProject()
    const exportsOnly = { ...pkg.exports } as Record<string, unknown>
    delete exportsOnly["./documentation.json"]
    exportsOnly["./documentation"] = { types: "./docs/d.d.ts", default: "./docs/d.js" }
    write("package.json", JSON.stringify({ ...pkg, exports: exportsOnly }))
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io, hooks: { formatOptions } })).toBe(0)
    expect(h.out.join("")).toBe("[generate] rewrote docs/d.js, docs/d.d.ts.\n")
  })

  it("writes nothing for the object alone when an entry has no baseline", async () => {
    write(
      "package.json",
      JSON.stringify({
        name: "p",
        version: "1.0.0",
        exports: { ".": "./i.js", "./documentation": { types: "./d.d.ts", default: "./d.js" } },
      }),
    )
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io, hooks: { formatOptions } })).toBe(1)
    expect(h.err.join("")).toContain('no API baseline for "."')
  })

  it("stops when the Prettier configuration of a whole generated file cannot be loaded", async () => {
    getProject()
    const h = getIo()
    const getFailing = async () => {
      throw new Error("bad config\nsecond line")
    }
    expect(await run({ argv: [], cwd: dir, io: h.io, hooks: { formatOptions: getFailing } })).toBe(
      1,
    )
    expect(h.err.join("")).toBe(
      "[generate] could not load this package's Prettier configuration (bad config). Run `npm install` first.\n",
    )
  })

  it("does nothing for a package that exports no manifest and has no regions", async () => {
    write("package.json", JSON.stringify({ name: "plain", exports: { ".": "./i.js" } }))
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io, hooks: { formatOptions } })).toBe(0)
    expect(h.out.join("")).toBe("[generate] no generated regions here; nothing to do.\n")
  })
})

/** Replaces the root entry's members in the fixture's baseline. */
const getMembers = (list: unknown[]) =>
  writeModel(
    dir,
    ".repo-contract/api-contract/index/baseline.api.json",
    JSON.stringify({ members: [{ members: list }] }),
  )

describe("getDocCommentProblems", () => {
  it("judges same-named exports of two entries apart when the model names no source file", () => {
    const pkg = getProject()
    const limit = (docComment: string) => ({
      kind: "Variable",
      name: "LIMIT",
      releaseTag: "Public",
      docComment,
      excerptTokens: [getToken("LIMIT: number")],
    })
    const getExample = (code: string) =>
      `/**\n * The limit.\n * @example\n * \`\`\`ts\n * ${code}\n * \`\`\`\n */`
    getMembers([limit(getExample("one()"))])
    writeModel(
      dir,
      ".repo-contract/api-contract/extra/baseline.api.json",
      JSON.stringify({ members: [{ members: [limit("")] }] }),
    )
    expect(getDocCommentProblems(dir, pkg)).toEqual([
      "@acme/widget/extra LIMIT: missing summary",
      "@acme/widget/extra LIMIT: missing @example with a fenced code block",
    ])
    getMembers([limit(getExample("one()"))])
    writeModel(
      dir,
      ".repo-contract/api-contract/extra/baseline.api.json",
      JSON.stringify({ members: [{ members: [limit(getExample("two()"))] }] }),
    )
    expect(listDocumentationExamples(dir, pkg).examples.map((e) => e.code)).toEqual([
      "one()",
      "two()",
    ])
  })

  it("passes a documented function and a documented options interface", () => {
    const pkg = getProject()
    getMembers([
      {
        kind: "Function",
        name: "makeWidget",
        releaseTag: "Public",
        docComment: MAKE_WIDGET,
        fileUrlPath: "src/widget.ts",
        parameters: [{ parameterName: "size" }],
        excerptTokens: [getToken("export declare function makeWidget(size: number): Widget;")],
      },
      {
        kind: "Interface",
        name: "WidgetOptions",
        releaseTag: "Public",
        docComment: "/** The options. */",
        excerptTokens: [getToken("export interface WidgetOptions ")],
        members: [
          {
            kind: "PropertySignature",
            name: "size",
            isOptional: true,
            docComment: "/**\n * How big.\n * @defaultValue 3\n */",
            excerptTokens: [getToken("readonly size?: number;")],
          },
          {
            kind: "MethodSignature",
            name: "draw",
            docComment: "/** Draws it. */",
            excerptTokens: [getToken("draw(): void;")],
          },
        ],
      },
    ])
    expect(getDocCommentProblems(dir, pkg)).toEqual([])
  })

  it("names every gap: summary, params, returns, example, option text and defaults, once per export", () => {
    const pkg = getProject({ "./again": "./dist/again.js" })
    const bare = {
      kind: "Function",
      name: "bare",
      releaseTag: "Public",
      fileUrlPath: "src/bare.ts",
      docComment: "/**\n * @param a\n * @example\n * bare(1)\n */",
      parameters: [{ parameterName: "a" }, { parameterName: "b" }],
      excerptTokens: [getToken("export declare function bare(a: number, b: number): number;")],
    }
    const list = [
      bare,
      {
        kind: "Function",
        name: "quiet",
        releaseTag: "Public",
        docComment: "/**\n * Does it.\n * @example\n * ```ts\n * quiet()\n * ```\n */",
        parameters: [],
        excerptTokens: [getToken("export declare function quiet(): Promise<void>;")],
      },
      {
        kind: "Interface",
        name: "BareOptions",
        releaseTag: "Public",
        docComment: "/** Options. */",
        excerptTokens: [getToken("export interface BareOptions ")],
        members: [
          { kind: "PropertySignature", name: "x", excerptTokens: [getToken("x: 1;")] },
          {
            kind: "PropertySignature",
            name: "y",
            isOptional: true,
            docComment: "/** Why. */",
            excerptTokens: [getToken("y?: 1;")],
          },
        ],
      },
    ]
    getMembers(list)
    writeModel(
      dir,
      ".repo-contract/api-contract/again/baseline.api.json",
      JSON.stringify({ members: [{ members: [bare] }] }),
    )
    expect(getDocCommentProblems(dir, pkg)).toEqual([
      "@acme/widget bare: missing summary",
      "@acme/widget bare: @param a has no text",
      "@acme/widget bare: missing @param b",
      "@acme/widget bare: missing @returns",
      "@acme/widget bare: missing @example with a fenced code block",
      "@acme/widget BareOptions: property x has no summary. Add a one-line doc comment above it.",
      "@acme/widget BareOptions: optional property y has no @defaultValue. Add `@defaultValue` with the value it takes when unset.",
    ])
  })

  it("answers the manifest's own problem when an entry has no baseline", () => {
    const pkg = getProject({ "./more": "./dist/more.js" })
    expect(getDocCommentProblems(dir, pkg)).toEqual([
      expect.stringContaining('no API baseline for "./more"'),
    ])
  })
})

describe("the DocComments check", () => {
  const judge = (value: unknown) =>
    createDocCommentsCheck().policy(makeContext(makeJsonResult(value)))

  it("runs the bundled script, which passes as absent without the export and lists gaps with it", () => {
    const check = createDocCommentsCheck()
    expect(check.output).toEqual({ format: "json" })
    const [node, script] = check.run as readonly string[]
    write("package.json", JSON.stringify({ name: "plain", exports: { ".": "./i.js" } }))
    const absent = spawnSync(String(node), [String(script)], { cwd: dir, encoding: "utf8" })
    expect(JSON.parse(absent.stdout)).toEqual({ ok: true, state: "absent" })
    getProject()
    getMembers([
      {
        kind: "Variable",
        name: "LIMIT",
        releaseTag: "Public",
        excerptTokens: [getToken("LIMIT = 1")],
      },
    ])
    const gaps = spawnSync(String(node), [String(script)], { cwd: dir, encoding: "utf8" })
    expect(JSON.parse(gaps.stdout)).toEqual({
      ok: true,
      state: "problem",
      problems: [
        "@acme/widget LIMIT: missing summary",
        "@acme/widget LIMIT: missing @example with a fenced code block",
      ],
    })

    write("package.json", "{ not json")
    const broken = spawnSync(String(node), [String(script)], { cwd: dir, encoding: "utf8" })
    expect(JSON.parse(broken.stdout)).toEqual({
      ok: true,
      state: "problem",
      problems: [
        "package.json is not JSON, so its exports cannot be read. Fix it and run the contract again.",
      ],
    })
  })

  it("passes when absent or current, and fails listing every gap, however many there are", async () => {
    expect(await judge({ ok: true, state: "absent" })).toEqual({
      outcome: "pass",
      rationale:
        "DocComments: the package does not export ./documentation.json, so its doc comments are not held to the manifest's rules.",
    })
    expect(await judge({ ok: true, state: "problem" })).toEqual({
      outcome: "fail",
      rationale:
        "DocComments: 0 gaps:\n\nWrite the missing text in the source and run the contract again.",
    })
    const twenty = await judge({
      ok: true,
      state: "problem",
      problems: Array.from({ length: 20 }, (_, index) => `q${String(index)}`),
    })
    expect(twenty.rationale).toMatch(/\n- q19\nWrite /u)
    expect(await judge({ ok: true, state: "current" })).toEqual({
      outcome: "pass",
      rationale: "DocComments: every public export is documented.",
    })
    expect(await judge({ ok: true, state: "problem", problems: ["a b: missing summary"] })).toEqual(
      {
        outcome: "fail",
        rationale:
          "DocComments: 1 gap:\n- a b: missing summary\nWrite the missing text in the source and run the contract again.",
      },
    )
    const many = Array.from({ length: 23 }, (_, index) => `p${String(index)}`)
    const failed = await judge({ ok: true, state: "problem", problems: many })
    expect(failed.rationale).toBe(
      `DocComments: 23 gaps:\n${many.map((gap) => `- ${gap}`).join("\n")}\nWrite the missing text in the source and run the contract again.`,
    )
  })

  it("fails closed on output that is not the envelope", async () => {
    const bad = await createDocCommentsCheck().policy(makeContext(makeResult({ stdout: "oops" })))
    expect(bad).toMatchObject({ outcome: "fail" })
    expect(bad.rationale).toContain("DocComments:")
    const killed = await createDocCommentsCheck().policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(killed).toEqual({
      outcome: "fail",
      rationale: "check-doc-comments did not run to completion (status: timed_out).",
    })
  })
})

describe("the browsable documentation object", () => {
  it("keys entries by subpath, the root as a dot", () => {
    expect(getEntryKey("@acme/widget", "@acme/widget")).toBe(".")
    expect(getEntryKey("@acme/widget/runtime/cache", "@acme/widget")).toBe("runtime/cache")
  })

  it("names its files only from an export with types and a default", () => {
    expect(
      getObjectTargets({
        exports: { "./documentation": { types: "./docs/d.d.ts", default: "./docs/d.js" } },
      }),
    ).toEqual({ js: "docs/d.js", dts: "docs/d.d.ts" })
    expect(
      getObjectTargets({
        exports: { "./documentation": { import: { types: "./d.d.ts", default: "./d.js" } } },
      }),
    ).toEqual({ js: "d.js", dts: "d.d.ts" })
    expect(getObjectTargets({ exports: { "./documentation": "./d.js" } })).toBeUndefined()
    expect(
      getObjectTargets({ exports: { "./documentation": { default: "./d.js" } } }),
    ).toBeUndefined()
    expect(getObjectTargets(undefined)).toBeUndefined()
  })

  it("holds each export's data, and types it with that export's own comment", async () => {
    const pkg = getProject()
    const { manifest } = buildManifest(dir, pkg)
    const { js, dts } = renderDocumentationObject(manifest!)
    write("documentation.mjs", js)
    const data = (await import(path.join(dir, "documentation.mjs"))).default
    expect(Object.isFrozen(data)).toBe(true)
    expect(Object.keys(data)).toEqual([".", "extra"])
    expect(data["."].makeWidget.summary).toContain("Makes a widget.")
    expect(dts).toContain('  readonly ".": {')
    expect(dts).toContain("   * `@acme/widget`: Widgets.")
    expect(dts).toContain(
      [
        "    /**",
        "     * Makes a widget. See Widget and its size.",
        "     *",
        "     * A second paragraph, over two lines.",
        "     * `function makeWidget(size: number): Widget`",
        "     * @param size - How big, in pixels.",
        "     * @returns The widget.",
        "     * @error ACME.TOO_BIG - The size is over 100.",
        "     */",
        '    readonly "makeWidget": DocumentedExport',
      ].join("\n"),
    )
    expect(dts).toContain("export default documentation")
  })

  it("lists an overload once, closes no comment early, and falls back to the kind for no summary", () => {
    const text = renderDocumentationObject({
      schemaVersion: 1,
      name: "p",
      version: "1.0.0",
      entries: [
        {
          specifier: "p",
          exports: [
            {
              name: "f",
              kind: "Function",
              signature: "function f(): void",
              summary: "Ends */ here.",
            },
            { name: "f", kind: "Function", signature: "function f(a: 1): void" },
            { name: "T", kind: "TypeAlias", signature: "type T = `x:${string}`" },
          ],
        },
      ],
    }).dts
    expect(text.match(/readonly "f"/gu)).toHaveLength(1)
    expect(text).toContain("Ends *\\/ here.")
    expect(text).toContain("     * TypeAlias `T`.\n     * `` type T = `x:${string}` ``")
  })

  it("is written and checked by generate beside the manifest", async () => {
    getProject({
      "./documentation": { types: "./docs/documentation.d.ts", default: "./docs/documentation.js" },
    })
    const h = getIo()
    expect(
      await run({ argv: [], cwd: dir, io: h.io, hooks: { formatOptions: async () => ({}) } }),
    ).toBe(0)
    expect(h.out.join("")).toBe(
      "[generate] rewrote documentation.json, docs/documentation.js, docs/documentation.d.ts.\n",
    )
    const again = getIo()
    expect(
      await run({
        argv: ["--check"],
        cwd: dir,
        io: again.io,
        hooks: { formatOptions: async () => ({}) },
      }),
    ).toBe(0)
  })
})

describe("listDocumentationExamples", () => {
  it("lists each runnable example of a public export, under its entry, numbered per export", () => {
    const pkg = getProject()
    expect(listDocumentationExamples(dir, pkg)).toEqual({
      problems: [],
      examples: [
        {
          specifier: "@acme/widget",
          name: "makeWidget",
          index: 0,
          language: "ts",
          code: "// @param in code is code, not a tag\nconst w = makeWidget(3)",
        },
      ],
    })
  })

  it("skips a fence that is not code, and an example with no fence", () => {
    const pkg = getProject()
    const file = ".repo-contract/api-contract/index/baseline.api.json"
    const model = JSON.parse(readFileSync(path.join(dir, file), "utf8"))
    model.members[0].members[0].docComment = [
      "/**",
      " * Makes a widget.",
      " * @example Output",
      " * ```text",
      " * a widget",
      " * ```",
      " * @example",
      " * makeWidget(1)",
      " * @example Second",
      " * ```tsx",
      " * makeWidget(2)",
      " * ```",
      " */",
    ].join("\n")
    writeModel(dir, file, JSON.stringify(model))
    expect(listDocumentationExamples(dir, pkg).examples).toEqual([
      {
        specifier: "@acme/widget",
        name: "makeWidget",
        index: 0,
        language: "tsx",
        code: "makeWidget(2)",
      },
    ])
  })

  it("names the languages it runs", () => {
    expect([...RUNNABLE_LANGUAGES]).toEqual([
      "ts",
      "tsx",
      "typescript",
      "js",
      "jsx",
      "javascript",
      "mjs",
    ])
  })
})

describe("the API model a check reads", () => {
  it("prefers each target's current.api.json, while the shipped manifest stays on the baseline", () => {
    const pkg = getProject()
    const base = ".repo-contract/api-contract/index"
    const model = JSON.parse(readFileSync(path.join(dir, base, "baseline.api.json"), "utf8"))
    // The build since the baseline gave makeWidget a second example.
    model.members[0].members[0].docComment = MAKE_WIDGET.replace(
      " * @public",
      " * @example\n * ```ts\n * makeWidget(4)\n * ```\n * @public",
    )
    writeModel(dir, `${base}/current.api.json`, JSON.stringify(model))
    expect(listDocumentationExamples(dir, pkg).examples.map((example) => example.code)).toEqual([
      "// @param in code is code, not a tag\nconst w = makeWidget(3)",
      "makeWidget(4)",
    ])
    const shipped = buildManifest(dir, pkg).manifest?.entries[0]?.exports[0]?.["examples"]
    expect(shipped).toHaveLength(1)
  })

  it("reports a current.api.json that is not JSON instead of reading the older baseline", () => {
    const pkg = getProject()
    writeModel(dir, ".repo-contract/api-contract/index/current.api.json", "{ cut off")
    const { problems, examples } = listDocumentationExamples(dir, pkg)
    expect(examples).toEqual([])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/current\.api\.json\) is not JSON\. Run ApiContract again\.$/u)
    // The shipped manifest never reads current files, so it is unaffected.
    expect(buildManifest(dir, pkg).problems).toEqual([])
  })
})
