import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  LEGAL_NOTICE,
  buildManifest,
  getInsidePackage,
  getManifestTarget,
  getUniqueExports,
  parseDocComment,
  getProse,
} from "../scripts/documentation/manifest.mjs"
import { writeModel } from "./support/api-model.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-manifest-exact-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
const getToken = (text: string) => ({ kind: "Content", text })
const getComment = (...lines: string[]): string =>
  ["/**", ...lines.map((line) => ` * ${line}`), " */"].join("\n")

describe("prose, exactly", () => {
  it("writes a link as its label, or its target, with the spaces around them dropped", () => {
    expect(getProse("see {@link Foo | Bar} now")).toBe("see Bar now")
    expect(getProse("see {@link Foo |  Bar} now")).toBe("see Bar now")
    expect(getProse("see {@link  Foo} now")).toBe("see Foo now")
    expect(getProse("see {@linkcode Foo} and {@linkplain Foo.bar | it}")).toBe("see Foo and it")
    expect(getProse("{@link} stays")).toBe("{@link} stays")
  })

  it("drops the empty paragraphs and parts around fences, and keeps a fence as written", () => {
    expect(getProse("intro\n\n```ts\nx\n```\n\n")).toBe("intro\n\n```ts\nx\n```")
    expect(getProse("```a```\n```b```")).toBe("```a```\n\n```b```")
    expect(getProse("```a``````b```")).toBe("```a```\n\n```b```")
    expect(getProse("one\n\n\n\ntwo\nlines")).toBe("one\n\ntwo lines")
  })
})

describe("parseDocComment, exactly", () => {
  it("reads a comment with Windows line endings as it reads one with Unix line endings", () => {
    const unix = [
      "/**",
      " * Sum.",
      " *",
      " * @legalConsiderations",
      " * - Data it touches: x",
      " * - Default and why: y",
      " * @tradeoffs",
      " * - a: b",
      " * @defaultValue 3",
      " */",
    ].join("\n")
    const windows = unix.replaceAll("\n", "\r\n")
    const parsed = parseDocComment(windows)
    expect(parsed).toEqual(parseDocComment(unix))
    expect(parsed.legalConsiderations).toBe("- Data it touches: x\n- Default and why: y")
    expect(parseDocComment(unix.replaceAll("\n", "\r")).summary).toBe("Sum.")
  })

  it("strips the comment's opening and closing marks only at its ends", () => {
    expect(parseDocComment("  /** Hi */").summary).toBe("Hi")
    expect(parseDocComment("/** Use `a*/b` here */").summary).toBe("Use `a*/b` here")
    expect(parseDocComment("A /** B").summary).toBe("A /** B")
  })

  it("strips each line's leading star once, however it is indented", () => {
    const text = [
      "/**",
      " * Hi",
      "  * two spaces",
      "* none",
      " *tight",
      " * x *",
      " * *",
      " *  *",
      " * *emphasis*",
      " */",
    ].join("\n")
    expect(parseDocComment(text).summary).toBe("Hi two spaces none tight x *\n\n*emphasis*")
    expect(parseDocComment("/**\nplain a * b\n*/").summary).toBe("plain a * b")
  })

  it("keeps a fence's indentation and treats tags inside it as code", () => {
    const doc = parseDocComment(
      getComment(
        "Summary.",
        "@example",
        "```ts",
        "  indented()",
        "@param inside - not a tag",
        "```",
        "@returns Out.",
      ),
    )
    expect(doc.examples).toEqual([
      { language: "ts", code: "  indented()\n@param inside - not a tag" },
    ])
    expect(doc.params).toEqual([])
    expect(doc.returns).toBe("Out.")
  })

  it("toggles fences only on a line that starts with one, indented or not", () => {
    const indented = parseDocComment(
      [
        "/**",
        " * Summary.",
        " * @example",
        " *   ```",
        " * @param inside - code",
        " *   ```",
        " */",
      ].join("\n"),
    )
    expect(indented.params).toEqual([])
    const midLine = parseDocComment(getComment("Write ``` to open a fence.", "@returns x"))
    expect(midLine.returns).toBe("x")
  })

  it("reads a tag after extra indentation", () => {
    expect(parseDocComment(getComment("S.", "   @param size - How big.")).params).toEqual([
      { name: "size", text: "How big." },
    ])
  })

  it("reads @param names and text, with or without the dash, and skips a typed JSDoc param", () => {
    const doc = parseDocComment(
      getComment(
        "S.",
        "@param a -text",
        "@param b text",
        "@param c  -  spaced",
        "@param {string} typed - no",
        "@param",
      ),
    )
    expect(doc.params).toEqual([
      { name: "a", text: "text" },
      { name: "b", text: "text" },
      { name: "c", text: "spaced" },
    ])
  })

  it("reads @error codes and messages, with or without the dash, and skips an empty one", () => {
    const doc = parseDocComment(
      getComment(
        "S.",
        "@error A -tight",
        "@error B  - wide",
        "@error C plain",
        "@error D",
        "@error",
      ),
    )
    expect(doc.errors).toEqual([
      { code: "A", message: "tight" },
      { code: "B", message: "wide" },
      { code: "C", message: "plain" },
      { code: "D", message: "" },
    ])
  })

  it("reads @legalConsiderations and @tradeoffs as their own fields, one line per bullet", () => {
    const doc = parseDocComment(
      [
        "/**",
        " * Reads storage.",
        " *",
        " * @legalConsiderations",
        " * - Data it touches: identifiers.",
        " * - Default and why: nothing is read",
        " *   unless `collect` calls it.",
        " *",
        " * @tradeoffs",
        " * - More state, faster fixes. Setting: `keys`.",
        " * @remarks Kept apart.",
        " */",
      ].join("\n"),
    )
    expect(doc.legalConsiderations).toBe(
      "- Data it touches: identifiers.\n- Default and why: nothing is read unless `collect` calls it.",
    )
    expect(doc.tradeoffs).toBe("- More state, faster fixes. Setting: `keys`.")
    expect(doc.remarks).toBe("Kept apart.")
  })

  it("keeps an unknown tag as remarks, alone or after remarks", () => {
    expect(parseDocComment(getComment("S.", "@custom note")).remarks).toBe("@custom note")
    expect(parseDocComment(getComment("S.", "@remarks First.", "@custom note")).remarks).toBe(
      "First.\n\n@custom note",
    )
  })

  it("reads an example's title, language and code, a fence closed on its last line included", () => {
    expect(parseDocComment(getComment("S.", "@example", "```", "plain()", "```")).examples).toEqual(
      [{ code: "plain()" }],
    )
    expect(
      parseDocComment(getComment("S.", "@example Titled", "```js", "x = 1```")).examples,
    ).toEqual([{ title: "Titled", language: "js", code: "x = 1" }])
    expect(parseDocComment(getComment("S.", "@example no fence here")).examples).toEqual([
      { code: "no fence here" },
    ])
  })
})

describe("getManifestTarget, exactly", () => {
  it("drops only a leading ./", () => {
    expect(
      getManifestTarget({ exports: { "./documentation.json": "dist/./documentation.json" } }),
    ).toBe("dist/./documentation.json")
    expect(
      getManifestTarget({
        exports: { "./documentation.json": { default: "./out/documentation.json" } },
      }),
    ).toBe("out/documentation.json")
  })
})

describe("getInsidePackage", () => {
  it("accepts a file inside the package and refuses every way out of it", () => {
    for (const yes of [
      "documentation.json",
      "docs/documentation.js",
      "a/b/c.d.ts",
      "dist/./x.json",
      "dist/a:b.json",
    ])
      expect(getInsidePackage(yes), yes).toBe(true)
    for (const no of [
      "",
      "../x.json",
      "docs/../../x.json",
      "docs/..",
      "/abs/x.json",
      "C:/x.json",
      "c:x.json",
      "docs\\..\\..\\x.json",
      "node_modules/x/documentation.json",
      "docs/node_modules/x.json",
    ])
      expect(getInsidePackage(no), no).toBe(false)
  })
})

describe("buildManifest, exactly", () => {
  const getBaseline = (folder: string, members: unknown): void =>
    writeModel(
      dir,
      `.repo-contract/api-contract/${folder}/baseline.api.json`,
      JSON.stringify(members),
    )

  const fn = {
    kind: "Function",
    name: "makeIt",
    releaseTag: "Public",
    docComment: getComment("Makes it.", "@param size - How big."),
    excerptTokens: [getToken("export declare function makeIt(size: number): void;")],
    parameters: [{ parameterName: "size" }],
  }
  const iface = {
    kind: "Interface",
    name: "Options",
    releaseTag: "Public",
    excerptTokens: [getToken("export interface Options ")],
    members: [
      {
        kind: "MethodSignature",
        name: "run",
        excerptTokens: [getToken("run(input: string): void;")],
        parameters: [{ parameterName: "input" }],
      },
    ],
  }
  const empty = {
    kind: "Interface",
    name: "Empty",
    releaseTag: "Public",
    excerptTokens: [getToken("export interface Empty ")],
    members: [],
  }

  it("lists each export with only the parts it has, and parameters only when asked", () => {
    const pkg = { name: "p", version: "1.0.0", exports: { ".": "./index.js" } }
    getBaseline("index", { members: [{ members: [fn, iface, empty] }] })
    const { problems, manifest } = buildManifest(dir, pkg)
    expect(problems).toEqual([])
    expect(manifest).toEqual({
      schemaVersion: 1,
      name: "p",
      version: "1.0.0",
      entries: [
        {
          specifier: "p",
          exports: [
            {
              name: "makeIt",
              kind: "Function",
              signature: "function makeIt(size: number): void",
              summary: "Makes it.",
              params: [{ name: "size", text: "How big." }],
            },
            {
              name: "Options",
              kind: "Interface",
              signature: "interface Options",
              members: [
                { name: "run", kind: "MethodSignature", signature: "run(input: string): void" },
              ],
            },
            { name: "Empty", kind: "Interface", signature: "interface Empty" },
          ],
        },
      ],
    })
    const withParameters = buildManifest(dir, pkg, { parameters: true }).manifest as unknown as {
      entries: { exports: { parameters?: unknown; members?: { parameters?: unknown }[] }[] }[]
    }
    const [first, second] = withParameters.entries[0]?.exports ?? []
    expect(first?.parameters).toEqual([{ parameterName: "size" }])
    expect(second?.members?.[0]?.parameters).toBeUndefined()
  })

  it("adds the notice beside every export and member that carries @legalConsiderations, and nowhere else", () => {
    const legal = ["@legalConsiderations", "- Data it touches: x", "- Default and why: y"]
    const pkg = { name: "p", version: "1.0.0", exports: { ".": "./index.js" } }
    getBaseline("index", {
      members: [
        {
          members: [
            { ...fn, docComment: getComment("Makes it.", ...legal) },
            {
              ...iface,
              members: [{ ...iface.members[0], docComment: getComment("Runs.", ...legal) }],
            },
            empty,
          ],
        },
      ],
    })
    type Listed = { legalNotice?: string; members?: Listed[] }
    const [made, options, plain] = (buildManifest(dir, pkg).manifest?.entries[0]?.exports ??
      []) as Listed[]
    expect(made?.legalNotice).toBe(LEGAL_NOTICE)
    expect(options?.legalNotice).toBeUndefined()
    expect(options?.members?.[0]?.legalNotice).toBe(LEGAL_NOTICE)
    expect(plain?.legalNotice).toBeUndefined()
    expect(LEGAL_NOTICE).toBe(
      "This is not legal advice. Check your obligations with a qualified adviser.",
    )
  })

  it("reads an entry whose model has no members, or an empty member list, as exporting nothing", () => {
    const pkg = { name: "p", version: "1.0.0", exports: { ".": "./index.js", "./b": "./b.js" } }
    getBaseline("index", {})
    getBaseline("b", { members: [] })
    expect(buildManifest(dir, pkg).manifest).toMatchObject({
      entries: [
        { specifier: "p", exports: [] },
        { specifier: "p/b", exports: [] },
      ],
    })
  })

  it("lists only subpath exports whose first target is code, skipping types and empty conditions", () => {
    const pkg = {
      name: "p",
      version: "1.0.0",
      exports: {
        "./mjs": "./x.mjs",
        "./typed": { types: "./x.d.mts", import: "./x.js" },
        "./empty": { a: {}, b: "./y.cjs" },
        "./odd": { default: "./dist.d.ts/index.js" },
        "./none": null,
        "./wild/*": "./w/*.js",
        "./json": "./x.json",
      },
    }
    for (const folder of ["mjs", "typed", "empty", "odd"])
      getBaseline(folder, { members: [{ members: [] }] })
    expect(
      (
        buildManifest(dir, pkg).manifest as unknown as { entries: { specifier: string }[] }
      ).entries.map((e) => e.specifier),
    ).toEqual(["p/mjs", "p/typed", "p/empty", "p/odd"])
  })

  /** A target `levels` condition levels deep. */
  const nest = (levels: number): unknown => {
    let target: unknown = "./deep.js"
    for (let at = 0; at < levels; at++) target = { default: target }
    return target
  }

  // Cheap on purpose, and first: with the depth bound removed, `./at33` is listed and this test fails at once, before
  // the hostile case below has to recurse 100,000 levels.
  it("reads a target 32 condition levels deep and no deeper", () => {
    const pkg = { name: "p", version: "1.0.0", exports: { "./at32": nest(32), "./at33": nest(33) } }
    getBaseline("at32", { members: [{ members: [] }] })
    getBaseline("at33", { members: [{ members: [] }] })
    expect(
      (
        buildManifest(dir, pkg).manifest as unknown as { entries: { specifier: string }[] }
      ).entries.map((e) => e.specifier),
    ).toEqual(["p/at32"])
  })

  it("lists nothing for a target nested 100,000 levels, so a hostile package.json cannot exhaust the stack", () => {
    const pkg = { name: "p", version: "1.0.0", exports: { "./hostile": nest(100_000) } }
    getBaseline("hostile", { members: [{ members: [] }] })
    expect(
      (buildManifest(dir, pkg).manifest as unknown as { entries: { specifier: string }[] }).entries,
    ).toEqual([])
  })

  it("lists nothing for exports written as conditions at the top level", () => {
    const pkg = {
      name: "p",
      version: "1.0.0",
      exports: { import: "./index.js", default: "./index.js" },
    }
    expect(buildManifest(dir, pkg)).toEqual({
      problems: [],
      manifest: { schemaVersion: 1, name: "p", version: "1.0.0", entries: [] },
    })
  })

  it("finds an entry's model through the package's apiTargets", () => {
    const pkg = {
      name: "p",
      version: "1.0.0",
      exports: { "./b": "./b.js" },
      "internal-package-contract": { apiTargets: { "./b": "src/bee.ts" } },
    }
    getBaseline("bee", { members: [{ members: [fn] }] })
    const built = buildManifest(dir, pkg).manifest as unknown as {
      entries: { exports: { name: string }[] }[]
    }
    expect(built.entries[0]?.exports.map((each) => each.name)).toEqual(["makeIt"])
  })
})

describe("buildManifest, which model and which member", () => {
  type Listed = { name: string; summary?: string; parameters?: unknown; members?: Listed[] }
  const PKG = { name: "p", version: "1.0.0", exports: { ".": "./index.js" } }
  const BASE = ".repo-contract/api-contract/index"
  const makeModel = (...members: object[]) => JSON.stringify({ members: [{ members }] })
  const listExports = (cwd: string, options?: Parameters<typeof buildManifest>[2]) =>
    (buildManifest(cwd, PKG, options).manifest?.entries[0]?.exports ?? []) as unknown as Listed[]
  const makeNamespace = (over: object = {}) => ({
    kind: "Namespace",
    name: "filing",
    releaseTag: "None",
    docComment: "",
    excerptTokens: [getToken("export * as filing")],
    members: [],
    ...over,
  })
  const FN = {
    kind: "Function",
    name: "makeIt",
    releaseTag: "Public",
    excerptTokens: [getToken("export declare function makeIt(size: number): void;")],
    parameters: [{ parameterName: "size" }],
  }

  it("leaves out a member with no release tag that is no namespace", () => {
    writeModel(
      dir,
      `${BASE}/baseline.api.json`,
      makeModel(FN, { ...FN, name: "b", releaseTag: "None" }),
    )
    expect(listExports(dir).map((each) => each.name)).toEqual(["makeIt"])
  })

  it("keeps the comment a namespace already carries", () => {
    write("src/index.ts", '/** From source. */\nexport * as filing from "./filing.js"\n')
    const docComment = getComment("From the model.")
    writeModel(
      dir,
      `${BASE}/baseline.api.json`,
      makeModel(makeNamespace({ docComment, fileUrlPath: "src/index.ts" })),
    )
    expect(listExports(dir)[0]?.summary).toBe("From the model.")
  })

  it("reads no comment from a file outside the package, one that is not there, or one it does not name", () => {
    write("outside.ts", '/** Not ours. */\nexport * as filing from "./filing.js"\n')
    const cwd = path.join(dir, "pkg")
    for (const fileUrlPath of ["../outside.ts", "src/gone.ts", undefined]) {
      writeModel(cwd, `${BASE}/baseline.api.json`, makeModel(makeNamespace({ fileUrlPath })))
      const [filing] = listExports(cwd)
      expect(filing?.name).toBe("filing")
      expect(filing, String(fileUrlPath)).not.toHaveProperty("summary")
    }
  })

  it("lists a namespace's own members with their parameters when asked, a nested namespace's comment too", () => {
    write("src/in.ts", '/** Inner. */\nexport * as inner from "./inner.js"\n')
    const inner = makeNamespace({ name: "inner", fileUrlPath: "src/in.ts" })
    writeModel(dir, `${BASE}/baseline.api.json`, makeModel(makeNamespace({ members: [FN, inner] })))
    const [made, nested] = listExports(dir, { parameters: true })[0]?.members ?? []
    expect(made?.parameters).toEqual([{ parameterName: "size" }])
    expect(nested).toMatchObject({ name: "inner", summary: "Inner." })
  })

  it("names an export by the rollup beside the model it reads", () => {
    writeModel(dir, `${BASE}/baseline.api.json`, makeModel(FN))
    writeModel(dir, `${BASE}/current.api.json`, makeModel({ ...FN, name: "Cache_2" }))
    write(`${BASE}/current.d.ts`, "export { Cache_2 as Cache }\n")
    expect(listExports(dir, { preferCurrent: true }).map((each) => each.name)).toEqual(["Cache"])
    expect(listExports(dir).map((each) => each.name)).toEqual(["makeIt"])
  })

  it("has no exports to go through without a manifest", () => {
    expect(getUniqueExports(undefined)).toEqual([])
  })
})

describe("buildManifest on a namespace re-export", () => {
  it("lists the namespace with the summary above its re-export, and its public members", () => {
    write(
      "src/index.ts",
      '/** The filer contract. */\nexport * as filing from "./filing/index.js"\n',
    )
    writeModel(
      dir,
      ".repo-contract/api-contract/index/baseline.api.json",
      JSON.stringify({
        members: [
          {
            members: [
              {
                kind: "Namespace",
                name: "filing",
                releaseTag: "None",
                docComment: "",
                fileUrlPath: "src/index.ts",
                excerptTokens: [getToken("export * as filing")],
                members: [
                  {
                    kind: "Variable",
                    name: "AL_VAT",
                    releaseTag: "Public",
                    docComment: getComment("Albanian VAT."),
                    excerptTokens: [getToken("AL_VAT: string")],
                  },
                  {
                    kind: "Variable",
                    name: "inner",
                    releaseTag: "Internal",
                    docComment: getComment("Not shipped."),
                    excerptTokens: [getToken("inner: string")],
                  },
                ],
              },
              {
                kind: "Namespace",
                name: "notReexported",
                releaseTag: "Internal",
                docComment: "",
                excerptTokens: [],
              },
            ],
          },
        ],
      }),
    )
    const { manifest } = buildManifest(dir, { name: "p", exports: { ".": "./index.js" } })
    const [filing, ...rest] = (manifest as { entries: { exports: Record<string, unknown>[] }[] })
      .entries[0]!.exports
    expect(rest).toEqual([])
    expect(filing).toMatchObject({
      name: "filing",
      kind: "Namespace",
      summary: "The filer contract.",
    })
    expect(filing!["members"]).toEqual([
      expect.objectContaining({ name: "AL_VAT", summary: "Albanian VAT." }),
    ])
  })
})
