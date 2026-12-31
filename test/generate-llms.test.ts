// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { linkSections, getLlmsFile } from "../scripts/generate/llms.mjs"
import { run } from "../scripts/generate/run.mjs"

const PKG = {
  name: "@o/demo",
  description: "Does one thing well.",
  repository: { type: "git", url: "git+https://github.com/o/demo.git" },
}

const README = [
  "# @o/demo",
  "",
  "Intro text with [an inline link](docs/inline.md) that is not a list line.",
  "",
  "## Try it",
  "",
  "```sh",
  "- [not a link](inside-a-fence.md)",
  "```",
  "",
  "## Documentation",
  "",
  "- [Quick start](docs/quick-start.md): from install to a first run.",
  "- [Adopt it](./docs/adopt.md)",
  "- [Contents](#try-it): a same-page anchor.",
  "",
  "## Related",
  "",
  "* [Upstream](https://example.com/upstream): the tool it wraps.",
  "",
].join("\n")

describe("getLlmsFile", () => {
  it("writes the H1, the blockquote and one H2 section per README list of links", () => {
    expect(getLlmsFile(PKG, README)).toEqual({
      problems: [],
      text: [
        "# @o/demo",
        "",
        "> Does one thing well.",
        "",
        "## Documentation",
        "",
        "- [Quick start](https://github.com/o/demo/blob/HEAD/docs/quick-start.md): from install to a first run.",
        "- [Adopt it](https://github.com/o/demo/blob/HEAD/docs/adopt.md)",
        "",
        "## Related",
        "",
        "- [Upstream](https://example.com/upstream): the tool it wraps.",
        "",
      ].join("\n"),
    })
  })

  it("writes only the title and the summary for a package with no README", () => {
    expect(getLlmsFile(PKG, undefined).text).toBe("# @o/demo\n\n> Does one thing well.\n")
  })

  it("names each missing field and what to set", () => {
    const { problems, text } = getLlmsFile({}, "## Docs\n\n- [A](a.md)\n")
    expect(text).toBe("")
    expect(problems).toEqual([
      'llms.txt opens with the package name. Set "name" in package.json.',
      'llms.txt quotes the package description under its title. Set "description" in package.json.',
      'README.md section "Docs" links "a.md", which llms.txt must give as a full URL. Set "repository" in package.json to the GitHub repository.',
    ])
  })
})

describe("linkSections", () => {
  it("skips fenced code and sections with no list of links, and stops at a new H1", () => {
    expect(linkSections(README).map((section) => section.heading)).toEqual([
      "Documentation",
      "Related",
    ])
    expect(linkSections("## A\n\n- [x](x.md)\n\n# Next\n\n- [y](y.md)\n")).toEqual([
      { heading: "A", links: [{ name: "x", target: "x.md", notes: undefined }] },
    ])
  })
})

describe("the exact lines of llms.txt", () => {
  /** The link lines written for these README targets. */
  const getUrls = (...targets: string[]) =>
    getLlmsFile(PKG, ["## A", ...targets.map((target) => `- [x](${target})`)].join("\n"))
      .text.split("\n")
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice("- [x](".length, -1))
  const BLOB = "https://github.com/o/demo/blob/HEAD/"

  it("keeps a link that has a scheme, and reads anything else as a file of the repository", () => {
    expect(getUrls("mailto:a@b.c", "x:y", "h2:y", "WEB+a.b-c:y")).toEqual([
      "mailto:a@b.c",
      "x:y",
      "h2:y",
      "WEB+a.b-c:y",
    ])
    expect(getUrls("docs/a:b.md", "2x:y", "docs/./a.md", "./b.md", "a/b.md")).toEqual([
      `${BLOB}docs/a:b.md`,
      `${BLOB}2x:y`,
      `${BLOB}docs/./a.md`,
      `${BLOB}b.md`,
      `${BLOB}a/b.md`,
    ])
  })

  it("leaves out a section whose links are all anchors on the same page", () => {
    expect(getLlmsFile(PKG, "## A\n\n- [x](#x)\n").text).toBe(
      "# @o/demo\n\n> Does one thing well.\n",
    )
  })

  it("trims the name and the description, and puts a description of several lines on one", () => {
    const pkg = { ...PKG, name: " @o/demo ", description: "\n One\ntwo  \n  three.\n" }
    expect(getLlmsFile(pkg, undefined).text).toBe("# @o/demo\n\n> One two three.\n")
  })

  it("names what is missing when the manifest is null", () => {
    expect(getLlmsFile(null, undefined)).toEqual({
      text: "",
      problems: [
        'llms.txt opens with the package name. Set "name" in package.json.',
        'llms.txt quotes the package description under its title. Set "description" in package.json.',
      ],
    })
  })

  it("reads a link only under a second-level heading, and never inside an indented fence", () => {
    const readme = [
      "- [before](before.md)",
      "## Docs  ",
      "  ```",
      "- [fenced](fenced.md)",
      "  ```",
      "### Deeper",
      "- [kept](kept.md): why",
    ].join("\n")
    expect(linkSections(readme)).toEqual([
      { heading: "Docs", links: [{ name: "kept", target: "kept.md", notes: "why" }] },
    ])
  })
})

describe("generate and llms.txt", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-llms-"))
    writeFileSync(path.join(dir, "package.json"), JSON.stringify(PKG))
    writeFileSync(path.join(dir, "README.md"), README)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const quiet = { writeOut: () => undefined, writeError: () => undefined }

  it("does nothing when the package has no llms.txt", async () => {
    expect(await run({ argv: [], cwd: dir, io: quiet })).toBe(0)
    expect(existsSync(path.join(dir, "llms.txt"))).toBe(false)
  })

  it("--check prints each line it would change in a hand-written file, and generate rewrites it", async () => {
    writeFileSync(
      path.join(dir, "llms.txt"),
      "# @o/demo\n\n> An older summary.\n\n## Documentation\n\n- [Quick start](https://github.com/o/demo/blob/HEAD/docs/quick-start.md): from install to a first run.\n",
    )
    const errors: string[] = []
    const io = { writeOut: () => undefined, writeError: (t: string) => errors.push(t) }
    expect(await run({ argv: ["--check"], cwd: dir, io })).toBe(1)
    const text = errors.join("")
    expect(text).toContain("stale: llms.txt")
    expect(text).toContain("-> An older summary.")
    expect(text).toContain("+> Does one thing well.")
    expect(text).toContain("+- [Adopt it](https://github.com/o/demo/blob/HEAD/docs/adopt.md)")
    expect(text).not.toContain("-- [Quick start]")
    expect(await run({ argv: [], cwd: dir, io: quiet })).toBe(0)
    expect(readFileSync(path.join(dir, "llms.txt"), "utf8")).toBe(getLlmsFile(PKG, README).text)
    expect(readdirSync(dir).sort()).toEqual(["README.md", "llms.txt", "package.json"])
    expect(await run({ argv: ["--check"], cwd: dir, io: quiet })).toBe(0)
  })

  it("turns on with an empty llms.txt", async () => {
    writeFileSync(path.join(dir, "llms.txt"), "")
    expect(await run({ argv: [], cwd: dir, io: quiet })).toBe(0)
    expect(readFileSync(path.join(dir, "llms.txt"), "utf8")).toContain("> Does one thing well.\n")
  })

  it("writes nothing and says what to set when package.json lacks the description", async () => {
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p" }))
    writeFileSync(path.join(dir, "llms.txt"), "old\n")
    const errors: string[] = []
    expect(
      await run({
        argv: [],
        cwd: dir,
        io: { writeOut: () => undefined, writeError: (t: string) => errors.push(t) },
      }),
    ).toBe(1)
    expect(errors.join("")).toContain('Set "description" in package.json.')
    expect(readFileSync(path.join(dir, "llms.txt"), "utf8")).toBe("old\n")
  })
})
