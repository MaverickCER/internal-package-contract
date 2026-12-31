import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { parse as parseYaml } from "yaml"
import {
  SKILL_FILE,
  getBaselineFolder,
  getExportedNames,
  readFacts,
} from "../scripts/skill/facts.mjs"
import { inspectSkill, getProblemsOf } from "../scripts/skill/inspect.mjs"
import {
  DEFAULT_BUDGET,
  MAXIMUM_BUDGET,
  getCell,
  getCodeSpan,
  linkTo,
  getRawLink,
  renderApi,
  renderSkill,
  getShortName,
  getSkillFolder,
  getWhole,
  getWordsOf,
} from "../scripts/skill/render.mjs"
import { run } from "../scripts/skill/run.mjs"
import { writeModel } from "./support/api-model.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-agent-skill-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const put = (file: string, value: unknown): void => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
  writeFileSync(
    path.join(dir, file),
    typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`,
  )
}
/** Writes a model, and the rollup ApiContract writes beside it. */
const putModel = (file: string, value: unknown): void =>
  writeModel(dir, file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`)
const getFactsOf = () => {
  const facts = readFacts(dir)
  if (facts === undefined) throw new Error("no manifest")
  return facts
}
const read = (file: string): string => readFileSync(path.join(dir, file)).toString()
const wrapWithIo = () => {
  const out: string[] = []
  const err: string[] = []
  return {
    out,
    err,
    io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
  }
}

const getBaseline = (
  ...members: { name: string; kind: string; releaseTag: string; text: string }[]
) => ({
  members: [
    {
      kind: "EntryPoint",
      members: members.map(({ name, kind, releaseTag, text }) => ({
        name,
        kind,
        releaseTag,
        excerptTokens: [{ kind: "Content", text }],
      })),
    },
  ],
})

/** A small package with everything a skill is made of. */
const scaffold = (skill: object | null = {}): void => {
  put("package.json", {
    name: "@acme/widget",
    version: "1.2.3",
    description: "Makes widgets.",
    repository: { url: "git+https://github.com/acme/widget.git" },
    exports: {
      ".": "./dist/index.js",
      "./extra": "./dist/extra.js",
      "./package.json": "./package.json",
      "./schema/*": "./s/*",
    },
  })
  put("docs/surface.json", {
    entries: {
      ".": { tier: "Stable", purpose: "`makeWidget`, the widget types" },
      "./extra": { tier: "Beta", purpose: "extra helpers" },
    },
  })
  putModel(
    ".repo-contract/api-contract/index/baseline.api.json",
    getBaseline(
      {
        name: "makeWidget",
        kind: "Function",
        releaseTag: "Public",
        text: "export declare function makeWidget(size: number): Widget;",
      },
      {
        name: "Widget",
        kind: "Interface",
        releaseTag: "Public",
        text: "export interface Widget {\n  size: number;\n}",
      },
      {
        name: "internalThing",
        kind: "Function",
        releaseTag: "Internal",
        text: "export declare function internalThing(): void;",
      },
      {
        name: "betaThing",
        kind: "Function",
        releaseTag: "Beta",
        text: "export declare function betaThing(): void;",
      },
    ),
  )
  put(
    "examples/basic.ts",
    'import { makeWidget } from "@acme/widget"\n\nconst widget = makeWidget(3)\nconsole.log(widget)\n',
  )
  put("GUIDE.md", "# Guide\n\n## Sizes\n")
  if (skill !== null) put("docs/skill.json", skill)
}

const FULL = {
  when: "Load when making widgets.",
  purpose: "Widgets, made correctly.",
  notFor: "gadgets.",
  example: { file: "examples/basic.ts" },
  rules: ["Always pass a size.", "Never mutate a widget."],
  behavior: ["Making a widget is synchronous."],
  mistakes: [{ wrong: "`new Widget()`", right: "`makeWidget(size)`" }],
  verify: ["Run the type check.", "Run the tests."],
  references: [{ when: "Sizes in depth", path: "GUIDE.md#sizes" }],
}

describe("small helpers", () => {
  it("keeps the author's table cell whole, on one line, with its pipes escaped", () => {
    const long = `${"word ".repeat(80)}end`
    expect(getWhole(long)).toBe(long)
    expect(getWhole("  a \n  b|c  ")).toBe("a b\\|c")
  })

  it("names the skill for the package without its scope, and keeps it in its own folder", () => {
    expect(getShortName("@acme/widget")).toBe("widget")
    expect(getShortName("widget")).toBe("widget")
    expect(getShortName("a@b/c")).toBe("a@b/c")
    expect(getSkillFolder("@acme/widget")).toBe("skills/widget")
  })

  it("counts words, and links a file on the default branch", () => {
    expect(getWordsOf("")).toBe(0)
    expect(getWordsOf("  one  two\nthree\t")).toBe(3)
    expect(getWordsOf("one")).toBe(1)
    expect(getWordsOf("a-b c_d")).toBe(2)
    expect(getWordsOf(" \n\t ")).toBe(0)
    expect(linkTo("https://github.com/a/b", "x/y.md")).toBe(
      "https://github.com/a/b/blob/main/x/y.md",
    )
    expect(linkTo("https://github.com/a/b", "x/y", true)).toBe(
      "https://github.com/a/b/tree/main/x/y",
    )
  })

  it("gives an agent the plain-text address of the manual, and a browsable one off GitHub", () => {
    expect(getRawLink("https://github.com/acme/widget", "@acme/widget")).toBe(
      "https://raw.githubusercontent.com/acme/widget/main/skills/widget/SKILL.md",
    )
    expect(getRawLink("https://example.com/acme/widget", "widget")).toBe(
      "https://example.com/acme/widget/blob/main/skills/widget/SKILL.md",
    )
    expect(getRawLink("git+https://github.com/acme/widget", "widget")).toBe(
      "git+https://github.com/acme/widget/blob/main/skills/widget/SKILL.md",
    )
    expect(getRawLink("https://github.com/acme", "widget")).toBe(
      "https://github.com/acme/blob/main/skills/widget/SKILL.md",
    )
    expect(getRawLink("https://github.com/acme/widget/extra", "widget")).toBe(
      "https://github.com/acme/widget/extra/blob/main/skills/widget/SKILL.md",
    )
  })

  it("fits a cell on one line, with the table's separator escaped", () => {
    expect(getCell("  a\n b  | c ")).toBe("a b \\| c")
    const fits = "x".repeat(80)
    expect(getCell(fits)).toBe(fits)
    expect(getCell("y".repeat(81))).toBe(`${"y".repeat(79)}…`)
  })

  it("shortens a long cell after a whole word, and drops the punctuation the cut leaves behind", () => {
    const words = getCell("word ".repeat(30))
    expect(words).toBe(`${"word ".repeat(15).trimEnd()}…`)
    expect(words.length).toBeLessThanOrEqual(80)
    expect(getCell(`${"w".repeat(70)}, ${"z".repeat(30)}`)).toBe(`${"w".repeat(70)}…`)
    expect(getCell(`${"w".repeat(70)}; ${"z".repeat(30)}`)).toBe(`${"w".repeat(70)}…`)
    expect(getCell(`${"w".repeat(70)}: ${"z".repeat(30)}`)).toBe(`${"w".repeat(70)}…`)
    expect(getCell(`${"w".repeat(70)} - ${"z".repeat(30)}`)).toBe(`${"w".repeat(70)}…`)
    expect(getCell(`${"w".repeat(70)} ${"z".repeat(30)}`)).toBe(`${"w".repeat(70)}…`)
    expect(getCell(`${"a b ".repeat(18)}|${"z".repeat(30)}`)).toBe(
      `${"a b ".repeat(18).trimEnd()}…`,
    )
    expect(
      getCell(`${"y".repeat(76)} | zzzzzz`)
        .replaceAll("\\|", "")
        .includes("|"),
    ).toBe(false)
    expect(getCell(`${"y".repeat(60)} a|b ${"z".repeat(40)}`)).toBe(`${"y".repeat(60)} a\\|b…`)
  })

  it("never cuts inside a code span, or leaves one open", () => {
    expect(getCell(`ok \`${"a b ".repeat(30)}\``)).toBe("ok…")
    expect(getCell(`${"x".repeat(60)} \`${"y".repeat(60)}\``)).toBe(`${"x".repeat(60)}…`)
    expect(
      getCell(
        `\`createEnv\`, \`documentEnv\`, \`validateEnv\`, \`resetEnvCache\`, error types, \`isEnvContract\` and more`,
      ),
    ).toBe("`createEnv`, `documentEnv`, `validateEnv`, `resetEnvCache`, error types…")
    expect(getCell(`${"x".repeat(30)} \`a\` ${"y".repeat(30)} \`${"b".repeat(30)}\``)).toBe(
      `${"x".repeat(30)} \`a\` ${"y".repeat(30)}…`,
    )
  })
})

describe("getExportedNames", () => {
  const getNames = (...lines: string[]) => [...getExportedNames(lines.join("\n"))]

  it("reads every kind of declaration the file exports at its top level, and no other", () => {
    expect(
      getNames(
        "export interface A1 {}",
        "export declare function b$(): void;",
        "export declare abstract class C_c {}",
        "export abstract class D {}",
        "declare const hidden: number;",
        "  export const nested: number;",
      ),
    ).toEqual([
      ["A1", "A1"],
      ["b$", "b$"],
      ["C_c", "C_c"],
      ["D", "D"],
    ])
  })

  it("reads an export list, each local under the name it is exported as", () => {
    expect(
      getNames(
        "export { Sel_2 as Sel, type  T$1  as  T$, plain }",
        "export{x}",
        "export  {  y  }",
        "export { two words, 'quoted', }",
        " export { nested }",
      ),
    ).toEqual([
      ["Sel_2", "Sel"],
      ["T$1", "T$"],
      ["plain", "plain"],
      ["x", "x"],
      ["y", "y"],
    ])
  })
})

describe("docs/skill.json", () => {
  it("is where the author's part is read from, a reference to a folder marked as one", () => {
    expect(SKILL_FILE).toBe("docs/skill.json")
    put("package.json", { name: "w", version: "1.0.0" })
    put("docs/skill.json", {
      references: [
        null,
        { path: "docs#top" },
        { path: "docs?plain=1" },
        { path: "docs/skill.json" },
      ],
    })
    expect(getFactsOf().skill).toEqual({
      references: [
        null,
        { path: "docs#top", folder: true },
        { path: "docs?plain=1", folder: true },
        { path: "docs/skill.json" },
      ],
    })
  })
})

describe("getBaselineFolder", () => {
  it("is the folder an entry point's API is recorded in", () => {
    expect(getBaselineFolder(".", undefined)).toBe("index")
    expect(getBaselineFolder(".", { ".": "src/core/index.ts" })).toBe("core")
    expect(getBaselineFolder("./runtime", undefined)).toBe("runtime")
    expect(getBaselineFolder("./runtime/cache", undefined)).toBe("runtime/cache")
    expect(getBaselineFolder("./eslint-plugin", { ".": "src/core/index.ts" })).toBe("eslint-plugin")
    expect(
      getBaselineFolder("./runtime/cache", { "./runtime/cache": "src/runtime/cache.ts" }),
    ).toBe("runtime/cache")
    expect(getBaselineFolder("./x", { "./x": "./src/a/index.tsx" })).toBe("a")
    expect(getBaselineFolder("./x", { "./x": "src/a/b.tsx" })).toBe("a/b")
    expect(getBaselineFolder(".", { ".": "src/index.ts" })).toBe("index")
    expect(getBaselineFolder(".", { ".": "src/main.mts" })).toBe("main.mts")
    expect(getBaselineFolder("./y", { "./y": "lib/y.ts" })).toBe("lib/y")
    // Each rewrite applies on its own: a leading ./ or / before src/, an index file in a folder, a .ts or .tsx file.
    expect(getBaselineFolder("./z", { "./z": "/src/q/index.ts" })).toBe("q")
    expect(getBaselineFolder("./z", { "./z": "./src/q/r.ts" })).toBe("q/r")
    expect(getBaselineFolder("./z", { "./z": "src/q/index.tsx" })).toBe("q")
    expect(getBaselineFolder("./z", { "./z": "src/q/r.tsx" })).toBe("q/r")
    expect(getBaselineFolder("./z", { "./z": "src/qindex.ts" })).toBe("qindex")
    expect(getBaselineFolder("./z", { "./z": "src/q/xindex.ts" })).toBe("q/xindex")
    expect(getBaselineFolder("./z", { "./z": "src/q.js" })).toBe("q.js")
    expect(getBaselineFolder("./z", { "./z": "xsrc/q.ts" })).toBe("xsrc/q")
    expect(getBaselineFolder("./z", { "./z": "src/.ts" })).toBe("index")
    expect(getBaselineFolder("./z", { "./z": "src/index.ts" })).toBe("index")
    // Only a trailing extension goes.
    expect(getBaselineFolder("./z", { "./z": "src/q/index.ts.bak" })).toBe("q/index.ts.bak")
    expect(getBaselineFolder("./z", { "./z": "src/q.ts.bak" })).toBe("q.ts.bak")
  })
})

describe("readFacts", () => {
  it("gives the repository as a browsable address and reads the author's part from docs/skill.json", () => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "p",
        version: "1.0.0",
        repository: { url: "git+https://github.com/o/r.git" },
      }),
    )
    mkdirSync(path.join(dir, "docs"), { recursive: true })
    writeFileSync(path.join(dir, "docs", "skill.json"), JSON.stringify({ when: "always" }))
    expect(readFacts(dir)).toMatchObject({
      repository: "https://github.com/o/r",
      skill: { when: "always" },
    })
  })

  it("is nothing for a folder with no manifest, or one that is not JSON", () => {
    expect(readFacts(dir)).toBeUndefined()
    put("package.json", "not json")
    expect(readFacts(dir)).toBeUndefined()
  })

  it("ends with the links every skill has when it names no references", () => {
    // An undefined value is left out of the JSON file.
    scaffold({ ...FULL, references: undefined })
    const none = renderSkill(getFactsOf(), undefined)
    scaffold({ ...FULL, references: [] })
    expect(none).toBe(renderSkill(getFactsOf(), undefined))
  })

  it("links a folder a reference names through tree/, and a file through blob/", () => {
    scaffold({
      ...FULL,
      references: [
        { when: "Each decision", path: "specs/decisions/" },
        { when: "Sizes in depth", path: "GUIDE.md#sizes" },
      ],
    })
    mkdirSync(path.join(dir, "specs", "decisions"), { recursive: true })
    put("GUIDE.md", "# Guide\n")
    const manual = renderSkill(getFactsOf(), undefined)
    expect(manual).toContain(
      "- [Each decision](https://github.com/acme/widget/tree/main/specs/decisions/)",
    )
    expect(manual).toContain(
      "- [Sizes in depth](https://github.com/acme/widget/blob/main/GUIDE.md#sizes)",
    )
  })

  it("reads the package, its entry points with their purposes, and only the API a consumer can use", () => {
    scaffold(FULL)
    const facts = readFacts(dir)
    expect(facts).toMatchObject({
      name: "@acme/widget",
      version: "1.2.3",
      description: "Makes widgets.",
      repository: "https://github.com/acme/widget",
      skill: FULL,
    })
    expect(facts?.entries.map((entry: { specifier: string }) => entry.specifier)).toEqual([
      "@acme/widget",
      "@acme/widget/extra",
    ])
    expect(facts?.entries[0]).toEqual({
      specifier: "@acme/widget",
      purpose: "`makeWidget`, the widget types",
      tier: "Stable",
      api: [
        {
          name: "makeWidget",
          kind: "Function",
          tag: "Public",
          signature: "function makeWidget(size: number): Widget",
        },
        {
          name: "Widget",
          kind: "Interface",
          tag: "Public",
          signature: "interface Widget { size: number; }",
        },
        {
          name: "betaThing",
          kind: "Function",
          tag: "Beta",
          signature: "function betaThing(): void",
        },
      ],
    })
    expect(facts?.entries[1]).toEqual({
      specifier: "@acme/widget/extra",
      purpose: "extra helpers",
      tier: "Beta",
      api: [],
    })
  })

  it("makes the repository address browsable: no git+ in front, no .git behind, and nothing else touched", () => {
    const getRepositoryOf = (url: string): string | undefined => {
      put("package.json", { name: "w", version: "1.0.0", repository: { url }, exports: {} })
      return readFacts(dir)?.repository
    }
    expect(getRepositoryOf("git+https://github.com/a/b.git")).toBe("https://github.com/a/b")
    expect(getRepositoryOf("https://github.com/a/b")).toBe("https://github.com/a/b")
    expect(getRepositoryOf("https://github.com/a/git+b.git")).toBe("https://github.com/a/git+b")
    expect(getRepositoryOf("https://github.com/a/x.github.io")).toBe(
      "https://github.com/a/x.github.io",
    )
    expect(getRepositoryOf("https://github.com/a/b.gitx")).toBe("https://github.com/a/b.gitx")
  })

  it("lists the entry points of a manifest by subpath, and nothing from an exports that is not a map of them", () => {
    put("package.json", { name: "w", version: "1.0.0", exports: "./index.js" })
    expect(readFacts(dir)?.entries).toEqual([])
    put("package.json", {
      name: "w",
      version: "1.0.0",
      exports: { import: "./a.mjs", require: "./a.cjs" },
    })
    expect(readFacts(dir)?.entries).toEqual([])
    put("package.json", {
      name: "w",
      version: "1.0.0",
      exports: { "./b": "./b.js", "./c/*": "./c/*.js", "./package.json": "./package.json" },
    })
    expect(readFacts(dir)?.entries.map((entry: { specifier: string }) => entry.specifier)).toEqual([
      "w/b",
    ])
  })

  it("reads each export's declaration from every token it is made of, without its leading export or declare", () => {
    put("package.json", { name: "w", version: "1.0.0", exports: { ".": "./a.js" } })
    const getTokens = (...texts: string[]) => ({
      members: [
        {
          kind: "EntryPoint",
          members: [
            {
              name: "a",
              kind: "Function",
              releaseTag: "Public",
              excerptTokens: texts.map((text) => ({ kind: "Content", text })),
            },
          ],
        },
      ],
    })
    const getSignatureOf = (...texts: string[]): string | undefined => {
      putModel(".repo-contract/api-contract/index/baseline.api.json", getTokens(...texts))
      return readFacts(dir)?.entries[0]?.api[0]?.signature
    }
    expect(getSignatureOf("export declare function a(", "x: number", "): void;")).toBe(
      "function a(x: number): void",
    )
    expect(getSignatureOf("export function a(): void;")).toBe("function a(): void")
    expect(getSignatureOf("declare function a(): void;")).toBe("declare function a(): void")
    expect(getSignatureOf('function a(kind: "export "): void;')).toBe(
      'function a(kind: "export "): void',
    )
    expect(getSignatureOf("  function   a(\n  x:  number\n):  void ;  ")).toBe(
      "function a( x: number ): void",
    )
    expect(getSignatureOf("export declare const a: 1;;")).toBe("const a: 1;")
    // A doc comment inside a declaration is prose, not signature, and would open a code span in the reference.
    expect(getSignatureOf("type a = /** one */ string | /** two\n lines */ number;")).toBe(
      "type a = string | number",
    )
    expect(getSignatureOf("type a = /** one */ keep /** two */ ;")).toBe("type a = keep")
  })

  it("has no API for an entry point whose baseline is missing, empty, or has no members", () => {
    put("package.json", { name: "w", version: "1.0.0", exports: { ".": "./a.js" } })
    expect(readFacts(dir)?.entries[0]?.api).toEqual([])
    for (const model of [{}, { members: [] }, { members: [{}] }, { members: [{ members: [] }] }]) {
      putModel(".repo-contract/api-contract/index/baseline.api.json", model)
      expect(readFacts(dir)?.entries[0]?.api).toEqual([])
    }
    putModel(".repo-contract/api-contract/index/baseline.api.json", "not json")
    expect(readFacts(dir)?.entries[0]?.api).toEqual([])
  })

  it("names an export by the name it ships under, and fails closed on a rollup that cannot name it", () => {
    put("package.json", { name: "w", version: "1.0.0", exports: { ".": "./a.js" } })
    const model = {
      members: [
        {
          members: [
            {
              name: "Cache_2",
              kind: "Interface",
              releaseTag: "Public",
              excerptTokens: [{ kind: "Content", text: "export interface Cache " }],
            },
          ],
        },
      ],
    }
    const base = ".repo-contract/api-contract/index"
    put(`${base}/baseline.api.json`, model)
    put(`${base}/baseline.d.ts`, "declare interface Cache_2 {\n}\nexport { Cache_2 as Cache }\n")
    expect(readFacts(dir)?.entries[0]?.api).toEqual([
      { name: "Cache", kind: "Interface", tag: "Public", signature: "interface Cache" },
    ])
    expect(readFacts(dir)?.problems).toEqual([])
    put(`${base}/baseline.d.ts`, "declare interface Cache_2 {\n}\nexport { }\n")
    expect(readFacts(dir)).toMatchObject({
      entries: [{ api: [] }],
      problems: [
        '.repo-contract/api-contract/index/baseline.api.json: lists "Cache_2", which .repo-contract/api-contract/index/baseline.d.ts does not export under any name, so the two do not come from one build. Run ApiContract again.',
      ],
    })
    rmSync(path.join(dir, base, "baseline.d.ts"))
    expect(readFacts(dir)?.problems).toEqual([
      ".repo-contract/api-contract/index/baseline.d.ts: cannot be read (ENOENT), so the name each export of .repo-contract/api-contract/index/baseline.api.json ships under is unknown: API Extractor renames one that collides with a global. Run ApiContract again to write it beside the model.",
    ])
  })

  it("takes the repository from the site file when the manifest has none, and goes without one", () => {
    put("package.json", { name: "w", version: "1.0.0", exports: {} })
    put("docs/site.json", { repoUrl: "https://github.com/a/w" })
    expect(readFacts(dir)?.repository).toBe("https://github.com/a/w")
    rmSync(path.join(dir, "docs/site.json"))
    expect(readFacts(dir)).toMatchObject({
      repository: "",
      description: "",
      skill: undefined,
      entries: [],
    })
  })

  it("leaves out an entry point with no purpose from the table by keeping it empty, and uses the package alias for the API folder", () => {
    put("package.json", {
      name: "w",
      version: "1.0.0",
      exports: { ".": "./a.js" },
      "internal-package-contract": { apiTargets: { ".": "src/core/index.ts" } },
    })
    putModel(
      ".repo-contract/api-contract/core/baseline.api.json",
      getBaseline({
        name: "f",
        kind: "Function",
        releaseTag: "Public",
        text: "function f(): void;",
      }),
    )
    expect(readFacts(dir)?.entries[0]).toMatchObject({
      purpose: "",
      tier: "",
      api: [{ name: "f" }],
    })
  })
})

describe("the manual's front matter", () => {
  /** The front matter of a rendered manual, read as YAML, the way TypeDoc and an agent read it. */
  const getFrontMatter = (manual: string): unknown => {
    expect(manual.startsWith("---\n")).toBe(true)
    return parseYaml(manual.slice(4, manual.indexOf("\n---\n", 4)))
  }

  it.each([
    ["a leading @", "@acme/widget makes widgets."],
    ["a leading quote", '"Widgets", the package.'],
    ["a leading single quote", "'Widgets' first."],
    ["a colon and space inside", "Load when: making widgets."],
    ["a space and hash inside", "Load when making widgets #fast."],
    ["a newline", "Load when making widgets.\nOr sizing them."],
    ["unicode", "Lädt, wenn – Widgets 🧩 gebaut werden."],
    ["a leading dash and bracket", "- [widgets] {sizes}"],
    ["a YAML word", "yes"],
  ])("gives back the author's description exactly, with %s", (_name, when) => {
    scaffold({ when })
    expect(getFrontMatter(renderSkill(getFactsOf(), undefined))).toEqual({
      name: "widget",
      description: when,
    })
  })

  it("gives back the description it writes itself, which has a colon and space", () => {
    scaffold({})
    expect(getFrontMatter(renderSkill(getFactsOf(), undefined))).toEqual({
      name: "widget",
      description: "Use when working with @acme/widget: Makes widgets.",
    })
  })
})

describe("renderSkill and renderApi, exactly", () => {
  it("lists each next skill after Verify, and has no Next section without one", () => {
    scaffold({
      next: [
        { skill: "mail-cap", when: "the task then sends the message." },
        { skill: "error-cap", when: "a failure needs a coded error." },
      ],
    })
    const text = renderSkill(getFactsOf(), undefined)
    expect(text).toContain(
      "## Next\n\n- Load the `mail-cap` skill when the task then sends the message.\n- Load the `error-cap` skill when a failure needs a coded error.\n\n## Go deeper",
    )
    expect(text.indexOf("## Verify")).toBeLessThan(text.indexOf("## Next"))
    scaffold({})
    expect(renderSkill(getFactsOf(), undefined)).not.toContain("## Next")
    scaffold({ next: [] })
    expect(renderSkill(getFactsOf(), undefined)).not.toContain("## Next")
  })

  it("is exactly this for a package with everything", () => {
    scaffold(FULL)
    const facts = getFactsOf()
    expect(
      renderSkill(facts, {
        code: "const w = makeWidget(3)",
        file: "examples/basic.ts",
        language: "ts",
      }),
    ).toMatchSnapshot()
    expect(renderApi(facts)).toMatchSnapshot()
  })

  it("is exactly this for a package that has told it nothing", () => {
    put("package.json", {
      name: "plain",
      version: "0.1.0",
      description: "Plain.",
      repository: { url: "https://github.com/a/plain" },
      exports: { ".": "./i.js" },
    })
    put("docs/skill.json", {})
    expect(renderSkill(getFactsOf(), undefined)).toMatchSnapshot()
  })

  it("lists only entry points that record an API, and names what is not public by tag", () => {
    scaffold(FULL)
    const text = renderApi(getFactsOf())
    expect(text).toMatch(/^## @acme\/widget$/mu)
    expect(text).not.toMatch(/^## @acme\/widget\/extra$/mu)
    expect(text).not.toContain("internalThing")
    expect(text).toContain("- `betaThing` (function, beta): `function betaThing(): void`")
    expect(text).toContain("- `makeWidget` (function): `function makeWidget(size: number): Widget`")
  })

  it("writes a signature that holds backticks as one code span, with a longer fence", () => {
    expect(getCodeSpan("f")).toBe("`f`")
    expect(getCodeSpan('type T = "a" | `x:${string}`')).toBe('`` type T = "a" | `x:${string}` ``')
    expect(getCodeSpan("`x`")).toBe("`` `x` ``")
    expect(getCodeSpan("a``b")).toBe("```a``b```")
    expect(getCodeSpan("a`b")).toBe("``a`b``")
    expect(getCodeSpan("`a")).toBe("`` `a ``")
  })

  it("says an import in the author's own words, whole, and lists one the surface does not describe", () => {
    scaffold({
      ...FULL,
      imports: {
        "@acme/widget": `${"Makes widgets, and says so at length. ".repeat(4)}| end`,
        "@acme/widget/extra": "The extras.",
      },
    })
    const text = renderSkill(getFactsOf(), undefined)
    expect(text).toContain(
      `| \`@acme/widget\` | ${"Makes widgets, and says so at length. ".repeat(4)}\\| end |`,
    )
    expect(text).toContain("| `@acme/widget/extra` | The extras. |")
    expect(text).not.toContain("…")
  })

  it("leaves out a section that has nothing in it, and an empty list", () => {
    scaffold({ rules: [], mistakes: [], references: [] })
    const text = renderSkill(getFactsOf(), undefined)
    for (const heading of ["## Use it", "## Rules", "## Rely on", "## Common mistakes"])
      expect(text).not.toContain(heading)
    expect(text).toContain("## Verify")
    expect(text).toContain("1. Run the project's type check and tests.")
  })

  it("uses the package description when it has no purpose and no `when`", () => {
    scaffold({})
    const text = renderSkill(getFactsOf(), undefined)
    expect(text).toContain('description: "Use when working with @acme/widget: Makes widgets."')
    expect(text).toContain("\nMakes widgets.\n")
    expect(text).not.toContain("Not for:")
  })
})

describe("getProblemsOf", () => {
  const getExists = (file: string) => file === "GUIDE.md"
  const getWrongs = (skill: object) => getProblemsOf(skill, getExists)

  it("has nothing to say about a skill that is right", () => {
    expect(getWrongs({})).toEqual([])
    expect(getWrongs(FULL)).toEqual([])
  })

  it("wants text where text is meant", () => {
    for (const field of ["when", "purpose", "notFor"]) {
      expect(getWrongs({ [field]: 3 })).toEqual([
        `docs/skill.json: "${field}" must be text. Fix it in docs/skill.json.`,
      ])
    }
  })

  it("keeps `when` short, because it is read to decide whether to load the skill", () => {
    expect(getWrongs({ when: "x".repeat(300) })).toEqual([])
    expect(getWrongs({ when: "x".repeat(301) })).toEqual([
      'docs/skill.json: "when" is 301 characters; it is read to decide whether to load the skill, so keep it under 300. Fix it in docs/skill.json.',
    ])
  })

  it("wants lists of text where lists are meant", () => {
    for (const field of ["rules", "behavior", "verify"]) {
      expect(getWrongs({ [field]: "one" })).toEqual([
        `docs/skill.json: "${field}" must be a list of text. Fix it in docs/skill.json.`,
      ])
      expect(getWrongs({ [field]: ["a", 1] })).toEqual([
        `docs/skill.json: "${field}" must be a list of text. Fix it in docs/skill.json.`,
      ])
      expect(getWrongs({ [field]: [] })).toEqual([])
    }
  })

  it("refuses a table cell that would have to be cut, and an imports list that is not words", () => {
    const long = "x".repeat(201)
    expect(getWrongs({ mistakes: [{ wrong: "a", right: "x".repeat(200) }] })).toEqual([])
    for (const row of [
      { wrong: long, right: "b" },
      { wrong: "a", right: long },
    ]) {
      expect(getWrongs({ mistakes: [row] })).toEqual([
        'docs/skill.json: "mistakes" has a cell of 201 characters, over 200: it would be cut mid-sentence, so shorten it. Fix it in docs/skill.json.',
      ])
    }
    expect(getWrongs({ imports: { a: "b", c: "x".repeat(200) } })).toEqual([])
    for (const bad of [
      "x",
      null,
      ["a"],
      { a: 1 },
      { a: long },
      { a: ["x"] },
      { a: "ok", b: 1 },
      { a: "ok", b: long },
    ]) {
      expect(getWrongs({ imports: bad })).toEqual([
        'docs/skill.json: "imports" must map an import to its words, each at most 200 characters. Fix it in docs/skill.json.',
      ])
    }
  })

  it("wants each mistake and reference to be a pair of text", () => {
    expect(getWrongs({ mistakes: [{ wrong: "a", right: "b" }] })).toEqual([])
    for (const bad of [
      "x",
      [{ wrong: "a" }],
      [{ wrong: "a", right: 1 }],
      [null],
      [{ right: "b" }],
    ]) {
      expect(getWrongs({ mistakes: bad })).toEqual([
        'docs/skill.json: "mistakes" must be a list of { "wrong", "right" }. Fix it in docs/skill.json.',
      ])
    }
    for (const bad of ["x", [{ when: "a" }], [{ when: "a", path: 1 }], [null]]) {
      expect(getWrongs({ references: bad })).toEqual([
        'docs/skill.json: "references" must be a list of { "when", "path" }. Fix it in docs/skill.json.',
      ])
    }
  })

  it("takes up to five next skills, each a folder name and when to load it", () => {
    const row = { skill: "mail-cap", when: "the task then sends the message" }
    expect(getWrongs({ next: [row] })).toEqual([])
    expect(getWrongs({ next: Array.from({ length: 5 }, () => row) })).toEqual([])
    expect(getWrongs({ next: [{ ...row, when: "x".repeat(200) }] })).toEqual([])
    const message = `docs/skill.json: "next" must be a list of at most 5 { "skill", "when" }: a skill's folder name (lower case, digits and hyphens) and when to load it next, in at most 200 characters. Fix it in docs/skill.json.`
    for (const bad of [
      "mail-cap",
      Array.from({ length: 6 }, () => row),
      [{ skill: "Mail Cap", when: "x" }],
      [{ skill: "../x", when: "x" }],
      [{ skill: "mail-cap" }],
      [{ skill: "mail-cap", when: "x".repeat(201) }],
      [null],
      [row, { skill: "Mail Cap", when: "x" }],
    ]) {
      expect(getWrongs({ next: bad })).toEqual([message])
    }
  })

  it("rejects a list in which any one entry is not a pair of text, and an entry that is not an object at all", () => {
    expect(getWrongs({ mistakes: [{ wrong: "a", right: "b" }, { wrong: "a" }] })).toHaveLength(1)
    expect(
      getWrongs({ references: [{ when: "a", path: "GUIDE.md" }, { when: "b" }] }),
    ).toHaveLength(1)
    for (const bad of [undefined, null, 3, "text", true]) {
      expect(getWrongs({ mistakes: [bad] })).toHaveLength(1)
      expect(getWrongs({ references: [bad] })).toHaveLength(1)
    }
  })

  it("wants each reference to point at something in the package, ignoring an anchor or a query", () => {
    expect(
      getWrongs({
        references: [
          { when: "a", path: "GUIDE.md#anchor" },
          { when: "b", path: "GUIDE.md?x=1" },
        ],
      }),
    ).toEqual([])
    expect(getWrongs({ references: [{ when: "a", path: "MISSING.md#x" }] })).toEqual([
      'docs/skill.json: "references" names `MISSING.md#x`, which is not in the package. Fix it in docs/skill.json.',
    ])
  })

  it("keeps the budget a whole number of words between 100 and the largest allowed", () => {
    for (const ok of [100, 600, MAXIMUM_BUDGET]) expect(getWrongs({ budget: ok })).toEqual([])
    for (const bad of [99, MAXIMUM_BUDGET + 1, 600.5, "600"]) {
      expect(getWrongs({ budget: bad })).toEqual([
        `docs/skill.json: "budget" must be a whole number of words from 100 to ${String(MAXIMUM_BUDGET)}. Fix it in docs/skill.json.`,
      ])
    }
  })
})

describe("inspectSkill", () => {
  it("says there is nothing to write from when there is no skill file, or no manifest", () => {
    expect(inspectSkill(dir)).toEqual({
      state: "none",
      problems: ["there is no docs/skill.json, so there is nothing to write the skill from"],
      notes: [],
      stale: [],
      words: 0,
      budget: DEFAULT_BUDGET,
      files: {},
    })
    expect(inspectSkill(dir).problems[0]).toBe(
      "there is no docs/skill.json, so there is nothing to write the skill from",
    )
    scaffold(null)
    expect(inspectSkill(dir).state).toBe("none")
  })

  it("lists the files it would write, with the words the manual has, and which are missing", () => {
    scaffold(FULL)
    const report = inspectSkill(dir)
    expect(report.state).toBe("checked")
    expect(report.problems).toEqual([])
    expect(Object.keys(report.files).sort()).toEqual([
      "skills/widget/SKILL.md",
      "skills/widget/references/api.md",
    ])
    expect(report.stale.sort()).toEqual([
      "skills/widget/SKILL.md",
      "skills/widget/references/api.md",
    ])
    expect(report.budget).toBe(DEFAULT_BUDGET)
    expect(report.words).toBe(
      getWordsOf(report.files["skills/widget/SKILL.md"]?.replace(/^---[\s\S]*?\n---\n/, "") ?? ""),
    )
  })

  it("fails when an entry point's rollup is missing, rather than writing an API file of renamed locals", () => {
    scaffold(FULL)
    rmSync(path.join(dir, ".repo-contract/api-contract/index/baseline.d.ts"))
    const report = inspectSkill(dir)
    expect(report.problems).toEqual([
      ".repo-contract/api-contract/index/baseline.d.ts: cannot be read (ENOENT), so the name each export of .repo-contract/api-contract/index/baseline.api.json ships under is unknown: API Extractor renames one that collides with a global. Run ApiContract again to write it beside the model.",
    ])
  })

  it("is current once the files are what it would write, stale when one differs, and writes no API file for a package with none", () => {
    scaffold(FULL)
    for (const [file, text] of Object.entries(inspectSkill(dir).files)) put(file, text)
    expect(inspectSkill(dir).stale).toEqual([])
    put("skills/widget/SKILL.md", `${read("skills/widget/SKILL.md")}edited\n`)
    expect(inspectSkill(dir).stale).toEqual(["skills/widget/SKILL.md"])
    rmSync(path.join(dir, ".repo-contract"), { recursive: true })
    expect(Object.keys(inspectSkill(dir).files)).toEqual(["skills/widget/SKILL.md"])
  })

  it("takes the example from the file named, whole or by lines", () => {
    scaffold({ ...FULL, example: { file: "examples/basic.ts", lines: [3, 4] } })
    expect(inspectSkill(dir).files["skills/widget/SKILL.md"]).toContain(
      "```ts\nconst widget = makeWidget(3)\nconsole.log(widget)\n```",
    )
    scaffold({ ...FULL, example: { file: "examples/basic.ts" } })
    expect(inspectSkill(dir).files["skills/widget/SKILL.md"]).toContain(
      'import { makeWidget } from "@acme/widget"\n\nconst widget',
    )
    scaffold({ ...FULL, example: { file: "examples/basic.ts", lines: [4, 4] } })
    expect(inspectSkill(dir).files["skills/widget/SKILL.md"]).toContain(
      "```ts\nconsole.log(widget)\n```",
    )
    scaffold({ ...FULL, example: { file: "examples/basic.ts", lines: [1, 1] } })
    expect(inspectSkill(dir).files["skills/widget/SKILL.md"]).toContain(
      '```ts\nimport { makeWidget } from "@acme/widget"\n```',
    )
  })

  it("refuses a references list with one bad row among good ones", () => {
    scaffold({
      ...FULL,
      references: [{ when: "you need more", path: "examples/basic.ts" }, { when: "x" }],
    })
    expect(inspectSkill(dir).problems).toEqual([
      'docs/skill.json: "references" must be a list of { "when", "path" }. Fix it in docs/skill.json.',
    ])
  })

  it("refuses an example that is not there, whose lines are not there, or that is too long to load every time", () => {
    scaffold({ ...FULL, example: { file: "examples/missing.ts" } })
    expect(inspectSkill(dir)).toEqual({
      state: "invalid",
      problems: [
        'docs/skill.json: "example" names `examples/missing.ts`, which is not in the package. Name a file that is.',
      ],
      notes: [],
      stale: [],
      words: 0,
      budget: DEFAULT_BUDGET,
      files: {},
    })
    scaffold({ ...FULL, example: { file: 7 } })
    expect(inspectSkill(dir).problems).toEqual([
      'docs/skill.json: "example" names `7`, which is not in the package. Name a file that is.',
    ])
    for (const lines of [
      [0, 2],
      [3, 9],
      [4, 3],
      [5, 6],
    ]) {
      scaffold({ ...FULL, example: { file: "examples/basic.ts", lines } })
      expect(inspectSkill(dir).problems).toEqual([
        `docs/skill.json: "example" lines ${String(lines[0])} to ${String(lines[1])} are not in \`examples/basic.ts\` (4 lines). Give them as [from, to].`,
      ])
    }
    for (const lines of [[4], "x", [1.5, 2], [1, "2"], [], null]) {
      scaffold({ ...FULL, example: { file: "examples/basic.ts", lines } })
      expect(inspectSkill(dir).problems).toHaveLength(1)
      expect(inspectSkill(dir).problems[0]).toContain("Give them as [from, to].")
    }
    put("examples/long.ts", `${"const x = 1\n".repeat(41)}`)
    scaffold({ ...FULL, example: { file: "examples/long.ts" } })
    expect(inspectSkill(dir).problems).toEqual([
      'docs/skill.json: "example" is 41 lines; keep it to 40, or choose the lines that matter.',
    ])
    put("examples/long.ts", `${"const x = 1\n".repeat(40)}`)
    expect(inspectSkill(dir).problems).toEqual([])
    put("examples/long.ts", `${"const x = 1\n".repeat(60)}`)
    scaffold({ ...FULL, example: { file: "examples/long.ts", lines: [11, 50] } })
    expect(inspectSkill(dir).problems).toEqual([])
    scaffold({ ...FULL, example: { file: "examples/long.ts", lines: [10, 50] } })
    expect(inspectSkill(dir).problems).toEqual([
      'docs/skill.json: "example" is 41 lines; keep it to 40, or choose the lines that matter.',
    ])
  })

  it("says what is missing that a skill is better for, without failing it", () => {
    scaffold({})
    expect(inspectSkill(dir).notes).toEqual([
      "there is no example, which is the part an agent copies from",
      "there are no rules: say what an agent must not do, and what to do instead",
    ])
    scaffold({ example: { file: "examples/basic.ts" }, rules: ["a rule"] })
    expect(inspectSkill(dir).notes).toEqual([])
    expect(inspectSkill(dir).problems).toEqual([])
  })

  it("fails a manual over its budget, by how many words, and takes the package's own budget", () => {
    scaffold({ ...FULL, rules: ["word ".repeat(700).trim()] })
    const over = inspectSkill(dir)
    expect(over.state).toBe("checked")
    expect(over.problems).toHaveLength(1)
    expect(over.problems[0]).toMatch(
      /^the manual is \d+ words, over its budget of 600. Move detail into a reference and link it, or cut it\.$/,
    )
    scaffold({ ...FULL, rules: ["word ".repeat(700).trim()], budget: 1000 })
    expect(inspectSkill(dir).problems).toEqual([])
    scaffold({ ...FULL, budget: 100 })
    expect(inspectSkill(dir).budget).toBe(100)
    expect(inspectSkill(dir).problems[0]).toContain("over its budget of 100")
  })

  it("counts the manual without its frontmatter, and a manual exactly at its budget passes", () => {
    scaffold(FULL)
    const { words } = inspectSkill(dir)
    scaffold({ ...FULL, budget: words })
    expect(inspectSkill(dir).problems).toEqual([])
    scaffold({ ...FULL, budget: Math.max(100, words - 1) })
    expect(inspectSkill(dir).problems).toEqual(
      words - 1 >= 100 ? [expect.stringContaining("over its budget")] : [],
    )
  })
})

describe("run", () => {
  it("writes the files that are stale and gives the address to hand an agent", () => {
    scaffold(FULL)
    const { out, err, io } = wrapWithIo()
    expect(run([], dir, io)).toBe(0)
    expect(err).toEqual([])
    expect(out.filter((line) => line.startsWith("[skill] wrote")).sort()).toEqual([
      "[skill] wrote skills/widget/SKILL.md\n",
      "[skill] wrote skills/widget/references/api.md\n",
    ])
    expect(out.at(-1)).toMatch(
      /^\[skill\] \d+ of 600 words\. Give an agent: https:\/\/raw\.githubusercontent\.com\/acme\/widget\/main\/skills\/widget\/SKILL\.md\n$/,
    )
    expect(read("skills/widget/SKILL.md")).toContain("# @acme/widget")
    const again = wrapWithIo()
    expect(run([], dir, again.io)).toBe(0)
    expect(again.out.some((line) => line.includes("wrote"))).toBe(false)
  })

  it("says what is missing from the skill as notes, writes nothing and fails when there are problems", () => {
    scaffold({ example: { file: "nope.ts" } })
    const { out, err, io } = wrapWithIo()
    expect(run([], dir, io)).toBe(1)
    expect(err.join("")).toBe(
      '[skill] - docs/skill.json: "example" names `nope.ts`, which is not in the package. Name a file that is.\n',
    )
    expect(out.join("")).toContain("[skill] note: there are no rules")
  })

  it("lists every problem, one to a line", () => {
    scaffold({ when: 1, purpose: 2 })
    const { err, io } = wrapWithIo()
    expect(run([], dir, io)).toBe(1)
    expect(err.join("")).toBe(
      '[skill] - docs/skill.json: "when" must be text. Fix it in docs/skill.json.\n- docs/skill.json: "purpose" must be text. Fix it in docs/skill.json.\n',
    )
  })

  it("with --check writes nothing, and says what is stale or that it is current", () => {
    scaffold(FULL)
    const stale = wrapWithIo()
    expect(run(["--check"], dir, stale.io)).toBe(1)
    expect(stale.err.join("")).toBe(
      "[skill] stale: skills/widget/SKILL.md, skills/widget/references/api.md. Run `npx internal-package-contract skill` and commit the result.\n",
    )
    run([], dir, wrapWithIo().io)
    const current = wrapWithIo()
    expect(run(["--check"], dir, current.io)).toBe(0)
    expect(current.out.at(-1)).toMatch(/^\[skill\] current: \d+ of 600 words\.\n$/)
  })

  it("refuses an argument it does not know, or an extra one", () => {
    const unknown = wrapWithIo()
    expect(run(["--nope"], dir, unknown.io)).toBe(1)
    expect(unknown.err.join("")).toContain("skill: unknown argument --nope.")
    const extra = wrapWithIo()
    expect(run(["--check", "more"], dir, extra.io)).toBe(1)
    expect(extra.err.join("")).toContain("skill: unknown argument more.")
  })
})
