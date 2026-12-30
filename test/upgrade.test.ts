import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { STEP_LIMIT_MS } from "../scripts/command-limits.mjs"
import { getKeepsSkill, getTypedTierStep, run, runCommand } from "../scripts/upgrade/run.mjs"
import { getEmptyHooksPath } from "./support.js"

const SHA = "a".repeat(40)
let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-upgrade-"))
  // upgrade refuses a folder git cannot read. A repository that hides untracked files lets each test write the
  // files it needs and still start from a tree with no uncommitted edits.
  spawnSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q"], { cwd: dir })
  spawnSync("git", ["config", "core.hooksPath", getEmptyHooksPath()], { cwd: dir })
  spawnSync("git", ["config", "status.showUntrackedFiles", "no"], { cwd: dir })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const write = (rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
  writeFileSync(path.join(dir, rel), text)
}
const getProject = (spec = "github:MaverickCER/internal-package-contract#v0.11.0"): void => {
  write(
    "package.json",
    JSON.stringify({
      name: "demo",
      devDependencies: { "@maverickcer/internal-package-contract": spec },
    }),
  )
  write(
    "package-lock.json",
    JSON.stringify({
      packages: {
        "node_modules/@maverickcer/internal-package-contract": {
          resolved: `git+ssh://git@github.com/MaverickCER/internal-package-contract.git#${SHA}`,
        },
      },
    }),
  )
}
const getHarness = (status = 0, failOn?: string) => {
  const out: string[] = []
  const err: string[] = []
  const calls: string[][] = []
  const io = { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) }
  const spawn = (command: string, args: string[], cwd: string) => {
    calls.push([command, ...args])
    expect(cwd).toBe(dir)
    return failOn !== undefined && args.join(" ").includes(failOn) ? 1 : status
  }
  return { out, err, calls, io, spawn }
}
const BIN = path.join(
  "node_modules",
  "@maverickcer",
  "internal-package-contract",
  "bin",
  "contract.mjs",
)

describe("upgrade", () => {
  it("asks for exactly one release tag, and says what a tag looks like", () => {
    for (const argv of [[], ["main"], ["v0.12"], ["v0.12.0", "extra"], ["0.12.0"]]) {
      const h = getHarness()
      expect(run({ argv, cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(2)
      expect(h.err.join("")).toBe(
        "[upgrade] expected one release tag such as v0.12.0.\nUsage: internal-package-contract upgrade <vX.Y.Z>\n",
      )
      expect(h.calls).toEqual([])
    }
  })
  it("needs a package.json and a package-lock.json", () => {
    const h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(1)
    expect(h.err.join("")).toBe(
      "[upgrade] needs a package.json and a package-lock.json in this directory.\n",
    )
    write("package.json", "{}")
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(1)
    expect(h.err.join("")).toContain("needs a package.json and a package-lock.json")
  })
  it("needs each of the two files, not just one", () => {
    write("package.json", "{}")
    let h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(1)
    expect(h.err.join("")).toBe(
      "[upgrade] needs a package.json and a package-lock.json in this directory.\n",
    )
    rmSync(path.join(dir, "package.json"))
    write("package-lock.json", "{}")
    h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(1)
    expect(h.err.join("")).toBe(
      "[upgrade] needs a package.json and a package-lock.json in this directory.\n",
    )
  })
  it("says what it is doing at every step, in order, and nothing else", () => {
    getProject()
    mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true })
    write("docs/site.json", "{}")
    write("docs/skill.json", "{}")
    write("ci/env.schema.ts", "export {}\n")
    mkdirSync(path.join(dir, "benchmarks"))
    const h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(0)
    expect(h.out.join("")).toBe(
      [
        "[upgrade] install @maverickcer/internal-package-contract v0.12.0",
        "[upgrade] re-pin the workflows that call its reusable workflows",
        "[upgrade] bring the managed files up to date",
        "[upgrade] regenerate the generated regions",
        "[upgrade] regenerate the agent skill",
        "[upgrade] regenerate docs/ENVIRONMENT.md",
        "[upgrade] regenerate the landing page",
        "[upgrade] copy the benchmark guides",
        "[upgrade] done. Review the changes, add a changeset, run the contract, and commit.",
        "",
      ].join("\n"),
    )
  })
  it("only re-pins workflows when there is a workflow folder, and only to a full commit", () => {
    getProject()
    const none = getHarness()
    run({ argv: ["v0.12.0"], cwd: dir, io: none.io, hooks: { spawn: none.spawn } })
    expect(none.calls.some((call) => call[1]?.endsWith("repin-workflows.mjs"))).toBe(false)
    mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true })
    write(
      "package-lock.json",
      JSON.stringify({
        packages: {
          "node_modules/@maverickcer/internal-package-contract": {
            resolved: `git+ssh://git@github.com/O/ipc.git#${SHA}-extra`,
          },
        },
      }),
    )
    const longer = getHarness()
    run({ argv: ["v0.12.0"], cwd: dir, io: longer.io, hooks: { spawn: longer.spawn } })
    expect(longer.calls.some((call) => call[1]?.endsWith("repin-workflows.mjs"))).toBe(false)
  })
  it("does not mistake a folder for the file or folder it looks for", () => {
    getProject()
    mkdirSync(path.join(dir, ".github"))
    mkdirSync(path.join(dir, "docs"))
    mkdirSync(path.join(dir, "ci"))
    const h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(0)
    expect(h.calls.map((call) => call.slice(1, 3))).toEqual([
      ["install", "--save-dev"],
      [BIN, "sync"],
      [BIN, "generate"],
    ])
  })
  it("reads a github: dependency only from the start of the spec, and a lockfile that lacks the entry", () => {
    getProject("npm:github:O/r#v1.0.0")
    const h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(1)
    getProject()
    mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true })
    for (const lock of [
      { packages: {} },
      { packages: { "node_modules/@maverickcer/internal-package-contract": {} } },
    ]) {
      write("package-lock.json", JSON.stringify(lock))
      const quiet = getHarness()
      expect(
        run({ argv: ["v0.12.0"], cwd: dir, io: quiet.io, hooks: { spawn: quiet.spawn } }),
      ).toBe(0)
      expect(quiet.calls.map((call) => call[1])).toEqual(["install", BIN, BIN])
    }
  })
  it("refuses a dependency that is neither from npm nor a github: one", () => {
    getProject("file:../internal-package-contract")
    const h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(1)
    expect(h.err.join("")).toBe(
      "[upgrade] @maverickcer/internal-package-contract is not a devDependency here (from npm or a github: one), so there is no release to move it to. Add it with `npm install --save-dev @maverickcer/internal-package-contract`.\n",
    )
    write("package.json", JSON.stringify({ name: "demo" }))
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(1)
  })
  it("reads the dependency from dependencies as well as devDependencies", () => {
    write(
      "package.json",
      JSON.stringify({
        dependencies: { "@maverickcer/internal-package-contract": "github:Org/ipc#v0.1.0" },
      }),
    )
    write("package-lock.json", "{}")
    const h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(0)
    expect(h.calls[0]).toEqual([
      "npm",
      "install",
      "--save-dev",
      "--ignore-scripts",
      "@maverickcer/internal-package-contract@github:Org/ipc#v0.12.0",
    ])
  })
  it("installs the release, then runs only the steps the package has files for", () => {
    getProject()
    const h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(0)
    expect(h.calls).toEqual([
      [
        "npm",
        "install",
        "--save-dev",
        "--ignore-scripts",
        "@maverickcer/internal-package-contract@github:MaverickCER/internal-package-contract#v0.12.0",
      ],
      ["node", BIN, "sync", "--apply", "--update"],
      ["node", BIN, "generate"],
    ])
    expect(h.out.join("")).toBe(
      "[upgrade] install @maverickcer/internal-package-contract v0.12.0\n[upgrade] bring the managed files up to date\n[upgrade] regenerate the generated regions\n[upgrade] done. Review the changes, add a changeset, run the contract, and commit.\n",
    )
  })
  it("also re-pins workflows, regenerates the skill, the environment catalog and the site, and copies the guides when the package has them", () => {
    getProject()
    mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true })
    write("docs/site.json", "{}")
    write("docs/skill.json", "{}")
    write("ci/env.schema.ts", "export {}\n")
    mkdirSync(path.join(dir, "benchmarks"))
    const h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(0)
    expect(h.calls.slice(1)).toEqual([
      [
        "node",
        path.join(
          "node_modules",
          "@maverickcer",
          "internal-package-contract",
          "scripts",
          "repin-workflows.mjs",
        ),
        "internal-package-contract",
        SHA,
        "v0.12.0",
      ],
      ["node", BIN, "sync", "--apply", "--update"],
      ["node", BIN, "generate"],
      ["node", BIN, "skill"],
      ["node", BIN, "env"],
      ["node", BIN, "site"],
      ["node", BIN, "sync-benchmark-guides"],
    ])
  })
  it("skips the workflow re-pin when the lockfile has no commit to pin to", () => {
    getProject()
    write("package-lock.json", "{}")
    mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true })
    const h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(0)
    expect(h.calls.map((call) => call[1])).toEqual(["install", BIN, BIN])
  })
  it("regenerates the agent skill when package.json turns on AgentSkill, even without docs/skill.json", () => {
    getProject()
    write(
      "package.json",
      JSON.stringify({
        devDependencies: {
          "@maverickcer/internal-package-contract":
            "github:MaverickCER/internal-package-contract#v0.11.0",
        },
        "internal-package-contract": { checks: ["AmbientCapabilities", "AgentSkill"] },
      }),
    )
    const h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(0)
    expect(h.calls.slice(1).map((call) => call[2])).toEqual(["sync", "generate", "skill"])
  })
  it("never refreshes the API or surface baselines: they follow the package's own releases", () => {
    getProject()
    mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true })
    write("docs/skill.json", "{}")
    write("ci/env.schema.ts", "export {}\n")
    const h = getHarness()
    run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })
    expect(h.calls.flat()).not.toContain("update-baseline")
  })
  it("stops at a failing regeneration like any other step", () => {
    getProject()
    write("ci/env.schema.ts", "export {}\n")
    const h = getHarness(0, "generate")
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(1)
    expect(h.calls.slice(1).map((call) => call[2])).toEqual(["sync", "generate"])
    expect(h.err.join("")).toContain('"regenerate the generated regions" failed')
  })
  it("stops at the first step that fails and says how to undo it", () => {
    getProject()
    write("docs/site.json", "{}")
    const h = getHarness(0, "sync --apply")
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(1)
    expect(h.calls).toHaveLength(2)
    expect(h.err.join("")).toBe(
      '[upgrade] stopped: "bring the managed files up to date" failed. Fix what it printed above, then run upgrade again. Nothing is committed; `git restore .` undoes the run.\n',
    )
    const first = getHarness(0, "install")
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: first.io, hooks: { spawn: first.spawn } })).toBe(
      1,
    )
    expect(first.calls).toHaveLength(1)
    expect(first.err.join("")).toContain(
      '"install @maverickcer/internal-package-contract v0.12.0" failed',
    )
  })
  it("refuses a folder where git cannot list the uncommitted changes, and says what to run", () => {
    getProject()
    rmSync(path.join(dir, ".git"), { recursive: true, force: true })
    const h = getHarness()
    // A folder under the system temp directory sits in no repository, so git status fails there.
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(1)
    expect(h.err.join("")).toBe(
      "[upgrade] git could not list the uncommitted changes here, so upgrade does not know what it would overwrite. Run `npx internal-package-contract doctor` first, then run `git status` in this folder, fix what it reports, and run upgrade again.\n",
    )
    expect(h.calls).toEqual([])
  })
  it("says a step that did not run to the end could not start or ran past the step limit", () => {
    getProject()
    const err: string[] = []
    const io = { writeOut: () => undefined, writeError: (t: string) => err.push(t) }
    expect(run({ argv: ["v0.12.0"], cwd: dir, io, hooks: { spawn: () => null } })).toBe(1)
    expect(err.join("")).toBe(
      `[upgrade] stopped: "install @maverickcer/internal-package-contract v0.12.0" did not run to the end: \`npm\` could not start, or ran past the ${String(STEP_LIMIT_MS / 60_000)}-minute step limit. Check that \`npm\` is on PATH and the network answers, then run upgrade again. Nothing is committed; \`git restore .\` undoes the run.\n`,
    )
  })
  it("refuses to start over uncommitted edits to the files it rewrites", () => {
    getProject()
    const getGit = (...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8" })
    getGit("-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q")
    getGit("config", "core.hooksPath", getEmptyHooksPath())
    getGit("add", "-A")
    getGit("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init")
    const clean = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: clean.io, hooks: { spawn: clean.spawn } })).toBe(
      0,
    )
    write(
      "package.json",
      JSON.stringify({
        name: "edited",
        devDependencies: { "@maverickcer/internal-package-contract": "github:O/r#v1.0.0" },
      }),
    )
    const h = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(1)
    expect(h.err.join("")).toBe(
      "[upgrade] commit or stash these first, since the upgrade rewrites them:\n- package.json\n",
    )
    write("package-lock.json", "{}")
    const two = getHarness()
    expect(run({ argv: ["v0.12.0"], cwd: dir, io: two.io, hooks: { spawn: two.spawn } })).toBe(1)
    expect(two.err.join("")).toBe(
      "[upgrade] commit or stash these first, since the upgrade rewrites them:\n- package-lock.json\n- package.json\n",
    )
    expect(h.calls).toEqual([])
  })
})

describe("runCommand", () => {
  it("returns the exit code of what it ran, in the folder it was told, and null when it did not run", () => {
    expect(runCommand(process.execPath, ["-e", "process.exit(0)"], dir)).toBe(0)
    expect(runCommand(process.execPath, ["-e", "process.exit(3)"], dir)).toBe(3)
    writeFileSync(path.join(dir, "here.txt"), "x")
    expect(
      runCommand(
        process.execPath,
        ["-e", "process.exit(require('fs').existsSync('here.txt') ? 0 : 4)"],
        dir,
      ),
    ).toBe(0)
    expect(runCommand("this-command-does-not-exist-anywhere", [], dir)).toBeNull()
    // Windows reports a command that is not there as exit code 1 together with an error: it did not run.
    expect(
      runCommand("x", [], dir, () => ({ status: 1, error: new Error("spawn x ENOENT") })),
    ).toBeNull()
    expect(runCommand("x", [], dir, () => ({ status: 1, error: null }))).toBe(1)
    expect(runCommand("x", [], dir, () => ({ status: 3 }))).toBe(3)
  })

  it("gives each step a time limit, so a stalled install ends as a step that did not finish", () => {
    let seen: unknown
    runCommand("npm", ["install"], dir, (_command, _args, options) => {
      seen = options
      return { status: 0 }
    })
    expect(seen).toEqual({ cwd: dir, stdio: "inherit", timeout: STEP_LIMIT_MS })
    expect(
      runCommand("x", [], dir, () => ({ status: null, error: new Error("spawnSync x ETIMEDOUT") })),
    ).toBeNull()
  })
})

describe("getKeepsSkill", () => {
  it("is true for docs/skill.json or an AgentSkill entry, and false otherwise", () => {
    write("package.json", JSON.stringify({ name: "demo" }))
    expect(getKeepsSkill(dir)).toBe(false)
    write("package.json", JSON.stringify({ "internal-package-contract": { checks: "AgentSkill" } }))
    expect(getKeepsSkill(dir)).toBe(false)
    write(
      "package.json",
      JSON.stringify({ "internal-package-contract": { checks: ["AmbientCapabilities"] } }),
    )
    expect(getKeepsSkill(dir)).toBe(false)
    write(
      "package.json",
      JSON.stringify({ "internal-package-contract": { checks: ["AgentSkill"] } }),
    )
    expect(getKeepsSkill(dir)).toBe(true)
    write("package.json", JSON.stringify({ name: "demo" }))
    write("docs/skill.json", "{}")
    expect(getKeepsSkill(dir)).toBe(true)
  })
})

describe("upgrade of a package still on the unscoped name", () => {
  it("renames the dependency first, says so, then installs the release under the scoped name from its git tag", () => {
    getProject()
    const manifest = JSON.stringify({
      name: "demo",
      devDependencies: {
        "internal-package-contract": "github:MaverickCER/internal-package-contract#v0.21.0",
      },
      "internal-package-contract": { checks: ["AmbientCapabilities"] },
    })
    write("package.json", manifest)
    const h = getHarness()
    const renamed: string[] = []
    const rename = (cwd: string) => {
      renamed.push(cwd)
      return { changed: ["eslint.config.js", "package.json"] }
    }
    expect(run({ argv: ["v0.22.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn, rename } })).toBe(
      0,
    )
    expect(renamed).toEqual([dir])
    expect(h.out[0]).toBe(
      '[upgrade] from 0.22.0 the standard is installed as @maverickcer/internal-package-contract, so this renamed the dependency and its import specifiers in: eslint.config.js, package.json. The "internal-package-contract" settings key and the `internal-package-contract` command keep their names.\n',
    )
    expect(h.calls[0]).toEqual([
      "npm",
      "install",
      "--save-dev",
      "--ignore-scripts",
      "@maverickcer/internal-package-contract@github:MaverickCER/internal-package-contract#v0.22.0",
    ])
  })

  it("renames for real: the key and the specifiers change, the settings key stays", () => {
    getProject()
    write(
      "package.json",
      JSON.stringify(
        {
          name: "demo",
          devDependencies: {
            "internal-package-contract": "github:MaverickCER/internal-package-contract#v0.21.0",
          },
          "internal-package-contract": { checks: ["AmbientCapabilities"] },
        },
        null,
        2,
      ),
    )
    write("eslint.config.js", 'export { default } from "internal-package-contract/eslint"\n')
    spawnSync("git", ["add", "package.json", "eslint.config.js", "package-lock.json"], { cwd: dir })
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init"], {
      cwd: dir,
    })
    const h = getHarness()
    expect(run({ argv: ["v0.22.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(0)
    const after = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as Record<
      string,
      unknown
    >
    expect(after["devDependencies"]).toEqual({
      "@maverickcer/internal-package-contract":
        "github:MaverickCER/internal-package-contract#v0.21.0",
    })
    expect(after["internal-package-contract"]).toEqual({ checks: ["AmbientCapabilities"] })
    expect(readFileSync(path.join(dir, "eslint.config.js"), "utf8")).toBe(
      'export { default } from "@maverickcer/internal-package-contract/eslint"\n',
    )
  })

  it("stops with the next step when the rename cannot list the files", () => {
    getProject("github:MaverickCER/internal-package-contract#v0.21.0")
    write(
      "package.json",
      JSON.stringify({ devDependencies: { "internal-package-contract": "^0.21.0" } }),
    )
    const h = getHarness()
    expect(
      run({
        argv: ["v0.22.0"],
        cwd: dir,
        io: h.io,
        hooks: { spawn: h.spawn, rename: () => ({ error: "git said no." }) },
      }),
    ).toBe(1)
    expect(h.err.join("")).toBe("[upgrade] stopped: git said no.\n")
    expect(h.calls).toEqual([])
  })
})

describe("upgrade of an install from the npm registry", () => {
  const getRegistry = (version: string, operator = "^") => {
    write(
      "package.json",
      JSON.stringify({
        name: "demo",
        devDependencies: { "@maverickcer/internal-package-contract": `${operator}${version}` },
      }),
    )
    write(
      "package-lock.json",
      JSON.stringify({
        packages: {
          "node_modules/@maverickcer/internal-package-contract": {
            version,
            resolved: `https://registry.npmjs.org/internal-package-contract/-/internal-package-contract-${version}.tgz`,
          },
        },
      }),
    )
    write(".github/workflows/ci.yml", "jobs: {}\n")
  }

  it("needs no commit when the package has a .github folder but no workflows", () => {
    getRegistry("0.21.0")
    rmSync(path.join(dir, ".github/workflows"), { recursive: true })
    const h = getHarness()
    expect(
      run({
        argv: ["v0.22.0"],
        cwd: dir,
        io: h.io,
        hooks: { spawn: h.spawn, lookup: () => undefined },
      }),
    ).toBe(0)
    expect(h.err).toEqual([])
  })

  it("ends with the step that turns on the typed ESLint tier when the config lacks it", () => {
    getProject()
    write("eslint.config.js", "export default []\n")
    const h = getHarness()
    expect(run({ argv: ["v0.22.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn } })).toBe(0)
    expect(h.out.at(-2)).toBe(`[upgrade] ${String(getTypedTierStep(dir))}\n`)
    expect(h.out.at(-1)).toMatch(/^\[upgrade\] done\./u)
  })

  it("keeps the operator the pin had: none for an exact pin, `~` for a tilde range", () => {
    for (const [operator, flag] of [
      ["", "--save-exact"],
      ["~", "--save-prefix=~"],
      [">=0.20.0 ^", "--save-exact"],
      ["npm:@maverickcer/internal-package-contract@^", "--save-prefix=^"],
      ["npm:@maverickcer/internal-package-contract@", "--save-exact"],
    ] as const) {
      getRegistry("0.21.0", operator)
      const h = getHarness()
      expect(
        run({
          argv: ["v0.22.0"],
          cwd: dir,
          io: h.io,
          hooks: { spawn: h.spawn, lookup: () => SHA },
        }),
      ).toBe(0)
      expect(h.calls[0]?.[4]).toBe(flag)
    }
  })

  it("installs the release's version from npm and pins the workflows to the commit its tag names", () => {
    getRegistry("0.22.0")
    const h = getHarness()
    const asked: string[] = []
    const getLookup = (version: string) => {
      asked.push(version)
      return SHA
    }
    expect(
      run({ argv: ["v0.22.0"], cwd: dir, io: h.io, hooks: { spawn: h.spawn, lookup: getLookup } }),
    ).toBe(0)
    expect(h.calls[0]).toEqual([
      "npm",
      "install",
      "--save-dev",
      "--ignore-scripts",
      "--save-prefix=^",
      "@maverickcer/internal-package-contract@0.22.0",
    ])
    expect(asked).toEqual(["0.22.0"])
    expect(h.calls[1]).toEqual([
      "node",
      path.join(
        "node_modules",
        "@maverickcer",
        "internal-package-contract",
        "scripts",
        "repin-workflows.mjs",
      ),
      "internal-package-contract",
      SHA,
      "v0.22.0",
    ])
  })

  it("stops with the next step when the tag's commit cannot be read, after the install only", () => {
    getRegistry("0.22.0")
    const h = getHarness()
    expect(
      run({
        argv: ["v0.22.0"],
        cwd: dir,
        io: h.io,
        hooks: { spawn: h.spawn, lookup: () => undefined },
      }),
    ).toBe(1)
    expect(h.calls.map((call) => call[1])).toEqual(["install"])
    expect(h.err.join("")).toBe(
      "[upgrade] stopped: git could not read which commit the tag v0.22.0 names at github.com/MaverickCER/internal-package-contract, so the workflows cannot be pinned. Check that git can reach github.com, then run upgrade again. Nothing is committed; `git restore .` undoes the run.\n",
    )
  })
})
