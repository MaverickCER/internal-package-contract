import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { IPC_ERRORS } from "../scripts/errors/catalog.mjs"
import {
  getCellText,
  PAGES_DIRECTORY,
  getPageDrift,
  planPages,
  run,
  getTableLines,
  writePages,
} from "../scripts/errors/render.mjs"
import { getSourceRoot } from "./support/source-root.js"

const ROOT = path.resolve(import.meta.dirname, "..")

// error-cap's ErrorCategory: src/types/types.ts:7, and the CATEGORY pattern
// at src/definitions/definitions.ts:29. A custom `owner:name` category is also allowed there; IPC uses none.
const ERROR_CAP_CATEGORIES = [
  "validation",
  "authentication",
  "authorization",
  "payment",
  "network",
  "database",
  "timeout",
  "cancellation",
  "configuration",
  "conflict",
  "not-found",
  "rate-limit",
  "resource-exhausted",
  "unavailable",
  "integrity",
  "serialization",
  "runtime",
  "unknown",
]

// error-cap's TROUBLESHOOTING_ACTIONS: src/types/types.ts:65.
const ERROR_CAP_ACTIONS = [
  "retry",
  "retry-later",
  "wait",
  "fix-input",
  "check-connection",
  "sign-in",
  "use-another-method",
  "contact-support",
]

// error-cap's code grammar and limits: SEGMENT at src/definitions/definitions.ts:28, MAX_NAMESPACE (32) and
// MAX_CODE (64) at lines 89 and 90; the text limit of 2000 characters at line 532; the retry rules at line 113.
const SEGMENT = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/
const MAX_NAMESPACE = 32
const MAX_CODE = 64
const MAX_TEXT = 2000
const REASON = /^[a-z0-9][a-z0-9._-]*$/

const ENTRIES = Object.entries(IPC_ERRORS.errors)
const INVENTORY = readFileSync(path.join(ROOT, "specs", "errors-inventory.md"), "utf8")

describe("the error catalog", () => {
  it("has the namespace, docsBase and owner of defineErrors", () => {
    expect(IPC_ERRORS.namespace).toBe("INTERNAL_PACKAGE_CONTRACT")
    expect(IPC_ERRORS.namespace.length).toBeLessThanOrEqual(MAX_NAMESPACE)
    expect(IPC_ERRORS.namespace).toMatch(SEGMENT)
    expect(IPC_ERRORS.docsBase).toBe(
      "https://maverickcer.github.io/internal-package-contract/errors",
    )
    expect(IPC_ERRORS.owner).toBe("internal-package-contract")
  })

  it("lists at least one error", () => {
    expect(ENTRIES.length).toBeGreaterThan(0)
  })

  it.each(ENTRIES)(
    "%s has every required field, with a category and an action error-cap knows",
    (code, entry) => {
      expect(ERROR_CAP_CATEGORIES).toContain(entry.category)
      for (const text of [entry.publicMessage, entry.developerFix]) {
        expect(typeof text).toBe("string")
        expect(text.trim()).toBe(text)
        expect(text.length).toBeGreaterThan(0)
        expect(text.length).toBeLessThanOrEqual(MAX_TEXT)
        // ASCII only, so the generated pages are the same bytes on every machine.
        expect(text).toMatch(/^[\u0020-\u007e]*$/)
      }
      expect(entry.troubleshooting).not.toBeUndefined()
      if (entry.troubleshooting !== null) {
        expect(ERROR_CAP_ACTIONS).toContain(entry.troubleshooting.action)
        expect(entry.troubleshooting.text.length).toBeGreaterThan(0)
        expect(entry.troubleshooting.text.length).toBeLessThanOrEqual(MAX_TEXT)
      }
      if (entry.retry !== undefined) {
        expect([true, false, "unknown"]).toContain(entry.retry.retryable)
        if (entry.retry.reason !== undefined) {
          expect(entry.retry.reason).toMatch(REASON)
          expect(entry.retry.reason.length).toBeLessThanOrEqual(100)
        }
      }
      if (entry.httpStatus !== undefined) {
        expect(Number.isInteger(entry.httpStatus)).toBe(true)
        expect(entry.httpStatus).toBeGreaterThanOrEqual(100)
        expect(entry.httpStatus).toBeLessThanOrEqual(599)
      }
      expect(code.length).toBeGreaterThan(0)
    },
  )

  it("keeps the developer fix more than a restatement of the message", () => {
    for (const [code, entry] of ENTRIES) {
      expect(entry.developerFix, code).not.toBe(entry.publicMessage)
    }
  })

  it("names every code in UPPER_SNAKE and no code twice", () => {
    const codes = Object.keys(IPC_ERRORS.errors)
    for (const code of codes) {
      expect(code).toMatch(SEGMENT)
      expect(code.length).toBeLessThanOrEqual(MAX_CODE)
    }
    expect(new Set(codes).size).toBe(codes.length)
    // Object keys cannot repeat in a finished object, so the source text is read for a repeated key.
    const source = readFileSync(
      path.join(getSourceRoot(ROOT), "scripts", "errors", "catalog.mjs"),
      "utf8",
    )
    const declared = [...source.matchAll(/^ {4}([A-Z][A-Z0-9_]*): \{$/gm)].map((match) => match[1])
    expect(declared).toEqual(codes)
  })

  it("sets no two entries to the same public message", () => {
    const messages = ENTRIES.map(([, entry]) => entry.publicMessage)
    expect(new Set(messages).size).toBe(messages.length)
  })
})

describe("the inventory", () => {
  const prefix = `${IPC_ERRORS.namespace}.`
  const named = [
    ...new Set(
      [...INVENTORY.matchAll(new RegExp(`\`${prefix}([A-Z0-9_]+)\``, "g"))].map(
        (match) => match[1],
      ),
    ),
  ]

  it("names at least one code", () => {
    expect(named.length).toBeGreaterThan(0)
  })

  it("names only codes the catalog has", () => {
    const missing = named.filter((code) => !Object.hasOwn(IPC_ERRORS.errors, code ?? ""))
    expect(missing).toEqual([])
  })

  it("names every code the catalog has", () => {
    const unnamed = Object.keys(IPC_ERRORS.errors).filter((code) => !named.includes(code))
    expect(unnamed).toEqual([])
  })

  it("maps consumer code to CORE.CALLBACK_FAILED and defines no IPC code for it", () => {
    expect(INVENTORY).toContain("CORE.CALLBACK_FAILED")
    expect(Object.keys(IPC_ERRORS.errors).filter((code) => /CALLBACK/.test(code))).toEqual([])
  })
})

describe("the error pages", () => {
  const planned = planPages()

  it("plans an index and one page per code, sorted by path", () => {
    expect(planned.map((page) => page.path)).toEqual(
      [
        "ERRORS.md",
        "errors.json",
        ...Object.keys(IPC_ERRORS.errors).map((code) => `${IPC_ERRORS.namespace}.${code}.md`),
      ].sort(),
    )
  })

  it("gives each page its code, category, message and fix", () => {
    for (const [code, entry] of ENTRIES) {
      const page = planned.find((each) => each.path === `${IPC_ERRORS.namespace}.${code}.md`)
      expect(page?.text).toContain(`# ${IPC_ERRORS.namespace}.${code}`)
      expect(page?.text).toContain(entry.category)
      expect(page?.text).toContain(entry.publicMessage)
      expect(page?.text).toContain(entry.developerFix)
      if (entry.troubleshooting !== null) expect(page?.text).toContain(entry.troubleshooting.text)
    }
  })

  it("names the import a package reads the catalog from, at the top of the index", () => {
    const index = planned.find((page) => page.path === "ERRORS.md")?.text ?? ""
    expect(index.split("\n").slice(0, 6).join("\n")).toContain(
      '`import { IPC_ERRORS } from "@maverickcer/internal-package-contract/errors"`',
    )
  })

  it("lists every code in the index, each linking to its page", () => {
    const index = planned.find((page) => page.path === "ERRORS.md")?.text ?? ""
    for (const code of Object.keys(IPC_ERRORS.errors)) {
      const full = `${IPC_ERRORS.namespace}.${code}`
      expect(index).toContain(`[${full}](${full}.md)`)
    }
  })

  it("write errors.json in the shape of error-cap's report, one entry per code", () => {
    const report = JSON.parse(planned.find((page) => page.path === "errors.json")?.text ?? "{}")
    expect(report.package).toBe("internal-package-contract")
    expect(report.errors.map((e: { code: string }) => e.code)).toEqual(
      Object.keys(IPC_ERRORS.errors)
        .sort()
        .map((code) => `${IPC_ERRORS.namespace}.${code}`),
    )
    for (const e of report.errors) {
      expect(Object.keys(e).slice(0, 12)).toEqual([
        "code",
        "version",
        "category",
        "messageId",
        "level",
        "groups",
        "message",
        "troubleshooting",
        "userFixable",
        "retry",
        "parameters",
        "surfaces",
      ])
      expect(e.docs).toBe(`${IPC_ERRORS.docsBase}/${e.code}`)
    }
  })

  it("are current in docs/errors", () => {
    expect(getPageDrift(path.join(ROOT, PAGES_DIRECTORY), planned)).toEqual([])
  })

  it("are written and checked by the command", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ipc-errors-"))
    try {
      const out: string[] = []
      const err: string[] = []
      const io = {
        writeOut: (text: string) => out.push(text),
        writeError: (text: string) => err.push(text),
      }
      expect(run(["--check"], dir, io)).toBe(1)
      expect(err.join("")).toContain("missing ERRORS.md")
      expect(run(["--write"], dir, io)).toBe(0)
      expect(run(["--check"], dir, io)).toBe(0)
      const pages = path.join(dir, PAGES_DIRECTORY)
      writeFileSync(path.join(pages, "ERRORS.md"), "changed\n")
      writeFileSync(path.join(pages, "GONE.md"), "extra\n")
      err.length = 0
      expect(run(["--check"], dir, io)).toBe(1)
      expect(err.join("")).toContain("stale ERRORS.md")
      expect(err.join("")).toContain("extra GONE.md")
      expect(run(["--write"], dir, io)).toBe(0)
      expect(getPageDrift(pages, planned)).toEqual([])
      expect(run(["--unknown"], dir, io)).toBe(2)
      expect(run([], dir, io)).toBe(2)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("write into a folder that does not exist yet", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ipc-errors-"))
    try {
      const target = path.join(dir, "a", "b")
      mkdirSync(path.join(dir, "a"))
      expect(writePages(target, planned).length).toBe(planned.length)
      expect(getPageDrift(target, planned)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("lay out a table with padded columns, and escape a pipe in a cell", () => {
    expect(getTableLines(["A", "Bb"], [["xxxx", "y"]])).toEqual([
      "| A    | Bb  |",
      "| ---- | --- |",
      "| xxxx | y   |",
    ])
    expect(getCellText("a|b\nc")).toBe("a\\|b c")
  })
})
