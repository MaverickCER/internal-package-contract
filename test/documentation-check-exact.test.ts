import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { getDocCommentProblems } from "../scripts/documentation/check.mjs"
import { listDocumentationExamples } from "../scripts/documentation/examples.mjs"
import { writeModelFile } from "./support/api-model.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-doc-check-exact-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const getToken = (text: string) => ({ kind: "Content", text })
const getComment = (...lines: string[]): string =>
  ["/**", ...lines.map((line) => ` * ${line}`), " */"].join("\n")
const EXAMPLE = ["@example", "```ts", "f()", "```"]

/**
 * The gaps docCommentProblems finds in a root entry holding `members`, with `surface` as docs/surface.json
 * (by default an empty legal surface; `null` writes no file).
 */
const getGaps = (
  members: readonly unknown[],
  surface: unknown = { entries: {}, legalSurface: [] },
): string[] => {
  const file = path.join(dir, ".repo-contract", "api-contract", "index", "baseline.api.json")
  mkdirSync(path.dirname(file), { recursive: true })
  writeModelFile(file, JSON.stringify({ members: [{ members }] }))
  mkdirSync(path.join(dir, "docs"), { recursive: true })
  if (surface !== null)
    writeFileSync(path.join(dir, "docs", "surface.json"), JSON.stringify(surface))
  return getDocCommentProblems(dir, { name: "p", version: "1.0.0", exports: { ".": "./index.js" } })
}

const getFn = (
  name: string,
  signature: string,
  docComment: string,
  parameters?: readonly string[],
) => ({
  kind: "Function",
  name,
  releaseTag: "Public",
  docComment,
  excerptTokens: [getToken(signature)],
  ...(parameters === undefined
    ? {}
    : { parameters: parameters.map((parameterName) => ({ parameterName })) }),
})

describe("getDocCommentProblems, exactly", () => {
  it("names each parameter with no @param, and each @param with no text, by its own name", () => {
    expect(
      getGaps([
        getFn(
          "f",
          "export declare function f(a: number, b: number, c: number): void;",
          getComment("F.", "@param a - Has text.", "@param b", ...EXAMPLE),
          ["a", "b", "c"],
        ),
      ]),
    ).toEqual(["p f: @param b has no text", "p f: missing @param c"])
  })

  it("asks no @param of a function the model lists no parameters for", () => {
    expect(
      getGaps([getFn("f", "export declare function f(): void;", getComment("F.", ...EXAMPLE))]),
    ).toEqual([])
  })

  it("asks no @returns only of a signature that ends returning void, Promise<void> or never", () => {
    const problems = getGaps([
      getFn("a", "export declare function a() : void;", getComment("A.", ...EXAMPLE)),
      getFn("b", "export declare function b():Promise<void>;", getComment("B.", ...EXAMPLE)),
      getFn("c", "export declare function c(): never;", getComment("C.", ...EXAMPLE)),
      getFn("d", "export declare function d(): void | string;", getComment("D.", ...EXAMPLE)),
    ])
    expect(problems).toEqual(["p d: missing @returns"])
  })

  it("asks no @returns of a function returning undefined or asserting its argument, but does of a type predicate", () => {
    const problems = getGaps([
      getFn("e", "export declare function e(): undefined;", getComment("E.", ...EXAMPLE)),
      getFn("f", "export declare function f(): Promise<undefined>;", getComment("F.", ...EXAMPLE)),
      getFn(
        "g",
        "export declare function g(x: unknown): asserts x is string;",
        getComment("G.", ...EXAMPLE),
      ),
      getFn("h", "export declare function h(x: unknown): asserts x;", getComment("H.", ...EXAMPLE)),
      getFn(
        "i",
        "export declare function i(x: unknown): x is string;",
        getComment("I.", ...EXAMPLE),
      ),
    ])
    expect(problems).toEqual(["p i: missing @returns"])
  })

  it("asks for an example with a fenced language", () => {
    expect(
      getGaps([
        getFn("f", "export declare function f(): void;", getComment("F.", "@example", "no fence")),
      ]),
    ).toEqual(["p f: missing @example with a fenced code block"])
  })

  it("is satisfied by one fenced example among plain ones", () => {
    expect(
      getGaps([
        getFn(
          "f",
          "export declare function f(): void;",
          getComment("F.", "@example", "no fence", ...EXAMPLE),
        ),
      ]),
    ).toEqual([])
  })

  it("holds only interfaces named *Options, *Props or *Config to the settings rules", () => {
    const getProperty = (name: string, extra: Record<string, unknown> = {}) => ({
      kind: "PropertySignature",
      name,
      excerptTokens: [getToken(`${name}: string;`)],
      ...extra,
    })
    // Only an options type has its properties held to the options rules; every other member only needs a summary.
    const getShape = (kind: string, name: string) => ({
      kind,
      name,
      releaseTag: "Public",
      docComment: getComment(`${name}.`, ...(kind === "Class" ? EXAMPLE : [])),
      excerptTokens: [getToken(`export interface ${name} `)],
      members: [
        getProperty(
          "bare",
          /(?:Options|Props|Config)$/u.test(name) ? {} : { docComment: getComment("Bare.") },
        ),
      ],
    })
    expect(
      getGaps([
        getShape("Interface", "RunOptions"),
        getShape("Interface", "ButtonProps"),
        getShape("Interface", "StoreConfig"),
        getShape("Interface", "Run"),
        getShape("Interface", "OptionsBag"),
        getShape("Interface", "Configuration"),
        getShape("Class", "ClassOptions"),
      ]),
    ).toEqual([
      "p RunOptions: property bare has no summary. Add a one-line doc comment above it.",
      "p ButtonProps: property bare has no summary. Add a one-line doc comment above it.",
      "p StoreConfig: property bare has no summary. Add a one-line doc comment above it.",
    ])
  })

  it("refuses a promise the package cannot keep in public docs, and allows its negation", () => {
    const problems = getGaps([
      getFn(
        "a",
        "export declare function a(): void;",
        getComment("Keeps you GDPR compliant.", ...EXAMPLE),
      ),
      getFn(
        "b",
        "export declare function b(): void;",
        getComment("B.", "@remarks Military-grade storage.", ...EXAMPLE),
      ),
      getFn(
        "c",
        "export declare function c(x: number): void;",
        getComment("C.", "@param x - A bank-grade key.", ...EXAMPLE),
        ["x"],
      ),
      getFn(
        "d",
        "export declare function d(): void;",
        getComment("D. Certified, 100% secure and audit-proof.", ...EXAMPLE),
      ),
      getFn(
        "e",
        "export declare function e(): void;",
        getComment("E. This is not certified, and nothing is guaranteed.", ...EXAMPLE),
      ),
      getFn(
        "f",
        "export declare function f(): void;",
        getComment("F. Helps you meet your obligations; it makes no guarantee.", ...EXAMPLE),
      ),
    ])
    expect(problems).toEqual([
      'p a: "compliant" promises what the package cannot; write what it checks or follows instead, such as "defaults follow <source>"',
      'p b: "military-grade" promises what the package cannot; write what it checks or follows instead, such as "defaults follow <source>"',
      'p c: "bank-grade" promises what the package cannot; write what it checks or follows instead, such as "defaults follow <source>"',
      'p d: "certified" promises what the package cannot; write what it checks or follows instead, such as "defaults follow <source>"',
      'p d: "100% secure" promises what the package cannot; write what it checks or follows instead, such as "defaults follow <source>"',
      'p d: "audit-proof" promises what the package cannot; write what it checks or follows instead, such as "defaults follow <source>"',
    ])
  })

  it("passes a promising word that is quoted, and the technical sense of guarantee", () => {
    expect(
      getGaps([
        getFn(
          "q",
          "export declare function q(): void;",
          getComment('Q. Never read "documented" as "compliant" or `certified`.', ...EXAMPLE),
        ),
        getFn(
          "r",
          "export declare function r(): void;",
          getComment(
            "R. The ordering guarantee holds; it guarantees one delivery per key.",
            ...EXAMPLE,
          ),
        ),
      ]),
    ).toEqual([])
  })

  it("reads a word as quoted only between two quote marks", () => {
    const getWords = (summary: string) =>
      getGaps([getFn("q", "export declare function q(): void;", getComment(summary, ...EXAMPLE))])
    expect(getWords('Reads "compliant" and `certified` as words.')).toEqual([])
    const getFinding = (word: string) =>
      `p q: "${word}" promises what the package cannot; write what it checks or follows instead, such as "defaults follow <source>"`
    expect(getWords('Is "compliant with the rules".')).toEqual([getFinding("compliant")])
    expect(getWords('Is "bank-grade certified".')).toEqual([
      getFinding("bank-grade"),
      getFinding("certified"),
    ])
    expect(getWords("Certified")).toEqual([getFinding("certified")])
  })

  it("holds an error's message, a throw, an example's title and a property to the promise words", () => {
    const problems = getGaps([
      getFn(
        "a",
        "export declare function a(): void;",
        getComment(
          "A.",
          "@error P.X - The certified store is full.",
          "@throws When the audit-proof log is closed.",
          "@example A bank-grade call",
          ...EXAMPLE.slice(1),
        ),
      ),
      {
        kind: "Interface",
        name: "Kept",
        releaseTag: "Public",
        docComment: getComment("Kept."),
        excerptTokens: [getToken("export interface Kept")],
        members: [
          {
            kind: "PropertySignature",
            name: "at",
            docComment: getComment("When it became compliant."),
            excerptTokens: [getToken("at: string;")],
          },
        ],
      },
    ])
    expect(problems.map((problem) => problem.replace(/ promises .*/u, "")).sort()).toEqual([
      'p Kept: "compliant"',
      'p a: "audit-proof"',
      'p a: "bank-grade"',
      'p a: "certified"',
    ])
  })

  it("checks each @see link to the package's own site, without the punctuation after it", () => {
    mkdirSync(path.join(dir, "docs"), { recursive: true })
    writeFileSync(path.join(dir, "docs", "index.html"), "<p>x</p>")
    writeFileSync(path.join(dir, "docs", "here.html"), "<p>x</p>")
    writeFileSync(
      path.join(dir, "docs", "site.json"),
      JSON.stringify({ siteUrl: "https://site.dev" }),
    )
    const problems = getGaps([
      getFn(
        "a",
        "export declare function a(): void;",
        getComment(
          "A.",
          "@see https://site.dev/here.html...",
          "@see https://site.dev/gone.html.",
          ...EXAMPLE,
        ),
      ),
      {
        kind: "Interface",
        name: "Kept",
        releaseTag: "Public",
        docComment: getComment("Kept."),
        excerptTokens: [getToken("export interface Kept")],
        members: [
          {
            kind: "PropertySignature",
            name: "at",
            docComment: getComment("When.", "@see https://site.dev/lost.html"),
            excerptTokens: [getToken("at: string;")],
          },
        ],
      },
    ])
    expect(problems).toEqual([
      "https://site.dev/gone.html names no page the built site holds (looked for docs/gone.html). Fix the link, or build the site again.",
      "https://site.dev/lost.html names no page the built site holds (looked for docs/lost.html). Fix the link, or build the site again.",
    ])
  })

  it("asks a default only of an optional option", () => {
    const options = {
      kind: "Interface",
      name: "RunOptions",
      releaseTag: "Public",
      docComment: getComment("Options."),
      excerptTokens: [getToken("export interface RunOptions ")],
      members: [
        {
          kind: "PropertySignature",
          name: "needed",
          docComment: getComment("Needed."),
          excerptTokens: [getToken("needed: string;")],
        },
        {
          kind: "PropertySignature",
          name: "maybe",
          isOptional: true,
          docComment: getComment("Maybe."),
          excerptTokens: [getToken("maybe?: string;")],
        },
        {
          kind: "PropertySignature",
          name: "set",
          isOptional: true,
          docComment: getComment("Set.", "@defaultValue 1"),
          excerptTokens: [getToken("set?: string;")],
        },
        {
          kind: "MethodSignature",
          name: "run",
          docComment: getComment("Runs."),
          excerptTokens: [getToken("run(): void;")],
        },
      ],
    }
    expect(getGaps([options])).toEqual([
      "p RunOptions: optional property maybe has no @defaultValue. Add `@defaultValue` with the value it takes when unset.",
    ])
  })

  it("reads each target's current API model before its baseline", () => {
    const folder = path.join(dir, ".repo-contract", "api-contract", "index")
    mkdirSync(folder, { recursive: true })
    const getModel = (docComment: string) =>
      JSON.stringify({
        members: [{ members: [getFn("f", "export declare function f(): void;", docComment)] }],
      })
    writeModelFile(path.join(folder, "baseline.api.json"), getModel(getComment("Old.")))
    writeModelFile(path.join(folder, "current.api.json"), getModel(getComment("New.", ...EXAMPLE)))
    mkdirSync(path.join(dir, "docs"))
    writeFileSync(path.join(dir, "docs", "surface.json"), JSON.stringify({ legalSurface: [] }))
    expect(
      getDocCommentProblems(dir, { name: "p", version: "1.0.0", exports: { ".": "./index.js" } }),
    ).toEqual([])
  })

  it("reports a function with no @param or @example at all, and an Options interface with no members", () => {
    expect(
      getGaps([
        getFn("g", "export declare function g(x: number): void;", getComment("G."), ["x"]),
        {
          kind: "Interface",
          name: "EmptyOptions",
          releaseTag: "Public",
          docComment: getComment("Empty."),
          excerptTokens: [getToken("export interface EmptyOptions ")],
        },
      ]),
    ).toEqual(["p g: missing @param x", "p g: missing @example with a fenced code block"])
  })
})

describe("listDocumentationExamples, exactly", () => {
  it("numbers each export's examples, lists a re-export once, and tells two exports apart", () => {
    const shared = {
      ...getFn(
        "f",
        "export declare function f(): void;",
        getComment("F.", ...EXAMPLE, "@example", "```js", "f(2)", "```"),
      ),
      fileUrlPath: "src/f.ts",
    }
    const other = {
      ...getFn("g", "export declare function g(): void;", getComment("G.", ...EXAMPLE)),
      fileUrlPath: "src/g.ts",
    }
    for (const folder of ["index", "b"]) {
      const file = path.join(dir, ".repo-contract", "api-contract", folder, "baseline.api.json")
      mkdirSync(path.dirname(file), { recursive: true })
      writeModelFile(
        file,
        JSON.stringify({ members: [{ members: folder === "index" ? [shared, other] : [shared] }] }),
      )
    }
    const listed = listDocumentationExamples(dir, {
      name: "p",
      version: "1.0.0",
      exports: { ".": "./index.js", "./b": "./b.js" },
    })
    expect(listed).toEqual({
      problems: [],
      examples: [
        { specifier: "p", name: "f", index: 0, language: "ts", code: "f()" },
        { specifier: "p", name: "f", index: 1, language: "js", code: "f(2)" },
        { specifier: "p", name: "g", index: 0, language: "ts", code: "f()" },
      ],
    })
  })
})

describe("getDocCommentProblems, the legal surface", () => {
  const getF = (...lines: string[]) =>
    getFn("f", "export declare function f(): void;", getComment("F.", ...EXAMPLE, ...lines))
  const LEGAL = [
    "@legalConsiderations",
    "- Data it touches: identifiers.",
    "- Rules that commonly apply: GDPR art. 5(1)(c) (read 2026-12-22).",
    "- Default and why: off until `collect` calls it.",
    "- If you enable or change it: prefer `keys`.",
  ]
  const TRADEOFFS = ["@tradeoffs", "- More state, faster fixes. Setting: `keys`."]
  const getProps = (...lines: string[]) => ({
    kind: "Interface",
    name: "ReportProps",
    releaseTag: "Public",
    docComment: getComment("Report props."),
    excerptTokens: [getToken("export interface ReportProps")],
    members: [
      {
        kind: "PropertySignature",
        name: "collect",
        docComment: getComment("What it collects.", ...lines),
        excerptTokens: [getToken("collect: boolean;")],
      },
    ],
  })

  it("asks for the list itself, and takes an empty one as the declaration that there is none", () => {
    const missing =
      'docs/surface.json: no "legalSurface" list. List the exports and properties whose use carries legal weight, such as reading storage or keeping personal data, by name or as Interface.property, or write [] when there are none.'
    expect(getGaps([getF()], null)).toEqual([missing])
    expect(getGaps([getF()], { entries: {} })).toEqual([missing])
    expect(getGaps([getF()], { entries: {}, legalSurface: "f" })).toEqual([missing])
    expect(getGaps([getF()])).toEqual([])
  })

  it("asks a listed export or property for both tags, naming the labels to write", () => {
    expect(
      getGaps([getF(), getProps()], { entries: {}, legalSurface: ["f", "ReportProps.collect"] }),
    ).toEqual([
      'p f: listed in legalSurface, so it needs @legalConsiderations with the lines "Data it touches:", "Rules that commonly apply:", "Default and why:" and "If you enable or change it:"',
      "p f: listed in legalSurface, so it needs @tradeoffs: what each setting gains and costs",
      'p ReportProps: property collect is listed in legalSurface, so it needs @legalConsiderations with the lines "Data it touches:", "Rules that commonly apply:", "Default and why:" and "If you enable or change it:"',
      "p ReportProps: property collect is listed in legalSurface, so it needs @tradeoffs: what each setting gains and costs",
    ])
    expect(
      getGaps([getF(...LEGAL, ...TRADEOFFS), getProps(...LEGAL, ...TRADEOFFS)], {
        entries: {},
        legalSurface: ["f", "ReportProps.collect"],
      }),
    ).toEqual([])
  })

  it("names a listed entry that is no public export or property", () => {
    expect(
      getGaps([getF()], { entries: {}, legalSurface: ["g", "f.x", "ReportProps.nope", 3] }),
    ).toEqual([
      'docs/surface.json: legalSurface lists "g", which is no public export or property. Write an export\'s name or Interface.property.',
      'docs/surface.json: legalSurface lists "f.x", which is no public export or property. Write an export\'s name or Interface.property.',
      'docs/surface.json: legalSurface lists "ReportProps.nope", which is no public export or property. Write an export\'s name or Interface.property.',
      "docs/surface.json: legalSurface lists 3, which is no public export or property. Write an export's name or Interface.property.",
    ])
  })

  it("holds every legal considerations block to its labels, order, default line, read dates and length", () => {
    const LABELS =
      '"Data it touches:", "Rules that commonly apply:", "Default and why:", "If you enable or change it:"'
    expect(getGaps([getF("@legalConsiderations", "- Risk: some.", ...TRADEOFFS)])).toEqual([
      `p f: @legalConsiderations line 1 starts "- Risk: some."; each line starts with "- " and then one of ${LABELS}, in that order. Write the line to start that way.`,
      'p f: @legalConsiderations has no "Default and why:" line; it says what the default does and why. Add that line.',
    ])
    expect(
      getGaps([
        getF(
          "@legalConsiderations",
          "Data it touches: none.",
          "- Default and why: off.",
          ...TRADEOFFS,
        ),
      ]),
    ).toEqual([
      `p f: @legalConsiderations line 1 starts "Data it touches: none."; each line starts with "- " and then one of ${LABELS}, in that order. Write the line to start that way.`,
    ])
    expect(
      getGaps([
        getF(
          "@legalConsiderations",
          "- Default and why: off.",
          "- Data it touches: none.",
          "- Rules that commonly apply: GDPR art. 5 (read 2026-12-22).",
        ),
      ]),
    ).toEqual([
      `p f: @legalConsiderations line 2 starts "- Data it touches: none."; each line starts with "- " and then one of ${LABELS}, in that order. Write the line to start that way.`,
      `p f: @legalConsiderations line 3 starts "- Rules that commonly apply: GDPR art. 5 (read 2026-12-22)."; each line starts with "- " and then one of ${LABELS}, in that order. Write the line to start that way.`,
    ])
    expect(
      getGaps([
        getF(
          "@legalConsiderations",
          "- Rules that commonly apply: GDPR art. 5.",
          "- Default and why: off.",
        ),
      ]),
    ).toEqual([
      'p f: @legalConsiderations "Rules that commonly apply:" gives no read date; end each rule with the day it was read, as (read 2026-12-22). Add the date to each rule.',
    ])
    expect(
      getGaps([
        getF(
          "@legalConsiderations",
          "- Rules that commonly apply: GDPR art. 5 (read 2026-12-22); ePrivacy art. 5(3).",
          "- Default and why: off.",
        ),
      ]),
    ).toEqual([
      'p f: @legalConsiderations "Rules that commonly apply:" gives no read date; end each rule with the day it was read, as (read 2026-12-22). Add the date to each rule.',
    ])
    const nine = Array.from({ length: 9 }, (_, index) => `- More ${String(index)}.`)
    expect(getGaps([getF(...LEGAL, "@tradeoffs", ...nine)])).toEqual([
      "p f: @tradeoffs has 9 lines; keep it to 8 and link longer reasoning with @see",
    ])
    expect(getGaps([getF(...LEGAL, "@tradeoffs", ...nine.slice(1))])).toEqual([])
    expect(getGaps([getF("@legalConsiderations", ...nine)])).toContain(
      "p f: @legalConsiderations has 9 lines; keep it to 8 and link longer reasoning with @see",
    )
    expect(
      getGaps([getProps("@legalConsiderations", "- Default and why: off.", "- Risk: x.")]),
    ).toEqual([
      `p ReportProps: property collect: @legalConsiderations line 2 starts "- Risk: x."; each line starts with "- " and then one of ${LABELS}, in that order. Write the line to start that way.`,
    ])
  })

  it("holds the tags' text to the promise words, as any other text", () => {
    expect(getGaps([getF(...LEGAL, "@tradeoffs", "- Makes you compliant.")])).toEqual([
      'p f: "compliant" promises what the package cannot; write what it checks or follows instead, such as "defaults follow <source>"',
    ])
  })
})

describe("getDocCommentProblems on a namespace re-export", () => {
  // API Extractor gives `export * as name` no release tag and an empty doc comment, whatever the source says.
  const getNamespace = (...members: unknown[]) => ({
    kind: "Namespace",
    name: "filing",
    releaseTag: "None",
    docComment: "",
    fileUrlPath: "src/index.ts",
    excerptTokens: [getToken("export * as filing")],
    members,
  })
  const getSource = (text: string): void => {
    mkdirSync(path.join(dir, "src"), { recursive: true })
    writeFileSync(path.join(dir, "src", "index.ts"), text)
  }

  it("reads the namespace's summary from the comment above its re-export, and checks each member as an export", () => {
    getSource('/** The filer contract. */\nexport * as filing from "./filing/index.js"\n')
    expect(
      getGaps([
        getNamespace(
          getFn(
            "addDays",
            "export declare function addDays(): string;",
            getComment("Adds days.", "@returns The date."),
          ),
          {
            ...getFn("hidden", "export declare function hidden(): void;", ""),
            releaseTag: "Internal",
          },
        ),
      ]),
    ).toEqual(["p filing.addDays: missing @example with a fenced code block"])
  })

  it("reports a member's legal tags once, under the member", () => {
    getSource('/** The filer contract. */\nexport * as filing from "./filing/index.js"\n')
    const member = getFn(
      "addDays",
      "export declare function addDays(): void;",
      getComment("Adds days.", "@legalConsiderations", "- Data it touches: none.", ...EXAMPLE),
    )
    expect(getGaps([getNamespace(member)])).toEqual([
      'p filing.addDays: @legalConsiderations has no "Default and why:" line; it says what the default does and why. Add that line.',
    ])
  })

  it("reports a namespace whose re-export has no comment above it", () => {
    getSource('export const before = 1\nexport * as filing from "./filing/index.js"\n')
    expect(getGaps([getNamespace()])).toEqual(["p filing: missing summary"])
  })

  it("reports a namespace whose source file cannot be read as having no summary", () => {
    expect(getGaps([getNamespace()])).toEqual(["p filing: missing summary"])
  })
})
