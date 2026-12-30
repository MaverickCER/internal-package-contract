import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createLandingPageCheck } from "../checks/landing-page.js"
import { run } from "../scripts/site/render-site.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"
import { getValidSite } from "./support-site.js"

const judge = (value: unknown) =>
  createLandingPageCheck().policy(makeContext(makeJsonResult(value)))

describe("createLandingPageCheck (policy)", () => {
  it("runs the bundled script and asks for JSON", () => {
    const check = createLandingPageCheck()
    const command = check.run as readonly string[]
    expect(command[0]).toBe("node")
    expect(command[1]).toMatch(/scripts[\\/]check-landing-page\.mjs$/)
    expect(check.output).toEqual({ format: "json" })
  })
  it("passes, saying why, when the package has no site content", async () => {
    expect(await judge({ ok: true, state: "absent" })).toEqual({
      outcome: "pass",
      rationale:
        "LandingPage: no docs/site.json, so this package has no generated landing page to check.",
    })
  })
  it("passes when the generated files are current", async () => {
    expect(await judge({ ok: true, state: "current" })).toEqual({
      outcome: "pass",
      rationale: "LandingPage: docs/site.json meets the bar and the generated files are current.",
    })
  })
  it("fails with the generator's own message when the content or the files are wrong", async () => {
    const result = await judge({
      ok: true,
      state: "problem",
      message: "[site] docs is stale: index.html.",
    })
    expect(result).toEqual({
      outcome: "fail",
      rationale: "LandingPage: [site] docs is stale: index.html.",
    })
  })
  it("fails closed on output that is not the envelope", async () => {
    const result = await createLandingPageCheck().policy(
      makeContext(makeResult({ stdout: "oops" })),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toBe(
      "LandingPage: output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\noops",
    )
  })
})

describe("check-landing-page (script)", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-landing-"))
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ name: "demo-pkg", version: "0.4.2", license: "MIT" }),
    )
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const script = path.resolve(import.meta.dirname, "../scripts/check-landing-page.mjs")
  const getEnvelope = () =>
    JSON.parse(spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8" }).stdout)

  it("reports absent when there is no content file", () => {
    expect(getEnvelope()).toEqual({ ok: true, state: "absent" })
  })
  it("reports problem, with the generator's message, when the files have not been generated", () => {
    mkdirSync(path.join(dir, "docs"))
    writeFileSync(path.join(dir, "docs", "site.json"), JSON.stringify(getValidSite()))
    const result = getEnvelope()
    expect(result.state).toBe("problem")
    expect(result.message).toContain("docs is stale: index.html, brief.html, styles.css, script.js")
  })
  it("reports current once the files have been generated", async () => {
    mkdirSync(path.join(dir, "docs"))
    writeFileSync(path.join(dir, "docs", "site.json"), JSON.stringify(getValidSite()))
    await run([], dir, { writeOut: () => {}, writeError: () => {} })
    expect(getEnvelope()).toEqual({ ok: true, state: "current" })
  })
})

describe("createLandingPageCheck (policy) -- edges", () => {
  it("names the tool when it did not run to completion", async () => {
    expect(
      await createLandingPageCheck().policy(makeContext(makeResult({ status: "timed_out" }))),
    ).toEqual({
      outcome: "fail",
      rationale: "check-landing-page did not run to completion (status: timed_out).",
    })
  })
  it("falls back to a generic message when a problem carries none", async () => {
    expect(await judge({ ok: true, state: "problem" })).toEqual({
      outcome: "fail",
      rationale:
        "LandingPage: the landing page could not be checked. Run `internal-package-contract site --check` to see why.",
    })
  })
})
