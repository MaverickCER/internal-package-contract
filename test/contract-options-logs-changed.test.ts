import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ALWAYS,
  DOCUMENTATION,
  WORKFLOWS,
  getChangedFiles,
  getGitIn,
  selectChanged,
} from "../scripts/changed.mjs"
import {
  DEFAULT_LOGS,
  LOG_MODES,
  OPTION_KEYS,
  parseFormat,
  parseRunOptions,
} from "../scripts/contract-options.mjs"
import {
  REPO_CONTRACT_LOG_DIRECTORY as LOG_DIRECTORY,
  repoContractLogs,
} from "repo-contract/helpers"
import { processTrouble, runContract } from "../scripts/contract-run.mjs"
import { getEmptyHooksPath } from "./support.js"

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-run-options-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe("parseRunOptions", () => {
  it("defaults to no JSON, no change filter, and logs for what did not pass", () => {
    expect(LOG_MODES).toEqual(["all", "failing", "off"])
    expect(DEFAULT_LOGS).toBe("failing")
    expect(parseRunOptions([], {}, dir)).toEqual({ json: false, changed: false, logs: "failing" })
  })
  it("reads --json and --changed as switches", () => {
    expect(parseRunOptions(["--json", "--changed"], {}, dir)).toMatchObject({
      json: true,
      changed: true,
    })
  })
  it("reads the log mode from the flag in either form, then the environment, then the package", () => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ "internal-package-contract": { logs: "all" } }),
    )
    expect(parseRunOptions([], {}, dir).logs).toBe("all")
    expect(parseRunOptions([], { IPC_LOGS: "off" }, dir).logs).toBe("off")
    expect(parseRunOptions(["--logs", "failing"], { IPC_LOGS: "off" }, dir).logs).toBe("failing")
    expect(parseRunOptions(["--logs=all"], { IPC_LOGS: "off" }, dir).logs).toBe("all")
    expect(parseRunOptions([], { IPC_LOGS: "" }, dir).logs).toBe("all")
  })
  it("ignores a package.json that is missing, unreadable or says nothing", () => {
    expect(parseRunOptions([], {}, dir).logs).toBe("failing")
    writeFileSync(path.join(dir, "package.json"), "{ nope")
    expect(parseRunOptions([], {}, dir).logs).toBe("failing")
    writeFileSync(path.join(dir, "package.json"), "{}")
    expect(parseRunOptions([], {}, dir).logs).toBe("failing")
  })
  it("rejects a log mode that is not one of the three, saying where it came from", () => {
    expect(() => parseRunOptions(["--logs", "some"], {}, dir)).toThrow(
      'The log mode must be one of all, failing, off, not "some" (set by --logs).',
    )
    expect(() => parseRunOptions(["--logs"], {}, dir)).toThrow('not "" (set by --logs)')
    expect(() => parseRunOptions([], { IPC_LOGS: "x" }, dir)).toThrow("(set by IPC_LOGS)")
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ "internal-package-contract": { logs: true } }),
    )
    expect(() => parseRunOptions([], {}, dir)).toThrow("(set by package.json)")
  })
})

const getEvidence = (over: Record<string, unknown> = {}) => ({
  command: "eslint",
  args: [".", "--format", "a b"],
  status: "completed",
  exitCode: 1,
  signal: null,
  startedAt: "2026-10-12T00:00:00.000Z",
  durationMs: 1234,
  stdout: "out text\n",
  stderr: "",
  ...over,
})

describe("selectChanged", () => {
  const available = [...ALWAYS, ...DOCUMENTATION, ...WORKFLOWS, "Lint", "Tests", "Mutation"]
  it("runs the checks about the repository itself when nothing has changed", () => {
    const { ids, reason } = selectChanged([], available)
    expect(reason).toBe("nothing has changed")
    expect([...(ids ?? [])].sort()).toEqual([...ALWAYS].sort())
  })
  it("runs every check when any file is not plainly documentation or a workflow, naming it", () => {
    for (const file of ["src/a.ts", "package.json", ".repo-contract/adoption.json", "README.md"]) {
      if (file === "README.md") continue
      const picked = selectChanged([file, "README.md"], available)
      expect(picked.ids).toBeUndefined()
      expect(picked.reason).toBe(`${file} changed, which can affect any check`)
    }
  })
  it("runs the documentation checks, and only them, when only documentation changed", () => {
    for (const files of [
      ["README.md"],
      ["docs/index.html"],
      [".changeset/a.md"],
      ["LICENSE"],
      ["CODEOWNERS"],
      ["notes.txt"],
    ]) {
      const { ids, reason } = selectChanged(files, available)
      expect(reason).toBe("only documentation changed")
      expect(ids).toEqual(expect.arrayContaining([...ALWAYS, ...DOCUMENTATION]))
      expect(ids).not.toContain("Lint")
      expect(ids).not.toContain("GithubActions")
    }
  })
  it("runs QuickStart when only documentation changed, because the README holds its commands", () => {
    expect(DOCUMENTATION).toContain("QuickStart")
    expect(selectChanged(["README.md"], ["QuickStart", "Lint"]).ids).toEqual(["QuickStart"])
  })
  it("runs the workflow checks, and only them, when only a workflow changed", () => {
    const { ids, reason } = selectChanged([".github/workflows/ci.yml"], available)
    expect(reason).toBe("only workflows changed")
    expect(ids).toEqual(expect.arrayContaining([...ALWAYS, ...WORKFLOWS]))
    expect(ids).not.toContain("DocsLinks")
    expect(ids).not.toContain("Tests")
  })
  it("runs both sets when both changed, and leaves out checks the contract does not declare", () => {
    const picked = selectChanged(
      ["README.md", ".github/dependabot.yml"],
      ["Format", "Lint", "GitHygiene"],
    )
    expect(picked.reason).toBe("only documentation and workflows changed")
    expect(picked.ids).toEqual(["Format", "GitHygiene"])
  })
})

describe("selectChanged -- what counts as documentation", () => {
  const available = [...ALWAYS, ...DOCUMENTATION, ...WORKFLOWS, "Lint"]
  const getIsDoc = (file: string) => selectChanged([file], available).ids !== undefined
  it("takes markdown and text files, the docs folder, changesets, a LICENSE and CODEOWNERS", () => {
    for (const file of [
      "a.md",
      "a/b/NOTES.TXT",
      "docs/x.html",
      ".changeset/config.json",
      "LICENSE",
      "LICENSE.md",
      "LICENSE.txt",
      "LICENSE.APACHE",
      "CODEOWNERS",
    ]) {
      expect(getIsDoc(file), file).toBe(true)
    }
  })
  it("leaves out what only looks like documentation", () => {
    for (const file of [
      "a.md.bak",
      "notes.txt.js",
      "src/docs/x.html",
      "a.changeset/x.json",
      "src/.changeset/x.json",
      "LICENSEX",
      "sub/LICENSE",
      "NOTLICENSE",
      "CODEOWNERS.bak",
    ]) {
      expect(getIsDoc(file), file).toBe(false)
    }
  })
  it("adds the documentation checks for documentation and the workflow checks for a workflow, each only when it changed", () => {
    const both = selectChanged(["README.md", ".github/a.yml"], available).ids ?? []
    for (const id of [...DOCUMENTATION, ...WORKFLOWS]) expect(both).toContain(id)
    const docs = selectChanged(["README.md", "a.md"], available).ids ?? []
    expect(docs).toContain("DocsLinks")
    expect(docs).not.toContain("ScorecardWorkflow")
    const flows = selectChanged([".github/a.yml", ".github/b.yml"], available).ids ?? []
    expect(flows).toContain("ScorecardWorkflow")
    expect(flows).not.toContain("DocsLinks")
    expect(selectChanged(["README.md", ".github/a.yml"], available).reason).toBe(
      "only documentation and workflows changed",
    )
  })
})

describe("getGitIn -- the real git", () => {
  it("returns what git printed, and undefined when it failed", () => {
    const getSh = (...args: string[]) =>
      spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        cwd: dir,
        encoding: "utf8",
      })
    getSh("-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q")
    getSh("config", "core.hooksPath", getEmptyHooksPath())
    writeFileSync(path.join(dir, "a.txt"), "x")
    getSh("add", "a.txt")
    getSh("commit", "-q", "-m", "first")
    writeFileSync(path.join(dir, "a.txt"), "y")
    writeFileSync(path.join(dir, "new.txt"), "z")
    const git = getGitIn(dir)
    expect(git(["rev-parse", "--is-inside-work-tree"])).toBe("true\n")
    expect(git(["rev-parse", "--verify", "--quiet", "no-such-ref"])).toBeUndefined()
    expect(getChangedFiles(dir)).toEqual(["a.txt", "new.txt"])
  })
})

describe("getChangedFiles", () => {
  const getGit = (table: Record<string, string | undefined>) => (args: string[]) =>
    table[args.join(" ")]
  it("is undefined outside a git working tree, or when git cannot say", () => {
    expect(getChangedFiles(dir, getGit({}))).toBeUndefined()
    expect(
      getChangedFiles(dir, getGit({ "rev-parse --is-inside-work-tree": "false\n" })),
    ).toBeUndefined()
  })
  it("joins what differs from the upstream branch, what is uncommitted, and what is new, without repeats", () => {
    const files = getChangedFiles(
      dir,
      getGit({
        "rev-parse --is-inside-work-tree": "true\n",
        "rev-parse --abbrev-ref --symbolic-full-name @{upstream}": "origin/feature\n",
        "rev-parse --verify --quiet origin/feature": "abc\n",
        "diff --name-only origin/feature...HEAD": "a.ts\nb.md\n",
        "diff --name-only HEAD": "b.md\nc.ts\n",
        "ls-files --others --exclude-standard": "d.ts\n\n",
      }),
    )
    expect(files).toEqual(["a.ts", "b.md", "c.ts", "d.ts"])
  })
  it("ignores a blank upstream or a base git cannot confirm, and never asks for a diff against no base", () => {
    const asked: string[] = []
    const run = (table: Record<string, string | undefined>) => (args: string[]) => {
      asked.push(args.join(" "))
      return table[args.join(" ")]
    }
    const files = getChangedFiles(
      dir,
      run({
        "rev-parse --is-inside-work-tree": "true\n",
        "rev-parse --abbrev-ref --symbolic-full-name @{upstream}": "\n",
        "rev-parse --verify --quiet ": "x",
        "rev-parse --verify --quiet origin/main": "x",
        "diff --name-only origin/main...HEAD": "m.ts\n",
      }),
    )
    expect(files).toEqual(["m.ts"])
    expect(asked).not.toContain("rev-parse --verify --quiet ")
    asked.length = 0
    expect(
      getChangedFiles(
        dir,
        run({
          "rev-parse --is-inside-work-tree": "true\n",
          "diff --name-only HEAD": "u.ts\n",
        }),
      ),
    ).toEqual(["u.ts"])
    expect(asked.some((call) => call.includes("...HEAD"))).toBe(false)
    expect(asked).not.toContain("rev-parse --verify --quiet undefined")
  })
  it("does not take a missing upstream for a base, and survives a failing diff against the base", () => {
    const files = getChangedFiles(
      dir,
      (args) =>
        (
          ({
            "rev-parse --is-inside-work-tree": "true\n",
            "rev-parse --verify --quiet ": "x",
            "rev-parse --verify --quiet origin/main": "x",
            "diff --name-only origin/main...HEAD": "m.ts\n",
          }) as Record<string, string | undefined>
        )[args.join(" ")],
    )
    expect(files).toEqual(["m.ts"])
    expect(
      getChangedFiles(
        dir,
        (args) =>
          (
            ({
              "rev-parse --is-inside-work-tree": "true\n",
              "rev-parse --verify --quiet origin/main": "x",
            }) as Record<string, string | undefined>
          )[args.join(" ")],
      ),
    ).toEqual([])
  })
  it("treats a git that fails after the first question as having nothing to add, and trims each name", () => {
    expect(
      getChangedFiles(
        dir,
        getGit({
          "rev-parse --is-inside-work-tree": "true\n",
          "diff --name-only HEAD": "a.ts\r\n  b.ts  \n",
        }),
      ),
    ).toEqual(["a.ts", "b.ts"])
    expect(getChangedFiles(dir, getGit({ "rev-parse --is-inside-work-tree": "true\n" }))).toEqual(
      [],
    )
  })
  it("falls back to origin/main, then origin/master, when there is no upstream", () => {
    const base = {
      "rev-parse --is-inside-work-tree": "true\n",
      "diff --name-only HEAD": "",
      "ls-files --others --exclude-standard": "",
    }
    expect(
      getChangedFiles(
        dir,
        getGit({
          ...base,
          "rev-parse --verify --quiet origin/main": "x",
          "diff --name-only origin/main...HEAD": "m.ts\n",
        }),
      ),
    ).toEqual(["m.ts"])
    expect(
      getChangedFiles(
        dir,
        getGit({
          ...base,
          "rev-parse --verify --quiet origin/master": "x",
          "diff --name-only origin/master...HEAD": "n.ts\n",
        }),
      ),
    ).toEqual(["n.ts"])
    expect(getChangedFiles(dir, getGit(base))).toEqual([])
  })
  it("runs real git when no seam is given", () => {
    expect(getChangedFiles(dir)).toBeUndefined()
  })
})

// The folder the logs are kept in, written with / as the command says it on every platform.
const LOGS_SHOWN = LOG_DIRECTORY.split(path.sep).join("/")

describe("runContract: progress, logs, --changed and --json", () => {
  const getEvidenceFor = (ids: string[]) => ({
    version: 1,
    startedAt: "2026-01-01T00:00:00.000Z",
    completedAt: "2026-01-01T00:00:01.000Z",
    durationMs: 1000,
    checks: Object.fromEntries(
      ids.map((id) => [id, getEvidence({ durationMs: 1500, stdout: `${id} output` })]),
    ),
  })
  type Hooks = {
    onEvidence?: (id: string, e: unknown) => void
    onVerdict?: (id: string, r: { outcome: string; rationale: string }) => void
  }
  const getEngine =
    (
      outcomes: Record<string, "pass" | "fail">,
      calls: unknown[] = [],
      useHooks = true,
      probe?: () => Promise<void>,
    ) =>
    async (_config: unknown, options?: Hooks & { checks?: string[] }) => {
      calls.push(options)
      const ids = options?.checks ?? Object.keys(outcomes)
      const ev = getEvidenceFor(ids)
      const checks = Object.fromEntries(
        ids.map((id) => [id, { outcome: outcomes[id], rationale: `${id} said so` }]),
      )
      if (useHooks) {
        for (const id of ids) options?.onEvidence?.(id, ev.checks[id])
        for (const id of ids) {
          options?.onVerdict?.(id, { outcome: outcomes[id] ?? "pass", rationale: `${id} said so` })
        }
        await probe?.()
      }
      return Promise.resolve({
        evidence: ev,
        verdict: { passed: !ids.some((id) => outcomes[id] === "fail"), checks },
      })
    }
  const getGo = async (
    outcomes: Record<string, "pass" | "fail">,
    over: Record<string, unknown> = {},
    useHooks = true,
    probe?: () => Promise<void>,
  ) => {
    let text = ""
    let notes = ""
    const calls: unknown[] = []
    const result = await runContract({
      runRepoContract: getEngine(outcomes, calls, useHooks, probe) as never,
      config: { checks: Object.fromEntries(Object.keys(outcomes).map((id) => [id, {}])) },
      cwd: dir,
      title: "T",
      argv: [],
      env: {},
      out: { write: (chunk: string) => (text += chunk) },
      err: { write: (chunk: string) => (notes += chunk) },
      prepare: () => undefined,
      ...over,
    })
    process.exitCode = 0
    return { ...result, text, notes, calls }
  }
  const log = (id: string) => readFileSync(path.join(dir, LOG_DIRECTORY, `${id}.log`), "utf8")

  it("prints a line as each check finishes, with how long it took and how many are done", async () => {
    const { text } = await getGo({ Lint: "pass", Tests: "fail" })
    expect(text).toContain("[contract] Lint finished in 1.5s (1 of 2)")
    expect(text).toContain("[contract] Tests finished in 1.5s (2 of 2)")
    expect((await getGo({ Lint: "pass" })).notes).toBe("")
    expect((await getGo({}, {}, false)).notes).toBe("")
    expect(text.indexOf("Lint finished")).toBeLessThan(text.indexOf("[PASS] Lint"))
  })
  it("says a failure on the console as its verdict arrives, before the report, and not a pass", async () => {
    const { text } = await getGo({ Lint: "pass", Tests: "fail" })
    expect(text).toContain("[contract] FAIL Tests: Tests said so")
    expect(text).not.toContain("[contract] FAIL Lint")
    const painted = await getGo({ Tests: "fail" }, { env: { FORCE_COLOR: "1" } })
    expect(painted.text).toContain("[contract] \u001B[31mFAIL\u001B[0m Tests: Tests said so")
    expect(text.indexOf("[contract] FAIL Tests")).toBeLessThan(text.indexOf("[FAIL] Tests"))
  })
  it("names the check once in that early line when the rationale already starts with its id", async () => {
    const run = async (_config: unknown, options?: Hooks) => {
      options?.onEvidence?.("Tests", getEvidenceFor(["Tests"]).checks["Tests"])
      options?.onVerdict?.("Tests", { outcome: "fail", rationale: "Tests: broken\nmore" })
      return Promise.resolve({
        evidence: getEvidenceFor(["Tests"]),
        verdict: {
          passed: false,
          checks: { Tests: { outcome: "fail", rationale: "Tests: broken\nmore" } },
        },
      })
    }
    const { text } = await getGo({ Tests: "fail" }, { runRepoContract: run })
    expect(text).toContain("[contract] FAIL Tests: broken\n")
    expect(text).toContain("[FAIL] Tests: broken\nmore\n")
    expect(text).not.toContain("Tests: Tests:")
  })
  it("writes each log as its evidence arrives and leads it with the verdict as that arrives, before the run ends", async () => {
    const seen: string[] = []
    await getGo({ Lint: "pass", Tests: "fail" }, {}, true, async () => {
      await repoContractLogs({ cwd: dir, mode: "failing" }).flush()
      seen.push(log("Tests").split("\n")[0] ?? "")
      seen.push(String(existsSync(path.join(dir, LOG_DIRECTORY, "Lint.log"))))
    })
    expect(seen).toEqual(["Verdict: FAIL", "false"])
  })
  it("writes a log for what did not pass, led by its verdict, and none for what passed", async () => {
    const { text } = await getGo({ Lint: "pass", Tests: "fail" })
    expect(existsSync(path.join(dir, LOG_DIRECTORY, "Lint.log"))).toBe(false)
    expect(log("Tests").startsWith("Verdict: FAIL\n\nTests said so\n\n=== evidence ===")).toBe(true)
    expect(log("Tests")).toContain("Tests output")
    expect(text).toContain("Logs: ")
  })
  it("writes no log, and complains of none, for a check that never ran because an earlier one failed", async () => {
    const { text } = await getGo(
      { Lint: "fail", SecuritySocket: "pass" },
      { argv: ["--logs", "all"] },
    )
    expect(text).not.toContain("could not write a log")
    expect(existsSync(path.join(dir, LOG_DIRECTORY, "SecuritySocket.log"))).toBe(false)
    expect(existsSync(path.join(dir, LOG_DIRECTORY, "Lint.log"))).toBe(true)
  })
  it("says which logs it kept, by what the mode asks for", async () => {
    const failing = await getGo({ Lint: "pass", Tests: "fail" })
    expect(failing.text).toContain(`Logs: ${LOGS_SHOWN}/<Check>.log (checks that did not pass)\n`)
    const all = await getGo({ Lint: "pass", Tests: "fail" }, { argv: ["--logs", "all"] })
    expect(all.text).toContain(`Logs: ${LOGS_SHOWN}/<Check>.log (every check)\n`)
  })
  it("writes a log for every check with --logs all, and none with --logs off", async () => {
    await getGo({ Lint: "pass", Tests: "fail" }, { argv: ["--logs", "all"] })
    expect(log("Lint").startsWith("Verdict: PASS")).toBe(true)
    rmSync(path.join(dir, "reports"), { recursive: true, force: true })
    const off = await getGo({ Lint: "pass", Tests: "fail" }, { argv: ["--logs=off"] })
    expect(existsSync(path.join(dir, LOG_DIRECTORY))).toBe(false)
    expect(off.text).not.toContain("Logs: ")
  })
  it("still writes the logs when the engine reports nothing as it goes, from what it returns", async () => {
    const { text, notes } = await getGo({ Lint: "pass", Tests: "fail" }, {}, false)
    expect(log("Tests").startsWith("Verdict: FAIL")).toBe(true)
    expect(text).not.toContain("finished in")
    expect(notes).toContain("does not report checks as they finish (it needs 0.11.0 or later)")
  })
  it("labels an advisory failure the same in the log as on the console", async () => {
    mkdirSync(path.join(dir, ".repo-contract"), { recursive: true })
    writeFileSync(
      path.join(dir, ".repo-contract/adoption.json"),
      JSON.stringify({ version: 1, startedAt: "2026-01-01", expiresAt: "2999-01-01", enforce: [] }),
    )
    await getGo({ Lint: "fail" })
    expect(log("Lint").startsWith("Verdict: FAIL (advisory)\n\nLint said so")).toBe(true)
  })
  it("reports a log it could not write once, and carries on", async () => {
    mkdirSync(path.join(dir, "reports/contract"), { recursive: true })
    writeFileSync(path.join(dir, "reports/contract/logs"), "a file where the folder should be")
    const { text, passed } = await getGo({ Lint: "fail", Tests: "fail" })
    expect(passed).toBe(false)
    expect(text.match(/could not write a log/g)).toHaveLength(1)
  })
  it("with --changed, runs only the checks the changed files can affect, and says so", async () => {
    const config = { checks: { GitHygiene: {}, DocsLinks: {}, Lint: {} } }
    const { text, calls } = await getGo(
      { GitHygiene: "pass", DocsLinks: "pass", Lint: "pass" },
      { argv: ["--changed"], changed: () => ["README.md"], config },
    )
    expect(text).toContain(
      "[contract] --changed: only documentation changed; running 2 of 3 checks.",
    )
    expect((calls[0] as { checks: string[] }).checks).toEqual(["GitHygiene", "DocsLinks"])
  })
  it("with --changed, runs everything when source changed, or when git cannot say", async () => {
    const config = { checks: { GitHygiene: {}, Lint: {} } }
    const source = await getGo(
      { GitHygiene: "pass", Lint: "pass" },
      { argv: ["--changed"], changed: () => ["src/a.ts"], config },
    )
    expect(source.text).toContain(
      "src/a.ts changed, which can affect any check; running 2 of 2 checks.",
    )
    const unknown = await getGo(
      { GitHygiene: "pass", Lint: "pass" },
      { argv: ["--changed"], changed: () => undefined, config },
    )
    expect(unknown.text).toContain("git could not say what changed, so every check runs.")
  })
  it("with --changed and --checks, runs only the checks both ask for", async () => {
    const config = { checks: { GitHygiene: {}, DocsLinks: {}, Lint: {} } }
    const { calls } = await getGo(
      { GitHygiene: "pass", DocsLinks: "pass", Lint: "pass" },
      { argv: ["--changed", "--checks", "DocsLinks,Lint"], changed: () => ["README.md"], config },
    )
    expect((calls[0] as { checks: string[] }).checks).toEqual(["DocsLinks"])
  })
  it("with --changed and --checks, refuses a filter that leaves no check to run", async () => {
    const config = { checks: { GitHygiene: {}, DocsLinks: {}, Lint: {} } }
    await expect(
      getGo(
        { GitHygiene: "pass", DocsLinks: "pass", Lint: "pass" },
        { argv: ["--changed", "--checks", "Lint"], changed: () => ["README.md"], config },
      ),
    ).rejects.toMatchObject({
      usage: true,
      message:
        "--changed leaves none of Lint to run: only documentation changed, and none of them is affected. Run without --changed to run them anyway.",
    })
  })
  it("names every check asked for when the --changed filter leaves none of them", async () => {
    await expect(
      getGo(
        { Lint: "pass", Tests: "pass", DocsLinks: "pass" },
        { argv: ["--changed", "--checks", "Lint,Tests"], changed: () => ["README.md"] },
      ),
    ).rejects.toThrow("--changed leaves none of Lint, Tests to run:")
  })
  it("waits for the checkout's lock as long as asked, says so on the error stream, and gives the lock back", async () => {
    const release = vi.fn()
    const waits: unknown[] = []
    const lock = (cwd: string, options: { waitMinutes: number; say: (line: string) => void }) => {
      waits.push([cwd, options.waitMinutes])
      options.say("waiting for another run\n")
      return Promise.resolve(release)
    }
    const { text, notes } = await getGo({ Lint: "pass" }, { argv: ["--lock-wait", "7"], lock })
    expect(waits).toEqual([[dir, 7]])
    expect(notes).toBe("waiting for another run\n")
    expect(text).not.toContain("waiting for another run")
    expect(release).toHaveBeenCalledOnce()
  })
  it("refuses a --changed filter that leaves nothing before it builds anything", async () => {
    const config = { checks: { GitHygiene: {}, DocsLinks: {}, Lint: {} } }
    const prepare = vi.fn()
    await expect(
      getGo(
        { GitHygiene: "pass", DocsLinks: "pass", Lint: "pass" },
        { argv: ["--changed", "--checks", "Lint"], changed: () => ["README.md"], config, prepare },
      ),
    ).rejects.toMatchObject({ usage: true })
    expect(prepare).not.toHaveBeenCalled()
  })
  it("with --changed and --checks, still runs the checks asked for when the change affects everything", async () => {
    const config = { checks: { GitHygiene: {}, DocsLinks: {}, Lint: {} } }
    const { calls } = await getGo(
      { GitHygiene: "pass", DocsLinks: "pass", Lint: "pass" },
      { argv: ["--changed", "--checks", "Lint"], changed: () => ["package.json"], config },
    )
    expect((calls[0] as { checks: string[] }).checks).toEqual(["Lint"])
  })
  it("with --json, prints the report as one JSON document and nothing else", async () => {
    const { text, passed } = await getGo({ Lint: "pass", Tests: "fail" }, { argv: ["--json"] })
    expect(passed).toBe(false)
    const report = JSON.parse(text)
    expect(report.passed).toBe(false)
    expect(report.counts.fail).toBe(1)
    expect(report.checks.map((check: { id: string }) => check.id)).toEqual(["Lint", "Tests"])
    expect(report.exceptions.total).toBe(0)
    expect(text.endsWith("}\n")).toBe(true)
  })
  it("with --json, hides the progress and the --changed note too, but still sets the exit code", async () => {
    const config = { checks: { DocsLinks: {}, Lint: {} } }
    const { text } = await getGo(
      { DocsLinks: "fail", Lint: "pass" },
      { argv: ["--json", "--changed"], changed: () => ["README.md"], config },
    )
    expect(text).not.toContain("[contract]")
    expect(() => JSON.parse(text)).not.toThrow()
  })
})

describe("processTrouble", () => {
  it("adds nothing for a process that ended normally, and says how a trouble one ended", () => {
    expect(processTrouble({ status: "completed", exitCode: 0 })).toBe("")
    expect(processTrouble({ status: "completed", exitCode: 2 })).toBe(" (exit code 2)")
    expect(processTrouble({ status: "timed_out", exitCode: null })).toBe(" (timed_out)")
  })
})

describe("the options block in package.json", () => {
  const getOptions = (value: unknown) =>
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "p", "internal-package-contract": value }),
    )

  it("accepts every key the standard reads", () => {
    getOptions(Object.fromEntries(OPTION_KEYS.map((key) => [key, key === "logs" ? "all" : {}])))
    expect(parseRunOptions([], {}, dir).logs).toBe("all")
  })

  it("accepts the githubActions block the shellcheck setting reads (scripts/actionlint/shellcheck.mjs)", () => {
    getOptions({ githubActions: { shellcheck: "skip" } })
    expect(() => parseRunOptions([], {}, dir)).not.toThrow()
  })

  it("accepts the naming block the Naming scan reads (scripts/naming/scan.mjs readNamingConfig)", () => {
    getOptions({ naming: { verbs: [{ name: "issue", reason: "A token is issued." }] } })
    expect(() => parseRunOptions([], {}, dir)).not.toThrow()
  })

  it("accepts the apiContract block ApiContract reads (checks/api-contract.ts readApiContractOptions)", () => {
    getOptions({ apiContract: { requireDeprecation: false } })
    expect(() => parseRunOptions([], {}, dir)).not.toThrow()
  })

  it("refuses a key the standard does not read, naming it and the keys it does", () => {
    getOptions({ copies: {}, logz: "all" })
    expect(() => parseRunOptions([], {}, dir)).toThrow(
      `package.json "internal-package-contract" has a key the standard does not read: "logz". Fix its name or remove it; the keys are ${OPTION_KEYS.join(", ")}.`,
    )
    getOptions({ ["__proto__"]: {} })
    expect(() => parseRunOptions([], {}, dir)).toThrow('does not read: "__proto__"')
  })

  it("accepts a ci block that names services contract.yml offers", () => {
    for (const ci of [
      {},
      { services: [] },
      { services: ["postgres16"] },
      { codeScanning: true },
      { services: ["postgres16"], codeScanning: false },
    ]) {
      getOptions({ ci })
      expect(parseRunOptions([], {}, dir).logs, JSON.stringify(ci)).toBe(DEFAULT_LOGS)
    }
  })

  it("refuses a ci block with an unknown service, naming it and the ones offered", () => {
    getOptions({ ci: { services: ["postgres16", "redis"] } })
    expect(() => parseRunOptions([], {}, dir)).toThrow(
      'package.json "internal-package-contract"."ci" must be { "services": [...], "codeScanning": true or false } with services contract.yml offers (postgres16, mongodb8), not "redis". Fix it, such as { "services": ["postgres16"], "codeScanning": true }.',
    )
  })

  it("refuses a ci block that is not { services: [...] }", () => {
    for (const ci of [
      null,
      [],
      "postgres16",
      { services: "postgres16" },
      { service: [] },
      { services: [], extra: 1 },
      { codeScanning: "yes" },
    ]) {
      getOptions({ ci })
      expect(() => parseRunOptions([], {}, dir), JSON.stringify(ci)).toThrow(
        'package.json "internal-package-contract"."ci" must be { "services": [...], "codeScanning": true or false } with services contract.yml offers (postgres16, mongodb8). Fix it',
      )
    }
  })

  it("marks every refusal as a mistake in how it is used", () => {
    const getUsage = (argv: string[], env = {}) => {
      try {
        parseFormat(argv)
        parseRunOptions(argv, env, dir)
      } catch (error) {
        return [(error as { usage?: boolean }).usage, (error as Error).message]
      }
      return undefined
    }
    expect(getUsage(["--logs", "some"])?.[0]).toBe(true)
    expect(getUsage(["--format", "yaml"])).toEqual([
      true,
      '--format must be one of json, sarif, junit, not "yaml". Name one of them.',
    ])
    expect(getUsage(["--format", "sarif", "--json"])).toEqual([
      true,
      "--json and --format sarif ask for different output. Give --format sarif alone, or --json alone.",
    ])
    for (const value of [[], { x: 1 }, { ci: 5 }]) {
      getOptions(value)
      expect(getUsage([])?.[0], JSON.stringify(value)).toBe(true)
    }
    getOptions({ x: 1, y: 2 })
    expect(getUsage([])?.[1]).toContain('does not read: "x", "y". Fix')
    getOptions({ ci: { services: ["a", "b"] } })
    expect(getUsage([])?.[1]).toContain('(postgres16, mongodb8), not "a", "b". Fix it')
  })

  it("refuses an options block that is not an object", () => {
    for (const value of [[], "x", 3, null]) {
      getOptions(value)
      expect(() => parseRunOptions([], {}, dir), JSON.stringify(value)).toThrow(
        'package.json "internal-package-contract" must be an object of options. Make it one, such as { "logs": "failing" }.',
      )
    }
  })
})
