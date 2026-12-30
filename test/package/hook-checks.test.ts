/**
 * No test checks its setup where a failure reports its tests as skipped: a require helper never runs in `beforeAll`,
 * and nothing asserts or throws in one (test/support/hook-checks.ts). Shared, byte for byte, by every package that
 * adopts it. The package's own settings are hook-checks.allow.json beside this file: `requireCalls`, its require helpers
 * (default requireBuilt and requireInstalled), and `requirePlacements` and `beforeAllChecks`, the exact report lines it
 * allows. An allowed line that no longer occurs fails too, so the list never goes stale.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"

import {
  DEFAULT_REQUIRE_CALLS,
  listBeforeAllChecks,
  listRequirePlacements,
  listSources,
} from "../support/hook-checks.js"

const ROOT = path.resolve(import.meta.dirname, "../..")

const SETTINGS = JSON.parse(
  readFileSync(path.join(import.meta.dirname, "hook-checks.allow.json"), "utf8"),
) as Record<string, unknown>

/** A list of strings from the settings, or `fallback` when the key is absent; anything else fails the file. */
function readList(key: string, fallback: readonly string[]): readonly string[] {
  const value = SETTINGS[key] ?? fallback
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new Error(`hook-checks.allow.json: ${key} must be a list of strings`)
  }
  return value as readonly string[]
}

const REQUIRE_CALLS = readList("requireCalls", DEFAULT_REQUIRE_CALLS)
const SOURCES = listSources(ROOT)

/** The lines `read` reports over every source, less the allowed ones, and the allowed lines it no longer reports. */
function findUnexpected(
  read: (file: string, source: string) => string[],
  keep: (line: string) => boolean,
  allowed: readonly string[],
): { found: string[]; stale: string[] } {
  const lines = SOURCES.flatMap((file) =>
    read(file, readFileSync(path.join(ROOT, file), "utf8")),
  ).filter(keep)
  return {
    found: lines.filter((line) => !allowed.includes(line)),
    stale: allowed.filter((line) => !lines.includes(line)),
  }
}

describe("the package's hook checks", () => {
  it("name only known settings", () => {
    const known = ["requireCalls", "requirePlacements", "beforeAllChecks"]
    expect(Object.keys(SETTINGS).filter((key) => !known.includes(key))).toEqual([])
  })

  it("read the test sources, and more than none", () => {
    expect(SOURCES.length).toBeGreaterThan(0)
  })

  it("never call a require helper in beforeAll, where a throw reports the tests as skipped", () => {
    const { found, stale } = findUnexpected(
      (file, source) => listRequirePlacements(file, source, REQUIRE_CALLS),
      (line) => !/ in (describe|beforeEach|it|test)$/.test(line),
      readList("requirePlacements", []),
    )
    expect(found, found.join("\n")).toEqual([])
    expect(stale, stale.join("\n")).toEqual([])
  })

  it("never check anything in beforeAll, where a failed check also reports the tests as skipped", () => {
    const { found, stale } = findUnexpected(
      listBeforeAllChecks,
      () => true,
      readList("beforeAllChecks", []),
    )
    expect(found, found.join("\n")).toEqual([])
    expect(stale, stale.join("\n")).toEqual([])
  })
})

describe("listRequirePlacements", () => {
  it.each([
    {
      name: "a default helper in beforeAll",
      source: 'describe("d", () => { beforeAll(() => { requireBuilt(["dist"], "b") }) })',
      calls: DEFAULT_REQUIRE_CALLS,
      want: ["x.ts:1: requireBuilt in beforeAll"],
    },
    {
      name: "a helper in a table test",
      source: 'it.each([1])("t %s", () => { requireBuilt(["dist"], "b") })',
      calls: DEFAULT_REQUIRE_CALLS,
      want: ["x.ts:1: requireBuilt in it"],
    },
    {
      name: "a helper in an inline callback of a describe body",
      source: 'describe("e", () => { rows.forEach(() => requireInstalled("examples/a")) })',
      calls: DEFAULT_REQUIRE_CALLS,
      want: ["x.ts:1: requireInstalled in describe"],
    },
    {
      name: "a package helper named in requireCalls",
      source: 'describe("d", () => { beforeAll(() => { requireEnv("URL", "h") }) })',
      calls: [...DEFAULT_REQUIRE_CALLS, "requireEnv"],
      want: ["x.ts:1: requireEnv in beforeAll"],
    },
    {
      name: "a helper requireCalls does not name",
      source: 'describe("d", () => { beforeAll(() => { requireEnv("URL", "h") }) })',
      calls: DEFAULT_REQUIRE_CALLS,
      want: [],
    },
  ])("reports $name", ({ source, calls, want }) => {
    expect(listRequirePlacements("x.ts", source, calls)).toEqual(want)
  })
})

describe("listBeforeAllChecks", () => {
  it.each([
    {
      name: "an expect in beforeAll inside a describe, once per chain",
      source:
        'describe("d", () => {\n  beforeAll(() => {\n    expect(existsSync("dist"), "build first").toBe(true)\n  })\n})',
      want: ["x.ts:3: expect in beforeAll"],
    },
    {
      name: "assert.ok and expect.soft in Playwright's test.beforeAll",
      source:
        "test.beforeAll(async () => {\n  assert.ok(ready)\n  expect.soft(ready).toBe(true)\n})",
      want: ["x.ts:2: assert in beforeAll", "x.ts:3: expect in beforeAll"],
    },
    {
      name: "an expect in a callback written inline in beforeAll",
      source: "beforeAll(() => {\n  files.forEach((f) => expect(f).toBeTruthy())\n})",
      want: ["x.ts:2: expect in beforeAll"],
    },
    {
      name: "an expect in a waitFor callback in beforeAll",
      source:
        "beforeAll(async () => {\n  await vi.waitFor(() => expect(process.exitCode).toBe(3))\n})",
      want: ["x.ts:2: expect in beforeAll"],
    },
    {
      name: "a throw in beforeAll",
      source: 'beforeAll(() => {\n  if (!ok) throw new Error("dist/ is not built")\n})',
      want: ["x.ts:2: throw in beforeAll"],
    },
    {
      name: "a .ts file read as TypeScript, where a generic arrow is not JSX",
      source: "const id = <T>(value: T): T => value\nbeforeAll(() => { expect(id(1)).toBe(1) })",
      want: ["x.ts:2: expect in beforeAll"],
    },
    {
      name: "nothing in it, beforeEach, afterAll or a helper declared outside the hook",
      source: [
        'it("t", () => {\n  expect(1).toBe(1)\n})',
        "beforeEach(() => {\n  expect(1).toBe(1)\n})",
        "afterAll(() => {\n  expect(left).toEqual([])\n})",
        "function check(): void {\n  expect(2).toBe(2)\n}",
        "beforeAll(() => {\n  check()\n})",
      ].join("\n"),
      want: [],
    },
  ])("reports $name", ({ source, want }) => {
    expect(listBeforeAllChecks("x.ts", source)).toEqual(want)
  })
})

describe("listSources", () => {
  it("reads test/ only, never a fixtures or node_modules folder, and never follows a link", () => {
    const tree = mkdtempSync(path.join(tmpdir(), "hook-checks-"))
    try {
      for (const file of [
        "test/a.test.ts",
        "test/support/b.ts",
        "test/c.test.tsx",
        "test/fixtures/sample.test.ts",
        "test/x/node_modules/pkg/index.ts",
        "examples/app/d.test.ts",
        "outside/e.test.ts",
      ]) {
        mkdirSync(path.join(tree, path.dirname(file)), { recursive: true })
        writeFileSync(path.join(tree, file), "")
      }
      // A linked folder is not read: a reader that followed links would list test/linked/e.test.ts, and one pointing
      // back up the tree would loop. "junction" lets Windows make the link without elevation.
      symlinkSync(path.join(tree, "outside"), path.join(tree, "test", "linked"), "junction")
      expect(listSources(tree)).toEqual(["test/a.test.ts", "test/c.test.tsx", "test/support/b.ts"])
    } finally {
      rmSync(tree, { recursive: true, force: true })
    }
  })
})
