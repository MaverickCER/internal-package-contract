import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  getExampleProblems,
  getOptionsTypes,
  getSeesRelativePath,
  getSiteOf,
  getUnresolvedSiteLinks,
  seeProblems,
  splitSignature,
} from "../scripts/documentation/gate-rules.mjs"

describe("a @see that names a repository path", () => {
  it("sets each URL aside and reads what is left", () => {
    for (const text of [
      "http://x.dev/docs/a.md",
      "https://x.dev/docs/a.md",
      "http://x.dev/wiki/(docs/a.md)",
      "https://x.dev/wiki/(docs/a.md)",
      "a word",
    ])
      expect(getSeesRelativePath(text), text).toBe(false)
    for (const text of ["https://x.dev/a.md and ./b.md", "./b.md and https://x.dev", "docs/a"])
      expect(getSeesRelativePath(text), text).toBe(true)
  })

  it("quotes the tag on one line, and finds nothing on an item without one", () => {
    expect(seeProblems({})).toEqual([])
    expect(seeProblems({ see: ["{@link A}"] })).toEqual([])
    expect(seeProblems({ see: ["{@link A}", "  the\n  page   docs/a.md\n"] })).toEqual([
      '@see "the page docs/a.md" is a repository-relative path, which npm readers cannot open; link the published page by its full https URL, or an export with {@link Name}',
    ])
  })
})

describe("the example of a constant or a class", () => {
  it("counts one with a fenced block among others without", () => {
    const missing = ["missing @example with a fenced code block"]
    for (const kind of ["Variable", "Class"]) {
      expect(getExampleProblems({ kind })).toEqual(missing)
      expect(getExampleProblems({ kind, examples: [{}] })).toEqual(missing)
      expect(getExampleProblems({ kind, examples: [{}, { language: "ts" }] })).toEqual([])
    }
    expect(getExampleProblems({ kind: "Function" })).toEqual([])
  })
})

describe("splitSignature", () => {
  const split = (signature: string) => {
    const { parameters, returns } = splitSignature(signature)
    return { parameters: [...parameters], returns }
  }

  it("reads each parameter's name and type, and what comes after the list", () => {
    expect(split("function f(a: A, bee?: B<C, D>, ...rest: E[]): F")).toEqual({
      parameters: [
        ["a", "A"],
        ["bee", "B<C, D>"],
        ["rest", "E[]"],
      ],
      returns: ": F",
    })
    expect(split("(a: A): (b: B) => C")).toEqual({
      parameters: [["a", "A"]],
      returns: ": (b: B) => C",
    })
  })

  it("does not take an arrow for the end of a type", () => {
    expect(split("function f(a: (x: X, y: Y) => Z, b: { c: C; d: [D, D] }): E")).toEqual({
      parameters: [
        ["a", "(x: X, y: Y) => Z"],
        ["b", "{ c: C; d: [D, D] }"],
      ],
      returns: ": E",
    })
  })

  it("names no parameter that has no name", () => {
    expect(split("function f({ a: b }: A, c: C): D")).toEqual({
      parameters: [["c", "C"]],
      returns: ": D",
    })
  })

  it("finds no parameters in an empty list or without one", () => {
    expect(split("function f(): A")).toEqual({ parameters: [], returns: ": A" })
    expect(split("const a: A")).toEqual({ parameters: [], returns: "" })
  })
})

describe("getOptionsTypes", () => {
  const getTypes = (...items: Record<string, unknown>[]) => [...getOptionsTypes(items)]
  const makeInterface = (name: string) => ({ kind: "Interface", name })
  const makeFunction = (signature: string) => ({ kind: "Function", name: "f", signature })

  it("takes an interface by its suffix, and nothing else of that name", () => {
    expect(
      getTypes(makeInterface("BoxOptions"), makeInterface("Box"), {
        kind: "Class",
        name: "OtherOptions",
      }),
    ).toEqual(["BoxOptions"])
  })

  it("takes the interface a function's option bag is typed as", () => {
    const BOX = makeInterface("Box")
    expect(getTypes(BOX, makeFunction("function f(options: [Box]): void"))).toEqual([])
    expect(getTypes(BOX, makeFunction("function f(a: A, options?: Box): void"))).toEqual(["Box"])
    expect(getTypes(BOX, makeFunction("function f(options: Box<A> | undefined): void"))).toEqual([
      "Box",
    ])
    expect(
      getTypes(makeInterface("$Box_1"), makeFunction("function f(options: $Box_1): A")),
    ).toEqual(["$Box_1"])
    for (const signature of [
      "function f(box: Box): void",
      "function f(options: Boxes): void",
      "function f(options: { a: Box }): void",
      "function f(options: (box: Box) => void): void",
    ])
      expect(getTypes(BOX, makeFunction(signature)), signature).toEqual([])
    expect(
      getTypes(BOX, { kind: "Variable", name: "f", signature: "const f: (options: Box) => void" }),
    ).toEqual([])
  })

  it("leaves out a type a function returns, by its whole name", () => {
    for (const [name, returns, found] of [
      ["Box", "Promise<Box>", false],
      ["Box", "Boxes", true],
      ["Box", "MyBox", true],
      ["Box$", "Box$", false],
      ["Box$", "Box", true],
    ] as const)
      expect(
        getTypes(
          makeInterface(name),
          makeFunction(`function f(options: ${name}): void`),
          makeFunction(`function g(): ${returns}`),
        ),
        `${name} ${returns}`,
      ).toEqual(found ? [name] : [])
  })
})

describe("the site", () => {
  let root = ""
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "ipc-gate-rules-"))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))
  const put = (file: string, text = "") => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
  }
  const list = (...links: string[]) =>
    getUnresolvedSiteLinks(root, links, { siteUrl: "https://x.dev/ipc//", built: "docs" })
  const describeMissing = (link: string, file: string) =>
    `${link} names no page the built site holds (looked for ${file}). Fix the link, or build the site again.`
  const describeAnchor = (link: string, anchor: string) =>
    `${link} names a page the built site holds, but the page has no anchor "${anchor}". Fix the anchor.`

  it("judges a link only once the part of the site it points into is built", () => {
    put("docs/other.html")
    const links = ["https://x.dev/ipc/gone", "https://x.dev/ipc/api", "https://x.dev/ipc/api/gone"]
    expect(list(...links)).toEqual([])
    put("docs/api/a.html")
    expect(list(...links)).toEqual([
      describeMissing("https://x.dev/ipc/api", "docs/api"),
      describeMissing("https://x.dev/ipc/api/gone", "docs/api/gone"),
    ])
    put("docs/index.html")
    put("docs/api/index.html")
    expect(list(...links)).toEqual([
      describeMissing("https://x.dev/ipc/gone", "docs/gone"),
      describeMissing("https://x.dev/ipc/api/gone", "docs/api/gone"),
    ])
  })

  it("resolves a link in each form it may be written, once", () => {
    put("docs/index.html")
    put("docs/a/b c.html")
    put("docs/d/index.html")
    expect(
      list(
        "https://x.dev/ipc/",
        "https://x.dev/ipc//a/b%20c.html",
        "https://x.dev/ipc/a/b%20c.html?x=1&y=2",
        "https://x.dev/ipc/d",
        "a/b c.html",
        "./a/b c.html",
        "/a/b c.html",
        "../../a/b c.html",
        "d/",
      ),
    ).toEqual([])
    expect(list("gone", "gone", "d/gone?to=https://y.dev", "d/a:b")).toEqual([
      describeMissing("gone", "docs/gone"),
      describeMissing("d/gone?to=https://y.dev", "docs/d/gone"),
      describeMissing("d/a:b", "docs/d/a:b"),
    ])
  })

  it("leaves a link that points elsewhere", () => {
    put("docs/index.html")
    expect(
      list(
        "https://x.dev",
        "https://x.dev/ipc",
        "https://x.dev/ipc-2/gone",
        "https://y.dev/gone",
        "http://x.dev/ipc/gone",
        "mailto:a@x.dev",
        "x-a.b+1:gone",
        "z:gone",
        "//x.dev/gone",
      ),
    ).toEqual([])
  })

  it("looks for the anchor a link names, on a page only", () => {
    put("docs/index.html", `<a id="one">\n<a name='tw"o'><p id="a.c"><b data-grid="grid"><i id="">`)
    put("docs/data.json", "{}")
    expect(list("#one", '#tw"o', "#a.c", "#", "index.html#one", "data.json#none")).toEqual([])
    put("docs/plain.html", "<p>")
    expect(list("plain.html#", "plain.html")).toEqual([])
    expect(list("#on", "#tw", "#abc", "?q#none")).toEqual([
      describeAnchor("#on", "on"),
      describeAnchor("#tw", "tw"),
      describeAnchor("#abc", "abc"),
      describeAnchor("?q#none", "none"),
    ])
  })

  it("reads the site's address and its resources from docs/site.json, else the homepage", () => {
    const pkg = { homepage: "https://home.dev" }
    expect(getSiteOf(root, pkg)).toEqual({ siteUrl: "https://home.dev", resources: [] })
    expect(getSiteOf(root, {})).toBeUndefined()
    for (const homepage of ["http://home.dev", "see https://home.dev", ["https://home.dev"], 1])
      expect(getSiteOf(root, { homepage })).toBeUndefined()
    put("docs/site.json", "{}")
    expect(getSiteOf(root, pkg)).toEqual({ siteUrl: "https://home.dev", resources: [] })
    put(
      "docs/site.json",
      JSON.stringify({
        siteUrl: "https://site.dev",
        resources: { items: [{ url: "a" }, {}, null, { url: 1 }, { url: "https://b.dev" }] },
      }),
    )
    expect(getSiteOf(root, pkg)).toEqual({
      siteUrl: "https://site.dev",
      resources: ["a", "https://b.dev"],
    })
    put(
      "docs/site.json",
      JSON.stringify({ siteUrl: "https://site.dev", resources: { items: "a" } }),
    )
    expect(getSiteOf(root, pkg)).toEqual({ siteUrl: "https://site.dev", resources: [] })
  })
})
