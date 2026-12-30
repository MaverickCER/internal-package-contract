import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  RULESET_NAME,
  applyRulesetPlan,
  describeRulesetDryRun,
  planRuleset,
} from "../scripts/github/ruleset.mjs"
import type { GhResult } from "../scripts/github/ruleset.mjs"
import { run } from "../scripts/init/existing.mjs"

type Call = { args: string[]; input?: string }

/** A stand-in for `gh`: answers from a table, records every call, and never opens a connection. */
function stubClient(answers: Record<string, Partial<GhResult>>) {
  const calls: Call[] = []
  return {
    calls,
    client: {
      gh: (args: string[], input?: string): GhResult => {
        calls.push({ args, ...(input === undefined ? {} : { input }) })
        const key = args.join(" ")
        const answer = answers[key] ?? { status: 1, stderr: `no answer for ${key}` }
        return { status: 0, stdout: "", stderr: "", ...answer }
      },
    },
  }
}
const getWrites = (calls: Call[]): Call[] => calls.filter((call) => call.args.includes("-X"))
const resolve = () => ({ owner: "acme", repo: "widgets" })
const BASE = {
  "--version": { status: 0 },
  "auth status": { status: 0 },
  "api repos/acme/widgets --jq .default_branch": { stdout: "main\n" },
}
const COMPLETE_RULES = [
  { type: "deletion" },
  { type: "non_fast_forward" },
  { type: "pull_request", parameters: { required_review_thread_resolution: true } },
  {
    type: "required_status_checks",
    parameters: {
      strict_required_status_checks_policy: true,
      required_status_checks: [{ context: "contract" }, { context: "required" }],
    },
  },
]

describe("planRuleset", () => {
  it("plans a new ruleset with every required rule when none guards the branch", () => {
    const { client } = stubClient({ ...BASE, "api repos/acme/widgets/rulesets": { stdout: "[]" } })
    const plan = planRuleset({ client, cwd: "/x", resolve })
    expect(plan).toMatchObject({
      ok: true,
      action: "create",
      endpoint: "repos/acme/widgets/rulesets",
    })
    if (!plan.ok) throw new Error("unreachable")
    expect(plan.body).toMatchObject({
      name: RULESET_NAME,
      target: "branch",
      enforcement: "active",
      conditions: { ref_name: { include: ["~DEFAULT_BRANCH"] } },
    })
    expect(plan.body?.rules.map((rule) => rule.type)).toEqual([
      "deletion",
      "non_fast_forward",
      "pull_request",
      "required_status_checks",
    ])
  })

  it("updates a disabled ruleset in place and keeps the rules it has", () => {
    const { client } = stubClient({
      ...BASE,
      "api repos/acme/widgets/rulesets": { stdout: '[{"id":7,"target":"branch"}]' },
      "api repos/acme/widgets/rulesets/7": {
        stdout: JSON.stringify({
          id: 7,
          enforcement: "disabled",
          conditions: { ref_name: { include: ["~DEFAULT_BRANCH"] } },
          rules: COMPLETE_RULES,
        }),
      },
    })
    const plan = planRuleset({ client, cwd: "/x", resolve })
    expect(plan).toMatchObject({
      ok: true,
      action: "update",
      endpoint: "repos/acme/widgets/rulesets/7",
      changes: ["reactivate it"],
    })
  })

  it("plans nothing when the ruleset is active and complete", () => {
    const { client } = stubClient({
      ...BASE,
      "api repos/acme/widgets/rulesets": { stdout: '[{"id":7,"target":"branch"}]' },
      "api repos/acme/widgets/rulesets/7": {
        stdout: JSON.stringify({
          id: 7,
          enforcement: "active",
          conditions: { ref_name: { include: ["~ALL"] } },
          rules: COMPLETE_RULES,
        }),
      },
    })
    expect(planRuleset({ client, cwd: "/x", resolve })).toMatchObject({ ok: true, action: "none" })
  })

  it.each([
    ["gh is missing", { "--version": { status: 1 } }, "gh CLI not found"],
    ["gh is signed out", { "auth status": { status: 1 } }, "not authenticated"],
    [
      "the repository cannot be read",
      { "api repos/acme/widgets --jq .default_branch": { status: 1, stderr: "HTTP 404" } },
      "could not read repos/acme/widgets: HTTP 404",
    ],
    [
      "the rulesets cannot be listed",
      { "api repos/acme/widgets/rulesets": { status: 1, stderr: "HTTP 403" } },
      "could not list rulesets: HTTP 403",
    ],
  ])("skips, and says why, when %s", (_name, override, reason) => {
    const { client } = stubClient({
      ...BASE,
      "api repos/acme/widgets/rulesets": { stdout: "[]" },
      ...override,
    })
    const plan = planRuleset({ client, cwd: "/x", resolve })
    expect(plan).toMatchObject({ ok: false })
    expect(plan.ok ? "" : plan.skipped).toContain(reason)
  })

  it("skips when origin is not a GitHub repository", () => {
    const { client } = stubClient(BASE)
    const plan = planRuleset({ client, cwd: "/x", resolve: () => undefined })
    expect(plan).toEqual({
      ok: false,
      skipped: "GitHub branch protection (origin remote is not a recognizable GitHub URL)",
    })
  })
})

describe("applyRulesetPlan", () => {
  const listed = { ...BASE, "api repos/acme/widgets/rulesets": { stdout: "[]" } }

  it("sends nothing on a dry run and prints the request it would send", () => {
    const { client, calls } = stubClient(listed)
    const plan = planRuleset({ client, cwd: "/x", resolve })
    const outcome = applyRulesetPlan(plan, client, { dryRun: true })
    expect(getWrites(calls)).toEqual([])
    expect(outcome).toMatchObject({ done: expect.stringContaining("dry run, nothing sent") })
    expect("done" in outcome && outcome.done).toContain("POST repos/acme/widgets/rulesets")
    expect("done" in outcome && outcome.done).toContain('"required_review_thread_resolution":true')
  })

  it("posts the new ruleset when it is not a dry run", () => {
    const { client, calls } = stubClient({
      ...listed,
      "api -X POST repos/acme/widgets/rulesets --input -": { status: 0 },
    })
    const outcome = applyRulesetPlan(planRuleset({ client, cwd: "/x", resolve }), client)
    expect(outcome).toMatchObject({ done: expect.stringContaining("created a ruleset") })
    expect(getWrites(calls)).toHaveLength(1)
    expect(JSON.parse(getWrites(calls)[0]?.input ?? "{}")).toMatchObject({ name: RULESET_NAME })
  })

  it("reports a failed write as skipped, with the reason", () => {
    const { client } = stubClient({
      ...listed,
      "api -X POST repos/acme/widgets/rulesets --input -": { status: 1, stderr: "HTTP 422" },
    })
    const outcome = applyRulesetPlan(planRuleset({ client, cwd: "/x", resolve }), client)
    expect(outcome).toEqual({
      skipped: "GitHub branch protection (creating a ruleset failed: HTTP 422)",
    })
  })

  it("describeRulesetDryRun names the skip when the plan cannot be made", () => {
    const { client } = stubClient({ "--version": { status: 1 } })
    expect(describeRulesetDryRun(client, "/x", resolve)).toContain("gh CLI not found")
  })
})

describe("init --github --dry-run", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-ruleset-init-"))
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "@acme/widgets" }))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it("prints the ruleset request through the injected client and makes no write", () => {
    const out: string[] = []
    const { client, calls } = stubClient({
      ...BASE,
      "api repos/acme/widgets/rulesets": { stdout: "[]" },
    })
    const status = run({
      argv: ["--dry-run", "--github", "--owner", "acme", "--spec", "file:/x"],
      cwd: dir,
      io: { writeOut: (text) => out.push(text), writeError: (text) => out.push(text) },
      hooks: {
        packageRoot: path.resolve(import.meta.dirname, ".."),
        capture: (_command, args) =>
          args[0] === "remote"
            ? { status: 0, stdout: "git@github.com:acme/widgets.git" }
            : { status: 0, stdout: "" },
        github: client,
      },
    })
    expect(status).toBe(0)
    expect(out.join("")).toContain("would create the protect-default-branch ruleset")
    expect(out.join("")).toContain("dry run: nothing was changed.")
    expect(getWrites(calls)).toEqual([])
  })
})
