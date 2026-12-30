// package-lock.json is the inventory of every third-party package IPC installs. Each one must come from the
// public npm registry with an integrity hash, so a package from a fork, a tarball URL or a git host shows up here.
import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

const REGISTRY = "https://registry.npmjs.org/"

type Entry = { resolved?: string; integrity?: string; link?: boolean; inBundle?: boolean }

/** Where each installed package comes from, by its lockfile path. An empty list means every source is trusted. */
function getUntrusted(packages: Record<string, Entry>): string[] {
  const problems: string[] = []
  for (const [where, entry] of Object.entries(packages)) {
    // "" is the package itself; a link is a workspace folder; a bundled package ships inside its parent's tarball.
    if (where === "" || entry.link === true || entry.inBundle === true) continue
    if (entry.resolved?.startsWith(REGISTRY) !== true)
      problems.push(`${where} comes from ${entry.resolved ?? "nowhere named"}`)
    else if (!/^sha512-/u.test(entry.integrity ?? ""))
      problems.push(`${where} has no sha512 integrity hash`)
  }
  return problems
}

describe("package-lock.json", () => {
  it("installs every package from the npm registry, each with a sha512 integrity hash", () => {
    const lock = JSON.parse(
      readFileSync(path.resolve(import.meta.dirname, "..", "package-lock.json"), "utf8"),
    ) as { packages: Record<string, Entry> }
    expect(Object.keys(lock.packages).length).toBeGreaterThan(100)
    expect(getUntrusted(lock.packages)).toEqual([])
  })

  it("names a package from anywhere else, or with no hash, so a clean result means something", () => {
    expect(
      getUntrusted({
        "": {},
        "node_modules/ws": { link: true },
        "node_modules/a/node_modules/b": { inBundle: true },
        "node_modules/ok": { resolved: `${REGISTRY}ok/-/ok-1.0.0.tgz`, integrity: "sha512-x" },
        "node_modules/fork": { resolved: "https://github.com/x/fork.git", integrity: "sha512-x" },
        "node_modules/lookalike": { resolved: "https://registry.npmjs.org.evil.test/x.tgz" },
        "node_modules/weak": { resolved: `${REGISTRY}weak/-/weak-1.0.0.tgz`, integrity: "sha1-x" },
        "node_modules/none": {},
      }),
    ).toEqual([
      "node_modules/fork comes from https://github.com/x/fork.git",
      "node_modules/lookalike comes from https://registry.npmjs.org.evil.test/x.tgz",
      "node_modules/weak has no sha512 integrity hash",
      "node_modules/none comes from nowhere named",
    ])
  })
})
