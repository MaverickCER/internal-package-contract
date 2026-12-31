import { describe, expect, it } from "vitest"
import { getActionPins, getActionProblems, getLookupReleases } from "../scripts/action-pins.mjs"

// The exact `gh` calls, what counts as a pin and a release, and the order problems are printed in.

const SHA = "3d3c42e5aac5ba805825da76410c181273ba90b1"
const NOW = Date.parse("2027-01-01T00:00:00Z")

describe("getActionPins()", () => {
  const getNames = (...targets: string[]) =>
    getActionPins([
      { file: "w.yml", text: targets.map((target) => `- uses: ${target}\n`).join("") },
    ]).map(({ name, ref, version }) => ({ name, ref, version }))

  it("leaves a local action and a Docker image out, also when they name a ref", () => {
    expect(getNames("./a/b@v1.0.0", "docker://ghcr.io/a/b@v1.0.0")).toEqual([])
  })

  it("leaves out a target with no ref, or with no repository", () => {
    expect(getNames("actions/checkout", "checkout@v1.0.0")).toEqual([])
  })

  it("keeps an action whose path ends as a local or Docker target starts", () => {
    expect(getNames("a/b@./", "a/b@docker://")).toEqual([
      { name: "a/b", ref: "./", version: undefined },
      { name: "a/b", ref: "docker://", version: undefined },
    ])
  })
})

describe("getLookupReleases()", () => {
  const getFound = (list: Partial<Answer>, latest: Partial<Answer> = {}) =>
    getLookupReleases(["a/b"], (args) => ({
      status: 0,
      stdout: "",
      stderr: "",
      ...(args[1] === "repos/a/b/releases/latest" ? latest : list),
    }))
  type Answer = { status: number | null; stdout: string }
  const at = "2026-06-01T00:00:00Z"
  const RELEASES = JSON.stringify([{ tag: "v1.0.0", at }])

  it("asks GitHub for the releases that are neither drafts nor prereleases, and for the latest", () => {
    const calls: string[][] = []
    getLookupReleases(["a/b"], (args) => {
      calls.push(args)
      return { status: 0, stdout: "[]", stderr: "" }
    })
    expect(calls).toEqual([
      [
        "api",
        "repos/a/b/releases?per_page=100",
        "--jq",
        "[.[] | select(.draft | not) | select(.prerelease | not) | {tag: .tag_name, at: .published_at}]",
      ],
      ["api", "repos/a/b/releases/latest", "--jq", ".tag_name"],
    ])
  })

  it("names an action whose answer is not a list as one GitHub could not answer for", () => {
    for (const stdout of ["", "{", "{}", "null"])
      expect(getFound({ stdout })).toEqual({ registry: {}, none: [], failed: ["a/b"] })
    expect(getFound({ status: 1, stdout: RELEASES }, { stdout: "v1.0.0" }).failed).toEqual(["a/b"])
  })

  it("needs both a latest release and a dated one, and leaves out a release with no date", () => {
    const undated = JSON.stringify([
      { tag: "v1.0.0", at },
      { tag: "v2.0.0", at: null },
    ])
    expect(getFound({ stdout: undated }, { stdout: "v2.0.0\n" })).toEqual({
      registry: { "a/b": { latest: "2.0.0", time: { "1.0.0": at } } },
      none: [],
      failed: [],
    })
    const none = { registry: {}, none: ["a/b"], failed: [] }
    expect(getFound({ stdout: RELEASES }, { stdout: "nightly" })).toEqual(none)
    expect(getFound({ stdout: RELEASES }, { status: 1, stdout: "v1.0.0" })).toEqual(none)
    expect(getFound({ stdout: "[]" }, { stdout: "v1.0.0" })).toEqual(none)
  })
})

describe("getActionProblems()", () => {
  it("prints actions by name, then by version, each with its workflows in order, and skips an unnamed release", () => {
    const pins = getActionPins([
      {
        file: "z.yml",
        text: `- uses: b/b@${SHA} # v1.0.0\n- uses: a/a@${SHA} # v1.1.0\n- uses: a/a@${SHA}\n`,
      },
      { file: "y.yml", text: `- uses: a/a@${SHA} # v1.0.0\n- uses: b/b@${SHA} # v1.0.0\n` },
    ])
    const entry = { latest: "1.2.0", time: { "1.2.0": "2026-01-01T00:00:00Z" } }
    const getLine = (name: string, version: string, files: string) =>
      `GitHub Action ${name} is at ${version}; 1.2.0 came out on 2026-01-01, more than 90 days ago. Upgrade to it. Pin ${name} to the commit of v1.2.0 in ${files} (\`uses: ${name}@<commit> # v1.2.0\`), then run the workflows.`
    expect(
      getActionProblems({
        pins,
        registry: { "a/a": entry, "b/b": entry },
        declined: [],
        now: NOW,
      }),
    ).toEqual([
      getLine("a/a", "1.0.0", "y.yml"),
      getLine("a/a", "1.1.0", "z.yml"),
      getLine("b/b", "1.0.0", "y.yml, z.yml"),
    ])
  })
})
