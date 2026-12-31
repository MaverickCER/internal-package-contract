import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { getDependencyRegion } from "../scripts/generate/dependencies.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const read = (file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(path.join(ROOT, file), "utf8")) as Record<string, unknown>

describe("owner rule: each runtime dependency and peer has a recorded reason", () => {
  const pkg = read("package.json") as {
    name: string
    dependencies: Record<string, string>
    peerDependencies?: Record<string, string>
  }
  const surface = read("docs/surface.json") as { dependencies: Record<string, string> }

  it("gives a reason, in docs/surface.json, for every dependency and peer package.json declares and for no other", () => {
    expect(Object.keys(surface.dependencies).sort()).toEqual(
      [...Object.keys(pkg.dependencies), ...Object.keys(pkg.peerDependencies ?? {})].sort(),
    )
    expect(getDependencyRegion(pkg, surface).problems).toEqual([])
  })

  it("keeps each reason to one sentence a table cell can hold", () => {
    for (const [name, reason] of Object.entries(surface.dependencies)) {
      expect(reason.trim(), name).not.toBe("")
      expect(reason, name).not.toMatch(/[\r\n]/u)
    }
  })

  it("names the dependency with no reason, and the reason with no dependency, when one is missing", () => {
    const without = { ...surface.dependencies }
    delete without["yaml"]
    expect(getDependencyRegion(pkg, { dependencies: without }).problems).toEqual([
      'docs/surface.json has no "dependencies" reason for "yaml", which package.json lists in dependencies. Add a one-line reason for it.',
    ])
    expect(
      getDependencyRegion(pkg, { dependencies: { ...surface.dependencies, extra: "x" } }).problems,
    ).toEqual([
      'docs/surface.json gives a reason for "extra", which package.json does not declare. Remove the reason or add the dependency.',
    ])
  })
})
