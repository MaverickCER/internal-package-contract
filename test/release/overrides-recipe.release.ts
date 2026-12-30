// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// SECURITY.md's scoped overrides, run literally on the packed tarball the way a package meets them: a new project with
// the overrides from the start, and a project whose lock predates them that adds them and runs the steps MIGRATING.md
// gives ("Run `npm install`, then `npm update`"). Each project's audit holds none of the copies SECURITY.md lists, npm
// ls shows no invalid copy, and every tool an override patches still runs on a real input. The recipe and the table
// are read from the SECURITY.md inside the tarball, so the proof and the shipped docs cannot drift apart.
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const TARBALL = process.env["IPC_RELEASE_TGZ"] ?? ""
// The packed tarball is a build output: checked here, at collection, so a missing one fails the file. In a beforeAll it
// would report the tests as skipped (class Q).
if (TARBALL === "")
  throw new Error("Set IPC_RELEASE_TGZ to the packed tarball's path, then run the release tests.")
const NPM_INSTALL = ["install", "--ignore-scripts", "--no-fund", "--no-audit"]

let work: string
/** The SECURITY.md the tarball ships, read once in beforeAll; empty when the tarball has none. */
let security = ""
/** What `tar` said when asked for package/SECURITY.md; the first test asserts on it. */
let unpack: { status: number | null; stderr: string } = { status: null, stderr: "" }

/** @returns the overrides block SECURITY.md gives under "Advisories in development tools". */
function getRecipe(): Record<string, Record<string, string>> {
  const text = security
  const section = text.slice(text.indexOf("## Advisories in development tools"))
  const block = /```json\n([\s\S]*?)\n```/u.exec(section)?.[1]
  if (block === undefined)
    throw new Error("SECURITY.md has no overrides block under Advisories in development tools")
  return (JSON.parse(block) as { overrides: Record<string, Record<string, string>> }).overrides
}

/** @returns each copy SECURITY.md's advisory table lists, by package name. */
function getListedCopies(): string[] {
  const text = security
  const section = text.slice(text.indexOf("## Advisories in development tools"))
  const table = section.slice(0, section.indexOf("```json"))
  return [...table.matchAll(/^\| ([a-z@][\w./@-]*) \d+\.\d+\.\d+/gmu)].map((m) => m[1] ?? "")
}

function getNpm(cwd: string, args: string[]): { status: number; out: string } {
  const r = spawnSync("npm", args, { cwd, encoding: "utf8", shell: process.platform === "win32" })
  return { status: r.status ?? 1, out: `${r.stdout}${r.stderr}` }
}

function getManifest(dir: string, withOverrides: boolean): void {
  const file = path.join(dir, "package.json")
  const base = {
    name: "ipc-recipe-consumer",
    version: "0.0.0",
    private: true,
    devDependencies: {
      "@maverickcer/internal-package-contract": `file:${TARBALL}`,
      typedoc: "^0.28.20",
    },
  }
  writeFileSync(
    file,
    `${JSON.stringify(withOverrides ? { ...base, overrides: getRecipe() } : base, null, 2)}\n`,
  )
}

/** Runs each patched tool on a real input in `dir`; returns the ones that failed. */
function getToolFailures(dir: string): string[] {
  mkdirSync(path.join(dir, "smoke"), { recursive: true })
  mkdirSync(path.join(dir, "src"), { recursive: true })
  writeFileSync(
    path.join(dir, "smoke", "a.md"),
    "# Title\n\nText with [a link](https://example.com).\n",
  )
  writeFileSync(
    path.join(dir, "src", "a.ts"),
    "export function f(a: number): number {\n  if (a > 1) return a\n  return 0\n}\n",
  )
  writeFileSync(
    path.join(dir, "lcov.info"),
    `TN:\nSF:${path.join(dir, "src", "a.ts")}\nDA:1,1\nDA:2,1\nDA:3,0\nend_of_record\n`,
  )
  writeFileSync(
    path.join(dir, "tsconfig.json"),
    JSON.stringify({ compilerOptions: { strict: true, types: [] }, include: ["src"] }),
  )
  writeFileSync(
    path.join(dir, "typedoc.json"),
    JSON.stringify({
      extends: ["@maverickcer/internal-package-contract/config/typedoc"],
      entryPoints: ["src/*.ts"],
      readme: "none",
      out: "site",
    }),
  )
  const getBin = (name: string) => path.join(dir, "node_modules", ".bin", name)
  const runs: [string, string[]][] = [
    ["linkinator", ["smoke/a.md", "--skip", "^https?://"]],
    ["markdownlint-cli2", ["smoke/a.md"]],
    ["crap4ts", ["src", "-c", "lcov.info"]],
    ["api-extractor", ["--help"]],
    ["stryker", ["--version"]],
    ["typedoc", []],
  ]
  const failed = runs.flatMap(([tool, args]) => {
    const r = spawnSync(getBin(tool), args, {
      cwd: dir,
      encoding: "utf8",
      shell: process.platform === "win32",
    })
    return r.status === 0
      ? []
      : [`${tool} exit ${String(r.status)}: ${`${r.stdout}${r.stderr}`.slice(-300)}`]
  })
  const core = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'const m = await import("@stryker-mutator/core"); if (typeof m.Stryker !== "function") process.exit(1)',
    ],
    { cwd: dir, encoding: "utf8" },
  )
  return core.status === 0
    ? failed
    : [...failed, `import @stryker-mutator/core exit ${String(core.status)}`]
}

/**
 * @returns the package each installed `puppeteer` folder holds, read from the lock (`name` is set only on an alias),
 *   and whether `npm ls` shows the alias.
 */
function getPuppeteer(dir: string): { packages: string[]; lsAlias: boolean } {
  const lock = JSON.parse(readFileSync(path.join(dir, "package-lock.json"), "utf8")) as {
    packages: Record<string, { name?: string }>
  }
  const packages = Object.entries(lock.packages)
    .filter(([key]) => key.endsWith("node_modules/puppeteer"))
    .map(([, entry]) => entry.name ?? "puppeteer")
  return {
    packages,
    lsAlias: getNpm(dir, ["ls", "puppeteer", "--all"]).out.includes(
      "puppeteer@npm:puppeteer-core@",
    ),
  }
}

/** @returns the listed copies npm audit still reports in `dir`, and npm ls's invalid lines. */
function judge(dir: string): { audited: string[]; invalid: string[] } {
  const audit = JSON.parse(getNpm(dir, ["audit", "--json"]).out) as {
    vulnerabilities?: Record<string, unknown>
  }
  const listed = new Set([...getListedCopies(), "typed-rest-client"])
  const audited = Object.keys(audit.vulnerabilities ?? {}).filter((name) => listed.has(name))
  const ls = getNpm(dir, ["ls", ...getListedCopies(), "--all"]).out
  return { audited, invalid: ls.split("\n").filter((line) => line.includes("invalid")) }
}

beforeAll(() => {
  work = mkdtempSync(path.join(tmpdir(), "ipc-recipe-"))
  const unpacked = path.join(work, "unpacked")
  mkdirSync(unpacked)
  // Setup only: what the tarball holds is the product, so the test below asserts on it, not this hook.
  const tar = spawnSync("tar", ["-xzf", TARBALL, "-C", unpacked, "package/SECURITY.md"], {
    encoding: "utf8",
  })
  unpack = { status: tar.status, stderr: tar.stderr }
  const file = path.join(unpacked, "package", "SECURITY.md")
  if (existsSync(file)) security = readFileSync(file, "utf8")
})

afterAll(() => {
  rmSync(work, { recursive: true, force: true })
})

describe("SECURITY.md's overrides recipe on the packed tarball", () => {
  it("ships SECURITY.md in the tarball", () => {
    expect(unpack.status, `tar: ${unpack.stderr}`).toBe(0)
    expect(security).not.toBe("")
  })

  it("names the five copies and scopes every override to a tool", () => {
    expect(getListedCopies()).toEqual(["glob", "minimatch", "qs", "semver", "katex"])
    for (const [tool, pins] of Object.entries(getRecipe())) {
      expect(typeof pins, tool).toBe("object")
    }
  })

  it("a new project with the overrides installs none of the listed copies, and every patched tool runs", () => {
    const dir = path.join(work, "fresh")
    mkdirSync(dir)
    getManifest(dir, true)
    expect(getNpm(dir, NPM_INSTALL).status).toBe(0)
    expect(judge(dir)).toEqual({ audited: [], invalid: [] })
    expect(getPuppeteer(dir)).toEqual({ packages: ["puppeteer-core"], lsAlias: true })
    expect(getToolFailures(dir)).toEqual([])
  })

  it("a project whose lock predates the overrides clears them with MIGRATING.md's steps", () => {
    const dir = path.join(work, "stale")
    mkdirSync(dir)
    getManifest(dir, false)
    expect(getNpm(dir, NPM_INSTALL).status).toBe(0)
    expect(judge(dir).audited.length).toBeGreaterThan(0)
    expect(getPuppeteer(dir).packages).toEqual(["puppeteer"])
    getManifest(dir, true)
    expect(getNpm(dir, NPM_INSTALL).status).toBe(0)
    expect(getNpm(dir, ["update", "--ignore-scripts", "--no-fund", "--no-audit"]).status).toBe(0)
    expect(judge(dir)).toEqual({ audited: [], invalid: [] })
    expect(getPuppeteer(dir)).toEqual({ packages: ["puppeteer-core"], lsAlias: true })
    expect(getToolFailures(dir)).toEqual([])
  })
})
