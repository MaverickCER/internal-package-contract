import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  PROJECT_DOCUMENT_GLOBS,
  getDocumentName,
  getDocumentUrl,
  getGlobToRegExp,
  getLinksToNonDocuments,
  getMarkdownFiles,
  getMatchesAny,
  getNormalizedUrlName,
  getRelativeLinks,
} from "../scripts/documentation/project-documents.mjs"
import { getEmptyHooksPath } from "./support.js"

const REPO_ROOT = path.resolve(import.meta.dirname, "..")
const SCRIPT = path.join(REPO_ROOT, "scripts", "check-typedoc-config.mjs")
const BUNDLED = "@maverickcer/internal-package-contract/config/typedoc"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-project-documents-"))
  mkdirSync(path.join(dir, "node_modules", "@maverickcer"), { recursive: true })
  symlinkSync(
    REPO_ROOT,
    path.join(dir, "node_modules", "@maverickcer", "internal-package-contract"),
    "dir",
  )
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p", version: "0.1.0" }))
  // A package is a git repository: the check lists its Markdown through git, as a package's own run does.
  spawnSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q"], { cwd: dir })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (rel: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
const run = () => {
  const out = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8" })
  expect(out.status, out.stderr).toBe(0)
  return JSON.parse(out.stdout) as { state: string; problems?: string[] }
}
const getConfig = (extra: Record<string, unknown> = {}) =>
  write(
    "typedoc.json",
    JSON.stringify({ extends: [BUNDLED], entryPoints: ["src/index.ts"], ...extra }),
  )

describe("getGlobToRegExp and getMatchesAny", () => {
  it("reads braces, stars and question marks as TypeDoc's globs do", () => {
    const glob = "/p/docs/{*,migrations/*}.md"
    expect(getMatchesAny("/p/docs/a.md", [glob])).toBe(true)
    expect(getMatchesAny("/p/docs/migrations/a.md", [glob])).toBe(true)
    expect(getMatchesAny("/p/docs/other/a.md", [glob])).toBe(false)
    expect(getMatchesAny("/p/docs/a.txt", [glob])).toBe(false)
    expect(getGlobToRegExp("/p/**/x.md").test("/p/a/b/x.md")).toBe(true)
    expect(getGlobToRegExp("/p/**/x.md").test("/p/x.md")).toBe(true)
    expect(getGlobToRegExp("/p/?.md").test("/p/ab.md")).toBe(false)
    expect(getGlobToRegExp("/p/a.b").test("/p/aXb")).toBe(false)
  })
})

describe("the publish URL pattern", () => {
  it("is <site>/api/documents/<file name without extension>.html, the name made URL safe", () => {
    expect(getDocumentName("docs/migrations/0.2-to-0.3.md")).toBe("0.2-to-0.3")
    expect(getDocumentUrl("https://example.dev/", "GUIDE.md")).toBe(
      "https://example.dev/api/documents/GUIDE.html",
    )
    expect(getDocumentUrl("https://example.dev", "docs/two words.md")).toBe(
      "https://example.dev/api/documents/two_words.html",
    )
    expect(getNormalizedUrlName("a b/c")).toBe("a_b_c")
    expect(getNormalizedUrlName("ü(1)+,-._")).toBe("ü(1)+,-._")
  })
})

describe("getRelativeLinks", () => {
  it("lists relative targets outside code, without fragments, schemes or absolute paths", () => {
    const text = [
      '[a](./x.md#h) [b](https://x.dev/y) ![i](img.png "t") `[c](no.md)` [m](mailto:a@b.c) [r](/root.md) [h](#top)',
      "[d]: ../y.md",
      "```",
      "[e](fenced.md)",
      "```",
    ].join("\n")
    expect(getRelativeLinks(text)).toEqual(["./x.md", "img.png", "../y.md"])
  })
})

describe("TypeDocConfig: projectDocuments coverage", () => {
  it("passes the bundled globs when each guide is covered", () => {
    getConfig({ projectDocuments: [...PROJECT_DOCUMENT_GLOBS] })
    for (const file of [
      "GUIDE.md",
      "SECURITY.md",
      "PRIVACY.md",
      "docs/a.md",
      "docs/migrations/b.md",
    ])
      write(file, "# t\n")
    expect(run().state).toBe("current")
  })

  it.each([
    ["GUIDE.md", "{GUIDE,SECURITY,PRIVACY}.md"],
    ["SECURITY.md", "{GUIDE,SECURITY,PRIVACY}.md"],
    ["PRIVACY.md", "{GUIDE,SECURITY,PRIVACY}.md"],
    ["docs/guide.md", "docs/{*,migrations/*}.md"],
    ["docs/migrations/0.2.md", "docs/{*,migrations/*}.md"],
  ])(
    "fails %s when no projectDocuments glob covers it, naming the file and the glob to add",
    (file, glob) => {
      getConfig()
      write(file, "# t\n")
      expect(run()).toEqual({
        ok: true,
        state: "problem",
        problems: [
          `typedoc.json: no "projectDocuments" glob covers ${file}, so the API site leaves it out. Add "${glob}" to "projectDocuments" in typedoc.json.`,
        ],
      })
    },
  )

  it("fails a guide that a list of the package's own leaves out, and passes once the glob is added", () => {
    getConfig({ projectDocuments: ["docs/*.md"] })
    write("GUIDE.md", "# t\n")
    expect(run().problems).toHaveLength(1)
    getConfig({ projectDocuments: ["docs/*.md", "GUIDE.md"] })
    expect(run().state).toBe("current")
  })

  it("resolves each glob against the folder of the file that declares it", () => {
    write(
      ".config/typedoc.json",
      JSON.stringify({ extends: [BUNDLED], projectDocuments: ["../GUIDE.md"] }),
    )
    write("GUIDE.md", "# t\n")
    expect(run().state).toBe("current")
    write(
      ".config/typedoc.json",
      JSON.stringify({ extends: [BUNDLED], projectDocuments: ["GUIDE.md"] }),
    )
    expect(run().state).toBe("problem")
  })

  it("does not ask for a guide the package does not have, nor read the generated site", () => {
    getConfig()
    write("docs/api/index.md", "# generated\n")
    write("docs/api-report/index.md", "# generated\n")
    write("README.md", "# readme\n")
    expect(run().state).toBe("current")
  })
})

describe("TypeDocConfig: links from a project document to a file that is not one", () => {
  it("fails a relative link to a repository file, naming both files and what to do", () => {
    getConfig({ projectDocuments: [...PROJECT_DOCUMENT_GLOBS] })
    write("GUIDE.md", "See [the spec](specs/design.md) and [the guide](docs/other.md).\n")
    write("specs/design.md", "# spec\n")
    write("docs/other.md", "# other\n")
    expect(run()).toEqual({
      ok: true,
      state: "problem",
      problems: [
        'GUIDE.md: links to specs/design.md, which is not a project document, so TypeDoc copies it to media/ and the link leaves the site. Link the file by its https URL on the repository, or add it to "projectDocuments".',
      ],
    })
  })

  it("passes links to other project documents, to missing files, to fragments and to https URLs", () => {
    getConfig({ projectDocuments: [...PROJECT_DOCUMENT_GLOBS] })
    write(
      "GUIDE.md",
      "[a](docs/other.md#x) [b](missing.md) [c](#here) [d](https://example.dev/specs/design.md) `[e](specs/design.md)`\n",
    )
    write("docs/other.md", "# other\n")
    write("specs/design.md", "# spec\n")
    expect(run().state).toBe("current")
  })

  it("reads links through getLinksToNonDocuments for a file outside the root's own folders", () => {
    write("docs/a.md", "[up](../README.md)\n")
    write("README.md", "# r\n")
    expect(getLinksToNonDocuments(dir, [path.join(dir, "docs/*.md")])).toEqual([
      'docs/a.md: links to README.md, which is not a project document, so TypeDoc copies it to media/ and the link leaves the site. Link the file by its https URL on the repository, or add it to "projectDocuments".',
    ])
    expect(
      getMarkdownFiles(dir)
        .map((file) => path.relative(dir, file).split(path.sep).join("/"))
        .sort(),
    ).toEqual(["README.md", "docs/a.md"])
  })
})

describe("TypeDocConfig: files git ignores and local files", () => {
  const getIgnoredMessage = (file: string) =>
    `typedoc.json: the "projectDocuments" glob "docs/{*,migrations/*}.md" covers ${file}, which git ignores, so TypeDoc publishes it whenever it is on disk and the API site depends on the order commands ran. Move it out of the folder the glob covers, or list the files to publish in place of the glob.`
  const getLocalMessage = (file: string) =>
    `typedoc.json: the "projectDocuments" glob "docs/{*,migrations/*}.md" covers ${file}, a local TODO or BACKLOG file that is never published, so TypeDoc would publish it. Move it out of the folder the glob covers, or list the files to publish in place of the glob.`

  it("asks no glob for a file git ignores or a local TODO or BACKLOG file, and still for a guide git lists", () => {
    getConfig()
    write(".gitignore", "docs/x.md\n")
    write("docs/x.md", "# generated\n")
    write("docs/TODO.md", "# mine\n")
    write("docs/migrations/BACKLOG.md", "# mine\n")
    write("docs/y.md", "# guide\n")
    expect(run().problems).toEqual([
      'typedoc.json: no "projectDocuments" glob covers docs/y.md, so the API site leaves it out. Add "docs/{*,migrations/*}.md" to "projectDocuments" in typedoc.json.',
    ])
  })

  it("fails a file git ignores that a glob covers, naming the file, the glob and the fix", () => {
    getConfig({ projectDocuments: [...PROJECT_DOCUMENT_GLOBS] })
    write(".gitignore", "docs/x.md\n")
    write("docs/x.md", "# generated\n")
    expect(run().problems).toEqual([getIgnoredMessage("docs/x.md")])
  })

  it("fails a local TODO or BACKLOG file that a glob covers", () => {
    getConfig({ projectDocuments: [...PROJECT_DOCUMENT_GLOBS] })
    write("docs/TODO.md", "# mine\n")
    write("docs/migrations/BACKLOG.md", "# mine\n")
    expect(run().problems).toEqual([
      getLocalMessage("docs/TODO.md"),
      getLocalMessage("docs/migrations/BACKLOG.md"),
    ])
  })

  it("passes once the glob names the files to publish, or the file moves out of its folder", () => {
    write(".gitignore", "docs/x.md\nreports/\n")
    write("docs/x.md", "# generated\n")
    write("docs/guide.md", "# guide\n")
    getConfig({ projectDocuments: ["{GUIDE,SECURITY,PRIVACY}.md", "docs/guide.md"] })
    expect(run().state).toBe("current")
    rmSync(path.join(dir, "docs", "x.md"))
    write("reports/x.md", "# generated\n")
    getConfig({ projectDocuments: [...PROJECT_DOCUMENT_GLOBS] })
    expect(run().state).toBe("current")
  })

  it("outside a git repository reads every Markdown file on disk, and says so", () => {
    rmSync(path.join(dir, ".git"), { recursive: true, force: true })
    getConfig()
    write("docs/y.md", "# guide\n")
    expect(run().problems).toEqual([
      'typedoc.json: no "projectDocuments" glob covers docs/y.md, so the API site leaves it out. Add "docs/{*,migrations/*}.md" to "projectDocuments" in typedoc.json. This folder is not a git repository, so every Markdown file on disk was read, ignored ones too.',
    ])
  })
})

describe("the template's .gitignore and its projectDocuments globs", () => {
  it("ignores no path a glob covers, nor any Markdown file this package's generators write under docs/", () => {
    write(".gitignore", readFileSync(path.join(REPO_ROOT, "template", "gitignore"), "utf8"))
    const samples = [
      "GUIDE.md",
      "SECURITY.md",
      "PRIVACY.md",
      "docs/guide.md",
      "docs/migrations/0.1-to-0.2.md",
      "docs/ENVIRONMENT.md",
      "docs/checks.md",
    ]
    const ignored = samples.filter(
      (file) =>
        spawnSync("git", ["check-ignore", "-q", "--no-index", file], { cwd: dir }).status === 0,
    )
    expect(ignored).toEqual([])
  })
})

describe("the template", () => {
  it("lists the project document globs in the typedoc.json it scaffolds", () => {
    const template = JSON.parse(
      readFileSync(path.join(REPO_ROOT, "template", "package", "typedoc.json"), "utf8"),
    ) as { projectDocuments: string[] }
    expect(template.projectDocuments).toEqual([...PROJECT_DOCUMENT_GLOBS])
  })
})
