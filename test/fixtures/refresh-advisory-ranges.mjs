// Rewrites test/fixtures/advisory-ranges.json: the high and critical npm advisories that name a production
// dependency of this package, or a package that comes with one (`WATCHED`). The guard in
// test/dependency-floors.test.ts reads that file, so the guard stays offline and gives the same answer every run.
//
//   node test/fixtures/refresh-advisory-ranges.mjs
//
// Needs the GitHub CLI (`gh auth login`); it asks GitHub's advisory database, one request per package. Run it
// before a release and when the guard's snapshot is more than a few weeks old, then commit the result.

import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

const root = path.join(import.meta.dirname, "..", "..")
const OUT = path.join(root, "test", "fixtures", "advisory-ranges.json")

/** Packages that come with a dependency and so reach a consumer through it; their advisories are kept for the report. */
const WATCHED = ["tar", "ws", "minimatch", "glob", "semver", "vite", "domutils"]

const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"))
const names = [...new Set([...Object.keys(manifest.dependencies ?? {}), ...WATCHED])].sort()

/** @param {string} name @returns {{ id: string, severity: string, ranges: { range: string, firstPatched: string | null }[] }[]} */
function advisoriesFor(name) {
  const text = execFileSync(
    "gh",
    [
      "api",
      `advisories?ecosystem=npm&affects=${encodeURIComponent(name)}&per_page=100`,
      "--paginate",
    ],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  )
  // `--paginate` prints one JSON array per page.
  const pages = text.replaceAll("][", "],[")
  const all = JSON.parse(`[${pages}]`).flat()
  return all
    .filter((advisory) => advisory.severity === "high" || advisory.severity === "critical")
    .map((advisory) => ({
      id: advisory.ghsa_id,
      severity: advisory.severity,
      ranges: advisory.vulnerabilities
        .filter((entry) => entry.package?.name === name && entry.vulnerable_version_range)
        .map((entry) => ({
          range: entry.vulnerable_version_range,
          firstPatched: entry.first_patched_version ?? null,
        })),
    }))
    .filter((advisory) => advisory.ranges.length > 0)
    .sort((a, b) => a.id.localeCompare(b.id))
}

const packages = {}
for (const name of names) {
  const found = advisoriesFor(name)
  if (found.length > 0) packages[name] = found
}

writeFileSync(
  OUT,
  `${JSON.stringify({ source: "GitHub advisory database, severity high and critical, ecosystem npm", refreshed: new Date().toISOString().slice(0, 10), packages }, null, 2)}\n`,
)
process.stdout.write(
  `Wrote ${path.relative(root, OUT)}: ${String(Object.keys(packages).length)} packages with advisories.\n`,
)
