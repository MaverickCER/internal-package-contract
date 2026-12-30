// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  UNVERIFIED_CALLERS,
  UNVERIFIED_CODES,
  getIsReleaseRun,
  createUnverifiedResult,
} from "../checks/unverified.js"
import { NOT_VERIFIED, classifyResult } from "../scripts/contract-report.mjs"
import { getSourceRoot } from "./support/source-root.js"

// The calls are found in the source text, so the tests need the text as it was written.
const CHECKS_DIR = path.join(getSourceRoot(), "checks")

/** Every `createUnverifiedResult({ ... })` call in checks/, with the literal `check` and `code` it passes. */
function getCalls() {
  const found: { file: string; check: string | undefined; code: string | undefined }[] = []
  for (const name of readdirSync(CHECKS_DIR).filter((file) => file.endsWith(".ts"))) {
    if (name === "unverified.ts") continue
    const text = readFileSync(path.join(CHECKS_DIR, name), "utf8")
    // A call through a variable (`createUnverifiedResult(input)`) could hide its check and code, so every call must be literal.
    const every = [...text.matchAll(/\bcreateUnverifiedResult\(/gu)].length
    const literal = [...text.matchAll(/\bcreateUnverifiedResult\(\{/gu)].length
    if (every !== literal) found.push({ file: name, check: undefined, code: undefined })
    for (const match of text.matchAll(/\bcreateUnverifiedResult\(\{/gu)) {
      // The call's own object: up to the first `})` after it, which no argument in these checks contains.
      const body = text.slice(match.index, text.indexOf("})", match.index))
      found.push({
        file: name,
        check: /\bcheck:\s*"([^"]+)"/u.exec(body)?.[1],
        code: /\bcode:\s*"([^"]+)"/u.exec(body)?.[1],
      })
    }
  }
  return found
}

afterEach(() => {
  vi.unstubAllEnvs()
})

/**
 * Every literal call in checks/, frozen here as file:check:code. The comparison with UNVERIFIED_CALLERS below is
 * derived from the code; this list is not, so a parser that finds too few or too many calls fails even when the
 * registry changed with it. A new or removed call updates this list in the same change.
 */
const FROZEN_CALLS = [
  "docs-links.ts:DocsLinks:own-repository",
  "docs-links.ts:DocsLinks:rate-limited",
  "sibling-ranges.ts:SiblingRanges:registry-unreachable",
]

describe("unverified", () => {
  it("finds exactly the frozen call sites in checks/", () => {
    expect(
      getCalls()
        .map((call) => `${call.file}:${String(call.check)}:${String(call.code)}`)
        .sort(),
    ).toEqual(FROZEN_CALLS)
  })

  it("is called only by the allowed checks, each with a literal check and one of its own codes", () => {
    const found = getCalls()
    for (const call of found) {
      expect(
        call.check,
        `${call.file}: call createUnverifiedResult({ check: "<Id>", code: "<code>", ... }) with literals`,
      ).toBeDefined()
      expect(
        call.code,
        `${call.file}: call createUnverifiedResult({ check: "<Id>", code: "<code>", ... }) with literals`,
      ).toBeDefined()
      const allowed: readonly string[] = UNVERIFIED_CALLERS[call.check ?? ""] ?? []
      expect(
        allowed,
        `${call.file}: ${String(call.check)} may not use ${String(call.code)}`,
      ).toContain(call.code)
    }
    // Every allowed check and code is used by exactly one literal call, so no caller or code lingers unused.
    expect(found.map((call) => `${String(call.check)}:${String(call.code)}`).sort()).toEqual(
      Object.entries(UNVERIFIED_CALLERS)
        .flatMap(([check, codes]) => codes.map((code) => `${check}:${code}`))
        .sort(),
    )
  })

  it("has exactly the codes its callers use, so a code with no caller cannot linger", () => {
    const used = new Set(Object.values(UNVERIFIED_CALLERS).flat())
    expect([...used].sort()).toEqual([...UNVERIFIED_CODES].sort())
  })

  it("builds the not-verified marker in one place: no check writes it by hand", () => {
    for (const name of readdirSync(CHECKS_DIR).filter((file) => file.endsWith(".ts"))) {
      if (name === "unverified.ts") continue
      const text = readFileSync(path.join(CHECKS_DIR, name), "utf8")
      expect(text.includes("NOT_VERIFIED") || text.includes(NOT_VERIFIED), name).toBe(false)
    }
  })

  it("is its own class outside a release run, and a fail in one", () => {
    const input = {
      check: "SiblingRanges",
      code: "registry-unreachable",
      rationale: "x was not checked.",
    } as const
    const outside = createUnverifiedResult({ ...input, env: {} })
    expect(outside.rationale).toBe(
      `${NOT_VERIFIED}registry-unreachable): SiblingRanges: x was not checked. Run the check again once the service answers; a release run fails on this.`,
    )
    expect(classifyResult(outside)).toBe("unverified")
    const release = createUnverifiedResult({ ...input, env: { IPC_RELEASE: "1" } })
    expect(release.outcome).toBe("fail")
    expect(classifyResult(release)).toBe("fail")
  })

  it("reads the mode from the passed env only", () => {
    vi.stubEnv("IPC_RELEASE", "1")
    expect(getIsReleaseRun({})).toBe(false)
    expect(getIsReleaseRun({ IPC_RELEASE: "true" })).toBe(false)
    expect(getIsReleaseRun({ IPC_RELEASE: "1" })).toBe(true)
  })
})
