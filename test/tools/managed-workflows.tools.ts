// Every workflow a consumer gets from this package passes actionlint with shellcheck. A consumer's GithubActions
// check lints the workflows `init` and `sync` write into its .github/workflows, so a shell finding in one of these
// templates fails every package that syncs it. This repository's own GithubActions run lints only its own
// .github/workflows, so the templates are linted here. The run uses the pinned actionlint (scripts/actionlint) and
// the shellcheck on PATH; with none, the run script stops and names how to install it, and this test fails with that.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "../..")
const RUN = path.join(ROOT, "scripts", "actionlint", "run.mjs")
// Outside the repository: the default cache sits in node_modules, which a test must not write.
const CACHE = path.join(tmpdir(), "ipc-tools-actionlint-cache")
const MADE: string[] = []

afterAll(() => {
  for (const dir of MADE) rmSync(dir, { recursive: true, force: true })
})

/** What `init` writes in place of each placeholder: a full commit sha and its tag. */
const PLACEHOLDERS: Readonly<Record<string, string>> = {
  ipcSha: "0".repeat(40),
  ipcRef: "v0.0.0",
}

/** @returns each managed template that is a workflow (it has `jobs:`), relative to the repository. */
function getWorkflowTemplates(): string[] {
  const top = readdirSync(path.join(ROOT, "template"))
    .filter((name) => name.endsWith(".yml"))
    .map((name) => `template/${name}`)
  const inPackage = readdirSync(path.join(ROOT, "template/package/.github/workflows"))
    .filter((name) => name.endsWith(".yml"))
    .map((name) => `template/package/.github/workflows/${name}`)
  return [...top, ...inPackage].filter((file) =>
    /^jobs:$/mu.test(readFileSync(path.join(ROOT, file), "utf8")),
  )
}

/** @returns the template with each `{{name}}` filled; an unknown placeholder fails the test that reads it. */
function getFilled(text: string): string {
  return text.replace(/\{\{(\w+)\}\}/gu, (whole: string, name: string) => {
    const value = PLACEHOLDERS[name]
    if (value === undefined)
      throw new Error(`Unknown placeholder ${whole}. Add it to PLACEHOLDERS.`)
    return value
  })
}

/** Writes the workflows into a fresh folder's .github/workflows and runs actionlint there. */
function getLint(workflows: Readonly<Record<string, string>>): {
  status: number | null
  output: string
} {
  const dir = mkdtempSync(path.join(tmpdir(), "ipc-tools-workflows-"))
  MADE.push(dir)
  mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true })
  for (const [name, text] of Object.entries(workflows)) {
    writeFileSync(path.join(dir, ".github", "workflows", name), text)
  }
  const result = spawnSync(
    process.execPath,
    [
      RUN,
      "-no-color",
      "-oneline",
      ...Object.keys(workflows).map((name) => `.github/workflows/${name}`),
    ],
    { cwd: dir, encoding: "utf8", env: { ...process.env, IPC_ACTIONLINT_CACHE: CACHE } },
  )
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

describe("the workflows a consumer gets", () => {
  const templates = getWorkflowTemplates()

  it("are linted with a shellcheck this run names", () => {
    const version = spawnSync("shellcheck", ["--version"], { encoding: "utf8" })
    // Printed so the log says which shellcheck judged the templates; CI pins 0.12.0 (.github/workflows/ci.yml).
    process.stdout.write(`shellcheck used: ${version.stdout || version.error?.message || "none"}\n`)
    expect(
      version.status,
      "put shellcheck on PATH; the CI contract job installs the pinned one",
    ).toBe(0)
    expect(version.stdout).toMatch(/^version: \d+\.\d+\.\d+$/mu)
  })

  it("are found: the contract and release workflows and each one under template/package", () => {
    expect(templates).toContain("template/contract.yml")
    expect(templates).toContain("template/release.yml")
    expect(templates.filter((file) => file.startsWith("template/package/")).length).toBeGreaterThan(
      0,
    )
    expect(templates).not.toContain("template/dependabot.yml")
  })

  it("lint the shell in their run: steps, so an unused variable fails", () => {
    const planted = [
      "on: push",
      "jobs:",
      "  wait:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - run: |",
      "          for unused in 1 2; do",
      "            echo waiting",
      "          done",
      "",
    ].join("\n")
    const result = getLint({ "planted.yml": planted })
    expect(result.output, "shellcheck ran and named the variable").toMatch(
      /SC2034[^\n]*unused appears unused/u,
    )
    expect(result.status).toBe(1)
  })

  it("report grep -q in a pipe, which pipefail can fail when grep stops early (SC2337)", () => {
    const planted = [
      "on: push",
      "jobs:",
      "  wait:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      "      - run: |",
      "          if echo ready | grep -qx ready; then echo up; fi",
      "",
    ].join("\n")
    const result = getLint({ "planted.yml": planted })
    expect(result.output, "this shellcheck reports SC2337; CI pins one that does").toMatch(
      /SC2337/u,
    )
    expect(result.status).toBe(1)
  })

  it("pass actionlint with shellcheck, every one of them", () => {
    const result = getLint(
      Object.fromEntries(
        templates.map((file) => [
          file.replaceAll("/", "_"),
          getFilled(readFileSync(path.join(ROOT, file), "utf8")),
        ]),
      ),
    )
    expect(result.output, "fix each finding in the template it names").toBe("")
    expect(result.status).toBe(0)
  })
})
