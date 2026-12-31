/**
 * Abuse cases for every place a value from the repository tree, the remote or the command line reaches a spawned
 * process. Each hostile value is one a pull-request author could plant: `foo&calc`, `"x" ^& y`, `%PATH%`, `$(id)`,
 * `a;b`, `--upload-pack=evil`. A site passes when it refuses the value with a message that says what to change, or
 * when the value reaches the command only as a single argument the program cannot read as an option.
 *
 * `cross-spawn` (>= 7.1.1, see package.json) escapes arguments for Windows `.cmd` shims; these tests cover the
 * check that comes before it, so a value that is not a plain name never gets that far.
 */
import { spawnSync } from "node:child_process"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { resolveRunScope } from "../scripts/affected-scope.mjs"
import { auditPins } from "../scripts/pin-audit.mjs"
import { run as runReport } from "../scripts/report/run.mjs"
import { resolveOwnerRepo } from "../scripts/github-repo.mjs"
import { run as runMutation } from "../scripts/mutation/changed.mjs"
import { run as runAdd } from "../scripts/recipes/apply.mjs"
import { runSecretlint } from "../scripts/secret-scan.mjs"
import {
  BASE_NEXT,
  FILE_NEXT,
  getIsEntryPointName,
  getIsGitRef,
  getIsPlainFileArgument,
  getIsRepository,
  getIsRepositorySlug,
  getIsScriptName,
  getIsTarballName,
} from "../scripts/spawn-guards.mjs"
import { PACKAGE_NAME } from "../scripts/package-name.mjs"
import { run as runUpgrade } from "../scripts/upgrade/run.mjs"
import { getEmptyHooksPath } from "./support.js"

const ROOT = path.join(import.meta.dirname, "..")
const HOSTILE = [
  "foo&calc",
  '"x" ^& y',
  "%PATH%",
  "$(id)",
  "a;b",
  "--upload-pack=evil",
  "a|b",
  "`id`",
  "a\nb",
  "!x",
]

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-spawn-injection-"))
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const getIo = () => {
  const out: string[] = []
  const err: string[] = []
  return {
    out,
    err,
    io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
  }
}
const getGit = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd })

describe("the guards", () => {
  it.each(HOSTILE)(
    "refuse %j as a script name, repository, ref, tarball and entry point",
    (value) => {
      expect(getIsScriptName(value)).toBe(false)
      expect(getIsRepositorySlug(value)).toBe(false)
      expect(getIsRepositorySlug(`${value}/repo`)).toBe(false)
      expect(getIsRepositorySlug(`owner/${value}`)).toBe(false)
      expect(getIsGitRef(value)).toBe(false)
      expect(getIsTarballName(`${value}.tgz`)).toBe(false)
      expect(getIsEntryPointName(value)).toBe(false)
    },
  )

  it.each(["foo&calc", '"x" ^& y', "%PATH%", "--upload-pack=evil", "a|b", "`id`", "a\nb", "!x"])(
    "refuse %j as a file name on a command line",
    (value) => {
      expect(getIsPlainFileArgument(value)).toBe(false)
    },
  )

  it("accept the plain values the tools produce", () => {
    expect(getIsScriptName("docs:api:report")).toBe(true)
    expect(getIsRepositorySlug("MaverickCER/internal-package-contract")).toBe(true)
    expect(getIsGitRef("origin/main")).toBe(true)
    expect(getIsGitRef("@{upstream}")).toBe(true)
    expect(getIsGitRef("v1.2.3")).toBe(true)
    expect(getIsGitRef("HEAD~2")).toBe(true)
    expect(getIsTarballName("@scope-pkg-1.0.0.tgz")).toBe(true)
    expect(getIsEntryPointName("schema/*")).toBe(true)
    expect(getIsPlainFileArgument("src/[id]/(group)/page.tsx")).toBe(true)
  })

  it("refuse an option, a range, a dot-only repository and an overlong name", () => {
    expect(getIsScriptName("-x")).toBe(false)
    expect(getIsGitRef("-x")).toBe(false)
    expect(getIsGitRef("a..b")).toBe(false)
    expect(getIsRepositorySlug("owner/..")).toBe(false)
    expect(getIsRepositorySlug("owner/a/b")).toBe(false)
    expect(getIsScriptName("a".repeat(300))).toBe(false)
    expect(getIsPlainFileArgument("")).toBe(false)
    expect(getIsPlainFileArgument("--config=evil")).toBe(false)
    expect(getIsScriptName(undefined)).toBe(false)
  })

  it("refuse a value that is not text, even one that reads as a plain name when made into text", () => {
    expect(getIsScriptName(["build"])).toBe(false)
    expect(getIsRepository("owner", "repo")).toBe(true)
    expect(getIsRepository(["owner"], "repo")).toBe(false)
    expect(getIsRepository("owner", ["repo"])).toBe(false)
    expect(getIsRepositorySlug(undefined)).toBe(false)
    expect(getIsGitRef(["main"])).toBe(false)
    expect(getIsTarballName(["a.tgz"])).toBe(false)
    expect(getIsEntryPointName(["schema"])).toBe(false)
    expect(getIsPlainFileArgument(["a.ts"])).toBe(false)
  })
})

describe("scripts/upgrade/run.mjs: npm install github:<slug>#<tag>", () => {
  it.each(HOSTILE.filter((value) => !value.includes("\n")))(
    "does not run npm for the dependency spec github:%j/x#v1.0.0",
    (hostile) => {
      getGit(dir, "-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q")
      writeFileSync(
        path.join(dir, "package.json"),
        JSON.stringify({
          devDependencies: { [PACKAGE_NAME]: `github:${hostile}/x#v0.1.0` },
        }),
      )
      writeFileSync(path.join(dir, "package-lock.json"), "{}")
      const spawn = vi.fn(() => 0)
      const h = getIo()
      expect(runUpgrade({ argv: ["v0.2.0"], cwd: dir, io: h.io, hooks: { spawn } })).toBe(1)
      expect(spawn).not.toHaveBeenCalled()
      expect(h.err.join("")).toContain("is not a devDependency here (from npm or a github: one)")
    },
  )
})

describe("scripts/github-repo.mjs: gh api repos/<owner>/<repo>", () => {
  it.each([
    "git@github.com:foo&calc/repo.git",
    "https://github.com/owner/$(id)",
    "https://github.com/a;b/repo",
    "https://github.com/owner/%PATH%",
    "git@github.com:owner/--upload-pack=evil",
    "https://github.com/owner/..",
  ])("does not resolve the origin %j", (url) => {
    getGit(dir, "-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q")
    getGit(dir, "remote", "add", "origin", url)
    expect(resolveOwnerRepo(dir)).toBeUndefined()
  })

  it("resolves a real origin", () => {
    getGit(dir, "-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q")
    getGit(
      dir,
      "remote",
      "add",
      "origin",
      "git@github.com:MaverickCER/internal-package-contract.git",
    )
    expect(resolveOwnerRepo(dir)).toEqual({
      owner: "MaverickCER",
      repo: "internal-package-contract",
    })
  })
})

describe("scripts/pin-audit.mjs: gh api repos/<repo>/commits/<comment>", () => {
  it.each(["v1&calc", "v1 --input /etc/passwd", 'v1" ^& y', "v1/../../x", "v1?x=y", "v1$(id)"])(
    "does not ask GitHub about the tag comment %j",
    async (comment) => {
      const gh = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: { status: "behind", sha: "x" },
      }))
      const sha = "a".repeat(40)
      const { problems } = await auditPins({ pins: [{ where: "w.yml:1", sha, comment }], gh })
      expect(
        gh.mock.calls
          .map((call) => String((call as unknown[])[0]))
          .some((p) => p.includes("/commits/")),
      ).toBe(false)
      expect(problems.join("\n")).toContain("Write the tag name alone after the pin")
    },
  )
})

describe("scripts/secret-scan.mjs: the files git and npm list", () => {
  it.each(["--output=evil", "a&calc.txt", "%PATH%.txt"])(
    "reads a file named %j as a file, never as an option or a command",
    async (name) => {
      spawnSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q"], { cwd: dir })
      writeFileSync(path.join(dir, name), `hf_${"a".repeat(33)}1\n`)
      let printed = ""
      const code = await runSecretlint([], dir, (text) => {
        printed += text
      })
      expect(code).toBe(1)
      expect(printed).toContain(path.join(dir, name))
    },
  )
})

describe("scripts/run-generated.mjs: npm run <script>", () => {
  it.each(HOSTILE)("does not run npm for the script name %j", (script) => {
    const result = spawnSync(
      process.execPath,
      [path.join(ROOT, "scripts", "run-generated.mjs"), script, "docs"],
      { cwd: dir, encoding: "utf8" },
    )
    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout.trim().split("\n").at(-1) ?? "")).toEqual({
      ran: false,
      exitCode: null,
      changed: [],
    })
    expect(result.stderr).toContain("Name a script made of letters")
  })
})

describe("scripts/run-attw.mjs: attw --exclude-entrypoints <name>", () => {
  it.each(["a&calc", "--format=evil", "$(id)", "%PATH%"])("refuses --exclude=%s", (name) => {
    const result = spawnSync(
      process.execPath,
      [path.join(ROOT, "scripts", "run-attw.mjs"), `--exclude=${name}`],
      { cwd: dir, encoding: "utf8" },
    )
    expect(result.status).toBe(2)
    expect(result.stderr).toContain("Name entry points with letters")
  })
})

describe("scripts/check-packed-consumer.mjs: npm install <tarball>", () => {
  it("does not install a tarball whose name npm pack printed with a shell character", () => {
    const bin = path.join(dir, "bin")
    mkdirSync(bin)
    const fake = path.join(bin, "npm")
    writeFileSync(fake, "#!/bin/sh\necho 'a&calc.tgz'\n")
    chmodSync(fake, 0o755)
    // Windows starts npm.cmd; the caret keeps `&` a plain character for echo.
    writeFileSync(`${fake}.cmd`, "@echo a^&calc.tgz\r\n")
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "x", version: "1.0.0", main: "./index.js" }),
    )
    const result = spawnSync(
      process.execPath,
      [path.join(ROOT, "scripts", "check-packed-consumer.mjs")],
      {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env["PATH"] ?? ""}` },
      },
    )
    const report = JSON.parse(result.stdout)
    expect(report.state).toBe("problem")
    expect(report.problems.join("")).toContain("not a plain .tgz file name")
  })
})

describe("scripts/mutation/changed.mjs: stryker --mutate <files>", () => {
  const getSeams = () => ({
    spawn: vi.fn(() => 0),
    mutatePatterns: vi.fn(async () => []),
    baseOf: () => "origin/main",
  })

  it.each(["--output=evil", "a&calc", "$(id)", "a;b", "--upload-pack=evil"])(
    "refuses --base %j",
    async (base) => {
      const s = getSeams()
      const h = getIo()
      expect(await runMutation({ argv: ["--base", base], cwd: dir, io: h.io, seams: s })).toBe(1)
      expect(s.spawn).not.toHaveBeenCalled()
      expect(h.err.join("")).toContain("Give a branch, tag or commit")
    },
  )

  it.each(["a&calc.ts", "%PATH%.ts", '"x" ^& y.ts', "-x.ts"])(
    "refuses the file %j",
    async (file) => {
      const s = getSeams()
      const h = getIo()
      expect(await runMutation({ argv: [file], cwd: dir, io: h.io, seams: s })).toBe(1)
      expect(s.spawn).not.toHaveBeenCalled()
      expect(h.err.join("")).toContain("Rename the file")
    },
  )

  it("quotes the first 60 characters of what it refuses, and says which kind of value it was", async () => {
    const long = "x".repeat(70)
    const getError = async (argv: string[]) => {
      const h = getIo()
      const s = getSeams()
      expect(await runMutation({ argv, cwd: dir, io: h.io, seams: s })).toBe(1)
      expect(s.spawn).not.toHaveBeenCalled()
      return h.err.join("")
    }
    expect(await getError(["--base", `-${long}`])).toBe(
      `mutation: --base "-${"x".repeat(59)}" is not accepted. ${BASE_NEXT}\n`,
    )
    expect(await getError(["src/a.ts", `&${long}`])).toBe(
      `mutation: the file name "&${"x".repeat(59)}" is not accepted. ${FILE_NEXT}\n`,
    )
  })

  // Windows does not allow these characters in a file name, so no such file can be in its tree.
  it.skipIf(process.platform === "win32")(
    "refuses a changed file whose name a command line would read",
    async () => {
      getGit(dir, "-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q", "-b", "main")
      const identity = ["-c", "user.email=t@example.test", "-c", "user.name=t"]
      const hooks = ["-c", `core.hooksPath=${getEmptyHooksPath()}`]
      getGit(dir, ...hooks, ...identity, "commit", "-q", "--allow-empty", "-m", "x")
      writeFileSync(path.join(dir, `a&${"x".repeat(70)}.ts`), "export {}\n")
      const s = getSeams()
      const h = getIo()
      const argv = ["--base", "HEAD"]
      expect(await runMutation({ argv, cwd: dir, io: h.io, seams: s })).toBe(1)
      expect(s.spawn).not.toHaveBeenCalled()
      expect(h.err.join("")).toBe(
        `mutation: the changed file "a&${"x".repeat(58)}" is not accepted. ${FILE_NEXT}\n`,
      )
    },
  )

  it("passes plain files as one comma-joined value after --mutate", async () => {
    const s = getSeams()
    const h = getIo()
    await runMutation({ argv: ["src/a.ts", "src/b.ts"], cwd: dir, io: h.io, seams: s })
    expect(s.spawn).toHaveBeenCalledWith(["--mutate", "src/a.ts,src/b.ts"], dir)
  })
})

describe("scripts/report/run.mjs: git diff <base>", () => {
  it.each(["--output=evil", "a&calc", "$(id)", "a;b"])("refuses --base %j", (base) => {
    const h = getIo()
    expect(runReport({ argv: ["--base", base], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain("Give a branch, tag or commit")
  })
})

describe("scripts/affected-scope.mjs: git diff <base>", () => {
  it.each(["--output=evil", "a&calc", "$(id)", "a;b"])("refuses --base %j", async (base) => {
    const compute = vi.fn()
    await expect(
      resolveRunScope({
        argv: ["--scope", "affected", "--base", base],
        env: {},
        cwd: dir,
        compute,
      }),
    ).rejects.toMatchObject({ usage: true })
    expect(compute).not.toHaveBeenCalled()
  })
})

describe("scripts/recipes/apply.mjs: npx prettier --write <paths>", () => {
  it.each(HOSTILE.filter((value) => !value.includes("\n")))(
    "writes and formats nothing for the export name %j",
    (name) => {
      const spawn = vi.fn()
      const format = vi.fn()
      const h = getIo()
      const code = runAdd({ argv: ["export", name], cwd: dir, io: h.io, hooks: { spawn, format } })
      expect(code).not.toBe(0)
      expect(spawn).not.toHaveBeenCalled()
      expect(format).not.toHaveBeenCalled()
      expect(h.err.join("")).toContain("is not a usable export name")
    },
  )
})
