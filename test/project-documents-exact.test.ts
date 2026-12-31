// project-documents.mjs in-process. The TypeDocConfig tests run scripts/check-typedoc-config.mjs as a child process,
// which per-test coverage cannot attribute, so each rule here is pinned by a direct call: the glob translation, the
// URL name, the Markdown scan, the link reader and the problems it reports.
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  getDocumentUrl,
  getGlobToRegExp,
  getLinksToNonDocuments,
  getMarkdownFiles,
  getMarkdownListing,
  getMatchesAny,
  getNormalizedUrlName,
  getRelativeLinks,
} from "../scripts/documentation/project-documents.mjs"
import { getEmptyHooksPath } from "./support.js"

let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "ipc-project-documents-exact-"))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const put = (rel: string, text = "# t\n") => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}

describe("getGlobToRegExp: the expression for each glob token", () => {
  it.each([
    ["**/x.md", "^(?:.*/)?x\\.md$"],
    ["**x", "^.*x$"],
    ["a*b", "^a[^/]*b$"],
    ["a?b", "^a[^/]b$"],
    ["{a,b}c,d", "^(?:a|b)c,d$"],
    ["a,b", "^a,b$"],
    ["a}b", "^a\\}b$"],
    ["a.b+c", "^a\\.b\\+c$"],
  ])("%s becomes %s", (glob, pattern) => {
    expect(getGlobToRegExp(glob).source).toBe(new RegExp(pattern, "u").source)
  })

  it("matches a whole path only", () => {
    expect(getGlobToRegExp("a.md").test("xa.md")).toBe(false)
    expect(getGlobToRegExp("a.md").test("a.mdx")).toBe(false)
  })

  it("getMatchesAny is true when one glob of several matches", () => {
    expect(getMatchesAny("/r/docs/a.md", ["/r/*.md", "/r/docs/*.md"])).toBe(true)
    expect(getMatchesAny("/r/docs/a.md", ["/r/*.md"])).toBe(false)
    expect(getMatchesAny("/r/a\u{1F600}b", ["/r/a?b"])).toBe(true)
  })
})

describe("getNormalizedUrlName and getDocumentUrl", () => {
  it("keeps code points from 160 up except surrogates, and turns the rest into _", () => {
    expect(getNormalizedUrlName("a b\u00a0\u009f")).toBe("a_b\u00a0_")
    expect(getNormalizedUrlName("\ud800x\udfff\ue000")).toBe("_x_\ue000")
  })

  it("drops every trailing slash of the site", () => {
    expect(getDocumentUrl("https://x.test//", "docs/My Guide.md")).toBe(
      "https://x.test/api/documents/My_Guide.html",
    )
  })
})

describe("getMarkdownFiles", () => {
  it("lists Markdown outside dependencies, build output and the generated API site under docs/", () => {
    for (const file of [
      "a.md",
      "a.txt",
      "api/b.md",
      "docs/c.md",
      "docs/other/d.md",
      "docs/api/e.md",
      "docs/api-report/f.md",
      "x/docs/api/g.md",
      "node_modules/h.md",
      "dist/i.md",
      ".git/j.md",
      ".stryker-tmp/k.md",
      ".stryker-tmp-shard1/l.md",
    ])
      put(file)
    const found = getMarkdownFiles(root)
      .map((file) => path.relative(root, file).split(path.sep).join("/"))
      .sort()
    expect(found).toEqual(["a.md", "api/b.md", "docs/c.md", "docs/other/d.md"])
  })

  it("lists nothing for a folder that does not exist", () => {
    expect(getMarkdownFiles(path.join(root, "missing"))).toEqual([])
  })
})

describe("getMarkdownListing", () => {
  const getNames = (files: string[]) =>
    files.map((file) => path.relative(root, file).split(path.sep).join("/")).sort()

  it("splits the Markdown on disk into what git tracks or would track, and what it ignores", () => {
    const git = (...args: string[]) =>
      execFileSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, ...args], { cwd: root })
    git("init", "-q")
    for (const file of ["a.md", "docs/new \u00e9.md", "private.md", "code.ts"]) put(file)
    put(".gitignore", "private.md\n")
    git("add", "a.md")
    const { files, ignored, fromGit } = getMarkdownListing(root)
    expect({ files: getNames(files), ignored: getNames(ignored), fromGit }).toEqual({
      files: ["a.md", "docs/new \u00e9.md"],
      ignored: ["private.md"],
      fromGit: true,
    })
  })

  it("lists every Markdown file outside a repository", () => {
    put("a.md")
    expect(getMarkdownListing(root)).toEqual({
      files: [path.join(root, "a.md")],
      ignored: [],
      fromGit: false,
    })
  })
})

describe("getRelativeLinks", () => {
  it.each([
    ["an inline link and an image", "[a](x.md) ![b](img/y.png)", ["x.md", "img/y.png"]],
    ["a title after two spaces", '[a](x.md  "the title")', ["x.md"]],
    ["a space before the closing parenthesis", "[a](x.md )", ["x.md"]],
    ["an angle-bracket target", "[a](<x.md>)", ["x.md"]],
    ["a reference definition, indented and with a long label", "  [ab]: x.md", ["x.md"]],
    ["a reference definition with no space after the colon", "[a]:x.md", ["x.md"]],
    ["a reference definition with a title after two spaces", '[a]: x.md  "t"', ["x.md"]],
    ["a reference definition with a long title", '[a]: x.md "the title"', ["x.md"]],
    ["a reference definition with a parenthesised title", "[a]: x.md (the title)", ["x.md"]],
    ["no definition in the middle of a line", "see [a]: x.md", []],
    [
      "a fragment or query cut from the target",
      "[a](x.md#part) [b](y.md?query=1)",
      ["x.md", "y.md"],
    ],
    ["a target that is only a query", "[a](?q)", []],
    [
      "schemes, absolute paths and fragments left out",
      "[a](https://x.test) [b](/abs.md) [c](#frag) [d](mailto:x@y.test)",
      [],
    ],
    ["inline code removed before links are read", "[a](b`c`d.md)", ["bd.md"]],
    ["a link inside double-backtick code left out", "``[a](x.md)``", []],
    ["a line that starts with one backtick", "`code` [a](x.md)", ["x.md"]],
    ["a line that starts with one tilde", "~ [a](x.md)", ["x.md"]],
    ["backticks in the middle of a line open no fence", "see ``` here\n[a](x.md)", ["x.md"]],
  ])("reads %s", (_name, markdown, expected) => {
    expect(getRelativeLinks(markdown)).toEqual(expected)
  })

  it("leaves out a fence, indented up to three spaces, and reads on after it closes", () => {
    expect(getRelativeLinks("  ```\n[a](in.md)\n  ```\n[b](out.md)")).toEqual(["out.md"])
    expect(getRelativeLinks("```\nplain line\n[a](in.md)\n```\n[b](out.md)")).toEqual(["out.md"])
  })

  it("closes a fence only with its own marker", () => {
    expect(getRelativeLinks("```\n~~~\n[a](in.md)\n```\n[b](out.md)")).toEqual(["out.md"])
    expect(getRelativeLinks("~~~ [a](in.md)\n~~~\n[b](out.md)")).toEqual(["out.md"])
    expect(getRelativeLinks("~~~\n```\n[a](in.md)\n~~~\n[b](out.md)")).toEqual(["out.md"])
  })
})

describe("getLinksToNonDocuments", () => {
  const getGlobs = () => [path.join(root, "*.md"), path.join(root, "docs", "*.md")]
  const getMessage = (from: string, to: string) =>
    `${from}: links to ${to}, which is not a project document, so TypeDoc copies it to media/ and the link leaves the site. Link the file by its https URL on the repository, or add it to "projectDocuments".`

  it("names each link to an existing file that is not a document, documents in path order", () => {
    put("a-b.md", "[x](src/code.ts)")
    put("a/x.md", "[x](../src/code.ts)")
    put("docs/guide.md", "[x](../src/code.ts) [y](../src/code.ts)")
    put("src/code.ts", "export {}\n")
    expect(getLinksToNonDocuments(root, [...getGlobs(), path.join(root, "a", "*.md")])).toEqual([
      getMessage("a-b.md", "src/code.ts"),
      getMessage("a/x.md", "src/code.ts"),
      getMessage("docs/guide.md", "src/code.ts"),
    ])
  })

  it("decodes a percent-encoded target, and reads a malformed one as written", () => {
    put("GUIDE.md", "[a](my%20file.txt) [b](bad%zz.txt)")
    put("my file.txt", "x")
    put("bad%zz.txt", "x")
    expect(getLinksToNonDocuments(root, getGlobs())).toEqual([
      getMessage("GUIDE.md", "my file.txt"),
      getMessage("GUIDE.md", "bad%zz.txt"),
    ])
  })

  it("reports no link to a missing file, a folder or another document", () => {
    put("GUIDE.md", "[a](missing.md) [b](sub) [c](docs/other.md)")
    put("sub/inside.txt", "x")
    put("docs/other.md")
    expect(getLinksToNonDocuments(root, getGlobs())).toEqual([])
  })
})
