import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { gzipSync } from "node:zlib"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { readTarball } from "../scripts/packed-consumer/plan.mjs"
import { MANIFEST_FIELDS, compareRelease, run } from "../scripts/verify-release/run.mjs"
import type { Sources } from "../scripts/verify-release/run.mjs"

/** A gzipped tar of `package/<name>` entries, as `npm pack` writes one. */
function getTarball(files: Record<string, string>): Buffer {
  const blocks: Buffer[] = []
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text)
    const header = Buffer.alloc(512)
    header.write(`package/${name}`, 0, "utf8")
    header.write(body.length.toString(8).padStart(11, "0"), 124, "utf8")
    header.write("0", 156, "utf8")
    blocks.push(header, body, Buffer.alloc((512 - (body.length % 512)) % 512))
  }
  blocks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(blocks))
}
const getPublished = (files: Record<string, string>) => readTarball(getTarball(files))
const tag = (files: Record<string, string>) => (file: string) =>
  file in files ? Buffer.from(files[file] ?? "") : undefined

const getManifest = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    name: "@acme/w",
    version: "1.0.0",
    exports: { ".": "./dist/index.js" },
    ...over,
  })

describe("compareRelease", () => {
  it("passes when every file is identical and build output is counted, not compared", () => {
    const files = { "package.json": getManifest(), "README.md": "hello", LICENSE: "MIT" }
    const result = compareRelease({
      published: getPublished({ ...files, "dist/index.js": "built" }),
      tagged: tag(files),
      built: ["dist/"],
    })
    expect(result).toEqual({ problems: [], compared: 3, built: 1 })
  })

  it("names a file whose bytes differ from the tag", () => {
    const result = compareRelease({
      published: getPublished({ "package.json": getManifest(), "README.md": "published" }),
      tagged: tag({ "package.json": getManifest(), "README.md": "tagged" }),
      built: ["dist/"],
    })
    expect(result.problems).toHaveLength(1)
    expect(result.problems[0]).toContain("README.md differs from the tagged file")
  })

  it("names a file the tag does not hold and that is not build output", () => {
    const result = compareRelease({
      published: getPublished({ "package.json": getManifest(), "extra.js": "x", "dist/a.js": "y" }),
      tagged: tag({ "package.json": getManifest() }),
      built: ["dist/"],
    })
    expect(result.problems).toEqual([
      "extra.js is in the tarball but not in the tagged tree, and is not under a built prefix (dist/). Pass --built <prefix> if it is build output; otherwise make the next release from the tagged commit.",
    ])
  })

  it("compares package.json on the fields a consumer gets and ignores the rest", () => {
    const same = compareRelease({
      published: getPublished({ "package.json": getManifest({ gitHead: "abc", _id: "x" }) }),
      tagged: tag({ "package.json": getManifest({ scripts: { test: "vitest" } }) }),
      built: [],
    })
    expect(same.problems).toEqual([])
    const different = compareRelease({
      published: getPublished({ "package.json": getManifest({ dependencies: { left: "1.0.0" } }) }),
      tagged: tag({ "package.json": getManifest() }),
      built: [],
    })
    expect(different.problems[0]).toContain('package.json "dependencies" differs')
    expect(MANIFEST_FIELDS).toContain("exports")
  })

  it("reports a package.json the tag lacks or that is not JSON", () => {
    expect(
      compareRelease({
        published: getPublished({ "package.json": getManifest() }),
        tagged: tag({}),
        built: [],
      }).problems,
    ).toEqual([
      "package.json is in the tarball but the tag has none. Point --tag at the commit the release was packed from, then run this again.",
    ])
    expect(
      compareRelease({
        published: getPublished({ "package.json": "{" }),
        tagged: tag({ "package.json": getManifest() }),
        built: [],
      }).problems[0],
    ).toContain("does not parse as JSON")
  })
})

describe("verify-release", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-verify-release-"))
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, "package.json"), getManifest())
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const getHarness = (sources: Sources) => {
    const out: string[] = []
    const err: string[] = []
    return {
      out,
      err,
      io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
      sources,
    }
  }
  const files = { "package.json": getManifest(), "README.md": "hello" }

  it("exits 0 and says how many files matched", () => {
    const h = getHarness({
      published: () => getPublished({ ...files, "dist/a.js": "x" }),
      tagged: () => tag(files),
    })
    expect(run({ argv: [], cwd: dir, io: h.io, sources: h.sources })).toBe(0)
    expect(h.out.join("")).toBe(
      "[verify-release] @acme/w@1.0.0 matches v1.0.0: 2 files identical; 1 built file not compared.\n",
    )
  })

  it("asks the registry for the version the tag names, and the tag for that version", () => {
    const asked: string[] = []
    const h = getHarness({
      published: (name, version) => {
        asked.push(`${name}@${version}`)
        return getPublished(files)
      },
      tagged: (wanted) => {
        asked.push(wanted)
        return tag(files)
      },
    })
    expect(
      run({ argv: ["--tag", "v2.3.4", "--built", "lib"], cwd: dir, io: h.io, sources: h.sources }),
    ).toBe(0)
    expect(asked).toEqual(["v2.3.4", "@acme/w@2.3.4"])
  })

  it("exits 1 and says what to do when the tarball differs", () => {
    const h = getHarness({
      published: () => getPublished({ ...files, "README.md": "other" }),
      tagged: () => tag(files),
    })
    expect(run({ argv: [], cwd: dir, io: h.io, sources: h.sources })).toBe(1)
    expect(h.err.join("")).toContain("@acme/w@1.0.0 does not match v1.0.0")
    expect(h.err.join("")).toContain("publish a corrected patch release and deprecate this one")
  })

  it("exits 2 when the registry has no such version, or the tag is missing", () => {
    const missing = getHarness({
      published: () => ({ error: "404 Not Found" }),
      tagged: () => tag(files),
    })
    expect(run({ argv: [], cwd: dir, io: missing.io, sources: missing.sources })).toBe(2)
    expect(missing.err.join("")).toContain("the registry did not give @acme/w@1.0.0: 404 Not Found")
    expect(missing.err.join("")).toContain("wait, and run it again")
    const noTag = getHarness({
      published: () => getPublished(files),
      tagged: () => ({ error: "the tag v1.0.0 does not exist here." }),
    })
    expect(run({ argv: [], cwd: dir, io: noTag.io, sources: noTag.sources })).toBe(2)
    expect(noTag.err.join("")).toContain("the tag v1.0.0 does not exist here.")
  })

  it("refuses an unknown argument, a flag with no value, and a folder with no package.json", () => {
    const h = getHarness({ published: () => getPublished(files), tagged: () => tag(files) })
    expect(run({ argv: ["--wat"], cwd: dir, io: h.io, sources: h.sources })).toBe(2)
    expect(run({ argv: ["--tag"], cwd: dir, io: h.io, sources: h.sources })).toBe(2)
    expect(h.err.join("")).toContain("--tag needs a value")
    rmSync(path.join(dir, "package.json"))
    expect(run({ argv: [], cwd: dir, io: h.io, sources: h.sources })).toBe(2)
  })
})
