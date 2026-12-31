import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createEngineMatrixCheck } from "../checks/engine-matrix.js"
import {
  getHasNodeFloorJob,
  judgeEngineMatrix,
  getMinimumNodeVersion,
  getTestedVersions,
} from "../scripts/engines/validate.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

describe("getMinimumNodeVersion", () => {
  it("reads the exact lowest version a range allows, not only its major", () => {
    expect(getMinimumNodeVersion(">=22.12.0")).toBe("22.12.0")
    expect(getMinimumNodeVersion(">=22.0.0")).toBe("22.0.0")
    expect(getMinimumNodeVersion(">=22")).toBe("22.0.0")
    expect(getMinimumNodeVersion("^22.4.1")).toBe("22.4.1")
    expect(getMinimumNodeVersion("~20.1")).toBe("20.1.0")
    expect(getMinimumNodeVersion("22.x")).toBe("22.0.0")
    expect(getMinimumNodeVersion("v22.0.0")).toBe("22.0.0")
    expect(getMinimumNodeVersion(">=22.12 <25")).toBe("22.12.0")
    expect(getMinimumNodeVersion("^22.12.0 || >=24")).toBe("22.12.0")
    expect(getMinimumNodeVersion("18 || 20 || 22")).toBe("18.0.0")
  })
  it("has no answer for a range it cannot read or one with no lower bound, so the check fails closed", () => {
    expect(getMinimumNodeVersion("lts")).toBeUndefined()
    expect(getMinimumNodeVersion("")).toBeUndefined()
    // A range semver can read that no version satisfies.
    expect(getMinimumNodeVersion(">=22 <20")).toBeUndefined()
    expect(getMinimumNodeVersion("   ")).toBeUndefined()
    expect(getMinimumNodeVersion("*")).toBeUndefined()
    expect(getMinimumNodeVersion("<24")).toBeUndefined()
    expect(getMinimumNodeVersion(22)).toBeUndefined()
    expect(getMinimumNodeVersion(undefined)).toBeUndefined()
  })
})

describe("getTestedVersions", () => {
  it("reads a single value and strips quotes and comments", () => {
    expect(getTestedVersions("        node-version: 22.x")).toEqual(["22.x"])
    expect(getTestedVersions('node-version: "24"')).toEqual(["24"])
    expect(getTestedVersions("node-version: 20 # the floor")).toEqual(["20"])
  })
  it("reads an inline matrix list", () => {
    expect(getTestedVersions("node-version: [22.x, 24.x]")).toEqual(["22.x", "24.x"])
    expect(getTestedVersions("node-version: ['20', '22']")).toEqual(["20", "22"])
  })
  it("reads a block list that follows the key, and stops at the first non-item", () => {
    const text = "node-version:\n  - 20.x\n  - '22.x'\nos: [ubuntu]\n  - 99"
    expect(getTestedVersions(text)).toEqual(["20.x", "22.x"])
    expect(getTestedVersions("node-version:\n  - 8\n  -   9  \n  - \n  - 10")).toStrictEqual([
      "8",
      "9",
      "10",
    ])
  })
  it("ignores other keys, including node-version-file, and finds each occurrence", () => {
    expect(getTestedVersions("node-version-file: .nvmrc\nother: 22")).toEqual([])
    expect(getTestedVersions("node-version: 20\nsteps:\nnode-version: 22")).toEqual(["20", "22"])
    expect(getTestedVersions("")).toEqual([])
  })
})

describe("getHasNodeFloorJob", () => {
  const job = [
    "  node-floor:",
    "    steps:",
    '      - run: npm run contract -- node-floor --output "$GITHUB_OUTPUT"',
    "        id: floor",
    "      - uses: actions/setup-node@x",
    "        with:",
    "          node-version: ${{ steps.floor.outputs.version }}",
  ]
  it("finds the job that reads the floor from engines.node and sets up that version", () => {
    expect(getHasNodeFloorJob(job.join("\n"))).toBe(true)
  })
  it("finds the job however it calls the command, such as through npm exec where the contract script is another runner's", () => {
    const direct = job
      .join("\n")
      .replace(
        "npm run contract -- node-floor",
        "npm exec --no -- internal-package-contract node-floor",
      )
    expect(direct).toContain("npm exec --no -- internal-package-contract node-floor --output")
    expect(getHasNodeFloorJob(direct)).toBe(true)
  })
  it("reads both parts however they are spaced", () => {
    const getJob = (command: string, line: string) => `- run: ipc ${command} x\n${line}\n`
    const SETUP = "node-version: ${{ steps.floor.outputs.version }}"
    expect(getHasNodeFloorJob(getJob("node-floor  --output", SETUP))).toBe(true)
    for (const line of [
      "node-version:${{steps.floor.outputs.version}}",
      "node-version :  ${{  steps.my-floor.outputs.version  }}  ",
      "\t  node-version: ${{ steps.floor.outputs.version }}\t ",
    ])
      expect(getHasNodeFloorJob(getJob("node-floor --output", line)), line).toBe(true)
  })
  it("needs the setup line to be that key, with nothing after the value", () => {
    const COMMAND = "- run: ipc node-floor --output x\n"
    for (const line of [
      "min-node-version: ${{ steps.floor.outputs.version }}",
      "node-versions: ${{ steps.floor.outputs.version }}",
      "node-version: ${{ steps.floor.outputs.version }}.1",
    ])
      expect(getHasNodeFloorJob(`${COMMAND}${line}\n`), line).toBe(false)
  })
  it("needs both the command and the setup that uses its output", () => {
    expect(getHasNodeFloorJob(job.slice(0, 4).join("\n"))).toBe(false)
    expect(getHasNodeFloorJob([job[0], job[6]].join("\n"))).toBe(false)
    expect(getHasNodeFloorJob(job.join("\n").replace("outputs.version", "outputs.other"))).toBe(
      false,
    )
  })
})

describe("judgeEngineMatrix, over several workflows", () => {
  it("lists each exact version they pin once, lowest first, and finds the floor job in any one of them", () => {
    const FLOOR =
      "- run: ipc node-floor --output x\n  node-version: ${{ steps.floor.outputs.version }}\n"
    expect(
      judgeEngineMatrix({ engines: { node: ">=22.12.0" } }, [
        "node-version: [24.1.0, 22.12.10, 22.x, v24.1.0, 24]",
        FLOOR,
        "node-version: 25.0.0-rc.1",
      ]),
    ).toEqual({
      state: "ok",
      minimum: "22.12.0",
      tested: ["22.12.10", "24.1.0", "25.0.0-rc.1"],
      nodeFloorJob: true,
    })
  })
})

describe("judgeEngineMatrix", () => {
  const getWf = (version: string) => `node-version: ${version}`
  it("passes when a workflow pins the exact declared minimum, reporting every exact version", () => {
    expect(
      judgeEngineMatrix({ engines: { node: ">=22.12.0" } }, [getWf("22.12.0"), getWf("24.x")]),
    ).toEqual({ state: "ok", minimum: "22.12.0", tested: ["22.12.0"], nodeFloorJob: false })
  })
  it("does not count a line such as 22.x, which runs the newest 22 rather than the floor", () => {
    for (const form of ["22", "22.x", "22.*", "v22", "22.12", "22.13.0"]) {
      expect(judgeEngineMatrix({ engines: { node: ">=22.12.0" } }, [getWf(form)]).state).toBe(
        "untested",
      )
    }
  })
  it("pins 22.12.0, not 22.x, for engines >=22.12.0", () => {
    expect(judgeEngineMatrix({ engines: { node: ">=22.12.0" } }, [getWf("22.x")])).toEqual({
      state: "untested",
      minimum: "22.12.0",
      tested: [],
      nodeFloorJob: false,
    })
    expect(judgeEngineMatrix({ engines: { node: ">=22.12.0" } }, [getWf("v22.12.0")]).state).toBe(
      "ok",
    )
  })
  it("passes a workflow with the node-floor job, which sets up the minimum it reads", () => {
    const job = [
      '      - run: npm run contract -- node-floor --output "$GITHUB_OUTPUT"',
      "          node-version: ${{ steps.floor.outputs.version }}",
    ].join("\n")
    expect(judgeEngineMatrix({ engines: { node: ">=22.12.0" } }, [job])).toEqual({
      state: "ok",
      minimum: "22.12.0",
      tested: [],
      nodeFloorJob: true,
    })
  })
  it("reports a missing, unreadable or unbounded declaration", () => {
    expect(judgeEngineMatrix({}, [])).toEqual({ state: "no-engines" })
    expect(judgeEngineMatrix({ engines: {} }, [])).toEqual({ state: "no-engines" })
    expect(judgeEngineMatrix({ engines: { node: "lts" } }, [])).toEqual({ state: "unreadable" })
    expect(judgeEngineMatrix({ engines: { node: "*" } }, [])).toEqual({ state: "unreadable" })
  })
})

const judge = (value: unknown) =>
  createEngineMatrixCheck().policy(makeContext(makeJsonResult(value)))

describe("createEngineMatrixCheck (policy)", () => {
  it("runs the bundled script and asks for JSON", () => {
    const check = createEngineMatrixCheck()
    const command = check.run as readonly string[]
    expect(command[0]).toBe("node")
    expect(command[1]).toMatch(/scripts[\\/]check-engines\.mjs$/)
    expect(check.output).toEqual({ format: "json" })
  })
  it("passes a private package and a tested minimum, saying so", async () => {
    expect(await judge({ ok: true, state: "exempt" })).toEqual({
      outcome: "pass",
      rationale: "EngineMatrix: this package is private, so it promises no Node.js version.",
    })
    expect(
      await judge({
        ok: true,
        state: "ok",
        minimum: "22.12.0",
        tested: ["22.12.0"],
        nodeFloorJob: false,
      }),
    ).toEqual({
      outcome: "pass",
      rationale:
        "EngineMatrix: a workflow tests the declared minimum, exactly Node.js 22.12.0 (pinned: 22.12.0).",
    })
    expect(
      await judge({ ok: true, state: "ok", minimum: "22.12.0", tested: [], nodeFloorJob: true }),
    ).toEqual({
      outcome: "pass",
      rationale:
        "EngineMatrix: a workflow tests the declared minimum, exactly Node.js 22.12.0 (the node-floor job reads it from engines.node).",
    })
  })
  it("fails a missing, unreadable or untested minimum with what to do", async () => {
    expect((await judge({ ok: true, state: "no-engines" })).rationale).toBe(
      'EngineMatrix: package.json declares no `engines.node`, so there is no supported minimum to test. Add one, for example "node": ">=22".',
    )
    expect((await judge({ ok: true, state: "unreadable" })).rationale).toBe(
      "EngineMatrix: `engines.node` is not a range this check can read an exact minimum from. Use a form with a lower bound, such as `>=22.12.0` or `^22.12.0 || >=24`.",
    )
    expect(
      await judge({ ok: true, state: "untested", minimum: "22.12.0", tested: ["24.0.0"] }),
    ).toEqual({
      outcome: "fail",
      rationale:
        "EngineMatrix: package.json promises Node.js 22.12.0 and up, but no workflow runs on exactly Node.js 22.12.0 (exact versions in workflows: 24.0.0). A line such as 22.x runs the newest 22, not the floor. Add the template's node-floor job, or set `node-version: 22.12.0` in a test job.",
    })
    expect((await judge({ ok: true, state: "untested", minimum: "22.12.0" })).rationale).toContain(
      "(exact versions in workflows: none)",
    )
  })
  it("lists each version a workflow pins, and adds nothing for a field the script leaves out", async () => {
    const two = { ok: true, minimum: "22.12.0", tested: ["22.12.0", "24.0.0"] }
    expect((await judge({ ...two, state: "ok" })).rationale).toContain("(pinned: 22.12.0, 24.0.0)")
    expect((await judge({ ...two, state: "untested" })).rationale).toContain(
      "(exact versions in workflows: 22.12.0, 24.0.0)",
    )
    expect((await judge({ ok: true, state: "ok" })).rationale).toBe(
      "EngineMatrix: a workflow tests the declared minimum, exactly Node.js  (pinned: ).",
    )
  })
  it("fails closed on output that is not the envelope or a run that did not finish", async () => {
    const bad = await createEngineMatrixCheck().policy(makeContext(makeResult({ stdout: "oops" })))
    expect(bad.rationale).toBe(
      "EngineMatrix: output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\noops",
    )
    const stuck = await createEngineMatrixCheck().policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(stuck.rationale).toBe("check-engines did not run to completion (status: timed_out).")
  })
})

describe("check-engines (script)", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-engines-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const script = path.resolve(import.meta.dirname, "../scripts/check-engines.mjs")
  const getEnvelope = () =>
    JSON.parse(spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8" }).stdout)
  const getManifest = (value: unknown) =>
    writeFileSync(path.join(dir, "package.json"), JSON.stringify(value))
  const getWorkflow = (name: string, text: string) => {
    mkdirSync(path.join(dir, ".github", "workflows"), { recursive: true })
    writeFileSync(path.join(dir, ".github", "workflows", name), text)
  }

  it("exempts a private package", () => {
    getManifest({ private: true })
    expect(getEnvelope()).toEqual({ ok: true, state: "exempt" })
  })
  it("treats a missing package.json as a package that declares nothing", () => {
    expect(getEnvelope()).toEqual({ ok: true, state: "no-engines" })
  })
  it("reads yml and yaml workflows and ignores other files", () => {
    getManifest({ engines: { node: ">=22" } })
    getWorkflow("notes.txt", "node-version: 22.0.0")
    expect(getEnvelope()).toMatchObject({ state: "untested", tested: [] })
    getWorkflow("ci.yml", "node-version: 24.1.0")
    getWorkflow("extra.yaml", "node-version: [22.0.0]")
    expect(getEnvelope()).toEqual({
      ok: true,
      state: "ok",
      minimum: "22.0.0",
      tested: ["22.0.0", "24.1.0"],
      nodeFloorJob: false,
    })
  })
})

describe("EngineMatrix -- exact results and line reading", () => {
  it("fails with a fail outcome for a missing or unreadable minimum", async () => {
    expect((await judge({ ok: true, state: "no-engines" })).outcome).toBe("fail")
    expect((await judge({ ok: true, state: "unreadable" })).outcome).toBe("fail")
  })
  it("reads a key at any indentation, with or without spaces around the colon", () => {
    expect(getTestedVersions("node-version:22")).toEqual(["22"])
    expect(getTestedVersions("\t    node-version :   22")).toEqual(["22"])
    expect(getTestedVersions("node-version:\t22")).toEqual(["22"])
  })
  it("ignores a key that only ends in node-version, or has a suffix", () => {
    expect(getTestedVersions("other-node-version: 22")).toEqual([])
    expect(getTestedVersions("xnode-version: 22")).toEqual([])
    expect(getTestedVersions("node-versions: 22")).toEqual([])
  })
  it("cuts a comment off a value, and keeps a # inside the text before it", () => {
    expect(getTestedVersions("node-version: 22 #comment")).toEqual(["22"])
    expect(getTestedVersions("node-version: 22#x")).toEqual(["22"])
    expect(getTestedVersions("node-version: # only a comment\n  - 20")).toEqual(["20"])
  })
  it("trims each inline entry and drops empty ones", () => {
    expect(getTestedVersions("node-version: [ 22.x ,  24.x , ]")).toEqual(["22.x", "24.x"])
    expect(getTestedVersions("node-version: 22,,24")).toEqual(["22", "24"])
  })
  it("reads block list items with any spacing and stops at a line that is not one", () => {
    expect(getTestedVersions("node-version:\n-22\n  -   24  \n\t- 26")).toEqual(["22", "24", "26"])
    expect(getTestedVersions("node-version:\n  - 22\nrun: echo - 99")).toEqual(["22"])
    expect(getTestedVersions("node-version:\n  - \"22\"\n  - '24'")).toEqual(["22", "24"])
    expect(getTestedVersions("node-version:\n  -  \n  - 24")).toEqual(["24"])
  })
  it("reports exact versions sorted by version and without duplicates, ignoring lines and ranges", () => {
    const manifest = { engines: { node: ">=22" } }
    expect(
      judgeEngineMatrix(manifest, [
        "node-version: [26.1.0, 22.0.0, 24.x, 22.0.0]",
        "node-version: lts/*",
      ]),
    ).toEqual({ state: "ok", minimum: "22.0.0", tested: ["22.0.0", "26.1.0"], nodeFloorJob: false })
    expect(judgeEngineMatrix(manifest, ["node-version: lts/*", "node-version: x"])).toEqual({
      state: "untested",
      minimum: "22.0.0",
      tested: [],
      nodeFloorJob: false,
    })
    expect(judgeEngineMatrix(manifest, ["node-version: 9.0.0, 100.0.0, 22.10.0"]).tested).toEqual([
      "9.0.0",
      "22.10.0",
      "100.0.0",
    ])
  })
  it("reads a version only when the whole value is one, so it cannot hide inside other text", () => {
    expect(judgeEngineMatrix({ engines: { node: ">=22" } }, ["node-version: x22.0.0"]).state).toBe(
      "untested",
    )
    expect(judgeEngineMatrix({ engines: { node: ">=22" } }, ["node-version: 22.0.0x"]).state).toBe(
      "untested",
    )
  })
})
