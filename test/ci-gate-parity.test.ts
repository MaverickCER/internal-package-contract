// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Gate parity (ci/gate-parity.ts): every command a required CI job runs runs in the local gate, or ci/gate-parity.json
// names its job as CI-only with the reason. The last describe judges this repository's own workflows.
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { parse } from "yaml"
import config from "../repo-contract.config.js"
import {
  getNpmScript,
  getOtherPlace,
  judgeGateParity,
  listCommands,
  listGateScripts,
  listRequiredJobs,
  type GateParityList,
  type WorkflowFile,
  type WorkflowJob,
} from "../ci/gate-parity.ts"

const ROOT = path.resolve(import.meta.dirname, "..")
const GATE = { scripts: new Set(["contract", "check", "test"]), nodeMajor: 24 }
const NODE_24 = { uses: "actions/setup-node@abc", with: { "node-version": "24.x" } }

/** One workflow file with the given jobs. */
function getFile(jobs: Record<string, WorkflowJob>): WorkflowFile {
  return { file: "ci.yml", jobs }
}

describe("listCommands", () => {
  it("gives one command per line, joining a line that ends in a backslash and leaving out comments and blanks", () => {
    expect(listCommands("npm ci\n\n# a note\nnode a.mjs \\\n  --flag\nnpm test")).toEqual([
      "npm ci",
      "node a.mjs --flag",
      "npm test",
    ])
  })
})

describe("getNpmScript", () => {
  it("reads the script of npm run, npm run-script, npm test and npm t, and nothing from other npm commands", () => {
    expect(
      [
        "npm run test:workers",
        "npm run-script build --if-present",
        "npm test -- --reporter=json",
        "npm t",
      ].map(getNpmScript),
    ).toEqual(["test:workers", "build", "test", "test"])
    expect(
      ["npm ci", "npm install", "npm pack --json", "node npm-run.mjs"].map(getNpmScript),
    ).toEqual([undefined, undefined, undefined, undefined])
  })
})

describe("listGateScripts", () => {
  it("counts the gate's own script and each script whose words begin a check's command", () => {
    const found = listGateScripts({
      scripts: {
        check: "tsc --noEmit -p tsconfig.self.json",
        test: "vitest run",
        "test:workers": "vitest -c w.ts",
      },
      gateScript: "contract",
      checkRuns: [
        ["tsc", "--noEmit", "-p", "tsconfig.self.json"],
        ["vitest", "run", "--coverage"],
      ],
    })
    expect([...found].sort()).toEqual(["check", "contract", "test"])
  })
})

describe("listRequiredJobs", () => {
  it("follows needs from each required job and reports a required name no workflow has", () => {
    const file = getFile({
      gate: { needs: ["a", "b"] },
      a: { needs: "c" },
      b: {},
      c: {},
      other: {},
    })
    const { jobs, missing } = listRequiredJobs([file], ["gate", "absent"])
    expect(jobs.map((job) => job.id)).toEqual(["gate", "a", "b", "c"])
    expect(missing).toEqual(["absent"])
  })
})

describe("getOtherPlace", () => {
  it("names a Windows runner and a Node.js line other than the gate's, and accepts the gate's line", () => {
    expect(getOtherPlace({ "runs-on": "windows-latest" }, 24)).toContain("windows-latest")
    expect(
      getOtherPlace(
        { steps: [{ uses: "actions/setup-node@x", with: { "node-version": 26 } }] },
        24,
      ),
    ).toContain("Node.js 26")
    expect(
      getOtherPlace(
        {
          steps: [
            { uses: "actions/setup-node@x", with: { "node-version": "${{ steps.f.outputs.v }}" } },
          ],
        },
        24,
      ),
    ).toContain("steps.f.outputs.v")
    expect(getOtherPlace({ "runs-on": "ubuntu-latest", steps: [NODE_24] }, 24)).toBeUndefined()
  })
})

describe("judgeGateParity", () => {
  const empty: GateParityList = { required: ["gate"], ciOnly: [] }

  it("fails a required job that runs an npm script the gate does not run and the list does not name", () => {
    const file = getFile({
      gate: { needs: "workers" },
      workers: { steps: [NODE_24, { run: "npm ci\nnpm run test:workers" }] },
    })
    expect(judgeGateParity({ files: [file], list: empty, gate: GATE })).toEqual([
      'ci.yml workers: `npm run test:workers` runs the npm script "test:workers", which the gate does not run. Run it in the gate, or list it under this job in ci/gate-parity.json with why.',
    ])
  })

  it("passes the gate's own scripts, installs and test lines, and a job that only CI can run when the list names its commands", () => {
    const file = getFile({
      gate: {
        needs: ["unit", "db"],
        steps: [{ run: 'test "${{ needs.unit.result }}" = "success"' }],
      },
      unit: { steps: [NODE_24, { run: "npm ci\nnpm run check\nnpm test -- --reporter=json" }] },
      db: { steps: [{ run: "docker run mongo" }] },
    })
    const list = {
      required: ["gate"],
      ciOnly: [{ job: "db", reason: "needs Docker", commands: ["docker run mongo"] }],
    }
    expect(judgeGateParity({ files: [file], list, gate: GATE })).toEqual([])
  })

  it("fails a command other than an npm script in a required job the list does not name", () => {
    const file = getFile({ gate: { steps: [{ run: "node ci/platform-skips.ts report.json" }] } })
    expect(judgeGateParity({ files: [file], list: empty, gate: GATE })).toEqual([
      "ci.yml gate: `node ci/platform-skips.ts report.json` runs only in CI. Run it in the gate, or list it under this job in ci/gate-parity.json with why.",
    ])
  })

  it("fails a command added to a listed job until the list names it too", () => {
    const file = getFile({ gate: { steps: [{ run: "docker run mongo\nnode later.mjs" }] } })
    const list = {
      required: ["gate"],
      ciOnly: [{ job: "gate", reason: "needs Docker", commands: ["docker run mongo"] }],
    }
    expect(judgeGateParity({ files: [file], list, gate: GATE })).toEqual([
      "ci.yml gate: `node later.mjs` runs only in CI. Run it in the gate, or list it under this job in ci/gate-parity.json with why.",
    ])
  })

  it("fails a required job on another Node.js line or a Windows runner that the list does not name", () => {
    const file = getFile({
      gate: { needs: ["n26", "win"] },
      n26: {
        steps: [
          { uses: "actions/setup-node@x", with: { "node-version": 26 } },
          { run: "npm test" },
        ],
      },
      win: { "runs-on": "windows-latest", steps: [{ run: "npm test" }] },
    })
    expect(judgeGateParity({ files: [file], list: empty, gate: GATE })).toEqual([
      "ci.yml n26: it sets up Node.js 26, not the gate's 24, so the gate never runs it. List the job in ci/gate-parity.json with why.",
      'ci.yml win: it runs on "windows-latest", so the gate never runs it. List the job in ci/gate-parity.json with why.',
    ])
  })

  it("fails a stale list: a job that is not required, a command the job does not run, a missing reason, a missing required job", () => {
    const file = getFile({ gate: { steps: [{ run: "docker run mongo" }] } })
    const list = {
      required: ["gate", "gone"],
      ciOnly: [
        { job: "gate", reason: " ", commands: ["docker run mongo", "docker run redis"] },
        { job: "advisory", reason: "x", commands: [] },
      ],
    }
    expect(judgeGateParity({ files: [file], list, gate: GATE })).toEqual([
      'gone: the list requires it, but no workflow has a job by that name. Fix "required".',
      "gate: listed as CI-only with no reason. Say why only CI runs it.",
      "gate: lists `docker run redis`, which the job does not run. Remove it from ci/gate-parity.json.",
      "advisory: listed as CI-only, but it is not a required job. Remove it from ci/gate-parity.json.",
    ])
  })
})

describe("this repository", () => {
  const scripts = (
    JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
      scripts: Record<string, string>
    }
  ).scripts
  const hook = readFileSync(path.join(ROOT, "hooks", "pre-push"), "utf8")
  const gateScript = /exec npm --prefix "\$DIR\/\.\." run ([\w:-]+) -- \$SKIP/u.exec(hook)?.[1]
  const checkRuns = Object.values(config.checks).flatMap((check) =>
    Array.isArray(check.run) ? [check.run] : [],
  )
  const list = JSON.parse(
    readFileSync(path.join(ROOT, "ci", "gate-parity.json"), "utf8"),
  ) as GateParityList
  const folder = path.join(ROOT, ".github", "workflows")
  const files = readdirSync(folder)
    .filter((name) => name.endsWith(".yml"))
    .map((name) => ({
      file: `.github/workflows/${name}`,
      jobs:
        (
          parse(readFileSync(path.join(folder, name), "utf8")) as {
            jobs?: Record<string, WorkflowJob>
          }
        ).jobs ?? {},
    }))

  it("reads the gate from the pre-commit hook (pre-push with the full scope) and the gate's checks", () => {
    expect(readFileSync(path.join(ROOT, "hooks", "pre-commit"), "utf8")).toContain(
      'IPC_HOOK_FULL=1 exec "$DIR/pre-push"',
    )
    expect(gateScript).toBe("contract")
    expect([...listGateScripts({ scripts, gateScript: gateScript ?? "", checkRuns })]).toEqual(
      expect.arrayContaining(["contract", "check", "test", "lint"]),
    )
  })

  it("requires the checks CONTRIBUTING.md names for the main ruleset", () => {
    const contributing = readFileSync(path.join(ROOT, "CONTRIBUTING.md"), "utf8").replace(
      /\s+/gu,
      " ",
    )
    const named =
      /and the ((?:`[a-z0-9-]+`(?:, | and ))+`[a-z0-9-]+`) status checks/u.exec(
        contributing,
      )?.[1] ?? ""
    expect([...list.required].sort()).toEqual(
      [...named.matchAll(/`([a-z0-9-]+)`/gu)].map((match) => String(match[1])).sort(),
    )
  })

  it("runs every command of a required job in the gate, or names the job and command in ci/gate-parity.json", () => {
    const nodeMajor = Number(readFileSync(path.join(ROOT, ".nvmrc"), "utf8").trim().split(".")[0])
    expect(
      judgeGateParity({
        files,
        list,
        gate: {
          scripts: listGateScripts({ scripts, gateScript: gateScript ?? "", checkRuns }),
          nodeMajor,
        },
      }),
    ).toEqual([])
  })
})
