// The platform-skip gate (ci/platform-skips.ts): the list in test/platform-skips.json names every platform skip in
// test/, no test body depends on the platform without one, and a run's report is judged against the list.
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import {
  checkReport,
  listPlatformConditionals,
  listSkipSites,
  readSites,
  type FoundSite,
  type VitestReport,
} from "../ci/platform-skips.js"

const ROOT = path.resolve(import.meta.dirname, "..")

const listTestFiles = (folder: string, found: string[] = []): string[] => {
  for (const name of readdirSync(path.join(ROOT, folder))) {
    const relative = `${folder}/${name}`
    if (name === "fixtures" || name === "node_modules") continue
    if (statSync(path.join(ROOT, relative)).isDirectory()) listTestFiles(relative, found)
    else if (name.endsWith(".ts")) found.push(relative)
  }
  return found.sort()
}

const read = (file: string): string => readFileSync(path.join(ROOT, file), "utf8")

describe("this repository's tests", () => {
  const files = listTestFiles("test")

  it("reads every test file", () => {
    expect(files.length).toBeGreaterThanOrEqual(384)
    expect(files).toContain("test/write-file-atomic.test.ts")
  })

  it("lists every platform skip in test/platform-skips.json, and nothing the source no longer has", () => {
    const found = files.flatMap((file) => listSkipSites(file, read(file)))
    const list = JSON.parse(read("test/platform-skips.json")) as {
      sites: { file: string; line: number; condition: string; posix: string }[]
    }
    expect(found.map((site) => `${site.file}:${String(site.line)} ${site.condition}`)).toEqual(
      list.sites.map((site) => `${site.file}:${String(site.line)} ${site.condition}`),
    )
    for (const site of list.sites) expect(site.posix.length).toBeGreaterThan(20)
    expect(readSites(ROOT).problems).toEqual([])
  })

  it("has no test that returns, continues or asserts only on some platforms", () => {
    expect(files.flatMap((file) => listPlatformConditionals(file, read(file)))).toEqual([])
  })
})

describe("listSkipSites()", () => {
  it("finds a test's and a suite's platform skip, with the lines it covers, and leaves other skips", () => {
    const text = [
      'it.skipIf(process.platform === "win32")("a", () => {',
      "  expect(1).toBe(1)",
      "})",
      'describe.skipIf(process.platform === "win32").each([1, 2])("b %s", () => {',
      '  it("c", () => {})',
      "})",
      'it.runIf(os.platform() !== "win32")("d", () => {})',
      "it.skipIf(!process.env.CI)('e', () => {})",
      'it.skip("f", () => {})',
    ].join("\n")
    expect(listSkipSites("t.ts", text)).toEqual([
      {
        file: "t.ts",
        line: 1,
        condition: 'process.platform === "win32"',
        ranges: [{ start: 1, end: 3 }],
      },
      {
        file: "t.ts",
        line: 4,
        condition: 'process.platform === "win32"',
        ranges: [{ start: 4, end: 6 }],
      },
      {
        file: "t.ts",
        line: 7,
        condition: 'os.platform() !== "win32"',
        ranges: [{ start: 7, end: 7 }],
      },
    ])
  })

  it("lists a skip held in a constant at its declaration, covering every call of it", () => {
    const text = [
      'const isWindows = process.platform === "win32"',
      "const posixOnly = it.skipIf(isWindows)",
      'posixOnly("a", () => {',
      "})",
      'it("b", () => {})',
      'posixOnly("c", () => {})',
    ].join("\n")
    expect(listSkipSites("t.ts", text)).toEqual([
      {
        file: "t.ts",
        line: 2,
        condition: "isWindows",
        ranges: [
          { start: 3, end: 4 },
          { start: 6, end: 6 },
        ],
      },
    ])
  })

  it("finds a skip whose condition is a name the file derives from the platform", () => {
    const text = [
      'const onWindows = process.platform === "win32"',
      'it.skipIf(onWindows)("a", () => {})',
    ].join("\n")
    expect(listSkipSites("t.ts", text).map((site) => site.line)).toEqual([2])
  })
})

describe("listPlatformConditionals()", () => {
  it("finds a return, a continue and an assertion that only some platforms reach, through derived names too", () => {
    const text = [
      'if (process.platform === "win32") return',
      "for (const x of xs) { if (isWindows) continue }",
      'if (process.platform !== "win32") expect(mode).not.toBe(0)',
      "IS_POSIX && expect(a).toBe(b)",
      'const v = os.platform() === "linux" ? expect(a).toBe(b) : undefined',
      "if (process.getuid?.() === 0) { return }",
      "if (isPosix) { doThing() } else { expect(x).toBe(1) }",
      'if (platform() === "darwin") return',
    ].join("\n")
    expect(listPlatformConditionals("t.ts", text).map((found) => found.line)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ])
  })

  it("follows the names a file derives from the platform with a comparison, but not a value chosen by platform", () => {
    const text = [
      'const onWindows = process.platform === "win32"',
      "const posix = !onWindows",
      "if (onWindows) return",
      "if (posix) expect(a).toBe(b)",
      'const NPM = process.platform === "win32" ? "npm.cmd" : "npm"',
      "if (out.includes(NPM)) expect(a).toBe(b)",
    ].join("\n")
    expect(listPlatformConditionals("t.ts", text).map((found) => found.line)).toEqual([3, 4])
  })

  it("leaves the platform as data: a spawn option, a file name, a setup branch, a value a test expects", () => {
    const text = [
      'spawnSync("npm", ["run"], { shell: process.platform === "win32" })',
      'const HOST = process.platform === "win32" ? "win32" : "linux"',
      'if (process.platform === "win32") { writeFileSync(a, b) } else { chmodSync(a, 0o755) }',
      "expect(environment.platform).toBe(process.platform)",
      'it.skipIf(process.platform === "win32")("a", () => {})',
      "const x = vendor.platform()",
    ].join("\n")
    expect(listPlatformConditionals("t.ts", text)).toEqual([])
  })
})

describe("checkReport()", () => {
  const SITES: FoundSite[] = [
    { file: "test/a.test.ts", line: 10, condition: "c", ranges: [{ start: 10, end: 20 }] },
    { file: "test/b.test.ts", line: 3, condition: "c", ranges: [{ start: 5, end: 6 }] },
  ]
  const root = path.resolve("/repo")
  const getReport = (tests: { file: string; status: string; line?: number }[]): VitestReport => ({
    testResults: [...new Set(tests.map((test) => test.file))].map((file) => ({
      name: path.join(root, file),
      assertionResults: tests
        .filter((test) => test.file === file)
        .map((test, index) => ({
          fullName: `t${String(index)}`,
          status: test.status,
          ...(test.line === undefined ? {} : { location: { line: test.line, column: 3 } }),
        })),
    })),
  })

  it("passes a Windows run that skipped inside every listed site and nowhere else", () => {
    const report = getReport([
      { file: "test/a.test.ts", status: "skipped", line: 12 },
      { file: "test/a.test.ts", status: "passed", line: 30 },
      { file: "test/b.test.ts", status: "skipped", line: 5 },
    ])
    expect(checkReport({ report, sites: SITES, platform: "win32", root })).toEqual([])
  })

  it("names a Windows skip no site covers, a site that skipped nothing, and a skip with no line", () => {
    const report = getReport([
      { file: "test/a.test.ts", status: "skipped", line: 25 },
      { file: "test/a.test.ts", status: "pending" },
      { file: "test/b.test.ts", status: "passed", line: 5 },
    ])
    expect(checkReport({ report, sites: SITES, platform: "win32", root })).toEqual([
      'test/a.test.ts:25: "t0" was skipped, but no site in test/platform-skips.json covers it. List the site with the POSIX behaviour it needs, or let the test run.',
      'test/a.test.ts: "t1" was skipped and the report gives no line; set test.includeTaskLocation in vitest.config.ts.',
      "test/a.test.ts:10: the listed site skipped no test on Windows; remove it from test/platform-skips.json, or find why it ran.",
      "test/b.test.ts:3: the listed site skipped no test on Windows; remove it from test/platform-skips.json, or find why it ran.",
    ])
  })

  it("refuses any skip on a platform other than Windows, and passes a run that skipped nothing", () => {
    const skipped = getReport([{ file: "test/a.test.ts", status: "todo", line: 12 }])
    expect(checkReport({ report: skipped, sites: SITES, platform: "linux", root })).toEqual([
      'test/a.test.ts: "t0" was skipped on linux; only a Windows run may skip a test.',
    ])
    const clean = getReport([{ file: "test/a.test.ts", status: "passed", line: 12 }])
    expect(checkReport({ report: clean, sites: SITES, platform: "darwin", root })).toEqual([])
  })
})
