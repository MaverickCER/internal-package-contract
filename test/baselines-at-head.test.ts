// getBaselinesAtHead() runs git alone, so a change to what it reads fails here in milliseconds, before the suites that
// run the whole API contract check.
import { execFileSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { getBaselinesAtHead } from "../scripts/api-contract/baseline-store.js"
import { getEmptyHooksPath } from "./support.js"

const ROOT = mkdtempSync(path.join(tmpdir(), "ipc-baselines-at-head-"))
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

const getGit = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, stdio: "ignore" })
getGit("-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q")
getGit("config", "core.hooksPath", getEmptyHooksPath())
getGit("config", "user.email", "fixture@example.invalid")
getGit("config", "user.name", "fixture")
getGit("config", "commit.gpgsign", "false")
mkdirSync(path.join(ROOT, ".repo-contract", "api-contract", "index"), { recursive: true })
writeFileSync(
  path.join(ROOT, ".repo-contract", "api-contract", "index", "baseline.api.json"),
  "committed\n",
)
writeFileSync(path.join(ROOT, "README.md"), "fixture\n")
getGit("add", "-A")
getGit("commit", "-q", "-m", "baseline")
// A working-tree edit that HEAD does not hold: the guard compares commits, so it must read HEAD's text.
writeFileSync(
  path.join(ROOT, ".repo-contract", "api-contract", "index", "baseline.api.json"),
  "edited\n",
)

describe("getBaselinesAtHead()", () => {
  it("gives each target's baseline paths and the baseline.api.json text committed at HEAD", async () => {
    expect(await getBaselinesAtHead(ROOT, [{ name: "index" }, { name: "cli" }])).toEqual([
      {
        path: ".repo-contract/api-contract/index/baseline.api.json",
        versionFile: ".repo-contract/api-contract/index/baseline.meta.json",
        current: "committed\n",
      },
      {
        path: ".repo-contract/api-contract/cli/baseline.api.json",
        versionFile: ".repo-contract/api-contract/cli/baseline.meta.json",
        current: undefined,
      },
    ])
  })
})
