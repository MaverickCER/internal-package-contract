import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const FIXTURE = mkdtempSync(path.join(tmpdir(), "ipc-readme-output-"))
afterAll(() => {
  rmSync(FIXTURE, { recursive: true, force: true })
})

/** The `text` block the README shows under "Try it", one entry per non-empty line. */
function getReadmeExcerpt(): string[] {
  const readme = readFileSync(path.join(ROOT, "README.md"), "utf8")
  const after = readme.split(
    "<!-- Checked against a real run by test/readme-contract-output.test.ts. -->",
  )[1]
  const block = /```text\n([\s\S]*?)\n```/.exec(after ?? "")?.[1] ?? ""
  return block.split("\n").filter((line) => line !== "")
}

/**
 * The package the excerpt describes: Node.js 24 and up, one workflow that tests on exactly 24.0.0, and a README whose
 * generated region is stale. The run's result lines and totals must equal the README's lines.
 */
function getRealRun(): string[] {
  mkdirSync(path.join(FIXTURE, ".github", "workflows"), { recursive: true })
  writeFileSync(
    path.join(FIXTURE, "package.json"),
    `${JSON.stringify({ name: "demo-pkg", version: "1.0.0", type: "module", engines: { node: ">=24" } })}\n`,
  )
  writeFileSync(
    path.join(FIXTURE, ".github", "workflows", "ci.yml"),
    "name: CI\non: [push]\njobs:\n  test:\n    runs-on: ubuntu-latest\n    strategy:\n      matrix:\n        node-version: [24.0.0]\n    steps:\n      - run: npm test\n",
  )
  writeFileSync(
    path.join(FIXTURE, "README.md"),
    "# demo-pkg\n\n<!-- ipc:begin supported-versions -->\nold\n<!-- ipc:end supported-versions -->\n",
  )
  // Outside CI on purpose: the excerpt is what a person sees locally, and a step summary must not grow.
  const env = { ...process.env }
  for (const name of ["CI", "GITHUB_ACTIONS", "GITHUB_STEP_SUMMARY"]) delete env[name]
  const result = spawnSync(
    process.execPath,
    [
      path.join(ROOT, "bin", "contract.mjs"),
      "--checks",
      "GeneratedRegions,EngineMatrix,PromptBlocks,DocsMarkdown",
      "--logs",
      "off",
    ],
    { cwd: FIXTURE, encoding: "utf8", env, timeout: 180_000 },
  )
  expect(result.status, result.stderr).toBe(1)
  return result.stdout
    .split("\n")
    .filter((line) => /^\[[A-Z]+\] /.test(line) || /^\d+ pass, /.test(line))
}

describe("README.md's contract output excerpt", () => {
  it("shows one failure with its fix and some passes", () => {
    const lines = getReadmeExcerpt()
    expect(lines.filter((line) => line.startsWith("[FAIL] "))).toHaveLength(1)
    expect(lines.filter((line) => line.startsWith("[PASS] ")).length).toBeGreaterThan(1)
    expect(lines.find((line) => line.startsWith("[FAIL] "))).toContain("Run `")
  })

  it("is what a real run prints, line for line (checks finish in any order)", () => {
    expect(getRealRun().sort()).toEqual(getReadmeExcerpt().sort())
  }, 120_000)
})
