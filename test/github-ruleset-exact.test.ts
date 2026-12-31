import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { mergeRequiredRules } from "../scripts/github-repo.mjs"
import { applyRulesetPlan, planRuleset } from "../scripts/github/ruleset.mjs"
import type { GhResult } from "../scripts/github/ruleset.mjs"
import { getEmptyHooksPath } from "./support.js"

const API = "repos/acme/widgets"
const LIST = `api ${API}/rulesets`
const { rules: REQUIRED, changes: ADDED } = mergeRequiredRules([])

/** A stand-in for `gh` that answers from a table and records each call's arguments and input. */
function getClient(answers: Record<string, Partial<GhResult>>) {
  const calls: [string, string | undefined][] = []
  const table: Record<string, Partial<GhResult>> = {
    "--version": {},
    "auth status": {},
    [`api ${API} --jq .default_branch`]: { stdout: "main\n" },
    ...answers,
  }
  const gh = (args: string[], input?: string): GhResult => {
    calls.push([args.join(" "), input])
    const answer = table[args.join(" ")] ?? { status: 1, stderr: " HTTP 404\n" }
    return { status: 0, stdout: "", stderr: "", ...answer }
  }
  return { client: { gh }, calls }
}
const getPlan = (answers: Record<string, Partial<GhResult>>) => {
  const { client, calls } = getClient(answers)
  const resolve = () => ({ owner: "acme", repo: "widgets" })
  return { plan: planRuleset({ client, cwd: "/x", resolve }), calls }
}
const getRuleset = (over: object) => ({
  stdout: JSON.stringify({
    id: 7,
    enforcement: "active",
    conditions: { ref_name: { include: ["refs/heads/main"] } },
    rules: REQUIRED,
    ...over,
  }),
})
const PLACE = { ok: true, owner: "acme", repo: "widgets", defaultBranch: "main" }
const CREATE = {
  ...PLACE,
  action: "create",
  endpoint: `${API}/rulesets`,
  body: {
    name: "protect-default-branch",
    target: "branch",
    enforcement: "active",
    conditions: { ref_name: { include: ["~DEFAULT_BRANCH"], exclude: [] } },
    rules: REQUIRED,
  },
  changes: ADDED,
  summary: "",
}

describe("planRuleset", () => {
  it("plans a new ruleset when GitHub lists none, or answers with something else", () => {
    for (const stdout of ["[]", "", "not json", "{}"])
      expect(getPlan({ [LIST]: { stdout } }).plan, stdout).toEqual(CREATE)
  })

  it("passes over a ruleset for tags, one it cannot read and one for another branch", () => {
    const listed = [
      { id: 1, target: "tag" },
      { id: 2, target: "branch" },
      { id: 3, target: "branch" },
      { id: 4, target: "branch" },
      { id: 7, target: "branch" },
      { id: 8, target: "branch" },
    ]
    const { plan, calls } = getPlan({
      [LIST]: { stdout: JSON.stringify(listed) },
      [`${LIST}/1`]: getRuleset({ id: 1 }),
      [`${LIST}/2`]: { ...getRuleset({ id: 2 }), status: 1 },
      [`${LIST}/3`]: { stdout: "not json" },
      [`${LIST}/4`]: getRuleset({ id: 4, conditions: { ref_name: { include: ["refs/heads/x"] } } }),
      [`${LIST}/7`]: getRuleset({}),
      [`${LIST}/8`]: getRuleset({ id: 8 }),
    })
    expect(plan).toEqual({
      ...PLACE,
      action: "none",
      changes: [],
      summary:
        "GitHub branch protection (acme/widgets#main already requires deletion, force-push and PR protection, the contract check, and resolved review threads)",
    })
    expect(calls.slice(4).map(([args]) => args)).toEqual(
      [2, 3, 4, 7].map((id) => `${LIST}/${String(id)}`),
    )
  })

  it.each([
    ["a rule is missing", "active", REQUIRED.slice(1), ADDED.slice(0, 1), ADDED.slice(0, 1)],
    ["it is off", "disabled", REQUIRED, ["reactivate it"], ["reactivated it"]],
    [
      "it is off and has no rules",
      "disabled",
      undefined,
      [...ADDED, "reactivate it"],
      [...ADDED, "reactivated it"],
    ],
  ])("updates a ruleset in place when %s", (_when, enforcement, rules, changes, done) => {
    const { plan } = getPlan({
      [LIST]: { stdout: '[{"id":7,"target":"branch"}]' },
      [`${LIST}/7`]: getRuleset({ enforcement, rules }),
    })
    expect(plan).toEqual({
      ...PLACE,
      action: "update",
      endpoint: `${API}/rulesets/7`,
      body: { enforcement: "active", rules: mergeRequiredRules(rules ?? []).rules },
      changes,
      summary: done.join(", "),
    })
  })

  it("gives the reason without the line end gh prints after it", () => {
    expect(
      getPlan({ [`api ${API} --jq .default_branch`]: { status: 1, stderr: "no\n" } }).plan,
    ).toEqual({
      ok: false,
      skipped: "GitHub branch protection (could not read repos/acme/widgets: no)",
    })
    expect(getPlan({}).plan).toEqual({
      ok: false,
      skipped: "GitHub branch protection (could not list rulesets: HTTP 404)",
    })
  })

  describe("in a repository", () => {
    let cwd: string
    beforeEach(() => {
      cwd = mkdtempSync(path.join(tmpdir(), "ipc-ruleset-origin-"))
    })
    afterEach(() => rmSync(cwd, { recursive: true, force: true }))

    it("reads which one it is from origin", () => {
      const git = (...args: string[]) =>
        execFileSync("git", ["-c", `core.hooksPath=${getEmptyHooksPath()}`, ...args], { cwd })
      git("init", "-q")
      git("remote", "add", "origin", "git@github.com:acme/widgets.git")
      const { client } = getClient({ [LIST]: { stdout: "[]" } })
      expect(planRuleset({ client, cwd })).toEqual(CREATE)
    })
  })
})

describe("applyRulesetPlan", () => {
  const UPDATE = {
    ...PLACE,
    ok: true as const,
    action: "update" as const,
    endpoint: `${API}/rulesets/7`,
    body: { enforcement: "active", rules: [] },
    changes: ["add deletion", "reactivate it"],
    summary: "add deletion, reactivated it",
  }
  const NEW = { ...UPDATE, action: "create" as const, endpoint: `${API}/rulesets`, summary: "" }

  it("sends nothing when nothing is missing", () => {
    const { client, calls } = getClient({})
    const plan = { ...UPDATE, action: "none" as const, summary: "it is complete" }
    expect(applyRulesetPlan(plan, client)).toEqual({ skipped: "it is complete" })
    expect(applyRulesetPlan({ ok: false, skipped: "no gh" }, client)).toEqual({ skipped: "no gh" })
    expect(calls).toEqual([])
  })

  it.each([
    [NEW, "create the protect-default-branch ruleset on", `POST ${API}/rulesets`],
    [UPDATE, "update the ruleset on", `PUT ${API}/rulesets/7`],
  ])("says on a dry run what it would send ($action)", (plan, what, request) => {
    const { client, calls } = getClient({})
    expect(applyRulesetPlan(plan, client, { dryRun: true })).toEqual({
      done: `GitHub branch protection (dry run, nothing sent): would ${what} acme/widgets#main: add deletion, reactivate it. Request ${request}: {"enforcement":"active","rules":[]}`,
    })
    expect(calls).toEqual([])
  })

  it.each([
    [
      NEW,
      `api -X POST ${API}/rulesets --input -`,
      "created a ruleset on acme/widgets#main (deletion, force-push, PR-required, the contract check, resolved review threads)",
      "creating a ruleset",
    ],
    [
      UPDATE,
      `api -X PUT ${API}/rulesets/7 --input -`,
      "add deletion, reactivated it on acme/widgets#main's existing ruleset",
      "updating the ruleset",
    ],
  ])(
    "sends the request and says what it did, or why it could not ($action)",
    (plan, call, done, what) => {
      const { client, calls } = getClient({ [call]: {} })
      expect(applyRulesetPlan(plan, client)).toEqual({ done: `GitHub branch protection: ${done}` })
      expect(calls).toEqual([[call, '{"enforcement":"active","rules":[]}']])
      expect(applyRulesetPlan(plan, getClient({}).client)).toEqual({
        skipped: `GitHub branch protection (${what} failed: HTTP 404)`,
      })
    },
  )
})
