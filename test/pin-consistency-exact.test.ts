import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { createPinConsistencyCheck } from "../checks/pin-consistency.js"
import { checkPins, getDevDependencyRef, getWorkflowPins } from "../scripts/pin-consistency.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const A = "a".repeat(40)
const B = "b".repeat(40)
const WF = "MaverickCER/internal-package-contract/.github/workflows"
const getPkg = (spec: string) =>
  JSON.stringify({ devDependencies: { "@maverickcer/internal-package-contract": spec } })
const lock = (sha: string) =>
  JSON.stringify({
    packages: {
      "node_modules/@maverickcer/internal-package-contract": {
        resolved: `git+ssh://git@github.com/MaverickCER/internal-package-contract.git#${sha}`,
      },
    },
  })
const getWf = (ref: string, tail: string) => [
  { file: "w.yml", text: `x:\n    uses: ${WF}/release.yml@${ref}${tail}\n` },
]

describe("getDevDependencyRef (exact)", () => {
  it("reads only a github: dependency, anchored at the start", () => {
    expect(getDevDependencyRef(getPkg("github:MaverickCER/internal-package-contract#v1.2.3"))).toBe(
      "v1.2.3",
    )
    expect(getDevDependencyRef(getPkg("npm:github:x/y#v1"))).toBeUndefined()
  })
  it("is undefined when the manifest has no devDependencies at all", () => {
    expect(getDevDependencyRef("{}")).toBeUndefined()
  })
})

describe("getWorkflowPins (exact)", () => {
  it("trims whitespace and a carriage return from the comment", () => {
    expect(getWorkflowPins(`uses: ${WF}/r.yml@${A} #   v0.10.0  \r\n`)[0]?.comment).toBe("v0.10.0")
  })
})

describe("checkPins (exact messages)", () => {
  it("compares a package that has a devDependency but no workflows", () => {
    expect(
      checkPins({
        packageJson: getPkg("github:o/internal-package-contract#v1"),
        lockfile: undefined,
        workflows: [],
      }),
    ).toEqual({
      applies: true,
      problems: [
        "package-lock.json: no commit is recorded for @maverickcer/internal-package-contract; run `npm install` so the lockfile pins one.",
      ],
    })
  })
  it("names the first seven characters of both commits", () => {
    const r = checkPins({
      packageJson: getPkg(`github:o/internal-package-contract#${B}`),
      lockfile: lock(A),
      workflows: getWf(B, " # v1"),
    })
    expect(r.problems).toEqual([
      "package.json: devDependency is pinned to bbbbbbb but package-lock.json resolved aaaaaaa. Run `npm install` so the lockfile and the devDependency agree.",
      "w.yml:2: workflow is pinned to bbbbbbb but package-lock.json resolved aaaaaaa. Run `internal-package-contract sync --apply --update` to re-pin the workflow.",
    ])
  })
  it("asks for the comment, with the exact wording, on a commit-pinned devDependency too", () => {
    const r = checkPins({
      packageJson: getPkg(`github:o/internal-package-contract#${A}`),
      lockfile: lock(A),
      workflows: getWf(A, ""),
    })
    expect(r.problems).toEqual([
      'w.yml:2: add a trailing "# <release>" comment naming the release this commit is. Add the comment.',
    ])
  })
  it("states the release mismatch exactly", () => {
    const r = checkPins({
      packageJson: getPkg("github:o/internal-package-contract#v0.10.0"),
      lockfile: lock(A),
      workflows: getWf(A, " # v0.9.0"),
    })
    expect(r.problems).toEqual([
      "w.yml:2: comment says v0.9.0 but the devDependency is v0.10.0. Fix the comment to match.",
    ])
  })
  it("does not compare the comment when the ref is not a version", () => {
    const r = checkPins({
      packageJson: getPkg("github:o/internal-package-contract#dev1"),
      lockfile: lock(A),
      workflows: getWf(A, " # v0.9.0"),
    })
    expect(r.problems).toEqual([])
  })
  it("says the lockfile is missing a commit with applies true", () => {
    expect(
      checkPins({
        packageJson: getPkg("github:o/internal-package-contract#v1"),
        lockfile: "{}",
        workflows: getWf(A, " # v1"),
      }).applies,
    ).toBe(true)
  })
  it("states the not-a-git-dependency problem exactly", () => {
    expect(
      checkPins({ packageJson: "{}", lockfile: undefined, workflows: getWf(A, " # v1") }).problems,
    ).toEqual([
      "package.json: workflows call internal-package-contract but it is not a devDependency (from npm or GitHub), so the installed checks and the workflows cannot be the same revision. Add it with `npm install --save-dev @maverickcer/internal-package-contract`.",
    ])
  })
})

describe("checkPins for an install from the npm registry (exact messages)", () => {
  const lockfile = JSON.stringify({
    packages: {
      "node_modules/@maverickcer/internal-package-contract": {
        version: "0.22.0",
        resolved: "https://registry.npmjs.org/x/-/x-0.22.0.tgz",
      },
    },
  })
  it.each([
    ["", "nothing"],
    [" # v0.21.0", "v0.21.0"],
  ])("names what the comment %j says", (tail, said) => {
    expect(
      checkPins({ packageJson: getPkg("^0.22.0"), lockfile, workflows: getWf(A, tail) }),
    ).toEqual({
      applies: true,
      problems: [
        `w.yml:2: comment says ${said} but package-lock.json installed v0.22.0. Run \`internal-package-contract upgrade v0.22.0\` to pin v0.22.0.`,
      ],
    })
  })
})

describe("createPinConsistencyCheck (exact policy text)", () => {
  it("names the tool when the script did not run to completion", async () => {
    const r = await createPinConsistencyCheck().policy(
      makeContext(makeResult({ status: "spawn_error", spawnError: "boom" })),
    )
    expect(r.rationale).toContain("check-pin-consistency could not be spawned")
  })
  it("prefixes unparseable output with its own name", async () => {
    const r = await createPinConsistencyCheck().policy(makeContext(makeResult({ stdout: "oops" })))
    expect(r.rationale).toMatch(/^Pin consistency: output could not be parsed as JSON\./)
  })
  it("treats an envelope without problems or applies as nothing to compare", async () => {
    const r = await createPinConsistencyCheck().policy(makeContext(makeJsonResult({ ok: true })))
    expect(r).toEqual({
      outcome: "pass",
      rationale:
        "This repository does not depend on internal-package-contract; nothing to compare.",
    })
  })
})

describe("checkPins on the name releases before 0.22.0 used", () => {
  const running = `v${String((JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version)}`

  it("fails with the upgrade command for the release running the check", () => {
    const legacy = JSON.stringify({
      devDependencies: {
        "internal-package-contract": "github:MaverickCER/internal-package-contract#v0.21.0",
      },
    })
    expect(
      checkPins({ packageJson: legacy, lockfile: lock(A), workflows: getWf(A, " # v0.21.0") }),
    ).toEqual({
      applies: true,
      problems: [
        `package.json: the dependency is named "internal-package-contract"; from 0.22.0 it is installed as @maverickcer/internal-package-contract, and the workflows run files from that path. Run \`internal-package-contract upgrade ${running}\`: it renames the dependency and its import specifiers, and keeps the "internal-package-contract" settings key.`,
      ],
    })
  })

  it("names the same release for a registry range", () => {
    const legacy = JSON.stringify({ devDependencies: { "internal-package-contract": "^0.21.0" } })
    expect(
      checkPins({ packageJson: legacy, lockfile: lock(A), workflows: [] }).problems[0],
    ).toContain(`Run \`internal-package-contract upgrade ${running}\``)
  })
})
