// Each config/* export loads with nothing else of this package. A real packed tarball is heavy, so this test links
// the package folder into a temporary project's node_modules and imports each export from a separate Node process
// started there with --preserve-symlinks: Node resolves the package's dependencies from the temporary project,
// which holds only a stub of `typedoc` (the two TypeDoc plugins import it, and a consumer's own TypeDoc
// provides it). Anything else a config file imports fails to resolve. A `.jsonc` file is data for its tool, not a
// module, so it is checked for being found and holding content. The last test checks from the source that no
// config file reaches outside `config/` by a relative path.
import { spawnSync } from "node:child_process"
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const MANIFEST = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
  name: string
  exports: Record<string, string>
}
const ENTRIES = Object.entries(MANIFEST.exports).filter(([key]) => key.startsWith("./config/"))

const PROJECT = mkdtempSync(path.join(tmpdir(), "ipc-config-isolation-"))
// A scoped name lives in a folder of its own, which the link needs before it can be made.
mkdirSync(path.dirname(path.join(PROJECT, "node_modules", MANIFEST.name)), { recursive: true })
symlinkSync(ROOT, path.join(PROJECT, "node_modules", MANIFEST.name), "dir")
writeFileSync(path.join(PROJECT, "package.json"), '{"type":"module","private":true}')
mkdirSync(path.join(PROJECT, "node_modules", "typedoc"))
writeFileSync(
  path.join(PROJECT, "node_modules", "typedoc", "package.json"),
  '{"name":"typedoc","type":"module","version":"0.0.0","exports":"./index.js"}',
)
writeFileSync(
  path.join(PROJECT, "node_modules", "typedoc", "index.js"),
  "export const JSX = {}\nexport const Converter = {}\nexport const PageEvent = {}\n",
)
afterAll(() => rmSync(PROJECT, { recursive: true, force: true }))

function load(specifier: string, target: string) {
  const attributes = target.endsWith(".json") ? ', { with: { type: "json" } }' : ""
  const script = target.endsWith(".jsonc")
    ? `import { readFileSync } from "node:fs"; const file = new URL(import.meta.resolve(${JSON.stringify(specifier)})); if (readFileSync(file, "utf8").trim() === "") throw new Error("empty file")`
    : `const m = await import(${JSON.stringify(specifier)}${attributes}); if (m.default === undefined && Object.keys(m).length === 0) throw new Error("empty module")`
  return spawnSync(process.execPath, ["--preserve-symlinks", "--input-type=module", "-e", script], {
    cwd: PROJECT,
    encoding: "utf8",
    env: { PATH: process.env["PATH"] ?? "" },
  })
}

describe("config/* exports, imported through a link in an otherwise empty project", () => {
  it("lists the config exports", () => {
    expect(ENTRIES.length).toBeGreaterThanOrEqual(10)
  })

  it("reaches outside config/ by no relative import", () => {
    const sources = readdirSync(path.join(ROOT, "config")).filter((name) =>
      /\.(c|m)?(js|ts)$/.test(name),
    )
    expect(sources.length).toBeGreaterThan(3)
    for (const name of sources) {
      const text = readFileSync(path.join(ROOT, "config", name), "utf8")
      expect(text, `config/${name} must not import ../`).not.toMatch(
        /(?:from|import|require)\s*\(?\s*["']\.\.\//,
      )
    }
  })

  it.each(ENTRIES)("%s loads by itself", (key, target) => {
    const result = load(`${MANIFEST.name}/${key.slice(2)}`, target)
    expect(result.stderr, result.stderr).toBe("")
    expect(result.status).toBe(0)
  })
})
