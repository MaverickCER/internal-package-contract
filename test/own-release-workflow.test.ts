import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { parse } from "yaml"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const WORKFLOW = parse(readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8")) as {
  on: Record<string, unknown>
  permissions: Record<string, string>
  jobs: {
    release: {
      steps: {
        name?: string
        id?: string
        if?: string
        run?: string
        env?: Record<string, string>
      }[]
    }
  }
}
const STEPS = WORKFLOW.jobs.release.steps
const getIndex = (name: string): number => STEPS.findIndex((step) => step.name === name)

describe("this repository's own release.yml", () => {
  it("tags only after proving a passing contract run on the same tree", () => {
    const attest = getIndex("Require a passing contract run on this tree")
    const tag = getIndex("Tag the released version")
    expect(attest).toBeGreaterThan(-1)
    expect(tag).toBeGreaterThan(attest)
    expect(STEPS[attest]?.if).toBe("steps.version.outputs.tag != ''")
    expect(STEPS[tag]?.if).toBe("steps.version.outputs.tag != ''")
    expect(STEPS[attest]?.env?.["GATES_JQ"]).toContain(
      'select(.name == "contract" and .conclusion == "success")',
    )
    expect(STEPS[attest]?.env?.["GATES_JQ"]).toContain(
      'select(.name == "contract" or .name == "required" or .name == "self-check")',
    )
    expect(STEPS[attest]?.env?.["GATES_JQ"]).toContain(
      'select(.name != "contract" and .conclusion != "success")',
    )
    expect(STEPS[attest]?.env?.["GATES_JQ"]).toContain(
      'if $c > 0 and $bad == 0 then "pass" else "no" end',
    )
    expect(STEPS[attest]?.run).toContain('--jq "$GATES_JQ"')
    expect(STEPS[attest]?.run).toContain("exit 1")
  })

  it("decides the version to tag only when nothing is left to version", () => {
    const version = STEPS.find((step) => step.id === "version")
    expect(version?.if).toBe("steps.changesets.outputs.hasChangesets != 'true'")
    expect(getIndex("Find the version to tag")).toBeLessThan(
      getIndex("Require a passing contract run on this tree"),
    )
  })

  it("runs on a push to main, and when CI calls it once the contract has passed; never on workflow_run", () => {
    expect(Object.keys(WORKFLOW.on).sort()).toEqual(["push", "workflow_call"])
    expect(WORKFLOW.on["push"]).toEqual({ branches: ["main"] })
    expect(WORKFLOW.on["workflow_call"]).toEqual({
      inputs: {
        "tag-only": {
          description: expect.any(String),
          type: "boolean",
          default: false,
        },
      },
    })
  })

  it("versions and tags only for a push to this repository's main", () => {
    // A called run carries its caller's event: CI calls this only for a push to main.
    expect((WORKFLOW.jobs.release as { if?: string }).if).toBe("github.event_name == 'push'")
  })

  it("opens the Version Packages pull request only on its own push run, not when CI calls it to tag", () => {
    const changesets = STEPS.find((step) => step.id === "changesets")
    expect(changesets?.if).toBe("github.event_name == 'push' && !inputs.tag-only")
  })

  it("reads at the top level and writes only in the release job, which also reads workflow runs", () => {
    expect(WORKFLOW.permissions).toEqual({ contents: "read" })
    expect((WORKFLOW.jobs.release as { permissions?: Record<string, string> }).permissions).toEqual(
      {
        contents: "write",
        "pull-requests": "write",
        actions: "read",
      },
    )
  })
})

describe("this repository's own release.yml target commit", () => {
  const text = readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8")
  it("checks out and tags the pushed commit, read from github.sha, never from another run's event", () => {
    expect(text).toContain("TARGET_SHA: ${{ github.sha }}")
    expect(text).not.toContain("github.event.workflow_run")
    const tagging = text.slice(text.indexOf("- name: Require a passing contract run on this tree"))
    expect(tagging).not.toContain("$GITHUB_SHA")
    expect(tagging).toContain('git tag "$VERSION" "$TARGET_SHA"')
  })
})

describe("CI calls the release once its gates pass on main", () => {
  const ci = parse(readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8")) as {
    jobs: Record<
      string,
      {
        uses?: string
        needs?: string | string[]
        if?: string
        with?: Record<string, unknown>
        permissions?: Record<string, string>
      }
    >
  }
  const callers = Object.entries(ci.jobs).filter(
    ([, job]) => job.uses === "./.github/workflows/release.yml",
  )

  it("has one job that calls release.yml, after self-check, only for a passing push to main", () => {
    expect(callers.map(([name]) => name)).toEqual(["release"])
    const job = ci.jobs["release"]
    expect(job?.needs).toEqual(["self-check"])
    expect(job?.if).toBe(
      "github.event_name == 'push' && github.ref == 'refs/heads/main' && needs.self-check.result == 'success'",
    )
    expect(job?.with).toEqual({ "tag-only": true })
  })

  it("grants the called jobs no more than they declare: the release job's writes and publish's id-token", () => {
    expect(ci.jobs["release"]?.permissions).toEqual({
      contents: "write",
      "pull-requests": "write",
      actions: "read",
      "id-token": "write",
    })
  })
})

describe("this repository's own release.yml npm publish", () => {
  const text = readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8")
  const parsed = parse(text) as {
    jobs: Record<
      string,
      {
        if?: string
        needs?: string | string[]
        permissions?: Record<string, string>
        outputs?: Record<string, string>
        steps: { run?: string; uses?: string; with?: Record<string, unknown> }[]
      }
    >
  }
  const gate = "needs.release.outputs.new-tag != '' && vars.NPM_PUBLISH == 'true'"

  it("exposes the tag the release job created, empty when it made none", () => {
    expect(parsed.jobs["release"]?.outputs?.["new-tag"]).toBe("${{ steps.tag.outputs.new-tag }}")
  })

  it("publishes only for a new tag and only once the owner sets NPM_PUBLISH", () => {
    expect(parsed.jobs["publish"]?.needs).toBe("release")
    expect(parsed.jobs["publish"]?.if).toBe(gate)
    expect(parsed.jobs["verify-npm"]?.if).toBe(gate)
  })

  it("gives the publish job only contents read and id-token write, and no token secret", () => {
    expect(parsed.jobs["publish"]?.permissions).toEqual({ contents: "read", "id-token": "write" })
    expect(parsed.jobs["verify-npm"]?.permissions).toEqual({ contents: "read" })
    expect(text).not.toMatch(/NPM_TOKEN|NODE_AUTH_TOKEN/u)
  })

  it("checks out the tagged commit without credentials and publishes with provenance", () => {
    const publish = parsed.jobs["publish"]
    const checkout = publish?.steps.find((step) => step.uses?.startsWith("actions/checkout@"))
    expect(checkout?.with).toEqual({
      ref: "${{ needs.release.outputs.new-tag }}",
      "persist-credentials": false,
    })
    const node = publish?.steps.find((step) => step.uses?.startsWith("actions/setup-node@"))
    expect(node?.with?.["registry-url"]).toBe("https://registry.npmjs.org")
    expect(publish?.steps.map((step) => step.run)).toContain(
      "npm publish --provenance --access public --ignore-scripts",
    )
    expect(publish?.steps.map((step) => step.run)).toContain("npm install -g npm@11.21.0")
    for (const step of publish?.steps ?? []) {
      if (step.uses) expect(step.uses).toMatch(/@[0-9a-f]{40}$/u)
    }
  })

  it("cites the first-party trusted publishing page with its read date", () => {
    expect(text).toContain("https://docs.npmjs.com/trusted-publishers, read\n  # 2026-12-23")
    expect(text).toContain("npm CLI version 11.5.1 or later")
  })

  it("installs the version from the registry in an empty project, retrying for five minutes", () => {
    const run = parsed.jobs["verify-npm"]?.steps.map((step) => step.run ?? "").join("\n") ?? ""
    expect(parsed.jobs["verify-npm"]?.needs).toEqual(["release", "publish"])
    expect(run).toContain('"@maverickcer/internal-package-contract@$VERSION"')
    expect(run).toContain("deadline=$((SECONDS + 300))")
    expect(run).toContain("Check the publish job")
    expect(run).toContain('"$cli" --help')
    expect(run).toContain('"$cli" init --name verify-demo --dry-run')
  })
})
