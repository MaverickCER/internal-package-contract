import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createStandardChecks } from "../checks/standard.js"
import {
  REPOSITORY_CHECKS,
  getAffectedWorkspaces,
  discoverWorkspaces,
  expandPatterns,
  findWorkspace,
  getIsWorkspaceRoot,
  readDeclaration,
} from "../scripts/workspaces.mjs"

let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "ipc-workspaces-"))
})
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))

const put = (file: string, text: string) => {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), text)
}
const getPkg = (dir: string, manifest: Record<string, unknown> = {}) =>
  put(`${dir}/package.json`, JSON.stringify({ name: path.basename(dir), ...manifest }))
const getManifest = (workspaces: unknown) => put("package.json", JSON.stringify({ workspaces }))

describe("readDeclaration()", () => {
  it("reads npm, yarn and bun's array form", () => {
    getManifest(["packages/*"])
    expect(readDeclaration(root)).toEqual({ manager: "npm", patterns: ["packages/*"] })
  })

  it("reads yarn's { packages } form", () => {
    getManifest({ packages: ["libs/*"], nohoist: ["**/x"] })
    expect(readDeclaration(root)).toEqual({ manager: "npm", patterns: ["libs/*"] })
  })

  it("reads pnpm-workspace.yaml, quoted and unquoted entries and negations", () => {
    put("package.json", "{}")
    put("pnpm-workspace.yaml", "packages:\n  - 'packages/*'\n  - apps/**\n  - \"!**/test/**\"\n")
    expect(readDeclaration(root)).toEqual({
      manager: "pnpm",
      patterns: ["packages/*", "apps/**", "!**/test/**"],
    })
  })

  it("prefers package.json workspaces over a pnpm file", () => {
    getManifest(["a/*"])
    put("pnpm-workspace.yaml", "packages:\n  - b/*\n")
    expect(readDeclaration(root)?.patterns).toEqual(["a/*"])
  })

  it("is undefined when nothing is declared, or there is no package.json", () => {
    expect(readDeclaration(root)).toBeUndefined()
    put("package.json", "{}")
    expect(readDeclaration(root)).toBeUndefined()
  })

  it("refuses a workspaces field that is not a pattern list, saying what to write", () => {
    getManifest("packages/*")
    expect(() => readDeclaration(root)).toThrow(
      'package.json "workspaces" must be a list of folder patterns, or { "packages": [...] }. Write it as ["packages/*"].',
    )
  })

  it("refuses every malformed declaration as a mistake in how it is used", () => {
    const getProblem = () => {
      try {
        readDeclaration(root)
      } catch (error) {
        return [(error as { usage?: boolean }).usage, (error as Error).message.slice(0, 24)]
      }
      return undefined
    }
    for (const workspaces of [null, ["a", 5], [5], { packages: [5] }]) {
      getManifest(workspaces)
      expect(getProblem(), JSON.stringify(workspaces)).toEqual([true, 'package.json "workspaces'])
    }
    put("package.json", "{}")
    for (const yaml of ["", "packages: a\n", "packages: [a\n"]) {
      put("pnpm-workspace.yaml", yaml)
      expect(getProblem(), yaml).toEqual([
        true,
        `pnpm-workspace.yaml ${yaml.includes("[") ? "is n" : "need"}`,
      ])
    }
  })

  it("refuses a pnpm file without a packages list, or with broken YAML, saying what to do", () => {
    put("package.json", "{}")
    put("pnpm-workspace.yaml", "catalog:\n  a: 1\n")
    expect(() => readDeclaration(root)).toThrow("pnpm-workspace.yaml needs a `packages:` list")
    put("pnpm-workspace.yaml", "packages: [a\n")
    expect(() => readDeclaration(root)).toThrow(
      /pnpm-workspace\.yaml is not valid YAML [\s\S]* Fix the file, then run again\./,
    )
  })
})

describe("expandPatterns()", () => {
  it("expands a single-level star to direct children that hold a package.json", () => {
    getPkg("packages/a")
    getPkg("packages/b")
    put("packages/docs/readme.md", "no manifest")
    getPkg("packages/a/nested")
    expect(expandPatterns(root, ["packages/*"])).toEqual(["packages/a", "packages/b"])
  })

  it("expands ** to every depth and ignores node_modules", () => {
    getPkg("apps/web")
    getPkg("apps/deep/er/api")
    getPkg("apps/web/node_modules/dep")
    expect(expandPatterns(root, ["apps/**"])).toEqual(["apps/deep/er/api", "apps/web"])
  })

  it("expands a { , } list, as the package managers do", () => {
    for (const dir of ["apps/web", "libs/core", "other/x"]) {
      mkdirSync(path.join(root, dir), { recursive: true })
      writeFileSync(path.join(root, dir, "package.json"), "{}")
    }
    expect(expandPatterns(root, ["{apps,libs}/*"])).toEqual(["apps/web", "libs/core"])
  })

  it("matches literal folders, with ./ and a trailing slash", () => {
    getPkg("tools/cli")
    getPkg("tools/other")
    expect(expandPatterns(root, ["./tools/cli/"])).toEqual(["tools/cli"])
  })

  it("honors ! negations, whatever their position", () => {
    getPkg("packages/a")
    getPkg("packages/legacy")
    getPkg("packages/b")
    expect(expandPatterns(root, ["!packages/legacy", "packages/*"])).toEqual([
      "packages/a",
      "packages/b",
    ])
    expect(expandPatterns(root, ["packages/*", "!**/b"])).toEqual(["packages/a", "packages/legacy"])
  })

  it("leaves out only what a `!` pattern names, and lists the rest in order", () => {
    for (const dir of ["packages/a", "xpackages/b", "all/a", "all/a/x", "all/a-b"]) getPkg(dir)
    expect(expandPatterns(root, ["xpackages/*", "packages/*"])).toEqual([
      "packages/a",
      "xpackages/b",
    ])
    expect(expandPatterns(root, ["all/**"])).toEqual(["all/a", "all/a-b", "all/a/x"])
  })

  // chmod does not stop reads on Windows, nor for root.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "opens no folder deeper than a pattern reaches, and never .git",
    () => {
      getPkg("packages/a")
      mkdirSync(path.join(root, "packages/locked"))
      mkdirSync(path.join(root, ".git"))
      const locked = ["packages/locked", ".git"].map((dir) => path.join(root, dir))
      for (const dir of locked) chmodSync(dir, 0)
      try {
        expect(expandPatterns(root, ["packages/*", "!packages/a/b/c/d"])).toEqual(["packages/a"])
        // With `**` every folder is opened, so the locked one stops the walk.
        expect(() => expandPatterns(root, ["packages/*", "packages/**"])).toThrow("EACCES")
        chmodSync(path.join(root, "packages/locked"), 0o755)
        expect(expandPatterns(root, ["packages/**"])).toEqual(["packages/a"])
      } finally {
        for (const dir of locked) chmodSync(dir, 0o755)
      }
    },
  )

  it("never counts the root itself", () => {
    getManifest(["."])
    expect(expandPatterns(root, ["*", "."])).toEqual([])
  })
})

describe("discoverWorkspaces()", () => {
  it("returns each package with its name, folders and every dependency name", () => {
    getManifest(["packages/*"])
    getPkg("packages/a", { name: "@x/a" })
    getPkg("packages/b", {
      name: "@x/b",
      dependencies: { "@x/a": "1.0.0" },
      devDependencies: { vitest: "1" },
      peerDependencies: { react: "1" },
      optionalDependencies: { fsevents: "1" },
    })
    const found = discoverWorkspaces(root)
    expect(found.map((w) => [w.name, w.dir])).toEqual([
      ["@x/a", "packages/a"],
      ["@x/b", "packages/b"],
    ])
    expect(found[1]?.path).toBe(path.join(root, "packages", "b"))
    expect([...(found[1]?.dependencies ?? [])].sort()).toEqual([
      "@x/a",
      "fsevents",
      "react",
      "vitest",
    ])
  })

  it("names a package without a name by its folder", () => {
    getManifest(["packages/*"])
    put("packages/anon/package.json", "{}")
    expect(discoverWorkspaces(root)[0]).toMatchObject({ name: "packages/anon" })
  })

  it("finds pnpm workspaces", () => {
    put("package.json", "{}")
    put("pnpm-workspace.yaml", "packages:\n  - packages/*\n")
    getPkg("packages/a")
    expect(discoverWorkspaces(root).map((w) => w.dir)).toEqual(["packages/a"])
  })

  it("is empty without a declaration, and getIsWorkspaceRoot() follows it", () => {
    put("package.json", "{}")
    expect(discoverWorkspaces(root)).toEqual([])
    expect(getIsWorkspaceRoot(root)).toBe(false)
    getManifest(["packages/*"])
    expect(getIsWorkspaceRoot(root)).toBe(false)
    getPkg("packages/a")
    expect(getIsWorkspaceRoot(root)).toBe(true)
  })
})

describe("findWorkspace()", () => {
  const workspaces = [
    { name: "@x/a", dir: "packages/a", path: "/r/packages/a", dependencies: [] },
    { name: "packages/anon", dir: "packages/anon", path: "/r/packages/anon", dependencies: [] },
  ]

  it("finds a package by name or by folder", () => {
    expect(findWorkspace(workspaces, "@x/a").dir).toBe("packages/a")
    expect(findWorkspace(workspaces, "./packages/a/").name).toBe("@x/a")
    expect(findWorkspace(workspaces, "packages/anon").dir).toBe("packages/anon")
  })

  it("fails listing the valid names, with a hint for a near miss", () => {
    expect(() => findWorkspace(workspaces, "@x/b")).toThrow(
      'No workspace package is called "@x/b". Did you mean @x/a? Name one of: @x/a (packages/a), packages/anon.',
    )
    expect(() => findWorkspace(workspaces, "zzzzzzzzzzzz")).toThrow(
      /^No workspace package is called "zzzzzzzzzzzz"\. Name one of:/,
    )
  })
})

describe("findWorkspace(), exactly", () => {
  const getWorkspaceAt = (dir: string) => ({ name: `@s/${dir}`, dir, path: dir, dependencies: [] })

  it("reads a folder however it is written, changing only a leading ./ and trailing slashes", () => {
    const all = ["x./y", "xy", "a/b"].map(getWorkspaceAt)
    expect(findWorkspace(all, "x./y").dir).toBe("x./y")
    expect(findWorkspace(all, "./a/b//").dir).toBe("a/b")
    expect(findWorkspace(all, ".\\a\\b\\").dir).toBe("a/b")
  })

  it("says so when there is no package to name, as a mistake in how it is used", () => {
    let caught: unknown
    try {
      findWorkspace([], "zzz")
    } catch (error) {
      caught = error
    }
    expect((caught as Error).message).toBe(
      'No workspace package is called "zzz". Name one of: none found.',
    )
    expect((caught as { usage?: boolean }).usage).toBe(true)
  })
})

describe("getAffectedWorkspaces()", () => {
  it("counts a change to a package's folder itself, as git reports for a submodule or a link", () => {
    const one = { name: "one", dir: "packages/one", path: "x", dependencies: [] }
    expect(getAffectedWorkspaces(["packages/one"], [one])).toEqual({ packages: [one], outside: [] })
  })

  const getW = (name: string, dir: string, dependencies: string[] = []) => ({
    name,
    dir,
    path: `/r/${dir}`,
    dependencies,
  })
  const workspaces = [
    getW("a", "packages/a"),
    getW("b", "packages/b", ["a"]),
    getW("c", "packages/c", ["b"]),
    getW("d", "packages/d"),
    getW("inner", "packages/a/inner"),
  ]

  it("maps a file to its package and every package that depends on it, directly or not", () => {
    const { packages, outside } = getAffectedWorkspaces(["packages/a/src/x.ts"], workspaces)
    expect(packages.map((p) => p.name)).toEqual(["a", "b", "c"])
    expect(outside).toEqual([])
  })

  it("gives a file to the deepest package that holds it", () => {
    const { packages } = getAffectedWorkspaces(["packages/a/inner/x.ts"], workspaces)
    expect(packages.map((p) => p.name)).toEqual(["inner"])
  })

  it("reports files outside every package", () => {
    const { packages, outside } = getAffectedWorkspaces(
      ["README.md", "packages/d/x.ts"],
      workspaces,
    )
    expect(packages.map((p) => p.name)).toEqual(["d"])
    expect(outside).toEqual(["README.md"])
  })

  it("does not take a sibling folder with the same prefix for the package", () => {
    const { outside } = getAffectedWorkspaces(["packages/ab/x.ts"], workspaces)
    expect(outside).toEqual(["packages/ab/x.ts"])
  })
})

describe("REPOSITORY_CHECKS", () => {
  it("is exactly the list of checks that run once at the root, and each is a declared check", () => {
    expect(REPOSITORY_CHECKS).toEqual([
      "BranchProtection",
      "CodeRabbit",
      "CodeScanning",
      "Commits",
      "GitHooks",
      "GitHygiene",
      "GithubActions",
      "LockfileAgreement",
      "ManagedFiles",
      "PinConsistency",
      "ScorecardWorkflow",
      "SecuritySecrets",
    ])
    const declared = Object.keys(createStandardChecks({}))
    for (const id of REPOSITORY_CHECKS) expect(declared).toContain(id)
  })
})
