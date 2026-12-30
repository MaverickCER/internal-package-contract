import { describe, expect, it } from "vitest"
import { createGitHooksCheck } from "../checks/git-hooks.js"
import { getHooksStatus, getIsCi } from "../scripts/git-hooks.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const getReal = (p: string) => p.replace(/^\/link/, "/real")
const BASE = {
  ci: false,
  inRepo: true,
  configured: "/link/hooks",
  bundled: "/real/hooks",
  realpath: getReal,
}

describe("getIsCi", () => {
  it("is true for a truthy CI variable or GitHub Actions, and false otherwise", () => {
    expect(getIsCi({ CI: "true" })).toBe(true)
    expect(getIsCi({ CI: "1" })).toBe(true)
    expect(getIsCi({ GITHUB_ACTIONS: "true" })).toBe(true)
    expect(getIsCi({})).toBe(false)
    for (const off of ["", "false", "0"]) expect(getIsCi({ CI: off })).toBe(false)
  })
})

describe("getHooksStatus", () => {
  it("is not applicable in CI, where hooks are not what gates a change", () => {
    expect(getHooksStatus({ ...BASE, ci: true, configured: undefined })).toBe("ci")
  })
  it("is not applicable outside a git repository", () => {
    expect(getHooksStatus({ ...BASE, inRepo: false })).toBe("not-a-repo")
  })
  it("is installed when core.hooksPath resolves to the bundled hooks, through a symlink or not", () => {
    expect(getHooksStatus(BASE)).toBe("installed")
    expect(getHooksStatus({ ...BASE, configured: "/real/hooks" })).toBe("installed")
  })
  it("is missing when core.hooksPath is unset, empty, or points somewhere else", () => {
    expect(getHooksStatus({ ...BASE, configured: undefined })).toBe("missing")
    expect(getHooksStatus({ ...BASE, configured: "" })).toBe("missing")
    expect(getHooksStatus({ ...BASE, configured: "/home/me/.git-global-hooks" })).toBe("missing")
  })
  it("does not resolve a path that was never configured, so an unset or empty setting is never taken for the bundled hooks", () => {
    const getEverythingIsBundled = () => "/real/hooks"
    expect(
      getHooksStatus({ ...BASE, configured: undefined, realpath: getEverythingIsBundled }),
    ).toBe("missing")
    expect(getHooksStatus({ ...BASE, configured: "", realpath: getEverythingIsBundled })).toBe(
      "missing",
    )
    expect(
      getHooksStatus({ ...BASE, configured: "/anything", realpath: getEverythingIsBundled }),
    ).toBe("installed")
  })
  it("judges contract-queue.hooksPath when it is set, since git then runs the hooks that path names", () => {
    const global = { ...BASE, configured: "/home/me/.git-global-hooks" }
    expect(getHooksStatus({ ...global, queued: "/link/hooks" })).toBe("installed")
    expect(getHooksStatus({ ...BASE, queued: "" })).toBe("installed")
    expect(getHooksStatus({ ...BASE, queued: undefined })).toBe("installed")
  })
  it("refuses a contract-queue.hooksPath that does not exist, such as the unscoped node_modules/internal-package-contract/hooks", () => {
    const unscoped = "/repo/node_modules/internal-package-contract/hooks"
    const getResolved = (p: string) => {
      if (p === unscoped) throw new Error("ENOENT")
      return getReal(p)
    }
    expect(getHooksStatus({ ...BASE, queued: unscoped, realpath: getResolved })).toBe(
      "queue-path-missing",
    )
  })
  it("refuses a contract-queue.hooksPath that names another folder than the bundled hooks", () => {
    expect(getHooksStatus({ ...BASE, queued: "/real/other-hooks" })).toBe("queue-path-other")
  })
  it("is missing when the configured path cannot be resolved", () => {
    const getFailing = () => {
      throw new Error("ENOENT")
    }
    expect(getHooksStatus({ ...BASE, realpath: getFailing })).toBe("missing")
  })
})

describe("createGitHooksCheck (policy)", () => {
  const judge = (state: string) =>
    createGitHooksCheck().policy(makeContext(makeJsonResult({ ok: true, state })))
  it("runs the bundled script and asks for JSON", () => {
    const check = createGitHooksCheck()
    const run = check.run as readonly string[]
    expect(run[0]).toBe("node")
    expect(run[1]).toMatch(/scripts[\\/]check-git-hooks\.mjs$/)
    expect(check.output).toEqual({ format: "json" })
  })
  it("passes when the hooks are installed", async () => {
    expect(await judge("installed")).toEqual({
      outcome: "pass",
      rationale: "GitHooks: git is using the bundled internal-package-contract hooks.",
    })
  })
  it("passes, saying why, where hooks do not apply", async () => {
    expect((await judge("ci")).outcome).toBe("pass")
    expect((await judge("not-a-repo")).outcome).toBe("pass")
    expect((await judge("ci")).rationale).toBe(
      "GitHooks: not checked in CI, where this contract is the gate.",
    )
    expect((await judge("not-a-repo")).rationale).toBe("GitHooks: not a git repository.")
  })
  it("warns, with the one command that fixes it, when they are missing", async () => {
    const result = await judge("missing")
    expect(result.outcome).toBe("warn")
    expect(result.rationale).toBe(
      "GitHooks: the bundled hooks are not installed, so commits and pushes are not checked locally and CI will be the first to find a failure. Run `npx internal-package-contract doctor` first, then `npx internal-package-contract install-hooks` once in this clone.",
    )
  })
  it("fails, naming the setting, its value and the bundled hooks, when contract-queue.hooksPath does not exist", async () => {
    const result = await createGitHooksCheck().policy(
      makeContext(
        makeJsonResult({
          ok: true,
          state: "queue-path-missing",
          queuedPath: "node_modules/internal-package-contract/hooks",
          expected: "node_modules/@maverickcer/internal-package-contract/hooks",
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        'GitHooks: contract-queue.hooksPath is "node_modules/internal-package-contract/hooks", which does not exist, so no hook of this repository runs on a commit or a push. Point it at the bundled hooks: `git config contract-queue.hooksPath node_modules/@maverickcer/internal-package-contract/hooks`.',
    })
  })
  it("fails the same way when contract-queue.hooksPath names another folder", async () => {
    const result = await createGitHooksCheck().policy(
      makeContext(
        makeJsonResult({
          ok: true,
          state: "queue-path-other",
          queuedPath: ".husky",
          expected: "hooks",
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        'GitHooks: contract-queue.hooksPath is ".husky", which is not the bundled hooks folder, so the contract does not run on a commit or a push. Point it at the bundled hooks: `git config contract-queue.hooksPath hooks`.',
    })
  })
  it("names the default hooks folder when the report gives no paths", async () => {
    const result = await createGitHooksCheck().policy(
      makeContext(makeJsonResult({ ok: true, state: "queue-path-missing" })),
    )
    expect(result.rationale).toBe(
      'GitHooks: contract-queue.hooksPath is "", which does not exist, so no hook of this repository runs on a commit or a push. Point it at the bundled hooks: `git config contract-queue.hooksPath hooks`.',
    )
  })
  it("names check-git-hooks when the script did not run to completion", async () => {
    const result = await createGitHooksCheck().policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: "check-git-hooks did not run to completion (status: timed_out).",
    })
  })
  it("fails closed on output that is not the envelope", async () => {
    const result = await createGitHooksCheck().policy(makeContext(makeResult({ stdout: "oops" })))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toBe(
      "GitHooks: output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\noops",
    )
  })
})
