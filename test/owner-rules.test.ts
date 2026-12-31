import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")

/** The files directly under `dir` (and under each folder in it) with one of the extensions, relative to the package. */
const getFilesUnder = (dir: string, extensions: readonly string[]): string[] => {
  const found: string[] = []
  const walk = (folder: string): void => {
    for (const entry of readdirSync(path.join(ROOT, folder), { withFileTypes: true })) {
      const rel = path.posix.join(folder, entry.name)
      if (entry.isDirectory()) walk(rel)
      else if (
        extensions.some((extension) => entry.name.endsWith(extension)) &&
        !entry.name.endsWith(".d.mts") &&
        !entry.name.endsWith(".d.ts")
      )
        found.push(rel)
    }
  }
  walk(dir)
  return found.sort()
}

const getSourceOf = (rel: string): ts.SourceFile =>
  ts.createSourceFile(rel, readFileSync(path.join(ROOT, rel), "utf8"), ts.ScriptTarget.Latest, true)

/** Each `process.env` or `process["env"]` read in a file, found in the syntax tree, so comments and strings never count. */
const getEnvReads = (rel: string): number => {
  let count = 0
  const visit = (node: ts.Node): void => {
    if (
      (ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "process" &&
        node.name.text === "env") ||
      (ts.isElementAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "process" &&
        ts.isStringLiteral(node.argumentExpression) &&
        node.argumentExpression.text === "env")
    )
      count += 1
    ts.forEachChild(node, visit)
  }
  visit(getSourceOf(rel))
  return count
}

describe("owner rule: the consumer passes env", () => {
  // `bin/`, `scripts/` and the entry files `contract.ts` and `repo-contract.config.ts` run on the machine they are run on
  // and pass what they read into the shipped code: the checks, the runtime and the config.
  const shipped = [
    ...getFilesUnder("checks", [".ts", ".mjs"]),
    ...getFilesUnder("runtime", [".ts", ".mjs"]),
    ...getFilesUnder("config", [".ts", ".mjs", ".js", ".cjs"]),
    ...getFilesUnder("reexports", [".ts", ".mjs"]),
    "logs.ts",
  ]

  it("reads shipped code, so the scan below means something", () => {
    expect(shipped.length).toBeGreaterThan(60)
    expect(shipped).toContain("checks/mutation.ts")
    expect(getEnvReads("contract.ts")).toBe(1)
  })

  it("finds no read of process.env in a check, the runtime, the config or the re-exports", () => {
    const reads = shipped
      .map((file) => [file, getEnvReads(file)] as const)
      .filter(([, count]) => count > 0)
    expect(reads, "move each read behind a parameter the caller passes").toEqual([])
  })

  it("takes the variables the Mutation and SecuritySocket checks judge by as a parameter", () => {
    expect(readFileSync(path.join(ROOT, "checks", "mutation.ts"), "utf8")).toContain(
      "export function createMutationCheck(env: Env)",
    )
    expect(readFileSync(path.join(ROOT, "checks", "security-socket.ts"), "utf8")).toContain(
      "export function createSecuritySocketCheck(env: Env)",
    )
  })
})

describe("owner rule: checks never warn", () => {
  /** Each `"warn"` string literal in a check, by file: a check that can return it can warn. */
  const warnSites = (): Record<string, number> => {
    const sites: Record<string, number> = {}
    for (const rel of getFilesUnder("checks", [".ts"])) {
      let count = 0
      const visit = (node: ts.Node): void => {
        if (ts.isStringLiteralLike(node) && node.text === "warn") count += 1
        ts.forEachChild(node, visit)
      }
      visit(getSourceOf(rel))
      if (count > 0) sites[rel] = count
    }
    return sites
  }

  // Warnings the checks still return outside `--strict`'s degraded path (checks/environment-exceptions.ts, which
  // turns an unavailable environment into `warn` locally and `fail` under `--strict`). The rule is that this list is
  // empty. A check not on it that returns `warn` fails here, and a check fixed to pass or fail leaves the list.
  const NOT_YET_FIXED = [
    "checks/accessibility.ts",
    "checks/adoption-mode.ts",
    "checks/api-contract.ts",
    "checks/architecture.ts",
    "checks/benchmark-complexity.ts",
    "checks/coderabbitai.ts",
    "checks/coverage.ts",
    "checks/crap.ts",
    "checks/env-contract.ts",
    "checks/git-hooks.ts",
    "checks/git-hygiene.ts",
    "checks/prompt-blocks.ts",
    "checks/security-socket.ts",
  ]
  // The other one: an outside service that did not answer, for SiblingRanges and DocsLinks only
  // (checks/unverified.ts). It never fails the run, and is a fail in a release run.
  const DEGRADED_PATH = ["checks/environment-exceptions.ts", "checks/unverified.ts"]

  it("lets only the degraded path, and the checks still to fix, return warn", () => {
    expect(Object.keys(warnSites()).sort()).toEqual([...DEGRADED_PATH, ...NOT_YET_FIXED].sort())
  })

  it("lists nothing that no longer warns", () => {
    const sites = warnSites()
    expect(NOT_YET_FIXED.filter((file) => sites[file] === undefined)).toEqual([])
  })

  it("keeps the degraded path to the one module that takes the strictness into account", () => {
    const text = readFileSync(path.join(ROOT, "checks", "environment-exceptions.ts"), "utf8")
    expect(text).toContain('outcome: "warn"')
    expect(text).toContain("--strict")
  })

  it("keeps the not-verified path to one module that fails it in a release run", () => {
    const text = readFileSync(path.join(ROOT, "checks", "unverified.ts"), "utf8")
    expect(text).toContain('outcome: "warn"')
    expect(text).toContain('outcome: "fail"')
    expect(text).toContain('env["IPC_RELEASE"] === "1"')
  })
})
