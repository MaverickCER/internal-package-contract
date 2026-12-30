import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createGeneratedRegionsCheck } from "../checks/generated-regions.js"
import { DOCUMENTS, run } from "../scripts/generate/run.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-generate-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
const read = (rel: string): string => readFileSync(path.join(dir, rel), "utf8")
const MANIFEST = {
  name: "@o/demo",
  exports: { ".": "./a.js", "./build": "./b.js", "./package.json": "./package.json" },
}
const SURFACE = {
  entries: {
    ".": { source: "src/core/", environment: "isomorphic", tier: "Stable", purpose: "the runtime" },
    "./build": {
      source: "src/build/",
      environment: "Node-only",
      tier: "Stable",
      purpose: "tooling",
    },
  },
}
const getRegion = (body = "") =>
  `# Agents\n\nprose before\n\n<!-- ipc:begin entry-points -->\n${body}<!-- ipc:end entry-points -->\n\nprose after\n`
const getProject = (doc = getRegion()): void => {
  write("package.json", JSON.stringify(MANIFEST))
  write("docs/surface.json", JSON.stringify(SURFACE))
  write("AGENTS.md", doc)
}
const getIo = () => {
  const out: string[] = []
  const err: string[] = []
  return {
    out,
    err,
    io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
  }
}

describe("generate", () => {
  it("only ever reads the documents it lists", () => {
    expect(DOCUMENTS).toEqual([
      "README.md",
      "AGENTS.md",
      "GUIDE.md",
      "ADOPTION.md",
      "VERSIONING.md",
      "CONTRIBUTING.md",
      "CODE_REVIEW.md",
      "specs/generated-artifacts.md",
    ])
  })
  it("does nothing, and says so, when no document has a region", async () => {
    write("package.json", JSON.stringify(MANIFEST))
    write("AGENTS.md", "# Agents\n")
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(0)
    expect(h.out.join("")).toBe("[generate] no generated regions here; nothing to do.\n")
    expect(
      await run({
        argv: [],
        cwd: mkdtempSync(path.join(tmpdir(), "ipc-generate-empty-")),
        io: h.io,
      }),
    ).toBe(0)
  })
  it("writes the table between the markers and leaves the prose around it alone", async () => {
    getProject()
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(0)
    expect(h.out.join("")).toBe("[generate] rewrote AGENTS.md.\n")
    const text = read("AGENTS.md")
    expect(
      text.startsWith("# Agents\n\nprose before\n\n<!-- ipc:begin entry-points -->\n\n| Export"),
    ).toBe(true)
    expect(text).toContain(
      "| `@o/demo`       | `src/core/`  | isomorphic  | Stable | the runtime |",
    )
    expect(text).toContain(
      "| `@o/demo/build` | `src/build/` | Node-only   | Stable | tooling     |",
    )
    expect(text.endsWith("<!-- ipc:end entry-points -->\n\nprose after\n")).toBe(true)
  })
  it("is stable: a second run changes nothing", async () => {
    getProject()
    await run({ argv: [], cwd: dir, io: getIo().io })
    const first = read("AGENTS.md")
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(0)
    expect(h.out.join("")).toBe("[generate] every generated region was already current.\n")
    expect(read("AGENTS.md")).toBe(first)
  })
  it("--check writes nothing and names what is stale", async () => {
    getProject()
    const before = read("AGENTS.md")
    const h = getIo()
    expect(await run({ argv: ["--check"], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toBe(
      "[generate] stale: AGENTS.md. Run `npx internal-package-contract generate` and commit the result.\n",
    )
    expect(read("AGENTS.md")).toBe(before)
    await run({ argv: [], cwd: dir, io: getIo().io })
    const ok = getIo()
    expect(await run({ argv: ["--check"], cwd: dir, io: ok.io })).toBe(0)
    expect(ok.out.join("")).toBe("[generate] every generated region is current.\n")
  })
  it("fills each region from its own generator, so one document can carry all three", async () => {
    write("package.json", JSON.stringify({ ...MANIFEST, dependencies: { a: "^1.0.0" } }))
    write(
      "docs/surface.json",
      JSON.stringify({
        ...SURFACE,
        dependencies: { a: "Parses things." },
        standards: [
          {
            document: "Findings",
            standard: "OASIS SARIF 2.1.0",
            producedBy: "`buildSarifLog`",
            checkedAgainst: "The OASIS schema",
            test: "test/sarif.test.ts",
            limits: "None known.",
          },
        ],
      }),
    )
    write("test/sarif.test.ts", "")
    write(
      "specs/generated-artifacts.md",
      "# Artifacts\n\n<!-- ipc:begin standards -->\n<!-- ipc:end standards -->\n\n<!-- ipc:begin dependencies -->\n<!-- ipc:end dependencies -->\n\n<!-- ipc:begin entry-points -->\n<!-- ipc:end entry-points -->\n",
    )
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(0)
    const text = read("specs/generated-artifacts.md")
    expect(text).toContain(
      "| Findings | OASIS SARIF 2.1.0 | `buildSarifLog` | The OASIS schema | `test/sarif.test.ts` | None known. |",
    )
    expect(text).toContain(
      "Installing `@o/demo` installs 1 package directly, and whatever it depends on.",
    )
    expect(text).toContain("| `@o/demo/build` | `src/build/` | Node-only")
    const check = getIo()
    expect(await run({ argv: ["--check"], cwd: dir, io: check.io })).toBe(0)
  })

  it("names the regions that need docs/surface.json when it is missing, in alphabetical order", async () => {
    write("package.json", JSON.stringify(MANIFEST))
    write(
      "README.md",
      "<!-- ipc:begin standards -->\n<!-- ipc:end standards -->\n<!-- ipc:begin dependencies -->\n<!-- ipc:end dependencies -->\n",
    )
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toBe(
      '[generate] nothing was written:\n- docs/surface.json not found; it holds what only a person can say for the "dependencies", "standards" regions. Write it.\n',
    )
  })

  it("fails, naming the test, when a standards row cites a test that does not exist", async () => {
    write("package.json", JSON.stringify(MANIFEST))
    write(
      "docs/surface.json",
      JSON.stringify({
        standards: [
          {
            document: "D",
            standard: "S",
            producedBy: "p",
            checkedAgainst: "c",
            test: "test/none.test.ts",
            limits: "l",
          },
        ],
      }),
    )
    write("README.md", "<!-- ipc:begin standards -->\n<!-- ipc:end standards -->\n")
    const h = getIo()
    expect(await run({ argv: ["--check"], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain(
      'cites test "test/none.test.ts", which is not a file in this package. Fix the path or add the test.',
    )
  })

  it("treats a region named after an Object property as having no generator", async () => {
    getProject("<!-- ipc:begin constructor -->\n<!-- ipc:end constructor -->\n")
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain('region "constructor" has no generator.')
  })

  it("reports a package.json that is valid JSON but not an object, instead of throwing", async () => {
    getProject()
    write("package.json", "null")
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain("package.json is not a JSON object. Write it as one.")
  })

  it("rejects a standards row that cites a directory, not a test file", async () => {
    write("package.json", JSON.stringify(MANIFEST))
    write(
      "docs/surface.json",
      JSON.stringify({
        standards: [
          {
            document: "D",
            standard: "S",
            producedBy: "p",
            checkedAgainst: "c",
            test: "test",
            limits: "l",
          },
        ],
      }),
    )
    write("test/a.test.ts", "")
    write("README.md", "<!-- ipc:begin standards -->\n<!-- ipc:end standards -->\n")
    const h = getIo()
    expect(await run({ argv: ["--check"], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain(
      'cites test "test", which is not a file in this package. Fix the path or add the test.',
    )
  })

  it("says only that package.json is missing when it is", async () => {
    write("docs/surface.json", JSON.stringify(SURFACE))
    write("AGENTS.md", getRegion())
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toBe(
      "[generate] nothing was written:\n- package.json is missing or is not valid JSON. Fix or add it.\n",
    )
  })

  it("rejects a package.json that is a JSON string", async () => {
    getProject()
    write("package.json", JSON.stringify("text"))
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain("package.json is not a JSON object. Write it as one.")
  })

  it("rejects a standards row whose test lies outside the package, even through a symlink", async () => {
    const outside = mkdtempSync(path.join(tmpdir(), "ipc-generate-outside-"))
    try {
      writeFileSync(path.join(outside, "other.test.ts"), "")
      symlinkSync(outside, path.join(dir, "linked"), "junction")
      write("package.json", JSON.stringify(MANIFEST))
      const cite = (test: string) =>
        write(
          "docs/surface.json",
          JSON.stringify({
            standards: [
              {
                document: "D",
                standard: "S",
                producedBy: "p",
                checkedAgainst: "c",
                test,
                limits: "l",
              },
            ],
          }),
        )
      write("README.md", "<!-- ipc:begin standards -->\n<!-- ipc:end standards -->\n")
      for (const test of [
        path.relative(dir, path.join(outside, "other.test.ts")),
        path.join(outside, "other.test.ts"),
        "linked/other.test.ts",
      ]) {
        cite(test)
        const h = getIo()
        expect(await run({ argv: ["--check"], cwd: dir, io: h.io }), test).toBe(1)
        expect(h.err.join(""), test).toContain(
          `cites test "${test}", which is not a file in this package. Fix the path or add the test.`,
        )
      }
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it("rejects an absolute path to a test, even one inside the package", async () => {
    write("package.json", JSON.stringify(MANIFEST))
    write("test/inside.test.ts", "")
    const test = path.join(dir, "test", "inside.test.ts")
    write(
      "docs/surface.json",
      JSON.stringify({
        standards: [
          {
            document: "D",
            standard: "S",
            producedBy: "p",
            checkedAgainst: "c",
            test,
            limits: "l",
          },
        ],
      }),
    )
    write("README.md", "<!-- ipc:begin standards -->\n<!-- ipc:end standards -->\n")
    const h = getIo()
    expect(await run({ argv: ["--check"], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain(
      `cites test "${test}", which is not a file in this package. Fix the path or add the test.`,
    )
  })

  it("rejects an unknown argument", async () => {
    const h = getIo()
    expect(await run({ argv: ["--nope"], cwd: dir, io: h.io })).toBe(2)
    expect(h.err.join("")).toBe(
      "[generate] unknown argument: --nope\nUsage: internal-package-contract generate [--check]\n",
    )
  })
  it("names the first argument that is not --check, even after --check", async () => {
    const h = getIo()
    expect(await run({ argv: ["--check", "--nope"], cwd: dir, io: h.io })).toBe(2)
    expect(h.err.join("")).toBe(
      "[generate] unknown argument: --nope\nUsage: internal-package-contract generate [--check]\n",
    )
  })
  it("acts on a document that has regions even when another one has none", async () => {
    getProject()
    write("README.md", "# Plain prose, no regions\n")
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(0)
    expect(h.out.join("")).toBe("[generate] rewrote AGENTS.md.\n")
    expect(read("README.md")).toBe("# Plain prose, no regions\n")
  })
  it("names every document it rewrote, and every one that is stale", async () => {
    getProject()
    write("README.md", getRegion())
    const check = getIo()
    expect(await run({ argv: ["--check"], cwd: dir, io: check.io })).toBe(1)
    expect(check.err.join("")).toBe(
      "[generate] stale: README.md, AGENTS.md. Run `npx internal-package-contract generate` and commit the result.\n",
    )
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(0)
    expect(h.out.join("")).toBe("[generate] rewrote README.md, AGENTS.md.\n")
  })
  it("still asks for the sources when only one of several documents has the entry-points region", async () => {
    write("package.json", JSON.stringify(MANIFEST))
    write("README.md", "<!-- ipc:begin mystery -->\n<!-- ipc:end mystery -->\n")
    write("AGENTS.md", getRegion())
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain("docs/surface.json not found")
    expect(h.err.join("")).toContain('region "mystery" has no generator')
  })
  it("asks for the sources when a document has the entry-points region among others", async () => {
    write("package.json", JSON.stringify(MANIFEST))
    write(
      "AGENTS.md",
      "<!-- ipc:begin mystery -->\n<!-- ipc:end mystery -->\n<!-- ipc:begin entry-points -->\n<!-- ipc:end entry-points -->\n",
    )
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain("docs/surface.json not found")
  })
  it("lists every problem on its own line", async () => {
    write("README.md", "<!-- ipc:begin mystery -->\n<!-- ipc:end mystery -->\n")
    write("AGENTS.md", "<!-- ipc:begin other -->\n<!-- ipc:end other -->\n")
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toBe(
      '[generate] nothing was written:\n- README.md: region "mystery" has no generator. Available: action-inputs, dependencies, entry-points, review-checklist, standards, supported-versions, works-with. Rename the region to one of those or remove it.\n- AGENTS.md: region "other" has no generator. Available: action-inputs, dependencies, entry-points, review-checklist, standards, supported-versions, works-with. Rename the region to one of those or remove it.\n',
    )
  })
  it("writes nothing, naming file and line, when a marker is malformed", async () => {
    getProject("# A\n\n<!-- ipc:begin entry-points -->\nno end\n")
    const before = read("AGENTS.md")
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toBe(
      '[generate] nothing was written:\n- AGENTS.md:3: region "entry-points" has no end marker. Fix the marker.\n',
    )
    expect(read("AGENTS.md")).toBe(before)
  })
  it("names a region it has no generator for", async () => {
    getProject("<!-- ipc:begin mystery -->\n<!-- ipc:end mystery -->\n")
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain(
      '- AGENTS.md: region "mystery" has no generator. Available: action-inputs, dependencies, entry-points, review-checklist, standards, supported-versions, works-with. Rename the region to one of those or remove it.',
    )
  })
  it("says what is missing or wrong with the sources", async () => {
    getProject()
    rmSync(path.join(dir, "docs", "surface.json"))
    let h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain(
      'docs/surface.json not found; it holds what only a person can say for the "entry-points" region.',
    )
    write("docs/surface.json", "{ nope")
    h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain("docs/surface.json is not valid JSON.")
    write("docs/surface.json", JSON.stringify({ entries: { ".": SURFACE.entries["."] } }))
    h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain(
      'docs/surface.json has no entry for "./build", which package.json exports. Add the entry to it.',
    )
    write("package.json", "{ nope")
    h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain("package.json is missing or is not valid JSON. Fix or add it.")
  })
  it("does not need the sources when no document asks for the entry-points region", async () => {
    write("AGENTS.md", "<!-- ipc:begin mystery -->\n<!-- ipc:end mystery -->\n")
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).not.toContain("package.json")
    expect(h.err.join("")).not.toContain("surface.json")
  })
  it("says to install first when the Prettier configuration cannot be loaded", async () => {
    getProject()
    write("prettier.config.mjs", 'import "does-not-exist-anywhere"\nexport default {}\n')
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toMatch(
      /^\[generate\] could not load this package's Prettier configuration \(.*does-not-exist-anywhere.*\)\. Run `npm install` first\.\n$/,
    )
    rmSync(path.join(dir, "prettier.config.mjs"))
    write(".prettierrc.json", "{ nope")
    const broken = getIo()
    expect(await run({ argv: [], cwd: dir, io: broken.io })).toBe(1)
    expect(broken.err.join("")).toContain("could not load this package's Prettier configuration")
  })
  it("formats with the package's own Prettier settings", async () => {
    getProject()
    write(".prettierrc.json", JSON.stringify({ proseWrap: "preserve" }))
    await run({ argv: [], cwd: dir, io: getIo().io })
    expect(read("AGENTS.md")).toContain("| Export")
  })
})

describe("createGeneratedRegionsCheck (policy)", () => {
  const judge = (value: unknown) =>
    createGeneratedRegionsCheck().policy(makeContext(makeJsonResult(value)))
  it("runs the bundled script and asks for JSON", () => {
    const check = createGeneratedRegionsCheck()
    const command = check.run as readonly string[]
    expect(command[0]).toBe("node")
    expect(command[1]).toMatch(/scripts[\\/]check-generated-regions\.mjs$/)
    expect(check.output).toEqual({ format: "json" })
  })
  it("passes when there is nothing generated, and when everything is current", async () => {
    expect(await judge({ ok: true, state: "absent" })).toEqual({
      outcome: "pass",
      rationale:
        "GeneratedRegions: no document marks a generated region, so there is nothing to check.",
    })
    expect(await judge({ ok: true, state: "current" })).toEqual({
      outcome: "pass",
      rationale: "GeneratedRegions: every generated region matches what its sources produce.",
    })
  })
  it("fails with the generator's own message, or a generic one", async () => {
    expect(
      await judge({ ok: true, state: "problem", message: "[generate] stale: AGENTS.md." }),
    ).toEqual({
      outcome: "fail",
      rationale: "GeneratedRegions: [generate] stale: AGENTS.md.",
    })
    expect(await judge({ ok: true, state: "problem" })).toEqual({
      outcome: "fail",
      rationale:
        "GeneratedRegions: the generated regions could not be checked. Run `internal-package-contract generate --check` to see why.",
    })
  })
  it("fails closed, naming the tool, on output that is not the envelope or a run that did not finish", async () => {
    const bad = await createGeneratedRegionsCheck().policy(
      makeContext(makeResult({ stdout: "oops" })),
    )
    expect(bad.rationale).toBe(
      "GeneratedRegions: output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\noops",
    )
    const stopped = await createGeneratedRegionsCheck().policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(stopped.rationale).toBe(
      "check-generated-regions did not run to completion (status: timed_out).",
    )
  })
})

describe("check-generated-regions (script)", () => {
  const script = path.resolve(import.meta.dirname, "../scripts/check-generated-regions.mjs")
  const getEnvelope = () =>
    JSON.parse(spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8" }).stdout)
  it("reports absent, problem and current", async () => {
    write("package.json", JSON.stringify(MANIFEST))
    expect(getEnvelope()).toEqual({ ok: true, state: "absent" })
    getProject()
    const problem = getEnvelope()
    expect(problem.state).toBe("problem")
    expect(problem.message).toContain("stale: AGENTS.md")
    await run({ argv: [], cwd: dir, io: getIo().io })
    expect(getEnvelope()).toEqual({ ok: true, state: "current" })
  })
})
