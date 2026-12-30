import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createLockfileAgreementCheck } from "../checks/lockfile-agreement.js"
import { judgeLockfileAgreement } from "../scripts/lockfile-agreement.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const REPO_ROOT = path.resolve(import.meta.dirname, "..")
const SCRIPT = path.join(REPO_ROOT, "scripts", "check-lockfile-agreement.mjs")
const FIX = "Run `npm install` and commit package-lock.json."

/** A lockfile whose `packages` map holds `entries`. */
const lockOf = (entries: Record<string, unknown>) => ({ lockfileVersion: 3, packages: entries })

describe("judgeLockfileAgreement", () => {
  it("passes when every dependency field of package.json matches the lockfile's root entry", () => {
    const fields = {
      dependencies: { a: "^1.0.0" },
      devDependencies: { b: "2.0.0" },
      peerDependencies: { c: ">=3" },
      optionalDependencies: { d: "github:o/d#0123456" },
    }
    expect(
      judgeLockfileAgreement({
        manifests: [{ dir: "", manifest: { name: "p", ...fields } }],
        lock: lockOf({ "": { name: "p", version: "0.1.0", ...fields } }),
      }),
    ).toEqual([])
  })

  it("fails a devDependency that only package.json declares", () => {
    expect(
      judgeLockfileAgreement({
        manifests: [{ dir: "", manifest: { devDependencies: { b: "2.0.0", e: "^5.1.0" } } }],
        lock: lockOf({ "": { devDependencies: { b: "2.0.0" } } }),
      }),
    ).toEqual([
      `package.json: devDependency "e" ("^5.1.0") is not in package-lock.json, so the lock does not match package.json. ${FIX}`,
    ])
  })

  it("fails a peerDependency that only the lockfile records", () => {
    expect(
      judgeLockfileAgreement({
        manifests: [{ dir: "", manifest: {} }],
        lock: lockOf({ "": { peerDependencies: { c: ">=3" } } }),
      }),
    ).toEqual([
      `package-lock.json: records the peerDependency "c" (">=3") for the root package, which package.json does not declare. ${FIX}`,
    ])
  })

  it("fails a spec that differs, and a dependency that moved to another field", () => {
    expect(
      judgeLockfileAgreement({
        manifests: [
          { dir: "", manifest: { dependencies: { a: "^1.2.0" }, devDependencies: { m: "1.0.0" } } },
        ],
        lock: lockOf({ "": { dependencies: { a: "^1.1.0", m: "1.0.0" } } }),
      }),
    ).toEqual([
      `package.json: dependency "a" is "^1.2.0", but package-lock.json records "^1.1.0". ${FIX}`,
      `package-lock.json: records the dependency "m" ("1.0.0") for the root package, which package.json does not declare. ${FIX}`,
      `package.json: devDependency "m" ("1.0.0") is not in package-lock.json, so the lock does not match package.json. ${FIX}`,
    ])
  })

  it("judges each workspace package against its own entry in the root lockfile", () => {
    expect(
      judgeLockfileAgreement({
        manifests: [
          { dir: "", manifest: { devDependencies: { b: "2.0.0" } } },
          { dir: "packages/a", manifest: { dependencies: { x: "^1.0.0" } } },
          { dir: "packages/b", manifest: { dependencies: { y: "^1.0.0" } } },
        ],
        lock: lockOf({
          "": { devDependencies: { b: "2.0.0" } },
          "packages/a": { dependencies: { x: "^1.0.0" } },
        }),
      }),
    ).toEqual([
      `package-lock.json: has no "packages/b" entry for packages/b/package.json, so the lock does not match it. ${FIX}`,
    ])
  })

  it("names the workspace package whose entry records a dependency it does not declare", () => {
    expect(
      judgeLockfileAgreement({
        manifests: [{ dir: "packages/a", manifest: {} }],
        lock: lockOf({ "packages/a": { dependencies: { x: "^1.0.0" } } }),
      }),
    ).toEqual([
      `package-lock.json: records the dependency "x" ("^1.0.0") for the package in packages/a, which packages/a/package.json does not declare. ${FIX}`,
    ])
  })

  it.each([null, [], "text"])("fails a lockfile that is %j rather than an object", (lock) => {
    expect(judgeLockfileAgreement({ manifests: [{ dir: "", manifest: {} }], lock })).toEqual([
      `package-lock.json: has no "packages" map (lockfileVersion unknown), so the check cannot compare it with package.json. ${FIX}`,
    ])
  })

  it("fails a lockfile with no packages map, and a dependency field that is not an object", () => {
    expect(
      judgeLockfileAgreement({
        manifests: [{ dir: "", manifest: {} }],
        lock: { lockfileVersion: 1 },
      }),
    ).toEqual([
      `package-lock.json: has no "packages" map (lockfileVersion 1), so the check cannot compare it with package.json. ${FIX}`,
    ])
    expect(
      judgeLockfileAgreement({
        manifests: [{ dir: "", manifest: { devDependencies: ["b"] } }],
        lock: lockOf({ "": {} }),
      }),
    ).toEqual([
      'package.json: "devDependencies" is not an object of names and specs, so the check cannot compare it with package-lock.json. Make it one.',
    ])
    expect(
      judgeLockfileAgreement({
        manifests: [{ dir: "packages/a", manifest: {} }],
        lock: lockOf({ "packages/a": { peerDependencies: "c" } }),
      }),
    ).toEqual([
      `package-lock.json: the "peerDependencies" of the "packages/a" entry is not an object of names and specs, so the check cannot compare it with packages/a/package.json. ${FIX}`,
    ])
  })
})

describe("check-lockfile-agreement (script)", { timeout: 180_000 }, () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-lockfile-agreement-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const write = (rel: string, value: unknown) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    writeFileSync(path.join(dir, rel), typeof value === "string" ? value : JSON.stringify(value))
  }
  const run = () => {
    const out = spawnSync(process.execPath, [SCRIPT], { cwd: dir, encoding: "utf8" })
    expect(out.status, out.stderr).toBe(0)
    return JSON.parse(out.stdout) as { ok: boolean; state: string; problems?: string[] }
  }

  it("is absent when there is no package-lock.json", () => {
    write("package.json", { name: "p" })
    expect(run()).toEqual({ ok: true, state: "absent" })
  })

  it("reads the workspace packages the root declares", () => {
    write("package.json", {
      name: "r",
      workspaces: ["packages/*"],
      devDependencies: { b: "2.0.0" },
    })
    write("packages/a/package.json", { name: "a", dependencies: { x: "^1.0.0" } })
    write(
      "package-lock.json",
      lockOf({ "": { devDependencies: { b: "2.0.0" } }, "packages/a": {} }),
    )
    expect(run()).toEqual({
      ok: true,
      state: "problem",
      problems: [
        `packages/a/package.json: dependency "x" ("^1.0.0") is not in package-lock.json, so the lock does not match package.json. ${FIX}`,
      ],
    })
  })

  it("fails closed on a lockfile that is not JSON, and passes a matching one", () => {
    write("package.json", { name: "p", devDependencies: { b: "2.0.0" } })
    write("package-lock.json", "{ nope")
    expect(run().problems).toEqual([
      "package-lock.json is not JSON, so the check cannot compare it with package.json. Run `npm install` to write it again.",
    ])
    write("package-lock.json", lockOf({ "": { devDependencies: { b: "2.0.0" } } }))
    expect(run()).toEqual({ ok: true, state: "current" })
  })

  it("passes on this repository", () => {
    const out = spawnSync(process.execPath, [SCRIPT], { cwd: REPO_ROOT, encoding: "utf8" })
    expect(JSON.parse(out.stdout)).toEqual({ ok: true, state: "current" })
    expect(
      JSON.parse(readFileSync(path.join(REPO_ROOT, "package-lock.json"), "utf8")).packages[""],
    ).toBeDefined()
  })
})

describe("LockfileAgreement (check)", () => {
  const judge = (value: unknown) =>
    createLockfileAgreementCheck().policy(makeContext(makeJsonResult(value)))

  it("runs its script under node, reads JSON, and names the script when it did not finish", async () => {
    const check = createLockfileAgreementCheck()
    expect(check.run).toEqual(["node", SCRIPT])
    expect(check.output).toEqual({ format: "json" })
    const result = await check.policy(makeContext(makeResult({ status: "timed_out" })))
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toMatch(/^check-lockfile-agreement did not run/u)
    const unread = await check.policy(makeContext(makeResult({})))
    expect(unread.outcome).toBe("fail")
    expect(unread.rationale).toMatch(/^LockfileAgreement:/u)
  })

  it("passes a current lockfile and a package with none, and fails with each problem", async () => {
    expect(await judge({ ok: true, state: "current" })).toEqual({
      outcome: "pass",
      rationale:
        "LockfileAgreement: package-lock.json records every dependency of package.json, with the same spec.",
    })
    expect(await judge({ ok: true, state: "absent" })).toEqual({
      outcome: "pass",
      rationale: "LockfileAgreement: no package-lock.json to compare.",
    })
    expect(await judge({ ok: true, state: "problem", problems: ["one", "two"] })).toEqual({
      outcome: "fail",
      rationale:
        "LockfileAgreement: package-lock.json does not match package.json. Fix each one:\n- one\n- two",
    })
  })
})
