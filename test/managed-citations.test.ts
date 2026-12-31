// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { COPIES, MANAGED } from "../scripts/managed-files/inspect.mjs"

const REPO_ROOT = path.resolve(import.meta.dirname, "..")

// A file this package writes into a consumer is read there as the consumer's own. A consumer's decision-record test
// reads "ADR 11", "ADR-0011" or "0011-name.md" as a citation of its own record, which it does not have, and fails.
// These are the patterns env-cap's test/docs/adr-citations.test.ts (sha256 4efd256e…) uses.
const CONSUMER_CITATIONS = [
  /\bADRs?\s+\d+/gu,
  /\bADR-\d+/gu,
  /\b\d{4}-[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.md\b/gu,
]
const getCitationsIn = (text: string) =>
  CONSUMER_CITATIONS.flatMap((pattern) => [...text.matchAll(pattern)].map((m) => m[0]))

/** Every file this package syncs, scaffolds or carries into a consumer. */
const getManagedFiles = () => {
  const files = new Set<string>(
    [...MANAGED, ...COPIES].map((entry: { from: string }) => entry.from),
  )
  const walk = (rel: string) => {
    for (const name of readdirSync(path.join(REPO_ROOT, rel))) {
      const next = path.join(rel, name)
      if (statSync(path.join(REPO_ROOT, next)).isDirectory()) walk(next)
      else files.add(next.split(path.sep).join("/"))
    }
  }
  walk("template")
  walk("runtime")
  return [...files].sort()
}

describe("citations in the files a consumer carries", () => {
  it("reads a consumer's own citation forms, and passes a decision named by repository and title", () => {
    expect(getCitationsIn("see ADR 11, ADR-0011 and specs/decisions/0011-spawning.md")).toEqual([
      "ADR 11",
      "ADR-0011",
      "0011-spawning.md",
    ])
    expect(
      getCitationsIn(
        'repo-contract\'s decision record "Process spawning is a consumer-supplied capability" (https://github.com/MaverickCER/repo-contract/tree/main/specs/decisions)',
      ),
    ).toEqual([])
  })

  it("cite no decision record by number or file name, so a consumer's citation test passes on them", () => {
    const files = getManagedFiles()
    expect(files).toContain("runtime/no-node-fs.ts")
    expect(files).toContain("template/release.yml")
    const found = files.flatMap((file) =>
      getCitationsIn(readFileSync(path.join(REPO_ROOT, file), "utf8")).map(
        (citation) => `${file}: ${citation}`,
      ),
    )
    expect(found).toEqual([])
  })
})

describe("the copies a consumer compiles into its src/", () => {
  // A copy under src/ is built into the consumer's dist. Its DistNoUrls check finds every `scheme://` there, doc
  // comments included, since declaration files keep them, and fails until the consumer records each one.
  // The scheme pattern of repo-contract's distNoUrls scanner, which DistNoUrls runs.
  const SCHEME = /[A-Za-z][A-Za-z0-9+.-]*:\/\//u
  const getSourceCopies = () =>
    COPIES.filter((entry: { to: string }) => entry.to.startsWith("src/")).map(
      (entry: { from: string }) => entry.from,
    )

  it("hold no scheme://, so a consumer's DistNoUrls needs no record for them", () => {
    const copies = getSourceCopies()
    expect(copies).toContain("runtime/no-node-fs.ts")
    expect(copies).toContain("runtime/generated-banner.ts")
    const found = copies.flatMap((file) =>
      readFileSync(path.join(REPO_ROOT, file), "utf8")
        .split("\n")
        .flatMap((line, index) =>
          SCHEME.test(line) ? [`${file}:${String(index + 1)}: ${line.trim()}`] : [],
        ),
    )
    expect(found, found.join("\n")).toEqual([])
  })
})
