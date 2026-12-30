import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { getEmptyHooksPath } from "./support.js"

/**
 * A package made by `init --name` has to work before anyone has touched it: install, and pass the
 * checks that only look at files the scaffold itself wrote. These tests scaffold one for real and
 * check that, so a template edit cannot quietly ship a package that fails on its first command.
 */
const ROOT = path.resolve(import.meta.dirname, "..")
const BIN = path.join(ROOT, "bin", "contract.mjs")
// Node runs Prettier's own entry file: `.bin/prettier` is a `.cmd` shim on Windows, which execFileSync cannot start.
const PRETTIER = path.join(ROOT, "node_modules", "prettier", "bin", "prettier.cjs")
let dir: string
/** How `init --name` ended in beforeAll; the first test asserts on it, since what init does is the product. */
let scaffold: { status: number | null; output: string } = { status: null, output: "" }

/** What a failed Prettier run printed; anything that is not a nonzero exit (a spawn failure) is rethrown. */
function getPrettierFailure(error: unknown): string {
  const failure = error as { status?: unknown; stdout?: string; stderr?: string }
  if (typeof failure.status !== "number") throw error
  return `${failure.stdout ?? ""}${failure.stderr ?? ""}`
}

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-scaffold-health-"))
  const init = spawnSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q"], {
    cwd: dir,
    encoding: "utf8",
  })
  // Setup checks throw: an expect in beforeAll would report the tests as skipped instead of failing the run.
  if (init.error !== undefined) throw new Error(`git init failed to start: ${String(init.error)}`)
  if (init.status !== 0) throw new Error(`git init failed: ${init.stdout}${init.stderr}`)
  const run = spawnSync(
    process.execPath,
    [
      BIN,
      "init",
      "--name",
      "health-demo",
      "--owner",
      "ExampleOwner",
      "--description",
      "A health demo",
      "--spec",
      `file:${ROOT}`,
    ],
    { cwd: dir, encoding: "utf8" },
  )
  scaffold = { status: run.status, output: `${run.stdout}${run.stderr}` }
  if (run.status !== 0) return
  // A throwaway repository for the test, so its own hooks (the full contract) are not what is under test.
  getGit("add", "-A")
  getGit("-c", "core.hooksPath=/dev/null", "commit", "-q", "-m", "chore: scaffold")
  // `init` installs the scaffold's dependencies. That took 133 s on one Windows runner and 187 s on
  // another, slower one (2026-11-10), so the limit leaves room for a runner three times slower.
}, 600_000)

/** Runs git in the scaffolded package, as a throwaway committer. */
function getGit(...args: string[]): void {
  const run = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: dir,
    encoding: "utf8",
  })
  expect(run.status, `git ${args.join(" ")}: ${run.stdout}${run.stderr}`).toBe(0)
}

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe("a freshly scaffolded package", () => {
  it("is made by init --name, which exits 0", () => {
    expect(scaffold.status, scaffold.output).toBe(0)
  })

  it("is left byte-for-byte unchanged by running init again, which only finishes what is missing", () => {
    const getSnapshot = (): Record<string, string> => {
      const files: Record<string, string> = {}
      const walk = (current: string): void => {
        for (const entry of readdirSync(current, { withFileTypes: true })) {
          if (entry.name === ".git" || entry.name === "node_modules") continue
          const full = path.join(current, entry.name)
          if (entry.isDirectory()) walk(full)
          else files[path.relative(dir, full)] = readFileSync(full, "utf8")
        }
      }
      walk(dir)
      return files
    }
    const before = getSnapshot()
    const again = spawnSync(process.execPath, [BIN, "init", "--owner", "ExampleOwner"], {
      cwd: dir,
      encoding: "utf8",
    })
    expect(again.status, `${again.stdout}${again.stderr}`).toBe(0)
    expect(getSnapshot()).toEqual(before)
    // Running init again takes about 12 s on its own; under the full suite's parallel load it needs more than the default 20 s.
  }, 120_000)

  it("starts green in CI without a Socket token: a dated environment record that forces the decision later", () => {
    const registry = JSON.parse(
      readFileSync(path.join(dir, ".repo-contract", "exceptions", "environment.json"), "utf8"),
    ) as { exceptions: Record<string, string>[] }
    const record = registry.exceptions.find((r) => r["id"] === "environment:SecuritySocket:no-key")
    expect(record).toBeDefined()
    expect(record?.["check"]).toBe("SecuritySocket")
    expect(record?.["code"]).toBe("no-key")
    // Every version-2 field is written, so the record is complete on day one, and it expires.
    for (const key of [
      "ruleBroken",
      "attempted",
      "constraint",
      "whyPreferable",
      "residualRisk",
      "revisitWhen",
    ]) {
      expect(record?.[key]?.length ?? 0).toBeGreaterThan(0)
    }
    const expires = new Date(record?.["expires"] ?? "")
    const days = (expires.getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(85)
    expect(days).toBeLessThan(91)
  })

  it("carries the repository rules for an agent", () => {
    const agents = readFileSync(path.join(dir, "AGENTS.md"), "utf8")
    expect(agents).toContain("`health-demo`")
    expect(agents).toContain("Co-Authored-By")
    expect(agents).toContain("--no-verify")
    expect(agents).toContain("npm run verify")
  })

  it("declares @types/node for the Node floor it supports, so it can install", () => {
    const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as {
      engines: { node: string }
      devDependencies: Record<string, string>
    }
    const floor = /(\d+)/.exec(pkg.engines.node)?.[1]
    expect(floor).toBeDefined()
    expect(pkg.devDependencies["@types/node"]).toMatch(new RegExp(`^\\^${String(floor)}\\.`))
  })

  it("is already formatted the way the Format check wants", () => {
    let output = ""
    try {
      execFileSync(
        process.execPath,
        [
          PRETTIER,
          "--check",
          "--config",
          path.join(ROOT, "prettier.config.mjs"),
          "--ignore-path",
          ".prettierignore",
          ".",
        ],
        { cwd: dir, encoding: "utf8", stdio: "pipe" },
      )
    } catch (error) {
      output = getPrettierFailure(error)
    }
    expect(output, "files Prettier would rewrite").toBe("")
  })

  it("has no install-time script: the hooks are installed on purpose, not as a side effect of npm install", () => {
    const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as {
      scripts: Record<string, string>
    }
    for (const name of ["preinstall", "install", "postinstall", "prepare", "prepublish"]) {
      expect(pkg.scripts, name).not.toHaveProperty(name)
    }
    expect(existsSync(path.join(dir, "scripts", "install-hooks.mjs"))).toBe(false)
  })

  it("defines the verify gate the shared release workflow runs before it publishes", () => {
    const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as {
      scripts: Record<string, string>
    }
    // Without a `verify` script the release workflow falls back to a bare build and publishes anyway.
    expect(pkg.scripts["verify"]).toBeDefined()
    for (const step of ["typecheck", "lint", "format:check", "build", "test:coverage"]) {
      expect(pkg.scripts["verify"], `verify should run ${step}`).toContain(`npm run ${step}`)
    }
    expect(pkg.scripts["prepublishOnly"]).toBe("npm run verify")
  })

  /** Runs the scaffold's own TypeScript over its tsconfig and returns what it printed and its exit code. */
  function runScaffoldTsc(): { output: string; status: number | null } {
    const tsc = path.join(dir, "node_modules", "typescript", "bin", "tsc")
    const run = spawnSync(process.execPath, [tsc, "--noEmit", "-p", "tsconfig.json"], {
      cwd: dir,
      encoding: "utf8",
    })
    expect(run.error, `tsc failed to start: ${String(run.error)}`).toBeUndefined()
    return { output: `${run.stdout}${run.stderr}`, status: run.status }
  }

  it("typechecks as scaffolded, against this package's public names", { timeout: 300_000 }, () => {
    // A template file that imports a renamed or removed export passes every file check above and fails on the
    // consumer's first `npm run typecheck`.
    const { output, status } = runScaffoldTsc()
    expect(output, "tsc output").toBe("")
    expect(status, output).toBe(0)
  })

  it(
    "would fail that typecheck on a file importing an old public name (the guard can fail)",
    { timeout: 300_000 },
    () => {
      const planted = path.join(dir, "src", "stale-import.ts")
      writeFileSync(
        planted,
        'import { typedConfig } from "@maverickcer/internal-package-contract/eslint-typed"\nexport { typedConfig }\n',
      )
      try {
        const { output, status } = runScaffoldTsc()
        expect(status).not.toBe(0)
        expect(output).toMatch(/error TS(?:2305|2724):[^\n]*typedConfig/u)
      } finally {
        rmSync(planted, { force: true })
      }
    },
  )

  /** Loads one module of the scaffold in Node, as the tool that reads it does, and returns its stderr and exit code. */
  function loadScaffoldModule(file: string): { stderr: string; status: number | null } {
    const run = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", `await import(${JSON.stringify(`./${file}`)})`],
      { cwd: dir, encoding: "utf8" },
    )
    return { stderr: run.stderr, status: run.status }
  }

  it(
    "loads every config module it ships, which tsconfig does not cover, against this package's public names",
    { timeout: 300_000 },
    () => {
      // The config modules and the benchmark files are outside tsconfig's include, so the typecheck above never reads
      // their imports; loading them is what ESLint, Prettier, Stryker and the benchmark runner do. The benchmark suite
      // imports the built package, as a consumer does, so the scaffold is built first with its own build script.
      const build = spawnSync("npm", ["run", "build"], {
        cwd: dir,
        encoding: "utf8",
        shell: process.platform === "win32",
      })
      expect(build.status, `${build.stdout}${build.stderr}`).toBe(0)
      const modules = [
        "eslint.config.js",
        "prettier.config.mjs",
        "stryker.config.mjs",
        // vitest's native config loader (`--configLoader native`) is a plain Node import, as here: no "./x.js" for x.ts.
        "vitest.config.ts",
        "benchmarks/budgets.mjs",
        "benchmarks/suite.mjs",
      ]
      for (const file of modules) {
        const { stderr, status } = loadScaffoldModule(file)
        expect(stderr, file).toBe("")
        expect(status, file).toBe(0)
      }
    },
  )

  it("would fail to load a config module importing an old public name (the guard can fail)", () => {
    const planted = path.join(dir, "stale.config.mjs")
    writeFileSync(
      planted,
      'import { typedConfig } from "@maverickcer/internal-package-contract/eslint-typed"\nexport default typedConfig\n',
    )
    try {
      const { stderr, status } = loadScaffoldModule("stale.config.mjs")
      expect(status).not.toBe(0)
      expect(stderr).toContain("does not provide an export named 'typedConfig'")
    } finally {
      rmSync(planted, { force: true })
    }
  })

  it("links from its documents to nothing outside the package by a relative path", () => {
    // `../../security/advisories/new` resolves on github.com but is a dead link in the tarball.
    const escaping = readdirSync(dir)
      .filter((file) => file.endsWith(".md"))
      .flatMap((file) =>
        readFileSync(path.join(dir, file), "utf8")
          .split("\n")
          .flatMap((line, index) =>
            /\]\(\.\.\//.test(line) ? [`${file}:${String(index + 1)}`] : [],
          ),
      )
    expect(escaping).toEqual([])
  })

  it("publishes its own documents, anchored to the package root, and carries the guard for their links", () => {
    const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as {
      files: string[]
    }
    // "*.md" would also match Markdown inside any directory another entry opens, such as generated files.
    expect(pkg.files).toContain("/*.md")
    expect(pkg.files).not.toContain("*.md")
    expect(existsSync(path.join(dir, "test", "docs-pack-links.test.ts"))).toBe(true)
  })

  it("ships the committed API report that the ApiDocsReport check compares against", () => {
    const report = path.join(dir, "docs", "api-report", "README.md")
    expect(existsSync(report)).toBe(true)
    expect(readFileSync(report, "utf8")).toContain("# health-demo")
  })
})
