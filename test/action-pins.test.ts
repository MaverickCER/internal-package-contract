import { describe, expect, it } from "vitest"
import { createUpdateFramesCheck } from "../checks/update-frames.js"
import {
  getActionPins,
  getActionProblems,
  getLookupReleases,
  getUnjudgedActions,
} from "../scripts/action-pins.mjs"
import { DECLINED_PATH } from "../scripts/update-frames.mjs"
import { makeContext, makeJsonResult } from "./support.js"

const DAY = 86_400_000
const NOW = Date.parse("2027-01-01T00:00:00Z")
const getAgo = (days: number) => new Date(NOW - days * DAY).toISOString()
const SHA = "3d3c42e5aac5ba805825da76410c181273ba90b1"

const WORKFLOW = `
jobs:
  a:
    steps:
      - uses: actions/checkout@${SHA} # v7.0.1
        with:
          persist-credentials: false
      - uses: actions/setup-node@${SHA}   # v7.1.0
      - uses: ./local-action
      - uses: docker://alpine:3
      - uses: owner/repo/sub/path@${SHA}
      - uses: other/by-tag@v3.2.1
      - uses: other/by-major@v3
      - run: echo "uses: not/an-action@${SHA} # v1.0.0"
`

describe("getActionPins", () => {
  it("reads each action pinned in a workflow, with the release its comment or tag names", () => {
    const pins = getActionPins([{ file: ".github/workflows/ci.yml", text: WORKFLOW }])
    expect(pins.map(({ name, version }) => [name, version])).toEqual([
      ["actions/checkout", "7.0.1"],
      ["actions/setup-node", "7.1.0"],
      ["owner/repo", undefined],
      ["other/by-tag", "3.2.1"],
      ["other/by-major", undefined],
    ])
    expect(pins[0]).toEqual({
      name: "actions/checkout",
      ref: SHA,
      version: "7.0.1",
      file: ".github/workflows/ci.yml",
    })
  })
})

/** A `gh` that answers the two release queries from a table of `{ tag, at }` lists. */
const getGh =
  (table: Record<string, { tag: string; at: string }[] | "fail">) => (args: string[]) => {
    const name = /repos\/([^/]+\/[^/?]+)/.exec(args[1] ?? "")?.[1] ?? ""
    const releases = table[name]
    if (releases === "fail" || releases === undefined)
      return { status: 1, stdout: "", stderr: "HTTP 404" }
    if (args[1]?.endsWith("/releases/latest")) {
      return { status: 0, stdout: `${releases[0]?.tag ?? ""}\n`, stderr: "" }
    }
    return { status: 0, stdout: JSON.stringify(releases), stderr: "" }
  }

describe("getLookupReleases", () => {
  it("builds the registry shape getFrameProblems reads, newest release as latest", () => {
    const found = getLookupReleases(
      ["a/b"],
      getGh({
        "a/b": [
          { tag: "v2.0.0", at: getAgo(10) },
          { tag: "v1.0.0", at: getAgo(300) },
          { tag: "v1", at: getAgo(1) },
        ],
      }),
    )
    expect(found).toEqual({
      registry: { "a/b": { latest: "2.0.0", time: { "2.0.0": getAgo(10), "1.0.0": getAgo(300) } } },
      none: [],
      failed: [],
    })
  })
  it("separates an action with no usable release from one GitHub could not answer for", () => {
    const found = getLookupReleases(["a/none", "a/gone"], getGh({ "a/none": [], "a/gone": "fail" }))
    expect(found.none).toEqual(["a/none"])
    expect(found.failed).toEqual(["a/gone"])
  })
})

describe("getActionProblems", () => {
  const pins = getActionPins([
    { file: ".github/workflows/ci.yml", text: `- uses: actions/checkout@${SHA} # v1.0.0` },
    { file: ".github/workflows/release.yml", text: `- uses: actions/checkout@${SHA} # v1.0.0` },
  ])
  const registry = {
    "actions/checkout": {
      latest: "3.0.0",
      time: { "1.0.0": getAgo(500), "1.2.0": getAgo(91), "3.0.0": getAgo(181) },
    },
  }

  it("names a minor released past 90 days and a major past 180, once per release, with the workflows", () => {
    const problems = getActionProblems({ pins, registry, declined: [], now: NOW })
    expect(problems).toEqual([
      `GitHub Action actions/checkout is at 1.0.0; 1.2.0 came out on ${getAgo(91).slice(0, 10)}, more than 90 days ago. Upgrade to it. Pin actions/checkout to the commit of v1.2.0 in .github/workflows/ci.yml, .github/workflows/release.yml (\`uses: actions/checkout@<commit> # v1.2.0\`), then run the workflows.`,
      `GitHub Action actions/checkout is on major 1; major 3 came out on ${getAgo(181).slice(0, 10)}, more than 180 days ago. Upgrade to it, or decline it with a reason in ${DECLINED_PATH}.`,
    ])
  })

  it("accepts a declined major, and a pin inside its frames", () => {
    const declined = [{ name: "actions/checkout", major: 3 }]
    const within = {
      "actions/checkout": { latest: "1.2.0", time: { "1.0.0": getAgo(500), "1.2.0": getAgo(89) } },
    }
    expect(getActionProblems({ pins, registry: within, declined, now: NOW })).toEqual([])
    expect(getActionProblems({ pins, registry, declined, now: NOW })).toHaveLength(1)
  })

  it("does not judge a pin with no release or an action with no registry entry", () => {
    const unversioned = getActionPins([{ file: "w.yml", text: `- uses: x/y@${SHA}` }])
    expect(getActionProblems({ pins: unversioned, registry, declined: [], now: NOW })).toEqual([])
    expect(getActionProblems({ pins, registry: {}, declined: [], now: NOW })).toEqual([])
  })
})

describe("getUnjudgedActions", () => {
  it("names an action pinned without a release and one that publishes none, each with what to do", () => {
    const pins = getActionPins([
      {
        file: "w.yml",
        text: `- uses: x/y@${SHA}\n- uses: p/q@${SHA} # v1.0.0\n- uses: a/b@${SHA} # v1.0.0`,
      },
    ])
    expect(getUnjudgedActions(pins, ["p/q"])).toEqual([
      "p/q (GitHub lists no release of it)",
      "x/y (the pin names no release; add `# vX.Y.Z` after the commit)",
    ])
  })
})

describe("UpdateFrames and Actions", () => {
  it("says which Actions it could not judge, beside the dependencies it could not", async () => {
    const check = createUpdateFramesCheck()
    const result = await check.policy(
      makeContext(
        makeJsonResult({
          ok: true,
          problems: [],
          outside: [],
          unjudgedActions: ["x/y (GitHub lists no release of it)"],
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "pass",
      rationale:
        "Update frames: every shipped dependency is within its update time frame. GitHub Actions not judged, since there is no release date to measure: x/y (GitHub lists no release of it).",
    })
  })
})
