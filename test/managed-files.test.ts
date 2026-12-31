import { spawnSync } from "node:child_process"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  MANAGED_FILE_SCHEMA,
  deriveManagedFileId,
  createManagedFilesCheck,
} from "../checks/managed-files.js"
import {
  COPIES,
  copyHeader,
  getDocHeader,
  getDocVars,
  getEnrolledCopies,
  inspectManaged,
  MANAGED,
  getMeaning,
  pinOf,
  renderManaged,
  wrapWithRequired,
} from "../scripts/managed-files/inspect.mjs"
import { run, getUnifiedDiff } from "../scripts/managed-files/sync.mjs"
import { REQUIRED_FIELDS } from "../scripts/exception-fields.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const PACKAGE_ROOT = path.resolve(import.meta.dirname, "..")
const SHA = "a".repeat(40)
const SHA2 = "b".repeat(40)
const PINS = { ipcRef: "v1.2.3", ipcSha: SHA }

describe("MANAGED", () => {
  it("lists exactly the files this package owns, each with a template that exists", () => {
    expect(MANAGED.map((file) => file.to)).toEqual([
      ".github/workflows/release.yml",
      ".github/workflows/sync-internal-package-contract.yml",
      ".github/workflows/env-rotation.yml",
      ".github/workflows/scorecard.yml",
      ".github/workflows/dependency-advisories.yml",
      ".changeset/config.json",
    ])
    for (const file of MANAGED) expect(existsSync(path.join(PACKAGE_ROOT, file.from))).toBe(true)
  })
})

describe("meaning -- a copy and a document are compared as they are", () => {
  it("returns the text unchanged for a copy and for a document, whatever it looks like", () => {
    const text = "not json\n# a comment\nuses: x@" + SHA + "\n"
    expect(getMeaning("copy", text)).toBe(text)
    expect(getMeaning("doc", text)).toBe(text)
  })
})

describe("meaning", () => {
  it("ignores comments, blank lines, trailing comments and the pinned commit of a workflow", () => {
    const a = `# header\nname: Release\n\non:\n  push: # when\n    branches: [main]\nuses: x/y/z.yml@${SHA} # v1.0.0\n`
    const b = `name: Release\non:\n  push:\n    branches: [main]\n    # a note\nuses: x/y/z.yml@${SHA2} # v2.0.0\n`
    expect(getMeaning("workflow", a)).toBe(getMeaning("workflow", b))
    expect(getMeaning("workflow", a)).toBe(
      "name: Release\non:\n  push:\n    branches: [main]\nuses: x/y/z.yml@PIN",
    )
  })
  it("treats an unfilled pin placeholder as a pin", () => {
    expect(getMeaning("workflow", "uses: x@{{ipcSha}} # {{ipcRef}}\n")).toBe("uses: x@PIN")
  })
  it("sees a change to what a workflow does", () => {
    expect(getMeaning("workflow", "permissions:\n  id-token: write\n")).not.toBe(
      getMeaning("workflow", "permissions:\n  id-token: read\n"),
    )
    expect(getMeaning("workflow", "uses: a/b@" + SHA)).not.toBe(
      getMeaning("workflow", "uses: a/c@" + SHA),
    )
  })
  it("compares JSON by value, not by formatting or key spacing", () => {
    expect(getMeaning("json", '{ "a": 1,\n "b": [1, 2] }')).toBe(
      getMeaning("json", '{"a":1,"b":[1,2]}'),
    )
    expect(getMeaning("json", '{"a":1}')).not.toBe(getMeaning("json", '{"a":2}'))
  })
})

describe("pinOf and renderManaged", () => {
  it("reads the commit and version a workflow is pinned at", () => {
    expect(pinOf(`uses: o/r/.github/workflows/x.yml@${SHA} # v0.11.0`)).toEqual({
      ipcRef: "v0.11.0",
      ipcSha: SHA,
    })
    expect(pinOf("uses: o/r@main")).toBeUndefined()
    expect(pinOf(`uses: o/r@${SHA}`)).toBeUndefined()
  })
  it("fills the pin placeholders in a template", () => {
    expect(renderManaged("uses: x@{{ipcSha}} # {{ipcRef}}", PINS)).toBe(`uses: x@${SHA} # v1.2.3`)
  })
})

describe("inspectManaged", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-managed-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const put = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    writeFileSync(path.join(dir, file), text)
  }
  const getStates = () =>
    Object.fromEntries(
      inspectManaged({ cwd: dir, packageRoot: PACKAGE_ROOT, pins: PINS }).map((entry) => [
        entry.to,
        entry.state,
      ]),
    )
  const writeCurrent = () => {
    for (const entry of inspectManaged({ cwd: dir, packageRoot: PACKAGE_ROOT, pins: PINS }))
      put(entry.to, entry.wanted)
  }

  it("reports every file missing in an empty repository, with the text it would write", () => {
    const entries = inspectManaged({ cwd: dir, packageRoot: PACKAGE_ROOT, pins: PINS })
    expect(entries.map((entry) => entry.state)).toEqual([
      "missing",
      "missing",
      "missing",
      "missing",
      "missing",
      "missing",
    ])
    expect(entries[0]?.have).toBeUndefined()
    expect(entries[0]?.wanted).toContain(`@${SHA} # v1.2.3`)
  })
  it("reports current once the files are written, even with different comments and a newer pin", () => {
    writeCurrent()
    expect(getStates()).toEqual({
      ".github/workflows/release.yml": "current",
      ".github/workflows/sync-internal-package-contract.yml": "current",
      ".github/workflows/env-rotation.yml": "current",
      ".github/workflows/scorecard.yml": "current",
      ".github/workflows/dependency-advisories.yml": "current",
      ".changeset/config.json": "current",
    })
    const release = readFileSync(path.join(dir, ".github/workflows/release.yml"), "utf8")
    put(
      ".github/workflows/release.yml",
      `# my own header\n${release.replaceAll(SHA, SHA2).replaceAll("v1.2.3", "v9.9.9")}\n\n`,
    )
    expect(getStates()[".github/workflows/release.yml"]).toBe("current")
  })
  it("reports drift when a file's meaning changes, and shows the template for the consumer's own pin", () => {
    writeCurrent()
    const release = readFileSync(path.join(dir, ".github/workflows/release.yml"), "utf8")
    put(
      ".github/workflows/release.yml",
      release.replace("id-token: write", "id-token: none").replaceAll(SHA, SHA2),
    )
    const entry = inspectManaged({ cwd: dir, packageRoot: PACKAGE_ROOT, pins: PINS }).find((e) =>
      e.to.endsWith("release.yml"),
    )
    expect(entry?.state).toBe("drifted")
    expect(entry?.wanted).toContain(`@${SHA2} # v1.2.3`)
    expect(entry?.have).toContain("id-token: none")
  })
})

describe("getUnifiedDiff", () => {
  it("shows what changes to get from the consumer's file to the standard's", () => {
    const diff = getUnifiedDiff("a\nb\n", "a\nc\n")
    expect(diff).toContain("@@")
    expect(diff).toContain("-c")
    expect(diff).toContain("+b")
    expect(diff).not.toContain("diff --git")
  })
  it("says so when the files do not differ", () => {
    expect(getUnifiedDiff("same\n", "same\n")).toBe("(the files differ)\n")
  })
})

describe("sync (run)", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-sync-"))
    writeFileSync(path.join(dir, "package.json"), "{}")
    writeFileSync(
      path.join(dir, "package-lock.json"),
      JSON.stringify({
        packages: {
          "node_modules/@maverickcer/internal-package-contract": {
            resolved: `git+ssh://git@github.com/MaverickCER/internal-package-contract.git#${SHA}`,
          },
        },
      }),
    )
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const getSink = () => {
    const out: string[] = []
    const err: string[] = []
    return {
      out,
      err,
      io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
    }
  }
  const sync = (...args: string[]) => {
    const s = getSink()
    return {
      code: run({ argv: args, cwd: dir, packageRoot: PACKAGE_ROOT, io: s.io }),
      out: s.out.join(""),
      err: s.err.join(""),
    }
  }

  it("says where to run it, and writes nothing, when there is no package.json here", () => {
    rmSync(path.join(dir, "package.json"))
    const result = sync("--apply")
    expect(result.code).toBe(2)
    expect(result.err).toContain("there is no package.json here")
    expect(existsSync(path.join(dir, ".github"))).toBe(false)
  })

  it("reports missing files and changes nothing without --apply", () => {
    const result = sync()
    expect(result.code).toBe(1)
    expect(result.out).toContain("missing  .github/workflows/release.yml")
    expect(result.out).toContain("Run `internal-package-contract sync --apply`")
    expect(existsSync(path.join(dir, ".github/workflows/release.yml"))).toBe(false)
  })
  it("writes the missing files with --apply, pinned to the lockfile's commit, and is then a no-op", () => {
    const first = sync("--apply")
    expect(first.code).toBe(0)
    expect(first.out).toContain("written  .github/workflows/release.yml")
    expect(readFileSync(path.join(dir, ".github/workflows/release.yml"), "utf8")).toContain(
      `@${SHA} # v`,
    )
    const before = readFileSync(path.join(dir, ".changeset/config.json"), "utf8")
    const second = sync("--apply")
    expect(second.code).toBe(0)
    expect(second.out).toBe(
      "current  .github/workflows/release.yml\ncurrent  .github/workflows/sync-internal-package-contract.yml\ncurrent  .github/workflows/env-rotation.yml\ncurrent  .github/workflows/scorecard.yml\ncurrent  .github/workflows/dependency-advisories.yml\ncurrent  .changeset/config.json\n",
    )
    expect(readFileSync(path.join(dir, ".changeset/config.json"), "utf8")).toBe(before)
    expect(sync().code).toBe(0)
  })
  it("will not write a pinned workflow when there is no commit to pin it to", () => {
    rmSync(path.join(dir, "package-lock.json"))
    const result = sync("--apply")
    expect(result.code).toBe(1)
    expect(result.out).toContain(
      "missing  .github/workflows/release.yml (no commit of internal-package-contract to pin it to: run npm install, and for an install from npm check that git can reach github.com, then sync again)",
    )
    expect(existsSync(path.join(dir, ".github/workflows/release.yml"))).toBe(false)
    expect(existsSync(path.join(dir, ".changeset/config.json"))).toBe(true)
  })
  it("shows a drifted file and leaves it alone unless --update is given", () => {
    sync("--apply")
    const file = path.join(dir, ".github/workflows/release.yml")
    const original = readFileSync(file, "utf8")
    const edited = original.replace("id-token: write", "id-token: none")
    writeFileSync(file, edited)
    const shown = sync("--apply")
    expect(shown.code).toBe(1)
    expect(shown.out).toContain("drifted  .github/workflows/release.yml")
    expect(shown.out).toContain("-      id-token: none")
    expect(shown.out).toContain("+      id-token: write")
    expect(shown.out).toContain("Drifted files were left as they are; add --update")
    expect(readFileSync(file, "utf8")).toBe(edited)
    const updated = sync("--apply", "--update")
    expect(updated.code).toBe(0)
    expect(updated.out).toContain("updated  .github/workflows/release.yml")
    expect(readFileSync(file, "utf8")).toBe(original)
    expect(sync().code).toBe(0)
  })
  it("rejects an unknown flag and --update without --apply", () => {
    expect(sync("--nope")).toMatchObject({ code: 2 })
    expect(sync("--nope").err).toBe(
      "[sync] unknown argument: --nope\nUsage: internal-package-contract sync [--apply [--update]] [--add <copy>]\n",
    )
    expect(sync("--update").code).toBe(2)
    expect(sync("--update").err).toBe(
      "[sync] --update needs --apply.\nUsage: internal-package-contract sync [--apply [--update]] [--add <copy>]\n",
    )
  })
  it("is reachable as `internal-package-contract sync`", () => {
    const bin = path.join(PACKAGE_ROOT, "bin", "contract.mjs")
    const result = spawnSync(process.execPath, [bin, "sync"], { cwd: dir, encoding: "utf8" })
    expect(result.status).toBe(1)
    expect(result.stdout).toContain("missing  .github/workflows/release.yml")
  })
})

const NOW = new Date("2026-10-11T12:00:00Z")
const complete = (extra: Record<string, unknown> = {}) => ({
  id: "managed-file:.github/workflows/release.yml",
  version: 2,
  path: ".github/workflows/release.yml",
  ...Object.fromEntries(REQUIRED_FIELDS.map((key) => [key, `${key} written`])),
  expires: "",
  ...extra,
})
const DRIFT = {
  ok: true,
  state: "problem",
  files: [{ to: ".github/workflows/release.yml", state: "drifted" }],
}

describe("createManagedFilesCheck (policy)", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-managed-check-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const getRegistry = (records: unknown[]) => {
    mkdirSync(path.join(dir, ".repo-contract", "exceptions"), { recursive: true })
    writeFileSync(
      path.join(dir, ".repo-contract", "exceptions", "managed-files.json"),
      JSON.stringify({ exceptions: records }),
    )
  }
  const judge = (value: unknown) =>
    createManagedFilesCheck({ cwd: dir, now: NOW }).policy(makeContext(makeJsonResult(value)))

  it("runs the bundled script and asks for JSON", () => {
    const check = createManagedFilesCheck()
    const command = check.run as readonly string[]
    expect(command[0]).toBe("node")
    expect(command[1]).toMatch(/scripts[\\/]check-managed-files\.mjs$/)
    expect(check.output).toEqual({ format: "json" })
  })
  it("passes a private package and one whose files match", async () => {
    expect((await judge({ ok: true, state: "exempt", files: [] })).rationale).toBe(
      "ManagedFiles: this package is private, so it owns no files in a consumer.",
    )
    expect(await judge({ ok: true, state: "current", files: [] })).toEqual({
      outcome: "pass",
      rationale: "ManagedFiles: every file this package owns matches the standard.",
    })
  })
  it("fails drift with no record, naming the id to add and how to fix it", async () => {
    const result = await judge(DRIFT)
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toBe(
      [
        "ManagedFiles: 1 file(s) this package owns do not match the standard. Run `internal-package-contract sync` to see the difference and `sync --apply --update` to restore them, or record why each differs in .repo-contract/exceptions/managed-files.json:",
        "- .github/workflows/release.yml is drifted; add managed-file:.github/workflows/release.yml to accept it",
      ].join("\n"),
    )
  })
  it("fails a missing file the same way, and an incomplete or expired record", async () => {
    const missing = await judge({
      ok: true,
      state: "problem",
      files: [{ to: ".changeset/config.json", state: "missing" }],
    })
    expect(missing.rationale).toContain(
      "- .changeset/config.json is missing; add managed-file:.changeset/config.json to accept it",
    )
    getRegistry([complete({ constraint: "" })])
    expect((await judge(DRIFT)).rationale).toContain(
      "complete managed-file:.github/workflows/release.yml (missing: constraint) to accept it",
    )
    getRegistry([complete({ expires: "2026-01-01" })])
    expect((await judge(DRIFT)).rationale).toContain("expires (2026-01-01 has passed)")
  })
  it("passes drift a complete record accepts, listing it", async () => {
    getRegistry([complete()])
    expect(await judge(DRIFT)).toEqual({
      outcome: "pass",
      rationale: [
        "ManagedFiles: 1 managed file(s) differ from the standard, each accepted by a reviewed record:",
        "- .github/workflows/release.yml is drifted, accepted by managed-file:.github/workflows/release.yml",
      ].join("\n"),
    })
  })
  it("judges the supplied clock, not the real one", async () => {
    getRegistry([complete({ expires: "2099-10-12" })])
    const result = await createManagedFilesCheck({
      cwd: dir,
      now: new Date("2100-10-13T00:00:00Z"),
    }).policy(makeContext(makeJsonResult(DRIFT)))
    expect(result.outcome).toBe("fail")
  })
  it("fails with every problem when the registry is malformed", async () => {
    getRegistry([
      complete({ path: "other", id: "managed-file:.github/workflows/release.yml" }),
      complete({ path: "" }),
    ])
    const result = await judge(DRIFT)
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      "ManagedFiles: .repo-contract/exceptions/managed-files.json failed to load, so a drifted file cannot be judged. Fix each error:",
    )
    expect(result.rationale).toContain(
      "- exceptions[1].path must be a non-empty string. Write one.",
    )
  })
  it("fails closed on output that is not the envelope or a run that did not finish", async () => {
    const bad = await createManagedFilesCheck().policy(makeContext(makeResult({ stdout: "oops" })))
    expect(bad.rationale).toBe(
      "ManagedFiles: output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\noops",
    )
    const stuck = await createManagedFilesCheck().policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(stuck.rationale).toBe(
      "check-managed-files did not run to completion (status: timed_out).",
    )
  })
})

describe("MANAGED_FILE_SCHEMA", () => {
  const core = { id: "managed-file:a.yml", version: 2 as const, justification: "j" }
  it("declares its namespace and key, derives the id from the path", () => {
    expect(MANAGED_FILE_SCHEMA.namespace).toBe("managed-file:")
    expect(MANAGED_FILE_SCHEMA.metadataKeys).toEqual(["path"])
    expect(deriveManagedFileId("a.yml")).toBe("managed-file:a.yml")
    expect(MANAGED_FILE_SCHEMA.validateRecord(core, { path: "a.yml" }, 0, [])).toEqual({
      id: core.id,
      version: 1,
      justification: "j",
      path: "a.yml",
    })
  })
  it("rejects a missing path and an id that does not match it", () => {
    const errors: string[] = []
    expect(MANAGED_FILE_SCHEMA.validateRecord(core, {}, 2, errors)).toBeUndefined()
    expect(MANAGED_FILE_SCHEMA.validateRecord(core, { path: "b.yml" }, 3, errors)).toBeUndefined()
    expect(errors).toEqual([
      "exceptions[2].path must be a non-empty string. Write one.",
      'exceptions[3].id "managed-file:a.yml" does not match the id derived from its own path ("managed-file:b.yml"). Set the id to the derived one.',
    ])
  })
})

describe("check-managed-files (script)", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-managed-script-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const script = path.resolve(import.meta.dirname, "../scripts/check-managed-files.mjs")
  const getEnvelope = () =>
    JSON.parse(spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8" }).stdout)
  it("exempts a private package", () => {
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ private: true }))
    expect(getEnvelope()).toEqual({ ok: true, state: "exempt", files: [] })
  })
  it("lists the missing files of a public package, with no package.json needed", () => {
    expect(getEnvelope()).toEqual({
      ok: true,
      state: "problem",
      files: [
        { to: ".github/workflows/release.yml", state: "missing" },
        { to: ".github/workflows/sync-internal-package-contract.yml", state: "missing" },
        { to: ".github/workflows/env-rotation.yml", state: "missing" },
        { to: ".github/workflows/scorecard.yml", state: "missing" },
        { to: ".github/workflows/dependency-advisories.yml", state: "missing" },
        { to: ".changeset/config.json", state: "missing" },
      ],
    })
  })
  it("reports current once the files exist as the standard has them", () => {
    for (const entry of inspectManaged({ cwd: dir, packageRoot: PACKAGE_ROOT, pins: PINS })) {
      mkdirSync(path.dirname(path.join(dir, entry.to)), { recursive: true })
      writeFileSync(path.join(dir, entry.to), entry.wanted)
    }
    expect(getEnvelope()).toEqual({ ok: true, state: "current", files: [] })
  })
})

describe("meaning -- comment handling", () => {
  it("drops a comment-only line at any indentation and a trailing comment", () => {
    expect(getMeaning("workflow", "# top\n  # indented\n\tkey: v # trailing\nnext: 1\n")).toBe(
      "\tkey: v\nnext: 1",
    )
  })
  it("keeps a hash that is part of a value", () => {
    expect(getMeaning("workflow", "url: https://x.test/a#frag\nname: a#b\n")).toBe(
      "url: https://x.test/a#frag\nname: a#b",
    )
  })
  it("drops blank lines and trailing spaces", () => {
    expect(getMeaning("workflow", "a: 1   \n\n   \nb: 2\n")).toBe("a: 1\nb: 2")
  })
})

describe("getUnifiedDiff -- exact output and cleanup", () => {
  it("returns the hunk from the consumer's file to the standard's, exactly", () => {
    expect(getUnifiedDiff("a\nb\n", "a\nc\n")).toBe("@@ -1,2 +1,2 @@\n a\n-c\n+b\n")
  })
  it("leaves no temporary directory behind", () => {
    const getLeftovers = () =>
      readdirSync(tmpdir()).filter((name) => name.startsWith("ipc-sync-diff-")).length
    const before = getLeftovers()
    getUnifiedDiff("x\n", "y\n")
    getUnifiedDiff("same\n", "same\n")
    expect(getLeftovers()).toBe(before)
  })
})

describe("sync -- exact lines", () => {
  it("reports a missing file with no suffix when a commit is known to pin it to", () => {
    const dir2 = mkdtempSync(path.join(tmpdir(), "ipc-sync-exact-"))
    writeFileSync(path.join(dir2, "package.json"), "{}")
    try {
      writeFileSync(
        path.join(dir2, "package-lock.json"),
        JSON.stringify({
          packages: {
            "node_modules/@maverickcer/internal-package-contract": {
              resolved: `git+ssh://git@github.com/MaverickCER/internal-package-contract.git#${SHA}`,
            },
          },
        }),
      )
      const out: string[] = []
      run({
        argv: [],
        cwd: dir2,
        packageRoot: PACKAGE_ROOT,
        io: { writeOut: (t) => out.push(t), writeError: () => {} },
      })
      expect(out[0]).toBe("missing  .github/workflows/release.yml\n")
      expect(out[2]).toBe("missing  .github/workflows/env-rotation.yml\n")
      expect(out[3]).toBe("missing  .github/workflows/scorecard.yml\n")
      expect(out[4]).toBe("missing  .github/workflows/dependency-advisories.yml\n")
      expect(out[5]).toBe("missing  .changeset/config.json\n")
    } finally {
      rmSync(dir2, { recursive: true, force: true })
    }
  })
})

describe("createManagedFilesCheck (policy) -- exact results", () => {
  let dir3: string
  beforeEach(() => {
    dir3 = mkdtempSync(path.join(tmpdir(), "ipc-managed-exact-"))
  })
  afterEach(() => rmSync(dir3, { recursive: true, force: true }))
  const getAt = (records: unknown[]) => {
    mkdirSync(path.join(dir3, ".repo-contract", "exceptions"), { recursive: true })
    writeFileSync(
      path.join(dir3, ".repo-contract", "exceptions", "managed-files.json"),
      JSON.stringify({ exceptions: records }),
    )
  }
  const judge3 = (value: unknown) =>
    createManagedFilesCheck({ cwd: dir3, now: NOW }).policy(makeContext(makeJsonResult(value)))

  it("passes a private package with a pass outcome", async () => {
    expect(await judge3({ ok: true, state: "exempt", files: [] })).toEqual({
      outcome: "pass",
      rationale: "ManagedFiles: this package is private, so it owns no files in a consumer.",
    })
  })
  it("lists every registry error on its own line, in order", async () => {
    getAt([complete({ path: "" }), complete({ path: "" })])
    expect((await judge3(DRIFT)).rationale).toBe(
      [
        "ManagedFiles: .repo-contract/exceptions/managed-files.json failed to load, so a drifted file cannot be judged. Fix each error:",
        "- exceptions[0].path must be a non-empty string. Write one.",
        "- exceptions[1].path must be a non-empty string. Write one.",
      ].join("\n"),
    )
  })
  it("lists several missing fields in one record, comma separated", async () => {
    getAt([complete({ constraint: "", residualRisk: "" })])
    expect((await judge3(DRIFT)).rationale).toContain(
      "complete managed-file:.github/workflows/release.yml (missing: constraint, residualRisk) to accept it",
    )
  })
})

describe("managed copies of shared code", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-copies-"))
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }))
    writeFileSync(
      path.join(dir, "package-lock.json"),
      JSON.stringify({
        packages: {
          "node_modules/@maverickcer/internal-package-contract": {
            resolved: `git+ssh://git@github.com/MaverickCER/internal-package-contract.git#${SHA}`,
          },
        },
      }),
    )
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const getSink = () => {
    const out: string[] = []
    const err: string[] = []
    return {
      out,
      err,
      io: { writeOut: (t: string) => out.push(t), writeError: (t: string) => err.push(t) },
    }
  }
  const sync = (...args: string[]) => {
    const s = getSink()
    return {
      code: run({ argv: args, cwd: dir, packageRoot: PACKAGE_ROOT, io: s.io }),
      out: s.out.join(""),
      err: s.err.join(""),
    }
  }
  const copyPath = path.join("src", "_ipc", "generated-banner.ts")
  const getCanonical = () =>
    readFileSync(path.join(PACKAGE_ROOT, "runtime", "generated-banner.ts"), "utf8")

  it("lists the copies this package offers, and a header that says where to change them", () => {
    const getDoc = (name: string, file: string) => [name, `template/package/${file}`, file]
    const getFile = (name: string, from: string, to: string) => [name, `template/${from}`, to]
    const getCode = (name: string) => [name, `runtime/${name}.ts`, `src/_ipc/${name}.ts`]
    const getSchema = (name: string, file: string) => [
      name,
      `template/standards/${file}`,
      `test/fixtures/standards/${file}`,
    ]
    expect(COPIES.map(({ name, from, to }) => [name, from, to])).toEqual([
      getCode("generated-banner"),
      getCode("display-path"),
      getCode("glob"),
      getCode("typescript"),
      getCode("compiler-api"),
      getCode("build-fs"),
      getCode("resolve-tsconfig-paths"),
      ["ci-jobs", "runtime/ci-jobs.ts", "test/_ipc/ci-jobs.ts"],
      ["ci-jobs-test", "template/test/ci-jobs.test.ts", "test/ci-jobs.test.ts"],
      ["vm-bundle", "runtime/vm-bundle.ts", "test/_ipc/vm-bundle.ts"],
      getDoc("code-of-conduct", "CODE_OF_CONDUCT.md"),
      getDoc("support", "SUPPORT.md"),
      getDoc("releasing", "RELEASING.md"),
      getFile("editorconfig", "editorconfig", ".editorconfig"),
      getFile("benchmark-budgets", "package/benchmarks/budgets.mjs", "benchmarks/budgets.mjs"),
      getFile(
        "writing-benchmarks",
        "benchmarks/WRITING-BENCHMARKS.md",
        "benchmarks/WRITING-BENCHMARKS.md",
      ),
      getFile(
        "reading-benchmarks",
        "benchmarks/READING-BENCHMARKS.md",
        "benchmarks/READING-BENCHMARKS.md",
      ),
      getFile("typedoc-markdown", "package/typedoc.markdown.json", "typedoc.markdown.json"),
      getCode("no-node-fs"),
      getSchema("standards-readme", "README.md"),
      getSchema("schema-sarif-2.1.0", "sarif-schema-2.1.0.json"),
      getSchema(
        "schema-oscal-assessment-results-1.1.2",
        "oscal_assessment-results_schema-1.1.2.json",
      ),
      getSchema("schema-cyclonedx-1.6", "bom-1.6.schema.json"),
      getSchema("schema-cyclonedx-spdx", "spdx.schema.json"),
      getSchema("schema-cyclonedx-jsf-0.82", "jsf-0.82.schema.json"),
    ])
    expect(COPIES.filter((c) => c.kind === "doc").map((c) => c.name)).toEqual([
      "code-of-conduct",
      "support",
      "releasing",
      "writing-benchmarks",
      "reading-benchmarks",
    ])
    expect(copyHeader("runtime/x.ts")).toBe(
      "// Managed by internal-package-contract. Do not edit this file: change runtime/x.ts in the standard and run `internal-package-contract sync`.\n\n",
    )
  })
  it("carries a shared file's text exactly, never filling in anything that looks like a placeholder", () => {
    const root = mkdtempSync(path.join(tmpdir(), "ipc-file-root-"))
    try {
      cpSync(path.join(PACKAGE_ROOT, "template"), path.join(root, "template"), { recursive: true })
      writeFileSync(path.join(root, "template", "editorconfig"), "a {{ipcSha}} {{name}} b\n")
      writeFileSync(
        path.join(dir, "package.json"),
        JSON.stringify({ "internal-package-contract": { copies: ["editorconfig"] } }),
      )
      const entry = inspectManaged({ cwd: dir, packageRoot: root, pins: PINS }).find(
        (e) => e.to === ".editorconfig",
      )
      expect(entry?.wanted).toBe("a {{ipcSha}} {{name}} b\n")
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  it("carries a shared file as is, with no header, and reports any change to it as drift", () => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ "internal-package-contract": { copies: ["editorconfig"] } }),
    )
    const wanted = readFileSync(path.join(PACKAGE_ROOT, "template", "editorconfig"), "utf8")
    const getState = () =>
      inspectManaged({ cwd: dir, packageRoot: PACKAGE_ROOT, pins: PINS }).find(
        (e) => e.to === ".editorconfig",
      )
    expect(getState()).toMatchObject({ state: "missing", wanted })
    writeFileSync(path.join(dir, ".editorconfig"), wanted)
    expect(getState()?.state).toBe("current")
    writeFileSync(path.join(dir, ".editorconfig"), `# note\n${wanted}`)
    expect(getState()?.state).toBe("drifted")
    expect(getMeaning("file", " a \n# b")).toBe(" a \n# b")
  })
  it("reads the enrolled copies from package.json, and nothing from a missing or odd one", () => {
    expect(getEnrolledCopies(dir)).toEqual([])
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ "internal-package-contract": { copies: ["a", 5, "b"] } }),
    )
    expect(getEnrolledCopies(dir)).toEqual(["a", "b"])
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ "internal-package-contract": { copies: "a" } }),
    )
    expect(getEnrolledCopies(dir)).toEqual([])
    rmSync(path.join(dir, "package.json"))
    expect(getEnrolledCopies(dir)).toEqual([])
  })
  it("does not inspect a copy the package has not enrolled in", () => {
    const targets = inspectManaged({ cwd: dir, packageRoot: PACKAGE_ROOT, pins: PINS }).map(
      (entry) => entry.to,
    )
    expect(targets).not.toContain("src/_ipc/generated-banner.ts")
  })
  it("compares an enrolled copy byte for byte, with the header and the canonical text", () => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ "internal-package-contract": { copies: ["generated-banner"] } }),
    )
    const entry = inspectManaged({ cwd: dir, packageRoot: PACKAGE_ROOT, pins: PINS }).find(
      (e) => e.to === "src/_ipc/generated-banner.ts",
    )
    expect(entry?.state).toBe("missing")
    expect(entry?.wanted).toBe(`${copyHeader("runtime/generated-banner.ts")}${getCanonical()}`)
    expect(getMeaning("copy", "a  b\n")).toBe("a  b\n")
  })
  it("enrolls, writes the copy, and is then a no-op", () => {
    const first = sync("--add", "generated-banner")
    expect(first.code).toBe(0)
    expect(first.out).toContain("enrolled generated-banner in package.json")
    expect(first.out).toContain("written  src/_ipc/generated-banner.ts")
    expect(
      JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"))["internal-package-contract"],
    ).toEqual({
      copies: ["generated-banner"],
    })
    expect(readFileSync(path.join(dir, copyPath), "utf8")).toBe(
      `${copyHeader("runtime/generated-banner.ts")}${getCanonical()}`,
    )
    const again = sync("--add", "generated-banner")
    expect(again.out).toContain("current  src/_ipc/generated-banner.ts")
    expect(
      JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"))["internal-package-contract"]
        .copies,
    ).toEqual(["generated-banner"])
  })
  it("reports a hand-edited copy as drifted and restores it only with --update", () => {
    sync("--add", "generated-banner")
    const file = path.join(dir, copyPath)
    const original = readFileSync(file, "utf8")
    writeFileSync(file, `${original}\n// hand edit\n`)
    const shown = sync()
    expect(shown.code).toBe(1)
    expect(shown.out).toContain("drifted  src/_ipc/generated-banner.ts")
    expect(shown.out).toContain("-// hand edit")
    expect(sync("--apply", "--update").code).toBe(0)
    expect(readFileSync(file, "utf8")).toBe(original)
  })
  it("keeps other package.json settings when enrolling, and rejects an unknown copy", () => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "x", "internal-package-contract": { other: 1 } }),
    )
    sync("--add", "generated-banner")
    expect(JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"))).toEqual({
      name: "x",
      "internal-package-contract": { other: 1, copies: ["generated-banner"] },
    })
    const unknown = sync("--add", "nope")
    expect(unknown.code).toBe(2)
    expect(unknown.err).toBe(
      "[sync] unknown managed copy: nope. Available: generated-banner, display-path, glob, typescript, compiler-api, build-fs, resolve-tsconfig-paths, ci-jobs, ci-jobs-test, vm-bundle, code-of-conduct, support, releasing, editorconfig, benchmark-budgets, writing-benchmarks, reading-benchmarks, typedoc-markdown, no-node-fs, standards-readme, schema-sarif-2.1.0, schema-oscal-assessment-results-1.1.2, schema-cyclonedx-1.6, schema-cyclonedx-spdx, schema-cyclonedx-jsf-0.82.\nUsage: internal-package-contract sync [--apply [--update]] [--add <copy>]\n",
    )
    expect(sync("--add").err).toContain("unknown managed copy: (none given).")
  })
})

describe("sync --add with several managed copies", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-copies-many-"))
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }))
    writeFileSync(
      path.join(dir, "package-lock.json"),
      JSON.stringify({
        packages: {
          "node_modules/@maverickcer/internal-package-contract": {
            resolved: `git+ssh://git@github.com/MaverickCER/internal-package-contract.git#${SHA}`,
          },
        },
      }),
    )
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const offered = [{ name: "generated-banner" }, { name: "other-copy" }]
  const sync = (...args: string[]) => {
    const out: string[] = []
    const err: string[] = []
    const code = run({
      argv: args,
      cwd: dir,
      packageRoot: PACKAGE_ROOT,
      io: { writeOut: (t) => out.push(t), writeError: (t) => err.push(t) },
      copies: offered,
    })
    return { code, out: out.join(""), err: err.join("") }
  }
  const getEnrolled = () =>
    JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"))["internal-package-contract"]
      ?.copies
  it("lists every copy on offer, comma separated, when the name is unknown", () => {
    expect(sync("--add", "nope").err).toBe(
      "[sync] unknown managed copy: nope. Available: generated-banner, other-copy.\nUsage: internal-package-contract sync [--apply [--update]] [--add <copy>]\n",
    )
  })
  it("accepts any of the copies on offer", () => {
    expect(sync("--add", "generated-banner").code).toBe(0)
    expect(getEnrolled()).toEqual(["generated-banner"])
  })
  it("keeps the enrolled copies sorted and without duplicates", () => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        "internal-package-contract": { copies: ["other-copy", "generated-banner"] },
      }),
    )
    sync("--add", "generated-banner")
    expect(getEnrolled()).toEqual(["generated-banner", "other-copy"])
    const manifest = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"))
    manifest["internal-package-contract"].copies = ["z-copy"]
    writeFileSync(path.join(dir, "package.json"), JSON.stringify(manifest))
    sync("--add", "generated-banner")
    expect(getEnrolled()).toEqual(["generated-banner", "z-copy"])
  })
  it("lets --update accompany --add without --apply, since adding writes", () => {
    sync("--add", "generated-banner")
    const file = path.join(dir, "src", "_ipc", "generated-banner.ts")
    const original = readFileSync(file, "utf8")
    writeFileSync(file, `${original}\n// edit\n`)
    const result = sync("--add", "generated-banner", "--update")
    expect(result.code).toBe(0)
    expect(result.out).toContain("updated  src/_ipc/generated-banner.ts")
    expect(readFileSync(file, "utf8")).toBe(original)
  })
})

describe("wrapWithRequired", () => {
  const offered = [
    { name: "a", requires: ["b"] },
    { name: "b", requires: ["c"] },
    { name: "c" },
    { name: "d" },
  ]
  it("returns the copy alone when it imports nothing", () => {
    expect(wrapWithRequired("d", offered)).toEqual(["d"])
    expect(wrapWithRequired("c", offered)).toEqual(["c"])
  })
  it("follows imports of imports, once each", () => {
    expect(wrapWithRequired("a", offered)).toEqual(["a", "b", "c"])
  })
  it("tolerates a name that is not on offer", () => {
    expect(wrapWithRequired("zzz", offered)).toEqual(["zzz"])
  })
  it("knows what the real rule imports", () => {
    expect(wrapWithRequired("no-node-fs")).toEqual(["no-node-fs", "glob"])
  })
  it("knows what the real resolver imports", () => {
    expect(wrapWithRequired("resolve-tsconfig-paths").sort()).toEqual([
      "build-fs",
      "compiler-api",
      "resolve-tsconfig-paths",
      "typescript",
    ])
  })
})

describe("sync --add of a copy that imports other copies", () => {
  it("enrolls and writes the copies it imports too", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ipc-copies-requires-"))
    try {
      writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }))
      writeFileSync(
        path.join(dir, "package-lock.json"),
        JSON.stringify({
          packages: {
            "node_modules/@maverickcer/internal-package-contract": {
              resolved: `git+ssh://git@github.com/MaverickCER/internal-package-contract.git#${SHA}`,
            },
          },
        }),
      )
      const out: string[] = []
      const code = run({
        argv: ["--add", "resolve-tsconfig-paths"],
        cwd: dir,
        packageRoot: PACKAGE_ROOT,
        io: {
          writeOut: (t) => out.push(t),
          writeError: () => undefined,
        },
      })
      expect(code).toBe(0)
      expect(
        JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"))[
          "internal-package-contract"
        ].copies,
      ).toEqual(["build-fs", "compiler-api", "resolve-tsconfig-paths", "typescript"])
      expect(out.join("")).toContain(
        "enrolled resolve-tsconfig-paths, build-fs, compiler-api, typescript in package.json",
      )
      for (const file of ["build-fs", "compiler-api", "resolve-tsconfig-paths", "typescript"]) {
        expect(readdirSync(path.join(dir, "src", "_ipc"))).toContain(`${file}.ts`)
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("managed documents", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-docs-"))
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({
        name: "@Acme/widgets",
        repository: { type: "git", url: "git+https://github.com/Acme/widgets.git" },
        "internal-package-contract": { copies: ["releasing", "support", "code-of-conduct"] },
      }),
    )
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it("renders a document with the package's own name and the owner of its repository", () => {
    expect(getDocVars(dir)).toEqual({
      name: "@Acme/widgets",
      repo: "widgets",
      owner: "Acme",
      ownerLower: "acme",
    })
    const releasing = inspectManaged({ cwd: dir, packageRoot: PACKAGE_ROOT, pins: PINS }).find(
      (entry) => entry.to === "RELEASING.md",
    )
    expect(releasing?.state).toBe("missing")
    expect(releasing?.wanted.startsWith(getDocHeader("template/package/RELEASING.md"))).toBe(true)
    expect(releasing?.wanted).toContain("# Releasing @Acme/widgets")
    expect(releasing?.wanted).toContain("npm view @Acme/widgets")
    expect(releasing?.wanted).toContain(
      "https://github.com/Acme/widgets/blob/main/.github/workflows/release.yml",
    )
    expect(releasing?.wanted).toContain("Organization or user: `acme`")
    expect(releasing?.wanted).not.toMatch(/\{\{|env-cap|data-cap/)
  })
  it("reads the owner from a repository given as a string too, and as empty when there is none", () => {
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "widgets", repository: "github:Acme/widgets" }),
    )
    expect(getDocVars(dir).owner).toBe("Acme")
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "widgets", repository: "somewhere else entirely" }),
    )
    expect(getDocVars(dir).owner).toBe("")
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "widgets", repository: "git@github.com:Acme/widgets.git" }),
    )
    expect(getDocVars(dir).owner).toBe("Acme")
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "widgets" }))
    expect(getDocVars(dir)).toEqual({ name: "widgets", repo: "widgets", owner: "", ownerLower: "" })
  })
  it("compares a document byte for byte, so a hand edit is drift and sync restores it", () => {
    const out: string[] = []
    const io = { writeOut: (t: string) => out.push(t), writeError: () => undefined }
    writeFileSync(
      path.join(dir, "package-lock.json"),
      JSON.stringify({
        packages: {
          "node_modules/@maverickcer/internal-package-contract": {
            resolved: `git+ssh://git@github.com/MaverickCER/internal-package-contract.git#${SHA}`,
          },
        },
      }),
    )
    expect(run({ argv: ["--apply"], cwd: dir, packageRoot: PACKAGE_ROOT, io })).toBe(0)
    const getStates = () =>
      inspectManaged({ cwd: dir, packageRoot: PACKAGE_ROOT, pins: PINS })
        .filter((entry) => entry.to.endsWith(".md"))
        .map((entry) => [entry.to, entry.state])
    expect(getStates()).toEqual([
      ["CODE_OF_CONDUCT.md", "current"],
      ["SUPPORT.md", "current"],
      ["RELEASING.md", "current"],
    ])
    const file = path.join(dir, "SUPPORT.md")
    writeFileSync(file, `${readFileSync(file, "utf8")}\nan edit\n`)
    expect(getStates()[1]).toEqual(["SUPPORT.md", "drifted"])
    expect(run({ argv: ["--apply", "--update"], cwd: dir, packageRoot: PACKAGE_ROOT, io })).toBe(0)
    expect(getStates()[1]).toEqual(["SUPPORT.md", "current"])
  })
})
