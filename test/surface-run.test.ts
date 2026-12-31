import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { format } from "prettier"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Surface } from "../scripts/surface-contract/classify.js"
import {
  BASELINE_PATH,
  runMain,
  readSurfaceBaseline,
  runSurfaceCheck,
  runSurfaceUpdate,
  getStableStringify,
} from "../scripts/surface-contract/run.js"
import { getEmptyHooksPath } from "./support.js"

let root: string
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "surface-run-"))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

const write = (rel: string, text: string): void => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
  writeFileSync(path.join(root, rel), text)
}
const getProject = (version: string, help: string | null, schema: object | null = null): void => {
  write(
    "package.json",
    JSON.stringify({
      name: "@o/demo",
      version,
      ...(help === null ? {} : { bin: { demo: "cli.js" } }),
      ...(schema === null ? {} : { exports: { "./schema": "./s.json" } }),
    }),
  )
  if (help !== null) write("cli.js", "")
  if (schema !== null) write("s.json", JSON.stringify(schema))
}
const runBin = (help: string) => () => ({ exitCode: 0, stdout: help })
const getChangeset = (level: string): void =>
  write(".changeset/a.md", `---\n"@o/demo": ${level}\n---\n\nx\n`)
const getBaseline = (version: string, surface: Surface): void =>
  write(
    BASELINE_PATH,
    getStableStringify({ packageName: "@o/demo", packageVersion: version, surface }),
  )
const getSurfaceWith = (help: string): Surface => ({
  cli: { demo: { exitCode: 0, help, commands: {} } },
  schemas: {},
  action: null,
  workflows: {},
})

describe("getStableStringify", () => {
  it("sorts keys at every depth, keeps array order and ends with a newline", () => {
    expect(getStableStringify({ b: [{ z: 1, a: 2 }], a: null })).toBe(
      '{\n  "a": null,\n  "b": [\n    {\n      "a": 2,\n      "z": 1\n    }\n  ]\n}\n',
    )
  })
})

describe("runSurfaceCheck: no baseline", () => {
  it("has nothing to guard for a package with no surface", async () => {
    getProject("0.1.0", null)
    expect(await runSurfaceCheck(root)).toMatchObject({
      status: "no-surface",
      changes: [],
      requiredLevel: "none",
    })
    expect(await readSurfaceBaseline(root)).toBeUndefined()
  })
  it.each([
    ["an action", "action.yml", "inputs:\n  token:\n    required: true\n"],
    ["a reusable workflow", ".github/workflows/ci.yml", "on:\n  workflow_call:\n"],
  ])("guards a package whose only surface is %s", async (_name, file, text) => {
    getProject("0.1.0", null)
    write(file, text)
    expect((await runSurfaceCheck(root, { ci: true })).status).toBe("missing-baseline")
  })
  it("writes the first baseline locally, with the version it was taken at", async () => {
    getProject("0.3.0", "Usage --a")
    expect((await runSurfaceCheck(root, { runBin: runBin("Usage --a") })).status).toBe(
      "initial-baseline",
    )
    expect(await readSurfaceBaseline(root)).toEqual({
      packageName: "@o/demo",
      packageVersion: "0.3.0",
      surface: getSurfaceWith("Usage --a"),
    })
  })
  it("refuses to create the baseline in CI and reports it as unsatisfied", async () => {
    getProject("0.3.0", "Usage --a")
    const evidence = await runSurfaceCheck(root, { ci: true, runBin: runBin("Usage --a") })
    expect(evidence.status).toBe("missing-baseline")
    expect(evidence.changesets.satisfied).toBe(false)
    expect(await readSurfaceBaseline(root)).toBeUndefined()
  })
})

describe("runSurfaceCheck: a baseline whose version cannot be read", () => {
  it("refuses, rather than treating every version as a sufficient bump", async () => {
    getProject("0.3.0", "Usage")
    getBaseline("not-a-version", getSurfaceWith("Usage --a"))
    await expect(runSurfaceCheck(root, { runBin: runBin("Usage") })).rejects.toThrow(
      `${BASELINE_PATH} records an unparseable version "not-a-version"; restore it from git or regenerate it with \`internal-package-contract update-baseline\`.`,
    )
  })
})

describe("runSurfaceCheck: against a baseline", () => {
  it("is satisfied with no changeset when nothing changed", async () => {
    getProject("0.3.0", "Usage --a")
    getBaseline("0.3.0", getSurfaceWith("Usage --a"))
    const e = await runSurfaceCheck(root, { runBin: runBin("Usage --a") })
    expect(e).toMatchObject({
      status: "compared",
      changes: [],
      requiredLevel: "none",
      minimumRequiredVersion: "0.3.0",
      baselineVersion: "0.3.0",
    })
    expect(e.changesets.satisfied).toBe(true)
  })
  it("requires a minor for a removed flag below 1.0.0 and is unsatisfied without a changeset", async () => {
    getProject("0.3.0", "Usage")
    getBaseline("0.3.0", getSurfaceWith("Usage --a"))
    const e = await runSurfaceCheck(root, { runBin: runBin("Usage") })
    expect(e.requiredLevel).toBe("minor")
    expect(e.minimumRequiredVersion).toBe("0.4.0")
    expect(e.changesets).toEqual({ changesetCount: 0, declaredLevel: "none", satisfied: false })
  })
  it("is satisfied by a changeset of at least the required level", async () => {
    getProject("0.3.0", "Usage")
    getBaseline("0.3.0", getSurfaceWith("Usage --a"))
    getChangeset("minor")
    expect((await runSurfaceCheck(root, { runBin: runBin("Usage") })).changesets).toEqual({
      changesetCount: 1,
      declaredLevel: "minor",
      satisfied: true,
    })
    rmSync(path.join(root, ".changeset"), { recursive: true })
    getChangeset("patch")
    expect((await runSurfaceCheck(root, { runBin: runBin("Usage") })).changesets.satisfied).toBe(
      false,
    )
  })
  it("never treats a version bump as the declaration, and reports a baseline left behind by a release", async () => {
    getProject("0.4.0", "Usage")
    getBaseline("0.3.0", getSurfaceWith("Usage --a"))
    const e = await runSurfaceCheck(root, { runBin: runBin("Usage") })
    expect(e.changesets.satisfied).toBe(false)
    expect(e.baselineStale).toBe(true)
    expect(e.minimumRequiredVersion).toBe("0.4.0")
  })
  it("reports a stale baseline even when the surface is unchanged, and a current one as not stale", async () => {
    getProject("0.4.0", "Usage")
    getBaseline("0.3.0", getSurfaceWith("Usage"))
    expect((await runSurfaceCheck(root, { runBin: runBin("Usage") })).baselineStale).toBe(true)
    getBaseline("0.4.0", getSurfaceWith("Usage"))
    expect((await runSurfaceCheck(root, { runBin: runBin("Usage") })).baselineStale).toBe(false)
    getBaseline("0.5.0", getSurfaceWith("Usage"))
    expect((await runSurfaceCheck(root, { runBin: runBin("Usage") })).baselineStale).toBe(true)
  })
  it("asks for only a patch when a flag is added below 1.0.0, a minor from 1.0.0, a major for a break", async () => {
    getProject("0.3.0", "Usage --a --b")
    getBaseline("0.3.0", getSurfaceWith("Usage --a"))
    expect((await runSurfaceCheck(root, { runBin: runBin("Usage --a --b") })).requiredLevel).toBe(
      "patch",
    )
    getProject("1.2.0", "Usage --a --b")
    getBaseline("1.2.0", getSurfaceWith("Usage --a"))
    expect((await runSurfaceCheck(root, { runBin: runBin("Usage --a --b") })).requiredLevel).toBe(
      "minor",
    )
    expect((await runSurfaceCheck(root, { runBin: runBin("Usage") })).requiredLevel).toBe("major")
  })
  it("asks for a patch when only documentation changed", async () => {
    getProject("1.2.0", "x", { type: "object", description: "new" })
    getBaseline("1.2.0", {
      cli: { demo: { exitCode: 0, help: "x" } },
      schemas: { "./schema": { type: "object", description: "old" } },
      action: null,
    })
    expect((await runSurfaceCheck(root, { runBin: runBin("x") })).requiredLevel).toBe("patch")
  })
  it("fails clearly on a baseline that is not JSON", async () => {
    getProject("0.3.0", null)
    write(BASELINE_PATH, "{ nope")
    await expect(runSurfaceCheck(root)).rejects.toThrow(/baseline\.json is not valid JSON/)
  })
})

describe("runSurfaceCheck: a baseline the branch edited without a release", () => {
  const getGit = (...args: string[]): string =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim()
  const commit = (message: string): void => {
    getGit("add", "-A")
    getGit("commit", "-q", "-m", message, "--no-verify")
  }
  beforeEach(() => {
    // The guard reads the base and head branch names from the environment; CI sets them.
    vi.stubEnv("GITHUB_BASE_REF", "")
    vi.stubEnv("GITHUB_HEAD_REF", "")
    getGit("-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q", "-b", "main")
    getGit("config", "core.hooksPath", getEmptyHooksPath())
    getGit("config", "user.email", "t@example.com")
    getGit("config", "user.name", "t")
    getGit("config", "commit.gpgsign", "false")
    getProject("0.3.0", "Usage")
    getBaseline("0.3.0", getSurfaceWith("Usage"))
    commit("base")
    getGit("update-ref", "refs/remotes/origin/main", "HEAD")
    getGit("checkout", "-q", "-b", "feature")
    write("x.txt", "work")
    commit("work")
  })
  afterEach(() => vi.unstubAllEnvs())

  it("reports a baseline the branch left as the base had it as not edited", async () => {
    const e = await runSurfaceCheck(root, { runBin: runBin("Usage") })
    expect(e.status).toBe("compared")
    expect(e.baselineEdited).toBe(false)
  })
  it("reports a baseline rewritten at the base's version as edited", async () => {
    getBaseline("0.3.0", getSurfaceWith("Usage --a"))
    const e = await runSurfaceCheck(root, { runBin: runBin("Usage") })
    expect(e.status).toBe("compared")
    expect(e.baselineEdited).toBe(true)
  })
})

describe("runSurfaceUpdate", () => {
  it("does nothing for a package with no surface and no baseline", async () => {
    getProject("0.1.0", null)
    expect(await runSurfaceUpdate(root)).toBeUndefined()
  })
  it("empties the baseline of a package that has no surface left", async () => {
    getProject("0.2.0", null)
    getBaseline("0.1.0", getSurfaceWith("Usage --a"))
    expect((await runSurfaceUpdate(root))?.status).toBe("updated")
    expect((await readSurfaceBaseline(root))?.surface.cli).toEqual({})
  })
  it("bootstraps a baseline", async () => {
    getProject("0.1.0", "h")
    expect(await runSurfaceUpdate(root, { runBin: runBin("h") })).toEqual({
      status: "updated",
      message: `Surface baseline updated to version 0.1.0. Review ${BASELINE_PATH} and commit.`,
    })
    expect(readFileSync(path.join(root, BASELINE_PATH), "utf8")).toBe(
      getStableStringify({
        packageName: "@o/demo",
        packageVersion: "0.1.0",
        surface: getSurfaceWith("h"),
      }),
    )
  })
  it("writes the baseline the way the repository's Prettier config formats JSON", async () => {
    write(".prettierrc.json", '{ "printWidth": 40, "tabWidth": 4 }')
    getProject("0.1.0", "h")
    await runSurfaceUpdate(root, { runBin: runBin("h") })
    const text = readFileSync(path.join(root, BASELINE_PATH), "utf8")
    expect(text).toBe(await format(text, { parser: "json", printWidth: 40, tabWidth: 4 }))
    expect(text).toContain('\n    "packageName"')
  })
  it("moves the baseline forward on a version bump", async () => {
    getProject("0.2.0", "h2")
    getBaseline("0.1.0", getSurfaceWith("h"))
    expect((await runSurfaceUpdate(root, { runBin: runBin("h2") }))?.status).toBe("updated")
    expect((await readSurfaceBaseline(root))?.packageVersion).toBe("0.2.0")
  })
  it("is current when the version and contents match", async () => {
    getProject("0.2.0", "h")
    getBaseline("0.2.0", getSurfaceWith("h"))
    expect((await runSurfaceUpdate(root, { runBin: runBin("h") }))?.status).toBe("current")
  })
  it("refreshes contents at the same version and says so", async () => {
    getProject("0.2.0", "changed")
    getBaseline("0.2.0", getSurfaceWith("h"))
    const outcome = await runSurfaceUpdate(root, { runBin: runBin("changed") })
    expect(outcome).toEqual({
      status: "updated",
      message: `Surface baseline contents refreshed at version 0.2.0. Review ${BASELINE_PATH} and commit.`,
    })
  })
  it("refuses to move the baseline backwards", async () => {
    getProject("0.1.0", "h")
    getBaseline("0.2.0", getSurfaceWith("h"))
    const outcome = await runSurfaceUpdate(root, { runBin: runBin("h") })
    expect(outcome?.status).toBe("refused")
    expect(outcome?.message).toContain("older than the committed surface baseline's 0.2.0")
    expect((await readSurfaceBaseline(root))?.packageVersion).toBe("0.2.0")
  })
  it("refuses an unparseable package version or baseline version", async () => {
    getProject("next", "h")
    expect((await runSurfaceUpdate(root, { runBin: runBin("h") }))?.message).toContain(
      'could not parse package.json\'s version "next"',
    )
    getProject("0.1.0", "h")
    getBaseline("junk", getSurfaceWith("h"))
    expect((await runSurfaceUpdate(root, { runBin: runBin("h") }))?.message).toContain(
      'unparseable version "junk"',
    )
  })
})

describe("runSurfaceCheck (exact evidence)", () => {
  it("reports a surface-free package with its changesets counted and satisfied", async () => {
    getProject("0.1.0", null)
    getChangeset("minor")
    expect(await runSurfaceCheck(root)).toEqual({
      currentVersion: "0.1.0",
      status: "no-surface",
      changes: [],
      requiredLevel: "none",
      minimumRequiredVersion: undefined,
      baselineVersion: undefined,
      baselineStale: false,
      baselineEdited: false,
      changesets: { changesetCount: 1, declaredLevel: "minor", satisfied: true },
    })
  })
  it("asks for a minor, not a patch, when one change widens and another does not, from 1.0.0", async () => {
    getProject("1.2.0", "Usage --a --b", { type: "object", description: "new" })
    getBaseline("1.2.0", {
      cli: { demo: { exitCode: 0, help: "Usage --a" } },
      schemas: { "./schema": { type: "object", description: "old" } },
      action: null,
    })
    const e = await runSurfaceCheck(root, { runBin: runBin("Usage --a --b") })
    expect(e.changes.map((c) => [c.kind, c.widens])).toEqual([
      ["cli-flag-added", true],
      ["schema-docs-changed", false],
    ])
    expect(e.requiredLevel).toBe("minor")
  })
  it("treats an unparseable package version as not pre-1.0 and not bumped", async () => {
    getProject("next", "Usage")
    getBaseline("0.3.0", getSurfaceWith("Usage --a"))
    const e = await runSurfaceCheck(root, { runBin: runBin("Usage") })
    expect(e.requiredLevel).toBe("major")
    expect(e.changesets.satisfied).toBe(false)
    expect(e.baselineStale).toBe(true)
  })
})

describe("runSurfaceCheck (mixed impact)", () => {
  it("needs a major when one change is breaking and another is compatible, from 1.0.0", async () => {
    getProject("1.2.0", "Usage --b", { type: "object", description: "new" })
    getBaseline("1.2.0", {
      cli: { demo: { exitCode: 0, help: "Usage --a --b" } },
      schemas: { "./schema": { type: "object", description: "old" } },
      action: null,
    })
    expect((await runSurfaceCheck(root, { runBin: runBin("Usage --b") })).requiredLevel).toBe(
      "major",
    )
  })
})

describe("runSurfaceUpdate (exact outcomes)", () => {
  it("moves the baseline forward when only the version changed", async () => {
    getProject("0.2.0", "h")
    getBaseline("0.1.0", getSurfaceWith("h"))
    const outcome = await runSurfaceUpdate(root, { runBin: runBin("h") })
    expect(outcome).toEqual({
      status: "updated",
      message: `Surface baseline updated to version 0.2.0. Review ${BASELINE_PATH} and commit.`,
    })
    expect((await readSurfaceBaseline(root))?.packageVersion).toBe("0.2.0")
  })
  it("words the refusals and the no-op exactly", async () => {
    getProject("next", "h")
    expect(await runSurfaceUpdate(root, { runBin: runBin("h") })).toEqual({
      status: "refused",
      message:
        'Refusing to update: could not parse package.json\'s version "next" as major.minor.patch.',
    })
    getProject("0.1.0", "h")
    getBaseline("junk", getSurfaceWith("h"))
    expect(await runSurfaceUpdate(root, { runBin: runBin("h") })).toEqual({
      status: "refused",
      message:
        'Refusing to update: the committed surface baseline records an unparseable version "junk".',
    })
    getProject("0.1.0", "h")
    getBaseline("0.2.0", getSurfaceWith("h"))
    expect(await runSurfaceUpdate(root, { runBin: runBin("h") })).toEqual({
      status: "refused",
      message:
        "Refusing to update: package.json declares 0.1.0, older than the committed surface baseline's 0.2.0.",
    })
    getProject("0.2.0", "h")
    getBaseline("0.2.0", getSurfaceWith("h"))
    expect(await runSurfaceUpdate(root, { runBin: runBin("h") })).toEqual({
      status: "current",
      message:
        "Surface baseline is already at version 0.2.0 with matching contents; nothing to do.",
    })
  })
})

describe("main", () => {
  it("creates the first baseline when CI is not set", async () => {
    getProject("0.3.0", "Usage --a")
    let out = ""
    await runMain(root, {}, (text) => (out += text))
    expect(JSON.parse(out).status).toBe("initial-baseline")
    expect(await readSurfaceBaseline(root)).toBeDefined()
  })
  it("treats CI set to anything but true as not CI", async () => {
    getProject("0.3.0", "Usage --a")
    let out = ""
    await runMain(root, { CI: "false" }, (text) => (out += text))
    expect(JSON.parse(out).status).toBe("initial-baseline")
  })
  it("prints only the evidence as JSON, and passes CI=true through", async () => {
    getProject("0.3.0", "Usage --a")
    let out = ""
    await runMain(root, { CI: "true" }, (text) => (out += text))
    expect(JSON.parse(out).status).toBe("missing-baseline")
    expect(out.endsWith("}")).toBe(true)
  })
})
