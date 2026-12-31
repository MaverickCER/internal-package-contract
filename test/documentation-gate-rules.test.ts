import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { getDocCommentProblems } from "../scripts/documentation/check.mjs"
import {
  getOptionsTypes,
  getSeesRelativePath,
  splitSignature,
  getUnresolvedSiteLinks,
} from "../scripts/documentation/gate-rules.mjs"
import { writeModel } from "./support/api-model.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-gate-rules-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const getToken = (text: string) => ({ kind: "Content", text })
const getComment = (...lines: string[]): string =>
  ["/**", ...lines.map((line) => ` * ${line}`), " */"].join("\n")
const EXAMPLE = ["@example", "```ts", "f()", "```"]

const write = (rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
/** The gaps docCommentProblems finds in a root entry holding `members`; `pkg` adds package.json fields. */
const getGaps = (members: readonly unknown[], pkg: Record<string, unknown> = {}): string[] => {
  writeModel(
    dir,
    ".repo-contract/api-contract/index/baseline.api.json",
    JSON.stringify({ members: [{ members }] }),
  )
  write("docs/surface.json", JSON.stringify({ entries: {}, legalSurface: [] }))
  return getDocCommentProblems(dir, {
    name: "p",
    version: "1.0.0",
    exports: { ".": "./index.js" },
    ...pkg,
  })
}
const getFn = (name: string, signature: string, docComment: string, parameters: string[] = []) => ({
  kind: "Function",
  name,
  releaseTag: "Public",
  docComment,
  excerptTokens: [getToken(`export declare function ${signature};`)],
  parameters: parameters.map((parameterName) => ({ parameterName })),
})
const getProperty = (name: string, docComment?: string, optional = false) => ({
  kind: "PropertySignature",
  name,
  ...(optional ? { isOptional: true } : {}),
  ...(docComment === undefined ? {} : { docComment }),
  excerptTokens: [getToken(`${name}: string;`)],
})
const getIface = (name: string, members: unknown[]) => ({
  kind: "Interface",
  name,
  releaseTag: "Public",
  docComment: getComment(`${name}.`),
  excerptTokens: [getToken(`export interface ${name} `)],
  members,
})

describe("gate rule 4: no @see to a repository-relative path", () => {
  it.each([
    "specs/design.md",
    "../docs/guide.md",
    "./README.md",
    "docs/x",
    "README.md",
    "a/b.json",
  ])("flags %s", (text) => expect(getSeesRelativePath(text)).toBe(true))
  it.each([
    "https://example.dev/docs/guide.html#top",
    "Other and/or Another",
    "Thing",
    "https://example.dev/specs/design.md",
  ])("accepts %s", (text) => expect(getSeesRelativePath(text)).toBe(false))

  it("fails an export and a member whose @see names a repository path, and passes a full https URL and a link", () => {
    const bad = getFn("f", "f(): void", getComment("F.", "@see specs/design.md", ...EXAMPLE))
    const good = getFn(
      "g",
      "g(): void",
      getComment(
        "G.",
        "@see https://example.dev/api/documents/GUIDE.html#start",
        "@see {@link f}",
        ...EXAMPLE,
      ),
    )
    const member = getIface("Shape", [getProperty("a", getComment("A.", "@see ../docs/a.md"))])
    expect(getGaps([bad, good, member])).toEqual([
      'p f: @see "specs/design.md" is a repository-relative path, which npm readers cannot open; link the published page by its full https URL, or an export with {@link Name}',
      'p Shape: member a: @see "../docs/a.md" is a repository-relative path, which npm readers cannot open; link the published page by its full https URL, or an export with {@link Name}',
    ])
  })
})

describe("gate rule 1: @example on constants and classes", () => {
  it("asks a constant and a class for a fenced example, and takes one", () => {
    const getConstant = (docComment: string) => ({
      kind: "Variable",
      name: "LIMIT",
      releaseTag: "Public",
      docComment,
      excerptTokens: [getToken("LIMIT = 1")],
    })
    const getKlass = (docComment: string) => ({
      kind: "Class",
      name: "Store",
      releaseTag: "Public",
      docComment,
      excerptTokens: [getToken("export declare class Store ")],
    })
    expect(
      getGaps([getConstant(getComment("The limit.")), getKlass(getComment("A store."))]),
    ).toEqual([
      "p LIMIT: missing @example with a fenced code block",
      "p Store: missing @example with a fenced code block",
    ])
    expect(
      getGaps([
        getConstant(getComment("The limit.", ...EXAMPLE)),
        getKlass(getComment("A store.", ...EXAMPLE)),
      ]),
    ).toEqual([])
  })
})

describe("gate rule 3: a summary on every interface member", () => {
  it("names each member of an exported interface that has none, methods included", () => {
    const shape = getIface("Shape", [
      getProperty("a", getComment("A.")),
      getProperty("b"),
      { kind: "MethodSignature", name: "run", excerptTokens: [getToken("run(): void;")] },
    ])
    expect(getGaps([shape])).toEqual([
      "p Shape: property b has no summary. Add a one-line doc comment above it.",
      "p Shape: member run has no summary. Add a one-line doc comment above it.",
    ])
    expect(
      getGaps([
        getIface("Shape", [getProperty("a", getComment("A.")), getProperty("b", getComment("B."))]),
      ]),
    ).toEqual([])
  })
})

describe("gate rule 2: @defaultValue by the options-type rule", () => {
  it.each(["Options", "Props", "Config", "Settings", "Init", "Params"])(
    "holds an interface named *%s to it",
    (suffix) => {
      expect(
        getGaps([getIface(`Run${suffix}`, [getProperty("x", getComment("X."), true)])]),
      ).toEqual([
        `p Run${suffix}: optional property x has no @defaultValue. Add \`@defaultValue\` with the value it takes when unset.`,
      ])
    },
  )

  it("holds the type of a parameter named options (or opts, config, ...) to it, unless a public function returns it", () => {
    const taken = getFn(
      "run",
      "run(options: Taken): void",
      getComment("Run.", "@param options - Them.", ...EXAMPLE),
      ["options"],
    )
    const made = getFn(
      "make",
      "make(init: Made): Made",
      getComment("Make.", "@param init - Them.", "@returns It.", ...EXAMPLE),
      ["init"],
    )
    const data = getFn(
      "use",
      "use(record: Record1): void",
      getComment("Use.", "@param record - It.", ...EXAMPLE),
      ["record"],
    )
    const members = [getProperty("x", getComment("X."), true)]
    expect(
      getGaps([
        taken,
        made,
        data,
        getIface("Taken", members),
        getIface("Made", members),
        getIface("Record1", members),
      ]),
    ).toEqual([
      "p Taken: optional property x has no @defaultValue. Add `@defaultValue` with the value it takes when unset.",
    ])
  })

  it("passes an optional property with its default, and asks nothing of a required one", () => {
    expect(
      getGaps([
        getIface("RunOptions", [
          getProperty("x", getComment("X.", "@defaultValue 1"), true),
          getProperty("y", getComment("Y.")),
        ]),
      ]),
    ).toEqual([])
  })

  it("reads the options types and signatures it is given", () => {
    expect(splitSignature("function f(a: A<B, C>, opts?: O): Promise<O>")).toEqual({
      parameters: new Map([
        ["a", "A<B, C>"],
        ["opts", "O"],
      ]),
      returns: ": Promise<O>",
    })
    const items = [
      { kind: "Interface", name: "Bag" },
      { kind: "Interface", name: "Out" },
      { kind: "Function", signature: "function f(overrides: Bag): void" },
      { kind: "Function", signature: "function g(props: Out): Out" },
    ]
    expect([...getOptionsTypes(items)]).toEqual(["Bag"])
  })
})

describe("gate rule 5: https @see and resources links resolve to a generated page", () => {
  const where = { siteUrl: "https://example.dev", built: "docs" }

  it("judges nothing until the part of the site it points into is built", () => {
    expect(
      getUnresolvedSiteLinks(dir, ["https://example.dev/api/documents/GUIDE.html"], where),
    ).toEqual([])
    write("docs/index.html", "<html></html>")
    expect(
      getUnresolvedSiteLinks(dir, ["https://example.dev/api/documents/GUIDE.html"], where),
    ).toEqual([])
    expect(getUnresolvedSiteLinks(dir, ["https://example.dev/missing.html"], where)).toEqual([
      "https://example.dev/missing.html names no page the built site holds (looked for docs/missing.html). Fix the link, or build the site again.",
    ])
  })

  it("passes a link to a built page and its anchor, and fails a missing page or anchor", () => {
    write("docs/api/documents/GUIDE.html", '<h2 id="start">Start</h2>')
    expect(
      getUnresolvedSiteLinks(
        dir,
        [
          "https://example.dev/api/documents/GUIDE.html",
          "https://example.dev/api/documents/GUIDE.html#start",
          "https://elsewhere.dev/nope.html",
        ],
        where,
      ),
    ).toEqual([])
    expect(
      getUnresolvedSiteLinks(
        dir,
        [
          "https://example.dev/api/documents/GUIDE.html#gone",
          "https://example.dev/api/documents/NOPE.html",
        ],
        where,
      ),
    ).toEqual([
      'https://example.dev/api/documents/GUIDE.html#gone names a page the built site holds, but the page has no anchor "gone". Fix the anchor.',
      "https://example.dev/api/documents/NOPE.html names no page the built site holds (looked for docs/api/documents/NOPE.html). Fix the link, or build the site again.",
    ])
  })

  it("reads a site-relative resources link as a path on the site", () => {
    write("docs/index.html", "<html></html>")
    write("docs/brief.html", "<html></html>")
    expect(getUnresolvedSiteLinks(dir, ["brief.html", "./nope.html"], where)).toEqual([
      "./nope.html names no page the built site holds (looked for docs/nope.html). Fix the link, or build the site again.",
    ])
  })

  it("is part of DocComments: an https @see under the site's URL must name a built page", () => {
    write("docs/api/index.html", "<html></html>")
    write("docs/api/documents/GUIDE.html", "<html></html>")
    const see = (url: string) =>
      getFn("f", "f(): void", getComment("F.", `@see ${url}`, ...EXAMPLE))
    const pkg = { homepage: "https://example.dev" }
    expect(getGaps([see("https://example.dev/api/documents/GUIDE.html")], pkg)).toEqual([])
    expect(getGaps([see("https://example.dev/api/documents/GONE.html")], pkg)).toEqual([
      "https://example.dev/api/documents/GONE.html names no page the built site holds (looked for docs/api/documents/GONE.html). Fix the link, or build the site again.",
    ])
  })
})
