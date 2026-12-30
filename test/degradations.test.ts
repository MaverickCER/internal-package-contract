// Every way a check can say "I could not run here" is listed in EXCEPTIONS.md, and every one fails a strict run
// (the CI default) until a record accepts it. ASVS 5.0 16.5.3: a check that could not run never passes by default.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { judgeDegradation } from "../checks/environment-exceptions.js"
import { buildReport, classifyResult } from "../scripts/contract-report.mjs"
import { getSourceRoot } from "./support/source-root.js"

// The calls are found in the checks' source text, so the tests need the text as it was written.
const ROOT = getSourceRoot(path.resolve(import.meta.dirname, ".."))
const EMPTY = mkdtempSync(path.join(tmpdir(), "ipc-degradations-"))
afterAll(() => rmSync(EMPTY, { recursive: true, force: true }))

/** The `Check:code` ids EXCEPTIONS.md lists under "The codes in use", a sample URL standing in for `<url>`. */
function getListed(): [string, string][] {
  const text = readFileSync(path.join(ROOT, "EXCEPTIONS.md"), "utf8")
  const start = text.indexOf("The codes in use:")
  const section = text.slice(start, text.indexOf("\n\n", text.indexOf("\n- ", start)))
  return [...section.matchAll(/`([A-Za-z]+):([^`]+)`/gu)].map(([, check, code]) => [
    check!,
    code === "<url>" ? "https://example.com/gone" : code!,
  ])
}

/** Each check file that calls `judgeDegradation`, by the check name it passes. */
function getCallers(): Map<string, string> {
  const found = new Map<string, string>()
  for (const name of readdirSync(path.join(ROOT, "checks"))) {
    if (!name.endsWith(".ts") || name === "environment-exceptions.ts") continue
    const text = readFileSync(path.join(ROOT, "checks", name), "utf8")
    if (!text.includes("judgeDegradation(")) continue
    for (const [, check] of text.matchAll(/judgeDegradation\(\{\s*check: "([A-Za-z]+)"/gu))
      found.set(check!, text)
  }
  return found
}

/**
 * Every `judgeDegradation({ check: ... })` call in checks/, frozen here as file:check, one entry per call. getCallers
 * keeps one text per check; this list counts the calls themselves, so a parser that finds too few or too many fails.
 */
const FROZEN_CALLS = [
  "accessibility.ts:Accessibility",
  "accessibility.ts:Accessibility",
  "behavior-changes.ts:BehaviorChanges",
  "branch-protection.ts:BranchProtection",
  "code-scanning.ts:CodeScanning",
  "coderabbitai.ts:CodeRabbit",
  "commits.ts:Commits",
  "commits.ts:Commits",
  "docs-links.ts:DocsLinks",
  "packed-consumer.ts:PackedConsumer",
  "quick-start.ts:QuickStart",
  "security-socket.ts:SecuritySocket",
  "update-frames.ts:UpdateFrames",
]

describe("degradations", () => {
  it("finds exactly the frozen judgeDegradation call sites in checks/", () => {
    const sites: string[] = []
    for (const name of readdirSync(path.join(ROOT, "checks")).sort()) {
      if (!name.endsWith(".ts") || name === "environment-exceptions.ts") continue
      const text = readFileSync(path.join(ROOT, "checks", name), "utf8")
      for (const [, check] of text.matchAll(/judgeDegradation\(\{\s*check: "([A-Za-z]+)"/gu))
        sites.push(`${name}:${check!}`)
    }
    expect(sites.sort()).toEqual(FROZEN_CALLS)
  })

  it("lists a code for every check that can degrade, and only codes those checks can report", () => {
    const codes = getListed()
    const files = getCallers()
    expect(codes.length).toBeGreaterThan(10)
    expect([...new Set(codes.map(([check]) => check))].sort()).toEqual([...files.keys()].sort())
    for (const [check, code] of codes) {
      if (check === "DocsLinks") continue
      expect(files.get(check), `${check}:${code}`).toContain(`"${code}"`)
    }
    // A literal code passed to degraded() is one the list names. An unverified() call is not a degradation
    // (checks/unverified.ts), so its code is left out.
    for (const [check, text] of files) {
      const degradedOnly = text.replaceAll(/\bcreateUnverifiedResult\(\{[\s\S]*?\}\)/gu, "")
      for (const [, code] of degradedOnly.matchAll(/\bcode: "([a-z-]+)"/gu)) {
        expect(codes, `${check}:${code!}`).toContainEqual([check, code])
      }
    }
  })

  it("fails a strict run on every listed code that has no record, and only warns outside one", async () => {
    for (const [check, code] of getListed()) {
      const result = await judgeDegradation({ check, code, rationale: "test", cwd: EMPTY })
      expect(classifyResult(result), `${check}:${code}`).toBe("unexcepted")
      const report = (strict: boolean) =>
        buildReport({
          results: { [check]: result },
          evidenceChecks: {},
          skipped: [],
          strict,
          generatedAt: "2026-01-01T00:00:00.000Z",
        }).passed
      expect(report(true), `${check}:${code} under --strict`).toBe(false)
      expect(report(false), `${check}:${code} without --strict`).toBe(true)
    }
  })
})
