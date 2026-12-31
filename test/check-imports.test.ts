// A consumer imports one `checks/<Check>` module to use one check. This test walks each module's static
// imports so that import never pulls in another check or the whole standard.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const CHECKS_DIR = path.join(ROOT, "checks")

/**
 * The modules a check may import from `checks/`: they hold no check of their own. Each is a helper that
 * more than one check uses. A module that imports another check belongs here only when this list says so.
 */
const HELPERS = [
  "cwe",
  "environment-exceptions",
  "exception-record",
  "remediation",
  "scope",
  "shared",
  "socket-guidance",
  "unverified",
]

/** The modules that exist to gather checks, so they import many of them. */
const AGGREGATORS = ["optional", "presets", "standard"]

/** A check that imports another check's module on purpose, as `[importer, imported]`. None is needed. */
const ALLOWED_EDGES: readonly (readonly [string, string])[] = []

/** The files a module imports or re-exports by a relative path, resolved against disk. */
function getRelativeImports(file: string): string[] {
  const info = ts.preProcessFile(readFileSync(file, "utf8"), true, true)
  return info.importedFiles
    .map((imported) => imported.fileName)
    .filter((name) => name.startsWith("."))
    .map((name) => {
      const base = path.resolve(path.dirname(file), name)
      return [base, base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".mts")].find((candidate) =>
        existsSync(candidate),
      )
    })
    .filter((resolved): resolved is string => resolved !== undefined)
}

/** Everything a file reaches by relative imports, itself excluded. */
function getReachable(file: string, seen = new Set<string>()): Set<string> {
  for (const next of getRelativeImports(file)) {
    if (seen.has(next)) continue
    seen.add(next)
    getReachable(next, seen)
  }
  return seen
}

const getStem = (file: string) => path.basename(file).replace(/\.ts$/, "")
const getInChecks = (file: string) => path.dirname(file) === CHECKS_DIR
const EXPORTED = readdirSync(CHECKS_DIR)
  .filter((name) => name.endsWith(".ts"))
  .map((name) => path.join(CHECKS_DIR, name))
const CHECK_MODULES = EXPORTED.filter(
  (file) => ![...AGGREGATORS, ...HELPERS].includes(getStem(file)),
)

describe("what each checks/* module imports", () => {
  it("is exported by the checks/* pattern", () => {
    const manifest = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
      exports: Record<string, string>
    }
    expect(manifest.exports["./checks/*"]).toBe("./checks/*.ts")
    expect(CHECK_MODULES.length).toBeGreaterThan(40)
  })

  it("names only modules that exist", () => {
    for (const name of [...HELPERS, ...AGGREGATORS]) {
      expect(existsSync(path.join(CHECKS_DIR, `${name}.ts`)), name).toBe(true)
    }
  })

  it.each(CHECK_MODULES.map((file) => [getStem(file), file] as const))(
    "%s reaches no other check and not the standard",
    (name, file) => {
      const reached = [...getReachable(file)].filter(getInChecks).map(getStem)
      const allowed = new Set([
        ...HELPERS,
        ...ALLOWED_EDGES.filter(([importer]) => importer === name).map(([, imported]) => imported),
      ])
      const extra = reached.filter((module) => !allowed.has(module))
      expect(
        extra,
        `checks/${name}.ts reaches ${extra.join(", ")}. Move what it needs into a helper listed in HELPERS, or list the edge in ALLOWED_EDGES.`,
      ).toEqual([])
    },
  )

  it.each(HELPERS)("the helper %s reaches no check", (name) => {
    const reached = [...getReachable(path.join(CHECKS_DIR, `${name}.ts`))]
      .filter(getInChecks)
      .map(getStem)
    expect(reached.filter((module) => !HELPERS.includes(module))).toEqual([])
  })

  it("reaches no check from the scripts a check runs", () => {
    const fromScripts = new Set<string>()
    for (const file of CHECK_MODULES) {
      for (const reached of getReachable(file)) {
        if (!getInChecks(reached)) {
          for (const further of getReachable(reached))
            if (getInChecks(further)) fromScripts.add(getStem(further))
        }
      }
    }
    expect([...fromScripts].filter((module) => !HELPERS.includes(module))).toEqual([])
  })
})
