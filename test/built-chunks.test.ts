import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  REVIEW_MAX_DAYS,
  createBuiltChunksCheck,
  findUpstreamProblems,
} from "../checks/built-chunks.js"
import { UPDATE_DAYS } from "../scripts/update-frames.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const ADVICE =
  'Build every entry an app bundles in one pass, with code splitting on for every format (tsup: one config holding every such entry, with `splitting: true`). Name the entries built in their own pass, such as a command-line tool, in .repo-contract/built-chunks.json. A helper copied by hand into two source files needs one shared source file instead. A copy inside a bundled dependency, which only its maintainers can remove, is recorded under "upstream" in .repo-contract/built-chunks.json with the dependency, the reason and a review day.'

describe("createBuiltChunksCheck (policy)", () => {
  it("runs the bundled script and asks for JSON", () => {
    const run = createBuiltChunksCheck().run as readonly string[]
    expect(run[0]).toBe("node")
    expect(run[1]).toMatch(/scripts[\\/]check-built-chunks\.mjs$/)
    expect(run).toHaveLength(2)
    expect(createBuiltChunksCheck().output).toEqual({ format: "json" })
  })

  it("fails, naming what to build, when the exports point at built files that do not exist", async () => {
    const result = await createBuiltChunksCheck().policy(
      makeContext(
        makeJsonResult({
          ok: true,
          built: false,
          errors: [],
          sets: 0,
          findings: [],
          missing: ["dist/index.js", "dist/x.js"],
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "BuiltChunks: package.json exports 2 built files that do not exist (dist/index.js, dist/x.js). Build the package, then run this check.",
    })
  })

  it("passes vacuously when no export resolves to a built file", async () => {
    const result = await createBuiltChunksCheck().policy(
      makeContext(
        makeJsonResult({ ok: true, built: false, errors: [], sets: 0, findings: [], missing: [] }),
      ),
    )
    expect(result).toEqual({
      outcome: "pass",
      rationale: "No export resolves to a built file, so nothing built ships.",
    })
  })

  it("passes, naming the condition sets read, when nothing repeats", async () => {
    const result = await createBuiltChunksCheck().policy(
      makeContext(makeJsonResult({ ok: true, built: true, errors: [], sets: 3, findings: [] })),
    )
    expect(result).toEqual({
      outcome: "pass",
      rationale:
        "Each function and class is built once in what one app loads, under each of the 3 sets of conditions the exports offer.",
    })
    const one = await createBuiltChunksCheck().policy(
      makeContext(
        makeJsonResult({ ok: true, built: true, errors: [], sets: 1, findings: [], missing: [] }),
      ),
    )
    expect(one.rationale).toContain("under the 1 set of conditions the exports offer.")
  })

  it("fails on a configuration problem before reading findings", async () => {
    const result = await createBuiltChunksCheck().policy(
      makeContext(
        makeJsonResult({
          ok: true,
          built: true,
          errors: [
            '.repo-contract/built-chunks.json names "./gone", which package.json does not export. Fix the name or remove it.',
          ],
          sets: 1,
          findings: [{ conditions: ["import"], name: "x", files: ["dist/a.js", "dist/b.js"] }],
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "BuiltChunks cannot judge this package. Fix each problem:",
        '- .repo-contract/built-chunks.json names "./gone", which package.json does not export. Fix the name or remove it.',
      ].join("\n"),
    })
  })

  it("fails listing each repeated function with its conditions and files", async () => {
    const result = await createBuiltChunksCheck().policy(
      makeContext(
        makeJsonResult({
          ok: true,
          built: true,
          errors: [],
          sets: 2,
          findings: [
            {
              conditions: ["import"],
              name: "ownRead",
              files: ["dist/chunk-A.js", "dist/result.js"],
            },
            { conditions: [], name: "Store", files: ["dist/a.js", "dist/b.js", "dist/c.js"] },
          ],
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        `2 functions or classes are built into more than one file that one app loads, so the app carries each more than once. Remove each copy listed below. ${ADVICE}`,
        "- ownRead [import]: dist/chunk-A.js, dist/result.js",
        "- Store [default]: dist/a.js, dist/b.js, dist/c.js",
      ].join("\n"),
    })
  })

  it("lists every finding, however many there are", async () => {
    const findings = Array.from({ length: 23 }, (_, i) => ({
      conditions: ["require"],
      name: `f${String(i)}`,
      files: ["dist/a.cjs", "dist/b.cjs"],
    }))
    const result = await createBuiltChunksCheck().policy(
      makeContext(makeJsonResult({ ok: true, built: true, errors: [], sets: 1, findings })),
    )
    const lines = result.rationale.split("\n")
    expect(lines[0]).toMatch(/^23 functions or classes /)
    expect(lines.slice(1)).toEqual(
      findings.map((f) => `- ${f.name} [require]: dist/a.cjs, dist/b.cjs`),
    )
  })

  it("says one missing file in the singular", async () => {
    const result = await createBuiltChunksCheck().policy(
      makeContext(makeJsonResult({ ok: true, built: false, missing: ["dist/index.js"] })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "BuiltChunks: package.json exports 1 built file that does not exist (dist/index.js). Build the package, then run this check.",
    })
  })

  it("passes when the script reports only that the package is built", async () => {
    const result = await createBuiltChunksCheck().policy(
      makeContext(makeJsonResult({ ok: true, built: true, sets: 1 })),
    )
    expect(result).toEqual({
      outcome: "pass",
      rationale:
        "Each function and class is built once in what one app loads, under the 1 set of conditions the exports offer.",
    })
  })

  it("says one function in the singular", async () => {
    const result = await createBuiltChunksCheck().policy(
      makeContext(
        makeJsonResult({
          ok: true,
          built: true,
          errors: [],
          sets: 1,
          findings: [{ conditions: ["import"], name: "x", files: ["dist/a.js", "dist/b.js"] }],
        }),
      ),
    )
    expect(result.rationale).toMatch(
      /^1 function or class is built into more than one file that one app loads, so the app carries it more than once\. /,
    )
  })

  it("fails closed on abnormal termination and unparseable output", async () => {
    const terminated = await createBuiltChunksCheck().policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(terminated).toEqual({
      outcome: "fail",
      rationale: "check-built-chunks did not run to completion (status: timed_out).",
    })
    const garbage = await createBuiltChunksCheck().policy(
      makeContext(makeResult({ output: { format: "json", success: false, error: "x" } })),
    )
    expect(garbage.outcome).toBe("fail")
    expect(garbage.rationale).toContain(
      "Built chunks: output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.",
    )
  })
})

describe("createBuiltChunksCheck (upstream records and bundler helpers)", () => {
  const getNow = () => new Date("2027-01-01T12:00:00Z")
  const record = (over: Record<string, string> = {}) => ({
    name: "stableId",
    dependency: "@tanstack/charts",
    reason: "Two source modules of the dependency define it with the same body.",
    review: "2027-02-01",
    ...over,
  })
  const getFinding = (name: string) => ({
    conditions: ["require"],
    name,
    files: ["dist/a.cjs", "dist/b.cjs"],
  })
  const judge = (value: Record<string, unknown>) =>
    createBuiltChunksCheck({ getNow }).policy(
      makeContext(
        makeJsonResult({ ok: true, built: true, errors: [], sets: 2, missing: [], ...value }),
      ),
    )

  it("holds a review day to the 90-day patch frame UpdateFrames uses", () => {
    expect(REVIEW_MAX_DAYS).toBe(UPDATE_DAYS.minor)
  })

  it("passes a recorded finding, naming it as recorded with its dependency and review day", async () => {
    expect(await judge({ findings: [getFinding("stableId")], upstream: [record()] })).toEqual({
      outcome: "pass",
      rationale:
        "Each function and class is built once in what one app loads, under each of the 2 sets of conditions the exports offer. Recorded in .repo-contract/built-chunks.json as inside a bundled dependency: stableId (@tanstack/charts, review by 2027-02-01).",
    })
  })

  it("names each record that covers a finding, once, and no other", async () => {
    const other = record({ name: "ownRead", dependency: "other", review: "2027-01-15" })
    const gone = record({ name: "gone" })
    const result = await judge({
      findings: [getFinding("ownRead"), getFinding("stableId"), getFinding("stableId")],
      upstream: [record(), other, gone],
      helpers: { copies: 0, names: [] },
    })
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        'BuiltChunks: 1 problem(s) with the upstream records. Fix each one in .repo-contract/built-chunks.json:\n- .repo-contract/built-chunks.json upstream "gone" (@tanstack/charts): no built copy of gone is found any more. Delete the record.\nRecorded in .repo-contract/built-chunks.json as inside a bundled dependency: stableId (@tanstack/charts, review by 2027-02-01), ownRead (other, review by 2027-01-15).',
    })
  })

  it("lists the copies, then the record problems, then the notes", async () => {
    const result = await judge({
      findings: [{ ...getFinding("ownRead"), conditions: ["import", "require"] }],
      upstream: [record()],
      helpers: { copies: 1, names: ["__toESM"] },
    })
    expect(result.outcome).toBe("fail")
    expect(result.rationale?.split("\n").slice(1)).toEqual([
      "- ownRead [import,require]: dist/a.cjs, dist/b.cjs",
      '- .repo-contract/built-chunks.json upstream "stableId" (@tanstack/charts): no built copy of stableId is found any more. Delete the record.',
      "Skipped 1 copies of helpers the bundler writes into each chunk (__toESM).",
    ])
  })

  it("counts the bundler helpers it skipped in the pass", async () => {
    const result = await judge({
      findings: [],
      helpers: { copies: 4, names: ["__toESM", "_interopNamespace"] },
    })
    expect(result.outcome).toBe("pass")
    expect(result.rationale).toContain(
      "Skipped 4 copies of helpers the bundler writes into each chunk (__toESM, _interopNamespace).",
    )
  })

  it("still fails an unrecorded finding beside a recorded one, and names the recorded one", async () => {
    const result = await judge({
      findings: [getFinding("stableId"), getFinding("ownRead")],
      upstream: [record()],
    })
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("- ownRead [require]: dist/a.cjs, dist/b.cjs")
    expect(result.rationale).not.toContain("- stableId [require]")
    expect(result.rationale).toContain("stableId (@tanstack/charts, review by 2027-02-01)")
  })

  it("fails a stale record, a passed or far review day, and a day that is not real, each with what to do", async () => {
    const at = '.repo-contract/built-chunks.json upstream "stableId" (@tanstack/charts)'
    expect(findUpstreamProblems([record()], new Set(), "2027-01-01")).toEqual([
      `${at}: no built copy of stableId is found any more. Delete the record.`,
    ])
    const found = new Set(["stableId"])
    expect(findUpstreamProblems([record({ review: "2026-12-31" })], found, "2027-01-01")).toEqual([
      `${at}: its review day, 2026-12-31, has passed. Check whether @tanstack/charts has removed the copy; if not, set review to a day no later than 2027-04-01.`,
    ])
    expect(findUpstreamProblems([record({ review: "2027-04-02" })], found, "2027-01-01")).toEqual([
      `${at}: review 2027-04-02 is more than 90 days ahead. Set it to a day no later than 2027-04-01.`,
    ])
    expect(findUpstreamProblems([record({ review: "2027-02-30" })], found, "2027-01-01")).toEqual([
      `${at}: review 2027-02-30 is not a real day. Write it as YYYY-MM-DD.`,
    ])
    // Today and the last day of the frame are both inside it.
    expect(findUpstreamProblems([record({ review: "2027-01-01" })], found, "2027-01-01")).toEqual(
      [],
    )
    expect(findUpstreamProblems([record({ review: "2027-04-01" })], found, "2027-01-01")).toEqual(
      [],
    )
  })

  it("fails on a record problem even when every finding is recorded or none is left", async () => {
    const result = await judge({ findings: [], upstream: [record()] })
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toBe(
      'BuiltChunks: 1 problem(s) with the upstream records. Fix each one in .repo-contract/built-chunks.json:\n- .repo-contract/built-chunks.json upstream "stableId" (@tanstack/charts): no built copy of stableId is found any more. Delete the record.',
    )
  })
})

describe("check-built-chunks.mjs (real script)", () => {
  let cwd: string
  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), "ipc-built-chunks-"))
  })
  afterEach(() => rmSync(cwd, { recursive: true, force: true }))

  interface Report {
    readonly ok: boolean
    readonly built: boolean
    readonly errors: readonly string[]
    readonly sets: number
    readonly findings: readonly {
      readonly conditions: readonly string[]
      readonly name: string
      readonly files: readonly string[]
    }[]
  }
  const getScript = (): Report => {
    const run = spawnSync("node", [path.resolve(__dirname, "../scripts/check-built-chunks.mjs")], {
      cwd: path.join(cwd, "pkg"),
      encoding: "utf8",
    })
    expect(run.stderr).toBe("")
    expect(run.status).toBe(0)
    // The skipped bundler helpers and the upstream records are left out when empty, so each test below compares
    // only what it is about; the tests for those two read them when they are not empty.
    const report = JSON.parse(run.stdout) as Report & {
      helpers?: { copies: number }
      upstream?: readonly unknown[]
    }
    if (report.helpers?.copies === 0) delete report.helpers
    if (report.upstream?.length === 0) delete report.upstream
    return report
  }
  /** Writes `file` in the package, or beside it when the path starts with `../`. */
  const write = (file: string, text: string): void => {
    const full = path.join(cwd, "pkg", file)
    mkdirSync(path.dirname(full), { recursive: true })
    writeFileSync(full, text)
  }
  const getManifest = (value: unknown): void => write("package.json", JSON.stringify(value))
  /** A function long enough to count, its body unique to `seed`. */
  const getHelper = (name: string, seed = name): string =>
    [
      `function ${name}(value) {`,
      `  const label = ${JSON.stringify(seed.repeat(Math.ceil(240 / seed.length)))}`,
      "  return label + value",
      "}",
      "",
    ].join("\n")

  it("reports nothing built without a package.json, without exports, or with missing files", () => {
    mkdirSync(path.join(cwd, "pkg"))
    expect(getScript()).toEqual({
      ok: true,
      built: false,
      errors: [],
      sets: 0,
      findings: [],
      missing: [],
    })
    getManifest({ name: "p" })
    expect(getScript()).toEqual({
      ok: true,
      built: false,
      errors: [],
      sets: 0,
      findings: [],
      missing: [],
    })
    getManifest({ name: "p", exports: { ".": "./src/index.ts" } })
    expect(getScript()).toEqual({
      ok: true,
      built: false,
      errors: [],
      sets: 0,
      findings: [],
      missing: [],
    })
  })

  it("names the built files the exports point at that do not exist yet", () => {
    getManifest({
      name: "p",
      exports: {
        ".": { import: "./dist/index.js", require: "./dist/index.cjs" },
        "./x": "./dist/x.js",
      },
    })
    write("dist/x.js", "export const x = 1\n")
    expect(getScript()).toMatchObject({ built: true, missing: ["dist/index.cjs", "dist/index.js"] })
    rmSync(path.join(cwd, "pkg", "dist"), { recursive: true })
    expect(getScript()).toMatchObject({
      built: false,
      missing: ["dist/index.cjs", "dist/index.js", "dist/x.js"],
    })
  })

  it("passes a build whose entries import one shared chunk", () => {
    getManifest({ exports: { ".": "./dist/index.js", "./result": "./dist/result.js" } })
    write("dist/chunk-A.js", `${getHelper("ownRead")}export { ownRead }\n`)
    write("dist/index.js", 'import { ownRead } from "./chunk-A.js"\nexport { ownRead }\n')
    write("dist/result.js", 'export { ownRead } from "./chunk-A.js"\n')
    expect(getScript()).toEqual({
      ok: true,
      built: true,
      errors: [],
      sets: 1,
      findings: [],
      missing: [],
    })
  })

  it("finds a function two entries each carry, a renamed copy and a class, and ignores short ones", () => {
    getManifest({ exports: { ".": "./dist/index.js", "./result": "./dist/result.js" } })
    const store = [
      "var Store = class {",
      `  label = ${JSON.stringify("s".repeat(220))}`,
      "};",
      "",
    ].join("\n")
    write("dist/index.js", `${getHelper("ownRead")}${store}function tiny() {\n  return 1\n}\n`)
    write(
      "dist/result.js",
      `${getHelper("ownRead2", "ownRead")}${store.replace("Store", "Store2")}function tiny() {\n  return 1\n}\n`,
    )
    expect(getScript().findings).toEqual([
      { conditions: [], name: "Store", files: ["dist/index.js", "dist/result.js"] },
      { conditions: [], name: "ownRead", files: ["dist/index.js", "dist/result.js"] },
    ])
  })

  it("finds a renamed copy whose name also appears earlier in its declaration", () => {
    getManifest({ exports: { ".": "./dist/index.js", "./result": "./dist/result.js" } })
    // `a` is also the second letter of `async`, and `f` the first of `function`: only the name is left out.
    const getBody = (name: string, keyword: string) =>
      [
        `${keyword} ${name}(value) {`,
        `  const label = ${JSON.stringify("q".repeat(240))}`,
        "  return label + value",
        "}",
        "",
      ].join("\n")
    write("dist/index.js", `${getBody("a", "async function")}${getBody("f", "function")}`)
    write("dist/result.js", `${getBody("a2", "async function")}${getBody("f2", "function")}`)
    expect(getScript().findings.map((finding) => finding.name)).toEqual(["a", "f"])
  })

  it("reports a package.json that is not JSON, rather than passing as nothing built", () => {
    write("package.json", "{ not json")
    expect(getScript()).toMatchObject({
      built: false,
      errors: ["package.json is not JSON, so its exports cannot be read. Fix its syntax."],
    })
  })

  it("follows static, dynamic, re-export and require imports, and only inside the package", () => {
    getManifest({ exports: { ".": { import: "./dist/index.js", require: "./dist/index.cjs" } } })
    write(
      "dist/index.js",
      'import "./a.js"\nexport * from "./b.js"\nconst lazy = () => import("./c.js")\n',
    )
    write("dist/a.js", getHelper("one"))
    write("dist/b.js", getHelper("two"))
    write("dist/c.js", `${getHelper("one")}${getHelper("two")}`)
    write("dist/index.cjs", 'require("./d.cjs")\nrequire("../../outside.cjs")\n')
    write("dist/d.cjs", getHelper("three"))
    write("../outside.cjs", getHelper("three"))
    expect(getScript()).toEqual({
      ok: true,
      built: true,
      errors: [],
      sets: 2,
      findings: [
        { conditions: ["import"], name: "one", files: ["dist/a.js", "dist/c.js"] },
        { conditions: ["import"], name: "two", files: ["dist/b.js", "dist/c.js"] },
      ],
      missing: [],
    })
  })

  it("skips an import that names a folder, as Node does not load one through a relative path", () => {
    getManifest({ exports: { ".": { require: "./dist/a.cjs" } } })
    write("dist/a.cjs", 'const lib = require("./lib")\nrequire("./b.cjs")\n')
    write("dist/lib/index.js", getHelper("one"))
    write("dist/b.cjs", getHelper("two"))
    expect(getScript()).toEqual({
      ok: true,
      built: true,
      errors: [],
      sets: 1,
      findings: [],
      missing: [],
    })
  })

  it("reads a built file with a long run of spaces after import in linear time", () => {
    getManifest({ exports: "./dist/b.js" })
    write("dist/b.js", `import${" ".repeat(200_000)}x\n${getHelper("one")}`)
    const started = Date.now()
    expect(getScript()).toMatchObject({ ok: true, built: true, findings: [] })
    expect(Date.now() - started).toBeLessThan(15_000)
  })

  it("treats a null target as Node does: it blocks the export under its condition, and default does not apply there", () => {
    getManifest({ exports: { ".": { import: null, default: "./dist/b.js" } } })
    write("dist/b.js", 'import "./c.js"\n')
    write("dist/c.js", getHelper("one"))
    write("dist/d.js", getHelper("one"))
    // Only the set without `import` reaches a file, so one set is judged, not two.
    expect(getScript()).toEqual({
      ok: true,
      built: true,
      errors: [],
      sets: 1,
      findings: [],
      missing: [],
    })
  })

  it("judges each set of conditions apart, resolving them as Node does", () => {
    getManifest({
      exports: {
        ".": {
          types: "./dist/index.d.ts",
          workerd: "./dist/index.workerd.js",
          node: { import: "./dist/index.js", require: "./dist/index.cjs" },
          default: "./dist/index.js",
        },
        "./extra": { workerd: "./dist/extra.workerd.js", default: "./dist/extra.js" },
        "./package.json": "./package.json",
        "./data/*": "./dist/data/*.js",
        "./schema.json": "./schema.json",
      },
    })
    write("dist/index.js", getHelper("core"))
    write("dist/extra.js", getHelper("other"))
    write("dist/index.cjs", getHelper("core"))
    write("dist/index.workerd.js", getHelper("core"))
    write("dist/extra.workerd.js", getHelper("core"))
    const report = getScript()
    // workerd, node, import and require, every combination but import with require.
    expect(report.sets).toBe(12)
    expect(report.findings).toEqual([
      {
        conditions: ["workerd"],
        name: "core",
        files: ["dist/extra.workerd.js", "dist/index.workerd.js"],
      },
    ])
  })

  it("judges conditions a bundler turns on together, which no single path shows", () => {
    getManifest({
      exports: {
        ".": { production: "./dist/p.js", default: "./dist/i.js" },
        "./extra": { browser: "./dist/e.js", default: "./dist/ep.js" },
      },
    })
    write("dist/p.js", `${getHelper("shared")}import "./a.js"\n`)
    write("dist/ep.js", 'import "./a.js"\n')
    write("dist/a.js", getHelper("other"))
    write("dist/i.js", 'import "./b.js"\n')
    write("dist/e.js", 'import "./b.js"\n')
    write("dist/b.js", getHelper("shared"))
    expect(getScript()).toEqual({
      ok: true,
      built: true,
      errors: [],
      sets: 4,
      findings: [
        {
          conditions: ["browser", "production"],
          name: "shared",
          files: ["dist/b.js", "dist/p.js"],
        },
      ],
      missing: [],
    })
  })

  it("reports a repeated function once, under the smallest set that shows it", () => {
    getManifest({
      exports: {
        ".": { node: "./dist/index.js", default: "./dist/index.js" },
        "./b": "./dist/b.js",
      },
    })
    write("dist/index.js", getHelper("a"))
    write("dist/b.js", getHelper("a"))
    expect(getScript()).toMatchObject({
      sets: 2,
      findings: [{ conditions: [], name: "a", files: ["dist/b.js", "dist/index.js"] }],
    })
  })

  it("judges every combination of up to 12 condition names, and past that only the paths to a file", () => {
    write("dist/i.js", getHelper("a"))
    const getNamed = (count: number): void =>
      getManifest({
        exports: {
          ".": Object.fromEntries(
            Array.from({ length: count }, (_, i) => [
              `c${String(i).padStart(2, "0")}`,
              "./dist/i.js",
            ]),
          ),
        },
      })
    getNamed(12)
    expect(getScript().sets).toBe(2 ** 12 - 1)
    getNamed(13)
    expect(getScript().sets).toBe(13)
    getManifest({
      exports: {
        ".": {
          b: { a: "./dist/i.js" },
          a: { b: "./dist/i.js" },
          ...Object.fromEntries(
            Array.from({ length: 11 }, (_, i) => [`c${String(i)}`, "./dist/i.js"]),
          ),
        },
      },
    })
    expect(getScript().sets).toBe(12)
  })

  it("reads a bare string export, a top-level condition map and a fallback array", () => {
    getManifest({ exports: "./dist/index.js" })
    write("dist/index.js", `${getHelper("a")}import "./b.js"\n`)
    write("dist/b.js", getHelper("a"))
    expect(getScript().findings).toEqual([
      { conditions: [], name: "a", files: ["dist/b.js", "dist/index.js"] },
    ])
    getManifest({ exports: { import: "./dist/index.js", default: "./dist/missing.js" } })
    expect(getScript().findings).toEqual([
      { conditions: ["import"], name: "a", files: ["dist/b.js", "dist/index.js"] },
    ])
    getManifest({ exports: { ".": [{ worker: "./dist/missing.js" }, "./dist/index.js"] } })
    expect(getScript()).toMatchObject({
      sets: 1,
      findings: [{ conditions: [], name: "a", files: ["dist/b.js", "dist/index.js"] }],
    })
  })

  it("falls back to main when there are no exports", () => {
    getManifest({ main: "./dist/index.cjs" })
    write("dist/index.cjs", `${getHelper("a")}require("./b.cjs")\n`)
    write("dist/b.cjs", getHelper("a"))
    expect(getScript().findings).toEqual([
      { conditions: [], name: "a", files: ["dist/b.cjs", "dist/index.cjs"] },
    ])
  })

  it("judges a group built apart on its own, and only the rest together", () => {
    getManifest({
      exports: { ".": "./dist/index.js", "./docs": "./dist/docs.js", "./cli": "./dist/cli.js" },
    })
    write("dist/index.js", getHelper("normalize"))
    write("dist/docs.js", `${getHelper("normalize")}import "./tool-chunk.js"\n`)
    write("dist/cli.js", 'import "./tool-chunk.js"\n')
    write("dist/tool-chunk.js", getHelper("render"))
    write(".repo-contract/built-chunks.json", JSON.stringify({ apart: [["./docs", "./cli"]] }))
    expect(getScript()).toEqual({
      ok: true,
      built: true,
      errors: [],
      sets: 1,
      findings: [],
      missing: [],
    })
    write("dist/cli.js", `import "./tool-chunk.js"\n${getHelper("render")}`)
    expect(getScript().findings).toEqual([
      { conditions: [], name: "render", files: ["dist/cli.js", "dist/tool-chunk.js"] },
    ])
  })

  it("refuses a configuration it cannot use", () => {
    getManifest({ exports: { ".": "./dist/index.js", "./cli": "./dist/cli.js" } })
    write("dist/index.js", getHelper("a"))
    const getConfig = (value: string): readonly string[] => {
      write(".repo-contract/built-chunks.json", value)
      return getScript().errors
    }
    expect(getConfig("{")).toEqual([
      ".repo-contract/built-chunks.json is not JSON. Fix its syntax.",
    ])
    const shape =
      '.repo-contract/built-chunks.json must be { "apart": [[export, ...], ...], "upstream": [record, ...] }, each export a subpath such as "./cli"; both keys are optional.'
    expect(getConfig("[]")).toEqual([shape])
    expect(getConfig('{"apart": "./cli"}')).toEqual([shape])
    expect(getConfig('{"apart": [["./cli", 1]]}')).toEqual([shape])
    expect(getConfig('{"apart": [[]]}')).toEqual([shape])
    expect(getConfig('{"apart": [["./cli"]], "extra": true}')).toEqual([shape])
    expect(getConfig('{"upstream": {}}')).toEqual([shape])
    expect(getConfig('{"apart": [["./gone"]]}')).toEqual([
      '.repo-contract/built-chunks.json names "./gone", which package.json does not export. Fix the name or remove it.',
    ])
    expect(getConfig('{"apart": [["./cli"], ["./cli"]]}')).toEqual([
      '.repo-contract/built-chunks.json names "./cli" in more than one group. Keep it in one.',
    ])
    expect(getConfig('{"apart": [["./cli"]]}')).toEqual([])
  })

  it("skips the helpers a bundler writes into each chunk, counting the copies, and nothing else", () => {
    getManifest({ exports: { ".": "./dist/index.cjs", "./x": "./dist/x.cjs" } })
    const both = `${getHelper("_interopNamespace")}${getHelper("__toESM")}${getHelper("ownRead")}`
    write("dist/index.cjs", both)
    write("dist/x.cjs", both)
    const report = getScript() as Report & {
      helpers: { copies: number; names: readonly string[] }
    }
    expect(report.findings).toEqual([
      { conditions: [], name: "ownRead", files: ["dist/index.cjs", "dist/x.cjs"] },
    ])
    expect(report.helpers).toEqual({ copies: 4, names: ["__toESM", "_interopNamespace"] })
  })

  it("still finds a function of 201 characters under a name no bundler uses", () => {
    getManifest({ exports: { ".": "./dist/index.js", "./x": "./dist/x.js" } })
    // `function f(v) {` plus a body padded to 201 characters in all.
    const head = "function interopish(value) {\n  return "
    const tail = "\n}"
    const body = `${head}${JSON.stringify("p".repeat(201 - head.length - tail.length - 2))}${tail}`
    expect(body).toHaveLength(201)
    write("dist/index.js", `${body}\n`)
    write("dist/x.js", `${body}\n`)
    expect(getScript().findings.map((f) => f.name)).toEqual(["interopish"])
  })

  it("hands well-formed upstream records to the policy and refuses each broken one", () => {
    getManifest({ exports: { ".": "./dist/index.js" } })
    write("dist/index.js", getHelper("a"))
    const run = (upstream: unknown) => {
      write(".repo-contract/built-chunks.json", JSON.stringify({ upstream }))
      return getScript() as Report & { upstream: readonly unknown[] }
    }
    const good = {
      name: "stableId",
      dependency: "@tanstack/charts",
      reason: "Two source modules define it.",
      link: "https://github.com/TanStack/charts/issues/1",
      review: "2027-02-01",
    }
    expect(run([good])).toMatchObject({ errors: [], upstream: [good] })
    const at = ".repo-contract/built-chunks.json upstream[0]"
    expect(run([{ ...good, owner: "x" }]).errors).toEqual([
      `${at} has "owner", which a record does not take. Keep only "name", "dependency", "reason", "link" and "review".`,
    ])
    expect(run([{ ...good, reason: "  " }]).errors).toEqual([
      `${at}.reason must be a non-empty string. Write a value for it.`,
    ])
    expect(run([{ ...good, dependency: 1 }]).errors).toEqual([
      `${at}.dependency must be a non-empty string. Write a value for it.`,
    ])
    expect(run([{ ...good, link: "" }]).errors).toEqual([
      `${at}.link, when given, must be a non-empty string: the upstream issue or source. Write the link or remove the field.`,
    ])
    expect(run([{ ...good, review: "soon" }]).errors).toEqual([
      `${at}.review must be the day to look at it again, written YYYY-MM-DD. Set it to that date.`,
    ])
    expect(run(["x"]).errors).toEqual([
      `${at} must be an object with "name", "dependency", "reason" and "review". Write it with those four fields.`,
    ])
    expect(run([{ ...good, owner: "x" }]).upstream ?? []).toEqual([])
  })

  it("stops reading conditions nested deeper than 32 levels", () => {
    const nest = (depth: number): unknown => {
      let value: unknown = "./dist/index.js"
      for (let i = 0; i < depth; i += 1) value = { default: value }
      return value
    }
    write("dist/index.js", `${getHelper("a")}import "./b.js"\n`)
    write("dist/b.js", getHelper("a"))
    getManifest({ exports: { ".": nest(32) } })
    expect(getScript().findings).toHaveLength(1)
    getManifest({ exports: { ".": nest(33) } })
    expect(getScript()).toMatchObject({ built: false, findings: [] })
  })

  it("lists nothing for an export nested 100,000 levels deep", () => {
    const text = `${'{"default":'.repeat(100_000)}"./dist/index.js"${"}".repeat(100_000)}`
    write("package.json", `{"exports":{".":${text}}}`)
    write("dist/index.js", getHelper("a"))
    expect(getScript()).toMatchObject({ built: false, findings: [] })
  })
})
