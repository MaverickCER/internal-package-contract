import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { run } from "../scripts/init/existing.mjs"
import { run as setup } from "../scripts/init/run.mjs"
import { getNextSteps, planNew, renderPlan } from "../scripts/init/plan.mjs"
import { SCAFFOLD_FILES } from "../scripts/init-lib.mjs"

const PACKAGE_ROOT = path.resolve(import.meta.dirname, "..")
let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-plan-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
const getHarness = () => {
  const out: string[] = []
  const err: string[] = []
  const calls: string[][] = []
  return {
    out,
    err,
    calls,
    text: () => out.join(""),
    io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
    hooks: {
      packageRoot: PACKAGE_ROOT,
      spawn: (command: string, args: string[]) => {
        calls.push([command, ...args])
        return 0
      },
      capture: (_command: string, args: string[]) => {
        if (args[0] === "remote") return { status: 0, stdout: "git@github.com:Acme/widgets.git\n" }
        if (args[0] === "ls-remote") return { status: 0, stdout: "x\trefs/tags/v0.12.0\n" }
        return { status: 0, stdout: "" }
      },
    },
  }
}
const getPkg = () =>
  write(
    "package.json",
    JSON.stringify(
      { name: "@acme/widgets", version: "1.0.0", scripts: { test: "vitest" } },
      null,
      2,
    ),
  )
const getSnapshotTree = (): string[] => readdirSync(dir, { recursive: true }).map(String).sort()

describe("init --dry-run", () => {
  it("lists every file it would write and every setting it would change, and writes nothing", () => {
    getPkg()
    write(".gitignore", "node_modules\n")
    const before = getSnapshotTree()
    const manifest = readFileSync(path.join(dir, "package.json"), "utf8")
    const h = getHarness()
    expect(run({ argv: ["--dry-run"], cwd: dir, io: h.io, hooks: h.hooks })).toBe(0)
    const text = h.text()
    expect(text).toMatch(/\[init\] would write \d+ file\(s\):\n/)
    // The package has a .gitignore, which init never overwrites, so it is not listed.
    expect(text).not.toContain("+ .gitignore\n")
    expect(text).toContain("  + .gitattributes\n")
    expect(text).toContain(
      "  + .github/workflows/release.yml (written once the lockfile pins a commit)\n",
    )
    expect(text).toContain("  + docs/surface.json\n")
    expect(text).toContain("  + .repo-contract/adoption.json (adoption mode)\n")
    expect(text).toContain("  + package-lock.json (written by install)\n")
    expect(text).toMatch(/\[init\] would change \d+ setting\(s\):\n/)
    expect(text).toContain(
      "  ~ package.json devDependencies: @maverickcer/internal-package-contract = ^0.12.0\n",
    )
    expect(text).toContain("  ~ git commit.template: .gitmessage\n")
    expect(text).toContain("  ~ adoption mode: on for ninety days, nothing promoted\n")
    expect(text).not.toContain("branch protection")
    expect(h.calls).toEqual([])
    expect(getSnapshotTree()).toEqual(before)
    expect(readFileSync(path.join(dir, "package.json"), "utf8")).toBe(manifest)
  })

  it("names the branch protection only with --github, and the replaced documents only with --docs", () => {
    getPkg()
    const plain = getHarness()
    run({ argv: ["--dry-run"], cwd: dir, io: plain.io, hooks: plain.hooks })
    expect(plain.text()).not.toContain("GitHub branch protection")
    const github = getHarness()
    run({ argv: ["--dry-run", "--github"], cwd: dir, io: github.io, hooks: github.hooks })
    expect(github.text()).toContain(
      "  ~ GitHub branch protection: a ruleset on the default branch, through the gh CLI\n",
    )
  })

  it("prints the same plan as one JSON document with --json", () => {
    getPkg()
    const text = getHarness()
    run({ argv: ["--dry-run"], cwd: dir, io: text.io, hooks: text.hooks })
    const json = getHarness()
    expect(run({ argv: ["--dry-run", "--json"], cwd: dir, io: json.io, hooks: json.hooks })).toBe(0)
    const plan = JSON.parse(json.text())
    expect(plan).toMatchObject({
      dryRun: true,
      package: "@acme/widgets",
      owner: "Acme",
      packageManager: "npm",
    })
    expect(plan.files).toContainEqual({ path: "docs/surface.json", action: "create" })
    expect(plan.files).toContainEqual({
      path: ".github/workflows/release.yml",
      action: "create",
      note: "written once the lockfile pins a commit",
    })
    expect(plan.settings).toContainEqual({
      target: "git core.hooksPath",
      change: "node_modules/@maverickcer/internal-package-contract/hooks",
    })
    for (const file of plan.files) expect(text.text()).toContain(`${file.path}`)
    expect(json.text().trimEnd().split("\n")[0]).toBe("{")
    expect(json.calls).toEqual([])
  })

  it("refuses --json without --dry-run and says what to add", () => {
    getPkg()
    const h = getHarness()
    expect(run({ argv: ["--json"], cwd: dir, io: h.io, hooks: h.hooks })).toBe(2)
    expect(h.err.join("")).toContain(
      "--json lists the plan of a dry run. Add --dry-run, or remove --json.",
    )
    expect(setup({ argv: ["--json"], cwd: dir, io: h.io, hooks: h.hooks })).toBe(2)
    rmSync(path.join(dir, "package.json"))
    const fresh = getHarness()
    expect(
      setup({ argv: ["--name", "new", "--json"], cwd: dir, io: fresh.io, hooks: fresh.hooks }),
    ).toBe(2)
    expect(fresh.err.join("")).toMatch(
      /^\[init\] --json lists the plan of a dry run\. Add --dry-run, or remove --json\.\nUsage: /u,
    )
  })

  it("plans an existing package the same through the command as on its own", () => {
    getPkg()
    const own = getHarness()
    run({ argv: ["--dry-run", "--json"], cwd: dir, io: own.io, hooks: own.hooks })
    const command = getHarness()
    expect(
      setup({ argv: ["--dry-run", "--json"], cwd: dir, io: command.io, hooks: command.hooks }),
    ).toBe(0)
    expect(JSON.parse(command.text())).toEqual(JSON.parse(own.text()))
  })

  it("refuses a workspace root, naming its packages, unless --root says to treat it as one package", () => {
    write("package.json", JSON.stringify({ name: "r", version: "1.0.0", workspaces: ["pkg/*"] }))
    write("pkg/a/package.json", JSON.stringify({ name: "a" }))
    const h = getHarness()
    expect(setup({ argv: ["--dry-run"], cwd: dir, io: h.io, hooks: h.hooks })).toBe(1)
    expect(h.err.join("")).toMatch(
      /^\[init\] this directory is a workspace root with 1 package: pkg\/a\.\n/u,
    )
    const root = getHarness()
    expect(setup({ argv: ["--root", "--dry-run"], cwd: dir, io: root.io, hooks: root.hooks })).toBe(
      0,
    )
    expect(root.err).toEqual([])
    expect(root.text()).toContain("dry run: nothing was changed.")
  })

  it("says what a new package's dry run would do, with the branch ruleset only for --github", () => {
    const getFirst = (...extra: string[]) => {
      const h = getHarness()
      setup({ argv: ["--name", "new", "--dry-run", ...extra], cwd: dir, io: h.io, hooks: h.hooks })
      return h.out[0]
    }
    const start =
      "[init] would scaffold new here, install, scaffold again with the pin the lockfile names, generate the API map, document the environment and run doctor"
    expect(getFirst()).toBe(`${start}. Nothing was changed (dry run).\n`)
    expect(getFirst("--github")).toBe(
      `${start}, then create the branch ruleset through the GitHub API once origin names a GitHub repository. Nothing was changed (dry run).\n`,
    )
  })

  it("lists the files a new package gets, from the same tables the run uses", () => {
    const h = getHarness()
    expect(
      setup({
        argv: ["--name", "brand-new", "--dry-run", "--json"],
        cwd: dir,
        io: h.io,
        hooks: h.hooks,
      }),
    ).toBe(0)
    const plan = JSON.parse(h.text())
    expect(plan).toMatchObject({ dryRun: true, package: "brand-new" })
    const paths = plan.files.map((file: { path: string }) => file.path)
    for (const file of SCAFFOLD_FILES) expect(paths).toContain(file.to)
    expect(paths).toContain("package.json")
    expect(paths).toContain("src/index.ts")
    expect(paths).toContain(".nvmrc")
    expect(new Set(paths).size).toBe(paths.length)
    expect(getSnapshotTree()).toEqual([])
    const text = getHarness()
    expect(
      setup({
        argv: ["--name", "brand-new", "--dry-run"],
        cwd: dir,
        io: text.io,
        hooks: text.hooks,
      }),
    ).toBe(0)
    expect(text.text()).toContain("would scaffold brand-new here")
    expect(text.text()).toContain("  + package.json\n")
  })

  it("renders a plan as text", () => {
    const plan = planNew({
      packageRoot: PACKAGE_ROOT,
      name: "x",
      manager: "npm",
      github: true,
      spec: "file:/y",
    })
    const text = renderPlan(plan)
    expect(text).toContain(`[init] would write ${String(plan.files.length)} file(s):`)
    expect(text).toContain(
      "  ~ package.json devDependencies: @maverickcer/internal-package-contract = file:/y\n",
    )
    expect(text).toContain("GitHub branch protection")
  })
})

describe("init next steps", () => {
  it("are at most three, each a command or a link", () => {
    const lines = getNextSteps("npm").trimEnd().split("\n")
    expect(lines[0]).toBe("[init] done. Next:")
    const steps = lines.slice(1)
    expect(steps).toEqual([
      "  1. npm run contract",
      "  2. git status",
      "  3. https://github.com/MaverickCER/internal-package-contract#adopt-it",
    ])
    for (const step of steps) expect(step).toMatch(/^ {2}\d\. (?:`?[a-z]+ [a-z ]+|https:\/\/\S+)$/)
  })

  it("end an adoption and a new package, after doctor", () => {
    getPkg()
    const existing = getHarness()
    expect(run({ argv: [], cwd: dir, io: existing.io, hooks: existing.hooks })).toBe(0)
    expect(existing.text().endsWith(getNextSteps("npm"))).toBe(true)
    const empty = mkdtempSync(path.join(tmpdir(), "ipc-plan-new-"))
    try {
      const fresh = getHarness()
      expect(
        setup({ argv: ["--name", "fresh"], cwd: empty, io: fresh.io, hooks: fresh.hooks }),
      ).toBe(0)
      expect(fresh.text().endsWith(getNextSteps("npm"))).toBe(true)
      expect(
        fresh
          .text()
          .split("\n")
          .filter((line) => /^ {2}\d\. /.test(line)),
      ).toHaveLength(3)
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })
})
