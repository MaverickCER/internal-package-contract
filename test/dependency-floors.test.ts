/**
 * The lowest version each production dependency range admits is not inside a known high or critical advisory.
 *
 * Why the range and not the lockfile: a consumer installs this package without its lockfile, so npm may pick the
 * lowest version a range allows. `^7.0.6` once admitted cross-spawn versions with a Windows command-injection hole,
 * though this package's own lockfile resolved a newer one. `semver.minVersion(range)` is that lowest version.
 *
 * Why a snapshot: test/fixtures/advisory-ranges.json lists the advisories, taken from GitHub's advisory database.
 * Reading it keeps this test offline and the same on every run. `node test/fixtures/refresh-advisory-ranges.mjs`
 * rewrites it (needs `gh`); run that before a release and commit the result. The registry-backed check on the
 * lockfile stays in checks/security-deps.ts; the two cover different trees.
 *
 * Packages that only come along with a dependency (tar, ws, minimatch, glob, semver, vite, domutils) are in the
 * snapshot too, under `packages`, but a range can only be judged for a direct dependency: for the others the
 * fix is the parent's floor, which the direct-dependency check enforces when the parent itself has an advisory.
 */
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { describe, expect, it } from "vitest"

// semver ships no types; these are its own function names (https://github.com/npm/node-semver#functions).
interface Semver {
  minVersion(range: string): { version: string } | null
  satisfies(version: string, range: string, options?: { includePrerelease: boolean }): boolean
  validRange(range: string): string | null
}
const SEMVER = createRequire(import.meta.url)("semver") as Semver

interface Advisory {
  id: string
  severity: string
  ranges: { range: string; firstPatched: string | null }[]
}
interface Snapshot {
  packages: Record<string, Advisory[]>
}

const ROOT = path.join(import.meta.dirname, "..")
const MANIFEST = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
  dependencies: Record<string, string>
}
const SNAPSHOT = JSON.parse(
  readFileSync(path.join(ROOT, "test", "fixtures", "advisory-ranges.json"), "utf8"),
) as Snapshot

/**
 * @param range - GitHub's spelling of an advisory range, such as `>= 7.0.0, < 7.1.1`.
 * @returns the same range as semver reads it: its comma-separated comparators are separated by spaces.
 */
const getAsSemver = (range: string): string => range.replaceAll(",", " ")

/**
 * @param dependencies - name to range.
 * @param advisories - the snapshot's packages.
 * @returns one sentence per range whose lowest version an advisory covers, saying which floor to set.
 */
function getFloorsInsideAdvisories(
  dependencies: Record<string, string>,
  advisories: Record<string, Advisory[]>,
): string[] {
  const problems: string[] = []
  for (const [name, range] of Object.entries(dependencies)) {
    const lowest = SEMVER.minVersion(range)?.version
    if (lowest === undefined) continue
    for (const advisory of advisories[name] ?? []) {
      const hit = advisory.ranges.find((entry) =>
        SEMVER.satisfies(lowest, getAsSemver(entry.range), { includePrerelease: true }),
      )
      if (hit === undefined) continue
      problems.push(
        `${name}@${range} admits ${lowest}, which ${advisory.id} (${advisory.severity}) covers (${hit.range}). Raise the floor in package.json to ${hit.firstPatched ?? "a patched version"} or later.`,
      )
    }
  }
  return problems
}

describe("dependency floors", () => {
  it("keeps the lowest version of every production dependency range out of high and critical advisories", () => {
    expect(getFloorsInsideAdvisories(MANIFEST.dependencies, SNAPSHOT.packages)).toEqual([])
  })

  it("covers cross-spawn: the floor is past the Windows command-injection advisories", () => {
    const lowest = SEMVER.minVersion(MANIFEST.dependencies["cross-spawn"] ?? "")?.version
    expect(lowest).toBeDefined()
    for (const id of ["GHSA-ghv9-86vm-4v8m", "GHSA-m6qr-m48x-3xhh", "GHSA-w3gc-668g-rf8f"]) {
      const advisory = SNAPSHOT.packages["cross-spawn"]?.find((entry) => entry.id === id)
      expect(advisory, `${id} is in the snapshot`).toBeDefined()
    }
    expect(SEMVER.satisfies(String(lowest), ">=7.1.1")).toBe(true)
  })

  it("covers markdownlint-cli2: the floor is past 0.24.0, which pins markdownlint 0.42.0 and through it re2js 2.8.6", () => {
    // markdownlint-cli2 0.24.0 pins markdownlint 0.42.0, which pins re2js 2.8.6: GHSA-gg6h-894w-4m9c (high) covers
    // re2js >= 2.2.0, < 2.8.7. markdownlint-cli2 0.24.1 pins markdownlint 0.42.1, which pins re2js 2.9.1 (npm view).
    const lowest = SEMVER.minVersion(MANIFEST.dependencies["markdownlint-cli2"] ?? "")?.version
    expect(lowest, "markdownlint-cli2 is a production dependency").toBeDefined()
    expect(
      SEMVER.satisfies(String(lowest), ">=0.24.1"),
      `the lowest markdownlint-cli2 the range admits is ${String(lowest)}`,
    ).toBe(true)
  })

  it("reports a range whose lowest version is inside an advisory, naming the fix", () => {
    const problems = getFloorsInsideAdvisories(
      { "cross-spawn": "^7.0.6" },
      {
        "cross-spawn": [
          {
            id: "GHSA-w3gc-668g-rf8f",
            severity: "high",
            ranges: [{ range: ">= 7.0.0, < 7.1.1", firstPatched: "7.1.1" }],
          },
        ],
      },
    )
    expect(problems).toEqual([
      "cross-spawn@^7.0.6 admits 7.0.6, which GHSA-w3gc-668g-rf8f (high) covers (>= 7.0.0, < 7.1.1). Raise the floor in package.json to 7.1.1 or later.",
    ])
  })

  it("passes a range whose lowest version is the first patched one", () => {
    expect(
      getFloorsInsideAdvisories(
        { "cross-spawn": "^7.1.1" },
        {
          "cross-spawn": [
            {
              id: "GHSA-w3gc-668g-rf8f",
              severity: "high",
              ranges: [{ range: ">= 7.0.0, < 7.1.1", firstPatched: "7.1.1" }],
            },
          ],
        },
      ),
    ).toEqual([])
  })

  it("has a snapshot that parses every range it holds", () => {
    for (const advisories of Object.values(SNAPSHOT.packages)) {
      for (const advisory of advisories) {
        for (const entry of advisory.ranges)
          expect(SEMVER.validRange(getAsSemver(entry.range)), entry.range).not.toBeNull()
      }
    }
  })
})
