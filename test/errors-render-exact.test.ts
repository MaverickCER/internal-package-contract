import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  PAGES_DIRECTORY,
  getPageDrift,
  planPages,
  run,
  writePages,
} from "../scripts/errors/render.mjs"

// Every form an entry may take, in a catalog of its own: the package's own errors use only some of them.
const CATALOG = {
  namespace: "DEMO",
  docsBase: "https://x.dev/errors//",
  owner: "demo",
  errors: {
    ZED: {
      category: "conflict",
      publicMessage: "Two | bars",
      troubleshooting: { action: "use-another-method", text: "Try the other." },
      developerFix: "Offer both.",
      retry: { retryable: true, reason: "it may pass" },
      httpStatus: 409,
    },
    BARE: { category: "internal", publicMessage: "It broke.", troubleshooting: null },
    INPUT: {
      category: "conflict",
      publicMessage: "Bad input.",
      troubleshooting: { action: "fix-input", text: "Fix it." },
      retry: { retryable: false, reason: "it is the same" },
    },
  },
}
// @ts-expect-error: the parameter is typed with the codes of this package's own catalog, not a demo's
const planCatalog = () => planPages(CATALOG)
const getText = (file: string) => planCatalog().find((page) => page.path === file)?.text

let cwd = ""
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-errors-exact-"))
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))

describe("planPages", () => {
  it("plans the index, the report and a page per code, sorted by path", () => {
    expect(planCatalog().map((page) => page.path)).toEqual([
      "DEMO.BARE.md",
      "DEMO.INPUT.md",
      "DEMO.ZED.md",
      "ERRORS.md",
      "errors.json",
    ])
  })

  it("shows on a page only what the entry states", () => {
    expect(getText("DEMO.BARE.md")).toBe(
      [
        "# DEMO.BARE",
        "",
        "Code: `DEMO.BARE`",
        "",
        "| Field      | Value     |",
        "| ---------- | --------- |",
        "| Category   | internal  |",
        "| Level      | error     |",
        "| Message    | It broke. |",
        "| Message id | demo.bare |",
        "| Retry      | unknown   |",
        "",
      ].join("\n"),
    )
    expect(getText("DEMO.ZED.md")).toBe(
      [
        "# DEMO.ZED",
        "",
        "Code: `DEMO.ZED`",
        "",
        "| Field       | Value       |",
        "| ----------- | ----------- |",
        "| Category    | conflict    |",
        "| Level       | warning     |",
        "| Message     | Two \\| bars |",
        "| Message id  | demo.zed    |",
        "| Retry       | true        |",
        "| HTTP status | 409         |",
        "",
        "## What the reader can do",
        "",
        "Try the other. (use-another-method)",
        "",
        "## What the developer does",
        "",
        "Offer both.",
        "",
      ].join("\n"),
    )
  })

  it("lists every code in the index", () => {
    const rows = getText("ERRORS.md")!
      .split("\n")
      .filter((line) => line.startsWith("| ["))
      .map((line) =>
        line
          .slice(2, -2)
          .split(/(?<!\\)\|/u)
          .map((cell) => cell.trim()),
      )
    const SURFACES = "thrown, returned, experienced"
    expect(rows).toEqual([
      [
        "[DEMO.BARE](DEMO.BARE.md)",
        "error",
        "internal",
        "demo.bare",
        "It broke.",
        "nothing",
        "",
        "no",
        "unknown",
        "",
        SURFACES,
      ],
      [
        "[DEMO.INPUT](DEMO.INPUT.md)",
        "info",
        "conflict",
        "demo.input",
        "Bad input.",
        "fix-input: Fix it.",
        "",
        "yes",
        "false",
        "",
        SURFACES,
      ],
      [
        "[DEMO.ZED](DEMO.ZED.md)",
        "warning",
        "conflict",
        "demo.zed",
        "Two \\| bars",
        "use-another-method: Try the other.",
        "Offer both.",
        "yes",
        "true",
        "",
        SURFACES,
      ],
    ])
  })

  it("reports every field, and a status only when the entry has one", () => {
    const shared = {
      version: 1,
      groups: [],
      parameters: {},
      surfaces: ["thrown", "returned", "experienced"],
      owner: "demo",
    }
    expect(JSON.parse(getText("errors.json")!)).toStrictEqual({
      package: "demo",
      errors: [
        {
          ...shared,
          code: "DEMO.BARE",
          category: "internal",
          messageId: "demo.bare",
          level: "error",
          message: "It broke.",
          troubleshooting: null,
          userFixable: false,
          retry: { retryable: "unknown" },
          docs: "https://x.dev/errors/DEMO.BARE",
        },
        {
          ...shared,
          code: "DEMO.INPUT",
          category: "conflict",
          messageId: "demo.input",
          level: "info",
          message: "Bad input.",
          troubleshooting: {
            id: "demo.input.troubleshooting",
            action: "fix-input",
            text: "Fix it.",
          },
          userFixable: true,
          retry: { retryable: false, reason: "it is the same" },
          docs: "https://x.dev/errors/DEMO.INPUT",
        },
        {
          ...shared,
          code: "DEMO.ZED",
          category: "conflict",
          messageId: "demo.zed",
          level: "warning",
          message: "Two | bars",
          troubleshooting: {
            id: "demo.zed.troubleshooting",
            action: "use-another-method",
            text: "Try the other.",
          },
          userFixable: true,
          retry: { retryable: true, reason: "it may pass" },
          developerFix: "Offer both.",
          httpStatus: 409,
          docs: "https://x.dev/errors/DEMO.ZED",
        },
      ],
    })
  })
})

describe("getPageDrift", () => {
  const PLANNED = [
    { path: "z.md", text: "z" },
    { path: "a.md", text: "a" },
  ]

  it("lists what is missing, stale or extra in one order", () => {
    writeFileSync(path.join(cwd, "z.md"), "old")
    writeFileSync(path.join(cwd, "b.md"), "b")
    expect(getPageDrift(cwd, PLANNED)).toEqual(["extra b.md", "missing a.md", "stale z.md"])
  })

  it("finds every page missing, and nothing extra, when there is no folder", () => {
    const folder = path.join(cwd, "none")
    expect(getPageDrift(folder, PLANNED)).toEqual(["missing a.md", "missing z.md"])
    expect(writePages(folder, PLANNED)).toEqual(["a.md", "z.md"])
    expect(getPageDrift(folder, PLANNED)).toEqual([])
  })
})

describe("the command", () => {
  const call = (...argv: string[]) => {
    const out: string[] = []
    const err: string[] = []
    const code = run(argv, cwd, {
      writeOut: (text) => out.push(text),
      writeError: (text) => err.push(text),
    })
    return { code, out, err }
  }
  const COUNT = String(planPages().length)

  it("takes exactly one of its two arguments", () => {
    for (const argv of [[], ["--other"], ["--check", "--write"], ["--write", "x"]])
      expect(call(...argv)).toEqual({
        code: 2,
        out: [],
        err: ["Usage: node scripts/errors/render.mjs --check | --write\n"],
      })
  })

  it("says how many pages it wrote and changed, and that they match", () => {
    expect(call("--write")).toEqual({
      code: 0,
      out: [`[errors] ${COUNT} pages written; ${COUNT} changed.\n`],
      err: [],
    })
    expect(call("--write").out).toEqual([`[errors] ${COUNT} pages written; 0 changed.\n`])
    expect(call("--check")).toEqual({
      code: 0,
      out: [`[errors] ${COUNT} pages match the catalog.\n`],
      err: [],
    })
  })

  it("lists each page that is out of date, and what to run", () => {
    call("--write")
    const folder = path.join(cwd, PAGES_DIRECTORY)
    mkdirSync(folder, { recursive: true })
    writeFileSync(path.join(folder, "a.md"), "a")
    writeFileSync(path.join(folder, "ERRORS.md"), "old")
    expect(call("--check")).toEqual({
      code: 1,
      out: [],
      err: [
        "[errors] docs/errors/ is out of date:\n- extra a.md\n- stale ERRORS.md\nRun `npm run errors:render` and commit the result.\n",
      ],
    })
  })
})
