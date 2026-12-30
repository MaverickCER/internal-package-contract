// sync with the dependency under its old unscoped name: it explains the rename, and refuses to write until the
// dependency is renamed, whether asked to apply or to add a copy.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { run } from "../scripts/managed-files/sync.mjs"

const PACKAGE_ROOT = path.resolve(import.meta.dirname, "..")
const RELEASE = `v${String((JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8")) as { version: string }).version)}`
const NOTICE = `the dependency is named "internal-package-contract"; from 0.22.0 the standard is installed as @maverickcer/internal-package-contract, and the files sync writes import it by that name. Run \`internal-package-contract upgrade ${RELEASE}\`: it renames the dependency and its import specifiers, keeps the "internal-package-contract" settings key, and then syncs.`

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-sync-legacy-"))
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({
      name: "p",
      version: "0.1.0",
      devDependencies: { "internal-package-contract": "^0.21.0" },
    }),
  )
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const capture = () => {
  const out: string[] = []
  const err: string[] = []
  return {
    out,
    err,
    io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
  }
}

describe("sync with the legacy dependency name", () => {
  it("prints the rename notice first and goes on to compare", () => {
    const h = capture()
    run({ argv: [], cwd: dir, packageRoot: PACKAGE_ROOT, io: h.io })
    expect(h.out[0]).toBe(`[sync] ${NOTICE}\n`)
    expect(h.err.join("")).not.toContain("stopped")
  })

  it.each([[["--apply"]], [["--add", "resolve-tsconfig-paths"]]])(
    "stops before writing with %j",
    (argv) => {
      const h = capture()
      expect(run({ argv, cwd: dir, packageRoot: PACKAGE_ROOT, io: h.io })).toBe(1)
      expect(h.err).toEqual([`[sync] stopped: ${NOTICE}\n`])
      expect(h.out).toEqual([])
      expect(JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"))).toEqual({
        name: "p",
        version: "0.1.0",
        devDependencies: { "internal-package-contract": "^0.21.0" },
      })
    },
  )

  it("prints no notice for the scoped name", () => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "p",
        version: "0.1.0",
        devDependencies: { "@maverickcer/internal-package-contract": "^0.22.0" },
      }),
    )
    const h = capture()
    run({ argv: [], cwd: dir, packageRoot: PACKAGE_ROOT, io: h.io })
    expect(h.out.join("")).not.toContain("the dependency is named")
  })
})
