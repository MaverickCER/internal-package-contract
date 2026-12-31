// The update time frames for shipped dependencies (OWASP ASVS 5.0 15.2.1): the rule, the declined-majors file and
// the UpdateFrames check that reports them.
import path from "node:path"
import { describe, expect, it } from "vitest"
import { LOOKUP_CODE, createUpdateFramesCheck } from "../checks/update-frames.js"
import {
  DECLINED_PATH,
  UPDATE_DAYS,
  PUBLIC_REGISTRY,
  getFrameProblems,
  getLookupPlan,
  readDeclined,
} from "../scripts/update-frames.mjs"
import { makeContext, makeJsonResult, makeResult } from "./support.js"

const DAY = 86_400_000
const NOW = Date.parse("2027-01-01T00:00:00Z")
const getAgo = (days: number) => new Date(NOW - days * DAY).toISOString()

describe("getFrameProblems()", () => {
  it("passes a dependency that is current, or whose newer releases are all inside their frames", () => {
    const registry = {
      a: { latest: "1.2.0", time: { "1.0.0": getAgo(400), "1.2.0": getAgo(400) } },
      b: {
        latest: "2.0.0",
        time: { "1.0.0": getAgo(400), "1.1.0": getAgo(89), "2.0.0": getAgo(179) },
      },
    }
    expect(
      getFrameProblems({ installed: { a: "1.2.0", b: "1.0.0" }, registry, declined: [], now: NOW }),
    ).toEqual([])
  })

  it("names a patch or minor of the installed major released more than 90 days ago, newest first", () => {
    const registry = {
      a: {
        latest: "1.3.0",
        time: {
          "1.0.0": getAgo(500),
          "1.1.0": getAgo(200),
          "1.2.1": getAgo(91),
          "1.3.0": getAgo(10),
        },
      },
    }
    expect(UPDATE_DAYS).toEqual({ minor: 90, major: 180 })
    expect(
      getFrameProblems({ installed: { a: "1.0.0" }, registry, declined: [], now: NOW }),
    ).toEqual([
      `a is at 1.0.0; 1.2.1 came out on ${getAgo(91).slice(0, 10)}, more than 90 days ago. Upgrade to it. Run \`npm install a@^1.2.1\`, then the tests.`,
    ])
  })

  it("names a newer major first released more than 180 days ago, unless that major is declined", () => {
    const registry = {
      a: {
        latest: "3.1.0",
        time: { "2.0.0": getAgo(900), "3.0.0": getAgo(181), "3.1.0": getAgo(5) },
      },
    }
    const problem = `a is on major 2; major 3 came out on ${getAgo(181).slice(0, 10)}, more than 180 days ago. Upgrade to it, or decline it with a reason in ${DECLINED_PATH}.`
    expect(
      getFrameProblems({ installed: { a: "2.0.0" }, registry, declined: [], now: NOW }),
    ).toEqual([problem])
    expect(
      getFrameProblems({
        installed: { a: "2.0.0" },
        registry,
        declined: [{ name: "a", major: 3 }],
        now: NOW,
      }),
    ).toEqual([])
    // A decline is for one major: the next one sets a new deadline.
    expect(
      getFrameProblems({
        installed: { a: "2.0.0" },
        registry,
        declined: [{ name: "a", major: 2 }],
        now: NOW,
      }),
    ).toEqual([problem])
  })

  it("lets a release stand until its frame has passed: 90 days for a patch or minor, 180 for a major", () => {
    const judgeAt = (days: number, version: string) =>
      getFrameProblems({
        installed: { a: "1.0.0" },
        registry: { a: { latest: version, time: { [version]: getAgo(days) } } },
        declined: [],
        now: NOW,
      })
    expect(judgeAt(90, "1.0.1")).toEqual([])
    expect(judgeAt(91, "1.0.1")).toHaveLength(1)
    expect(judgeAt(180, "2.0.0")).toEqual([])
    expect(judgeAt(181, "2.0.0")).toHaveLength(1)
  })

  it("names dependencies in order, and one decline covers only its own dependency", () => {
    const late = { latest: "2.0.0", time: { "2.0.0": getAgo(200) } }
    expect(
      getFrameProblems({
        installed: { c: "1.0.0", b: "1.0.0", a: "1.0.0" },
        registry: { a: late, b: late, c: late },
        declined: [{ name: "b", major: 2 }],
        now: NOW,
      }).map((problem) => problem.slice(0, 1)),
    ).toEqual(["a", "c"])
  })

  it("measures a major from its first release, in whatever order npm lists them", () => {
    const time = { "3.1.0": getAgo(5), "3.0.1": getAgo(190), "3.0.0": getAgo(200) }
    expect(
      getFrameProblems({
        installed: { a: "2.0.0" },
        registry: { a: { latest: "3.1.0", time } },
        declined: [],
        now: NOW,
      }),
    ).toEqual([
      `a is on major 2; major 3 came out on ${getAgo(200).slice(0, 10)}, more than 180 days ago. Upgrade to it, or decline it with a reason in ${DECLINED_PATH}.`,
    ])
  })

  it("sets no deadline from a release older than the installed one, one above latest, or a major with no date", () => {
    const judge = (installed: string, latest: string, time: Record<string, string>) =>
      getFrameProblems({
        installed: { a: installed },
        registry: { a: { latest, time } },
        declined: [],
        now: NOW,
      })
    expect(judge("1.0.5", "1.0.5", { "1.0.3": getAgo(400), "1.0.5": getAgo(300) })).toEqual([])
    expect(judge("1.0.0", "1.0.0", { "1.0.0": getAgo(400), "1.5.0": getAgo(400) })).toEqual([])
    expect(judge("2.0.0", "3.0.0", { "2.0.0": getAgo(400) })).toEqual([])
    expect(judge("1.0.0-beta.1", "1.0.0", { "1.0.0": getAgo(400) })).toEqual([])
  })

  it("sets no deadline from a prerelease, a version above latest, or an unreadable date", () => {
    const registry = {
      a: {
        latest: "1.0.0",
        time: {
          "1.0.0": getAgo(900),
          "1.0.1-beta.1": getAgo(400),
          "9.0.0": getAgo(4000),
          "1.0.2": "not a date",
          created: getAgo(900),
        },
      },
      b: { latest: "next", time: { "1.0.0": getAgo(900), "2.0.0": getAgo(900) } },
    }
    expect(
      getFrameProblems({
        installed: { a: "1.0.0", b: "1.0.0", c: "1.0.0" },
        registry,
        declined: [],
        now: NOW,
      }),
    ).toEqual([])
  })
})

describe("readDeclined()", () => {
  it("reads no file as no decline, and valid entries as declines", () => {
    expect(readDeclined(undefined)).toEqual({ declined: [], problems: [] })
    const entry = { name: "a", major: 3, reason: "Major 3 drops the Node.js release we support." }
    expect(readDeclined(JSON.stringify([entry]))).toEqual({ declined: [entry], problems: [] })
  })

  it("takes major 0, and a reason of 20 characters without the space around it", () => {
    const entry = { name: "a", major: 0, reason: "x".repeat(20) }
    expect(readDeclined(JSON.stringify([entry]))).toEqual({ declined: [entry], problems: [] })
    expect(
      readDeclined(JSON.stringify([{ ...entry, reason: ` ${"x".repeat(19)} ` }])).problems,
    ).toHaveLength(1)
  })

  it("refuses a file that is not a list of complete entries, saying what to fix, and declines nothing", () => {
    expect(readDeclined("{")).toEqual({
      declined: [],
      problems: [`${DECLINED_PATH} is not JSON. Fix it, or delete it if no major is declined.`],
    })
    expect(readDeclined("{}")).toEqual({
      declined: [],
      problems: [
        `${DECLINED_PATH} must be a list of { "name", "major", "reason" } entries. Make it one.`,
      ],
    })
    expect(readDeclined("[5, []]").problems).toEqual([
      `${DECLINED_PATH}[0] must be an object with "name", "major" and "reason". Make it one.`,
      `${DECLINED_PATH}[1] must be an object with "name", "major" and "reason". Make it one.`,
    ])
    const extra = { name: "a", major: 1, reason: "A reason long enough to count.", x: 1, y: 2 }
    expect(readDeclined(JSON.stringify([extra]))).toEqual({
      declined: [],
      problems: [
        `${DECLINED_PATH}[0] has a field the check does not read: "x", "y". Remove it; the fields are name, major, reason.`,
      ],
    })
    const result = readDeclined(
      JSON.stringify([
        null,
        { name: "", major: 1.5, reason: "short", until: "x" },
        { name: "ok", major: 2, reason: "A reason long enough to count." },
      ]),
    )
    expect(result.declined).toEqual([])
    expect(result.problems).toEqual([
      `${DECLINED_PATH}[0] must be an object with "name", "major" and "reason". Make it one.`,
      `${DECLINED_PATH}[1] has a field the check does not read: "until". Remove it; the fields are name, major, reason.`,
      `${DECLINED_PATH}[1].name must name a dependency. Set it to the package name.`,
      `${DECLINED_PATH}[1].major must be the major version declined, as a whole number. Set it.`,
      `${DECLINED_PATH}[1].reason must say why the major is declined, in at least 20 characters. Write the reason.`,
    ])
  })
})

describe("getLookupPlan()", () => {
  const getFrom = (version: string, extra: Record<string, unknown> = {}) => ({
    version,
    resolved: `${PUBLIC_REGISTRY}x/-/x-${version}.tgz`,
    ...extra,
  })

  it("asks the registry about each shipped dependency installed from it, under its published name", () => {
    const plan = getLookupPlan(
      { dependencies: { b: "^1.0.0", a: "^2.0.0", foo: "npm:bar@^1.0.0" } },
      {
        packages: {
          "node_modules/a": getFrom("2.1.0"),
          "node_modules/b": getFrom("1.0.0"),
          "node_modules/foo": getFrom("1.4.0", { name: "bar" }),
        },
      },
    )
    expect(plan).toEqual({
      installed: { a: "2.1.0", b: "1.0.0", foo: "1.4.0" },
      lookup: { a: "a", b: "b", foo: "bar" },
      outside: [],
      unknown: [],
    })
    expect(Object.getPrototypeOf(plan.installed)).toBeNull()
  })

  it("names a dependency installed from git, a file, a link or another registry, and does not look it up", () => {
    const plan = getLookupPlan(
      { dependencies: { g: "github:o/g", f: "file:../f", l: "file:../l", p: "^1.0.0" } },
      {
        packages: {
          "node_modules/g": { version: "1.0.0", resolved: "git+ssh://git@github.com/o/g.git#abc" },
          "node_modules/f": { version: "1.0.0", resolved: "file:../f" },
          "node_modules/l": { resolved: "../l", link: true },
          "node_modules/p": {
            version: "1.0.0",
            resolved: "https://npm.example.com/p/-/p-1.0.0.tgz",
          },
        },
      },
    )
    expect(plan.outside).toEqual(["f", "g", "l", "p"])
    expect(plan.installed).toEqual({})
    // npm writes no resolved URL for some links.
    expect(
      getLookupPlan(
        { dependencies: { l: "file:../l" } },
        { packages: { "node_modules/l": { version: "1.0.0", link: true } } },
      ),
    ).toEqual({ installed: {}, lookup: {}, outside: ["l"], unknown: [] })
  })

  it("lists a dependency the lockfile has no version for", () => {
    const plan = getLookupPlan(
      { dependencies: { a: "^1.0.0", b: "^1.0.0" } },
      {
        packages: { "node_modules/b": { resolved: `${PUBLIC_REGISTRY}b/-/b-1.0.0.tgz` } },
      },
    )
    expect(plan.unknown).toEqual(["a", "b"])
    expect(getLookupPlan({ dependencies: { a: "^1.0.0" } }, undefined).unknown).toEqual(["a"])
    expect(getLookupPlan({ dependencies: { a: "^1.0.0" } }, {}).unknown).toEqual(["a"])
    expect(getLookupPlan({}, undefined)).toEqual({
      installed: {},
      lookup: {},
      outside: [],
      unknown: [],
    })
  })

  it("counts an entry without a resolved URL as from the registry, as npm writes it with omit-lockfile-registry-resolved", () => {
    expect(
      getLookupPlan(
        { dependencies: { a: "^1.0.0" } },
        { packages: { "node_modules/a": { version: "1.0.0" } } },
      ).installed,
    ).toEqual({ a: "1.0.0" })
  })
})

describe("the UpdateFrames check", () => {
  const judge = (value: unknown) =>
    createUpdateFramesCheck().policy(makeContext(makeJsonResult(value)))

  it("has a time limit, and passes with no problem", async () => {
    expect(createUpdateFramesCheck().timeoutMs).toBe(10 * 60_000)
    expect(await judge({ ok: true, problems: [] })).toEqual({
      outcome: "pass",
      rationale: "Update frames: every shipped dependency is within its update time frame.",
    })
  })

  it("fails on each problem, listing them", async () => {
    expect(await judge({ ok: true, problems: ["a is late.", "b is late."] })).toEqual({
      outcome: "fail",
      rationale:
        "Update frames: 2 shipped dependency problem(s). Fix each one:\n- a is late.\n- b is late.",
    })
  })

  it("names the dependencies it did not judge, passing or failing", async () => {
    const note =
      "Not judged, since they are installed from outside the npm registry and have no release dates there: g, p."
    expect(await judge({ ok: true, problems: [], outside: ["g", "p"] })).toEqual({
      outcome: "pass",
      rationale: `Update frames: every shipped dependency is within its update time frame. ${note}`,
    })
    expect(await judge({ ok: true, problems: ["a is late."], outside: ["g", "p"] })).toEqual({
      outcome: "fail",
      rationale: `Update frames: 1 shipped dependency problem(s). Fix each one:\n- a is late.\n${note}`,
    })
  })

  it("runs its script with node and reads its JSON", () => {
    const check = createUpdateFramesCheck()
    expect(check.run).toStrictEqual([
      "node",
      path.resolve(import.meta.dirname, "..", "scripts", "check-update-frames.mjs"),
    ])
    expect(check.output).toStrictEqual({ format: "json" })
  })

  it("fails with what the script printed when its output is not JSON", async () => {
    const result = await createUpdateFramesCheck().policy(
      makeContext(
        makeResult({
          output: { format: "json", success: false, error: "bad" },
          stdout: "raw npm output",
        }),
      ),
    )
    expect(result).toStrictEqual({
      outcome: "fail",
      rationale:
        "Update frames: scripts/check-update-frames.mjs output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\nraw npm output",
    })
  })

  it("fails by the script's name when it could not start", async () => {
    const result = await createUpdateFramesCheck().policy(
      makeContext(makeResult({ status: "spawn_error", spawnErrorCode: "ENOENT", spawnError: "x" })),
    )
    expect(result).toStrictEqual({
      outcome: "fail",
      rationale: "check-update-frames could not be spawned (ENOENT): x. Is it installed?",
    })
  })

  it("is degraded by its own name when it runs out of time", async () => {
    const result = await createUpdateFramesCheck().policy(
      makeContext(makeResult({ status: "timed_out" })),
    )
    expect(result.outcome).toBe("warn")
    expect(result.rationale).toContain("environment:UpdateFrames:")
    expect(result.rationale).toContain(
      "UpdateFrames ran for its limit of 10 minutes and was stopped.",
    )
  })

  it("names the GitHub Actions it did not judge", async () => {
    expect(
      await judge({ ok: true, problems: [], unjudgedActions: ["a@v1", "b@v2"] }),
    ).toStrictEqual({
      outcome: "pass",
      rationale:
        "Update frames: every shipped dependency is within its update time frame. GitHub Actions not judged, since there is no release date to measure: a@v1; b@v2.",
    })
  })

  it("degrades when the registry could not be asked, never passing", async () => {
    expect(LOOKUP_CODE).toBe("lookup")
    const result = await judge({ ok: false, error: "The npm registry did not say." })
    expect(result.outcome).toBe("warn")
    expect(result.rationale).toContain("environment:UpdateFrames:lookup")
    expect(result.rationale).toContain("Update frames: The npm registry did not say.")
  })
})
