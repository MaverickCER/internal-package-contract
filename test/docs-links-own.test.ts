// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// DocsLinks checks a link to the package's own repository or Pages site against the local tree instead of requesting
// it: a private repository, or a first release whose default branch does not hold the files yet, answers no one, and
// a request passes a link to a file renamed since. An own-repository link the tree cannot answer (releases, a badge,
// the repository root) is still requested; when it does not answer, the result is "not verified", code
// `own-repository`, a fail only in a release run.
import { execFileSync, spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  getGithubRepository,
  getIsAnsweredByTree,
  getIsOwnUrl,
  ownLinkResults,
  ownSite,
  ownTarget,
  ownTargetProblem,
  getTrackedFiles,
} from "../scripts/docs-links-own.mjs"
import { getEmptyHooksPath } from "./support.js"

const RUNNER = path.resolve(import.meta.dirname, "..", "scripts", "check-docs-links.mjs")
const OWN = { owner: "Acme", repo: "widget", pages: ["https://acme.github.io/widget"] }
let root: string

/** git with no GIT_DIR a hook may have set, so it reads the fixture and nothing else. */
function getGit(cwd: string, ...args: string[]): void {
  const env = { ...process.env }
  delete env["GIT_DIR"]
  delete env["GIT_INDEX_FILE"]
  delete env["GIT_WORK_TREE"]
  execFileSync("git", args, { cwd, env, stdio: "ignore" })
}

/** A repository with a README, docs/guide.md (3 lines), a built page and an untracked file. */
function writeRepo(readme: string): string {
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ name: "widget", repository: "github:Acme/widget" }),
  )
  writeFileSync(path.join(root, "README.md"), readme)
  mkdirSync(path.join(root, "docs", "api"), { recursive: true })
  writeFileSync(path.join(root, "docs", "guide.md"), "one\ntwo\nthree")
  writeFileSync(path.join(root, "docs", "api", "index.html"), "<!doctype html><title>api</title>")
  getGit(root, "-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q")
  getGit(root, "add", "README.md", "package.json", "docs/guide.md")
  writeFileSync(path.join(root, "draft.md"), "not tracked")
  return root
}

beforeEach(() => {
  root = mkdtempSync(path.join(realpathSync(tmpdir()), "ipc-docs-own-"))
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

describe("the package's own repository and site", () => {
  it("reads the owner and name from every form package.json repository takes", () => {
    for (const form of [
      "Acme/widget",
      "github:Acme/widget",
      "https://github.com/Acme/widget",
      "git+https://github.com/Acme/widget.git",
      { type: "git", url: "git+ssh://git@github.com/Acme/widget.git" },
    ]) {
      expect(getGithubRepository(form), JSON.stringify(form)).toEqual({
        owner: "Acme",
        repo: "widget",
      })
    }
    expect(getGithubRepository("http://github.com/Acme/widget")).toEqual({
      owner: "Acme",
      repo: "widget",
    })
    for (const none of ["gitlab:Acme/widget", "see https://github.com/Acme/widget", null, {}, 7])
      expect(getGithubRepository(none), JSON.stringify(none)).toBeUndefined()
    expect(getGithubRepository(undefined)).toBeUndefined()
  })

  it("knows the Pages site from the repository, and from a github.io homepage", () => {
    expect(ownSite({ repository: "Acme/widget", homepage: "https://docs.acme.example/" })).toEqual(
      OWN,
    )
    expect(
      ownSite({ repository: "Acme/widget", homepage: "https://acme.github.io/widget-docs/" })
        ?.pages,
    ).toEqual(["https://acme.github.io/widget", "https://acme.github.io/widget-docs"])
    const getPages = (homepage: unknown) => ownSite({ repository: "Acme/widget", homepage })?.pages
    expect(getPages("https://acme.github.io/docs//")).toEqual([
      "https://acme.github.io/widget",
      "https://acme.github.io/docs",
    ])
    expect(getPages("http://acme.github.io/docs")).toEqual(["https://acme.github.io/widget"])
    expect(getPages(undefined)).toEqual(["https://acme.github.io/widget"])
    expect(ownSite({ name: "widget" })).toBeUndefined()
  })

  it("maps blob, tree, raw and Pages links to the tree, and nothing else", () => {
    expect(ownTarget("https://github.com/acme/widget/blob/main/docs/guide.md#L2", OWN)).toEqual({
      kind: "blob",
      path: "docs/guide.md",
      fragment: "L2",
    })
    expect(ownTarget("https://github.com/Acme/widget/tree/v1.0.0/docs", OWN)).toEqual({
      kind: "tree",
      path: "docs",
      fragment: "",
    })
    expect(
      ownTarget("https://raw.githubusercontent.com/Acme/widget/main/README.md", OWN)?.kind,
    ).toBe("raw")
    expect(
      ownTarget("https://raw.githubusercontent.com/Acme/widget/main/docs/guide.md", OWN)?.path,
    ).toBe("docs/guide.md")
    expect(ownTarget("https://github.com/Acme/widget/tree/main", OWN)).toEqual({
      kind: "tree",
      path: "",
      fragment: "",
    })
    for (const page of ["https://acme.github.io/widget", "https://acme.github.io/widget/"])
      expect(ownTarget(page, OWN)?.path, page).toBe("index.html")
    expect(ownTarget("https://acme.github.io/widget/api/x.html", OWN)?.path).toBe("api/x.html")
    for (const foreign of [
      "http://github.com/Acme/widget/blob/main/README.md",
      "https://github.com/Acme",
      "https://github.com/Acme/other/blob/main/README.md",
      "https://example.com/Acme/widget/blob/main/README.md",
      "https://github.com/Acme/widget/blob",
      "https://github.com/Acme/widget/releases/tag/v1.0.0",
      "https://raw.githubusercontent.com/Acme/widget/main",
      "https://raw.githubusercontent.com/Other/widget/main/README.md",
      "https://acme.github.io/widgets/",
    ])
      expect(ownTarget(foreign, OWN), foreign).toBeUndefined()
    expect(ownTarget("https://acme.github.io/widget/api/", OWN)).toEqual({
      kind: "pages",
      path: "api/index.html",
      fragment: "",
    })
    expect(ownTarget("https://github.com/Other/widget/blob/main/README.md", OWN)).toBeUndefined()
    expect(ownTarget("https://github.com/Acme/widget/releases", OWN)).toBeUndefined()
  })

  it("counts releases, badges and the repository root as its own, though the tree cannot answer them", () => {
    for (const href of [
      "https://github.com/Acme/widget/releases",
      "https://github.com/acme/widget/actions/workflows/contract.yml/badge.svg",
      "https://github.com/Acme/widget",
      "https://github.com/Acme/widget.git",
      "https://raw.githubusercontent.com/Acme/widget",
      "https://acme.github.io/widget/",
    ]) {
      expect(getIsOwnUrl(href, OWN), href).toBe(true)
    }
    for (const other of ["Acme/widgets", "Other/widget", "Acme", "Acme/wid.gitget"])
      expect(getIsOwnUrl(`https://github.com/${other}`, OWN), other).toBe(false)
    expect(getIsOwnUrl("https://example.com/Acme/widget", OWN)).toBe(false)
    expect(getIsOwnUrl("not a url", OWN)).toBe(false)
  })
})

describe("a link checked against the local tree", () => {
  const getProblem = (href: string) => {
    const target = ownTarget(href, OWN)
    if (target === undefined) throw new Error(`not mapped: ${href}`)
    return ownTargetProblem(target, { root, tracked: getTrackedFiles(root) ?? new Set() })
  }

  it("holds for a blob link to a tracked file, and fails for a missing, untracked or wrongly cased one", () => {
    writeRepo("# widget")
    expect(getProblem("https://github.com/Acme/widget/blob/main/docs/guide.md")).toBeUndefined()
    expect(getProblem("https://github.com/Acme/widget/blob/main/docs/gone.md")).toBe(
      "docs/gone.md is not a file git tracks (letter case counts). Point the link at a file in the repository, or commit the file.",
    )
    expect(getProblem("https://github.com/Acme/widget/blob/main/draft.md")).toContain(
      "draft.md is not a file git tracks",
    )
    expect(getProblem("https://github.com/Acme/widget/blob/main/docs/Guide.md")).toContain(
      "docs/Guide.md is not",
    )
  })

  it("fails a tree link that names a file, not a folder", () => {
    writeRepo("# widget")
    expect(getProblem("https://github.com/Acme/widget/tree/main/docs")).toBeUndefined()
    expect(getProblem("https://github.com/Acme/widget/tree/main/README.md")).toBe(
      "README.md is not a folder git tracks. Point the link at a folder in the repository, or commit the folder.",
    )
  })

  it("holds for the repository root and for a folder written with slashes after it", () => {
    writeRepo("# widget")
    mkdirSync(path.join(root, "docs", "deep"))
    writeFileSync(path.join(root, "docs", "deep", "a.md"), "a")
    getGit(root, "add", "docs/deep/a.md")
    for (const folder of ["", "/docs/deep/", "/docs/deep//"])
      expect(
        getProblem(`https://github.com/Acme/widget/tree/main${folder}`),
        folder,
      ).toBeUndefined()
    expect(getProblem("https://github.com/Acme/widget/tree/main/doc")).toContain(
      "doc is not a folder",
    )
  })

  it("reads only a whole #L<n> or #L<n>-L<m> as lines, with numbers of any length", () => {
    writeRepo("# widget")
    const getAt = (fragment: string) =>
      getProblem(`https://github.com/Acme/widget/blob/main/docs/guide.md#${fragment}`)
    for (const lines of ["L9", "L10", "L1-L10"])
      expect(getAt(lines), lines).toContain(`#${lines} points past its end`)
    for (const other of ["xL9", "L9x", "L9-L8x", "L3"]) expect(getAt(other), other).toBeUndefined()
  })

  it("fails a #L anchor past the file's last line", () => {
    writeRepo("# widget")
    expect(
      getProblem("https://github.com/Acme/widget/blob/main/docs/guide.md#L1-L3"),
    ).toBeUndefined()
    expect(getProblem("https://github.com/Acme/widget/blob/main/docs/guide.md#L2-L4")).toBe(
      "docs/guide.md has 3 line(s), so #L2-L4 points past its end. Point the anchor at a line the file has.",
    )
  })

  it("holds for a Pages link to a built page, and fails for one the site does not have", () => {
    writeRepo("# widget")
    expect(getProblem("https://acme.github.io/widget/api/")).toBeUndefined()
    expect(getProblem("https://acme.github.io/widget/guide.html")).toBe(
      "docs/guide.html is not in the built site. Build the docs, or point the link at a page the site has.",
    )
  })

  it("leaves a Pages link to a file git ignores and the site lacks to a request: CI writes it after the check", () => {
    writeRepo("# widget")
    writeFileSync(path.join(root, ".gitignore"), "/docs/coverage.json\n")
    const tree = { root, own: OWN }
    expect(getIsAnsweredByTree("https://acme.github.io/widget/coverage.json", tree)).toBe(false)
    expect(getIsAnsweredByTree("https://acme.github.io/widget/guide.html", tree)).toBe(true)
    expect(getIsAnsweredByTree("https://acme.github.io/widget/api/", tree)).toBe(true)
    writeFileSync(path.join(root, "docs", "coverage.json"), "{}")
    expect(getIsAnsweredByTree("https://acme.github.io/widget/coverage.json", tree)).toBe(true)
    expect(getIsAnsweredByTree("https://github.com/Acme/widget/blob/main/README.md", tree)).toBe(
      true,
    )
    expect(getIsAnsweredByTree("https://github.com/Acme/widget/releases", tree)).toBe(false)
    expect(getIsAnsweredByTree("https://example.com/", tree)).toBe(false)
    // Only a Pages link names a file under docs/: this one names coverage.json at the root.
    rmSync(path.join(root, "docs", "coverage.json"))
    expect(
      getIsAnsweredByTree("https://github.com/Acme/widget/blob/main/coverage.json", tree),
    ).toBe(true)
  })

  it("reads no tracked files outside a git repository, so the links are requested instead", () => {
    expect(getTrackedFiles(root)).toBeUndefined()
  })

  it("reads every tracked file, however long the list", () => {
    writeRepo("# widget")
    const names = Array.from({ length: 9 }, (_, i) => `${"long-name-".repeat(8)}${String(i)}.md`)
    for (const name of names) writeFileSync(path.join(root, name), "x")
    getGit(root, "add", ...names)
    expect(getTrackedFiles(root)).toEqual(
      new Set(["README.md", "package.json", "docs/guide.md", ...names]),
    )
  })

  it("leaves out a link that is not to the package's own files", () => {
    expect(
      ownLinkResults(["https://example.com/"], { root, tracked: new Set(), own: OWN }),
    ).toEqual([])
  })

  it("gives each link the shape linkinator reports, marked as answered locally", () => {
    writeRepo("# widget")
    const tracked = getTrackedFiles(root) ?? new Set<string>()
    expect(
      ownLinkResults(
        [
          "https://github.com/Acme/widget/blob/main/README.md",
          "https://github.com/Acme/widget/blob/main/gone.md",
        ],
        { root, tracked, own: OWN },
      ),
    ).toEqual([
      {
        url: "https://github.com/Acme/widget/blob/main/README.md",
        state: "OK",
        status: 200,
        local: true,
      },
      {
        url: "https://github.com/Acme/widget/blob/main/gone.md",
        state: "BROKEN",
        status: 404,
        local: true,
        reason:
          "gone.md is not a file git tracks (letter case counts). Point the link at a file in the repository, or commit the file.",
      },
    ])
  })
})

describe("the DocsLinks scan script", () => {
  it("answers own blob and tree links from git, requesting none of them", () => {
    writeRepo(
      [
        "# widget",
        "[guide](https://github.com/Acme/widget/blob/main/docs/guide.md)",
        "[gone](https://github.com/Acme/widget/blob/main/docs/gone.md)",
        "[readme as folder](https://github.com/Acme/widget/tree/main/README.md)",
      ].join("\n\n"),
    )
    const env = { ...process.env }
    delete env["GIT_DIR"]
    delete env["GIT_INDEX_FILE"]
    delete env["GIT_WORK_TREE"]
    const run = spawnSync(process.execPath, [RUNNER], { cwd: root, env, encoding: "utf8" })
    expect(run.status, run.stderr).toBe(0)
    const envelope = JSON.parse(run.stdout) as {
      ok: boolean
      value: { links: { url: string; state: string; local?: boolean }[] }
    }
    const answered = envelope.value.links.filter((link) => link.local === true)
    expect(answered.map(({ url, state }) => [url, state])).toEqual([
      ["https://github.com/Acme/widget/blob/main/docs/gone.md", "BROKEN"],
      ["https://github.com/Acme/widget/blob/main/docs/guide.md", "OK"],
      ["https://github.com/Acme/widget/tree/main/README.md", "BROKEN"],
    ])
    expect(
      envelope.value.links.filter((link) => link.url.startsWith("https://") && link.local !== true),
    ).toEqual([])
  })
})
