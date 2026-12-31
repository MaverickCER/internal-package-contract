import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { getCitationFile } from "../scripts/generate/citation.mjs"
import { run } from "../scripts/generate/run.mjs"

const PKG = {
  name: "@o/demo",
  version: "1.2.3",
  license: "MIT",
  repository: { type: "git", url: "git+https://github.com/o/demo.git" },
  author: { name: "Org", url: "https://github.com/o" },
}

describe("getCitationFile", () => {
  it("maps name, version, repository, license and author", () => {
    expect(getCitationFile(PKG)).toEqual({
      problems: [],
      text: [
        "cff-version: 1.2.0",
        'message: "If you use this software, please cite it using the metadata from this file."',
        'title: "@o/demo"',
        'version: "1.2.3"',
        "authors:",
        '  - name: "Org"',
        '    website: "https://github.com/o"',
        'repository-code: "https://github.com/o/demo"',
        'license: "MIT"',
        "",
      ].join("\n"),
    })
  })
  it("reads a string author and a license expression, and never writes date-released", () => {
    const { text } = getCitationFile({
      ...PKG,
      author: "Ada Lovelace <ada@example.com> (https://example.com)",
      license: "MIT OR Apache-2.0",
      repository: "o/demo",
    })
    expect(text).toContain(
      '  - name: "Ada Lovelace"\n    email: "ada@example.com"\n    website: "https://example.com"',
    )
    expect(text).toContain('license:\n  - "MIT"\n  - "Apache-2.0"')
    expect(text).toContain('repository-code: "https://github.com/o/demo"')
    expect(text).not.toContain("date-released")
  })
  it("names each missing field and what to do", () => {
    const { problems } = getCitationFile({ license: "SEE LICENSE IN x" })
    expect(problems).toHaveLength(5)
    for (const problem of problems) expect(problem).toMatch(/(Add|Set) /u)
  })
})

describe("generate and CITATION.cff", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-citation-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const quiet = { writeOut: () => undefined, writeError: () => undefined }

  it("does nothing when the package has no CITATION.cff", async () => {
    writeFileSync(path.join(dir, "package.json"), JSON.stringify(PKG))
    expect(await run({ argv: [], cwd: dir, io: quiet })).toBe(0)
    expect(existsSync(path.join(dir, "CITATION.cff"))).toBe(false)
  })
  it("fails --check while the file is out of date, and generate rewrites it leaving no temp file", async () => {
    writeFileSync(path.join(dir, "package.json"), JSON.stringify(PKG))
    writeFileSync(path.join(dir, "CITATION.cff"), "cff-version: 1.2.0\n")
    const errors: string[] = []
    const io = { writeOut: () => undefined, writeError: (t: string) => errors.push(t) }
    expect(await run({ argv: ["--check"], cwd: dir, io })).toBe(1)
    expect(errors.join("")).toContain("stale: CITATION.cff")
    expect(await run({ argv: [], cwd: dir, io: quiet })).toBe(0)
    expect(readFileSync(path.join(dir, "CITATION.cff"), "utf8")).toContain('version: "1.2.3"')
    expect(readdirSync(dir).sort()).toEqual(["CITATION.cff", "package.json"])
    expect(await run({ argv: ["--check"], cwd: dir, io: quiet })).toBe(0)
  })
  it.each([
    ["missing", undefined],
    ["null", "null"],
    ["a number", "5"],
  ])("writes neither file and says so when package.json is %s", async (_, manifest) => {
    if (manifest !== undefined) writeFileSync(path.join(dir, "package.json"), manifest)
    writeFileSync(path.join(dir, "CITATION.cff"), "old\n")
    writeFileSync(path.join(dir, "llms.txt"), "old\n")
    const errors: string[] = []
    const io = { writeOut: () => undefined, writeError: (t: string) => errors.push(t) }
    expect(await run({ argv: [], cwd: dir, io })).toBe(1)
    expect(errors.join("")).toBe(
      `[generate] nothing was written:
- package.json is missing or is not a JSON object, and CITATION.cff is written from it. Make package.json a JSON object.
- package.json is missing or is not a JSON object, and llms.txt is written from it. Make package.json a JSON object.
`,
    )
    expect(readFileSync(path.join(dir, "CITATION.cff"), "utf8")).toBe("old\n")
  })
  it("writes nothing and says what to add when package.json lacks a field", async () => {
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p" }))
    writeFileSync(path.join(dir, "CITATION.cff"), "old\n")
    const errors: string[] = []
    expect(
      await run({
        argv: [],
        cwd: dir,
        io: { writeOut: () => undefined, writeError: (t: string) => errors.push(t) },
      }),
    ).toBe(1)
    expect(errors.join("")).toContain('has no "version" for CITATION.cff. Add it.')
    expect(readFileSync(path.join(dir, "CITATION.cff"), "utf8")).toBe("old\n")
  })
})
