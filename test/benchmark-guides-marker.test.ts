// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { CANONICAL_DIR, GUIDES, compareGuides, syncGuides } from "../scripts/benchmark-guides.mjs"
import { inspectManaged } from "../scripts/managed-files/inspect.mjs"

const PACKAGE_ROOT = path.resolve(import.meta.dirname, "..")
const MARKER = "<!-- Managed by internal-package-contract."

let cwd: string
beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-guides-marker-"))
  mkdirSync(path.join(cwd, "benchmarks"))
  writeFileSync(
    path.join(cwd, "package.json"),
    JSON.stringify({
      name: "@acme/kit",
      repository: "github:acme/kit",
      "internal-package-contract": { copies: ["writing-benchmarks", "reading-benchmarks"] },
    }),
  )
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))

const getGuideAt = (guide: string) => readFileSync(path.join(cwd, "benchmarks", guide), "utf8")

describe("the benchmark guides a package carries", () => {
  it.each(GUIDES)(
    "writes %s with the managed marker first, naming its source in the standard",
    (guide) => {
      syncGuides(cwd)
      const [first, blank] = getGuideAt(guide).split("\n")
      expect(first?.startsWith(MARKER)).toBe(true)
      expect(first).toContain(`template/benchmarks/${guide}`)
      expect(blank).toBe("")
    },
  )

  it("reads a copy without the marker as one that differs, so sync puts the marker in", () => {
    for (const guide of GUIDES)
      writeFileSync(
        path.join(cwd, "benchmarks", guide),
        readFileSync(path.join(CANONICAL_DIR, guide), "utf8"),
      )
    expect(compareGuides(cwd).differing).toEqual([...GUIDES])
  })

  it("wants the same text from sync as from BenchmarkGuides, so the two never disagree", () => {
    syncGuides(cwd)
    const states = inspectManaged({
      cwd,
      packageRoot: PACKAGE_ROOT,
      pins: { ipcRef: "v0.22.0", ipcSha: "0".repeat(40) },
    })
      .filter((entry) => entry.to.startsWith("benchmarks/"))
      .map((entry) => [entry.to, entry.state])
    expect(states).toEqual(GUIDES.map((guide) => [`benchmarks/${guide}`, "current"]))
  })
})
