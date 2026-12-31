// A package that installs this one from the npm registry pins the reusable workflows to the commit the release's tag
// names, since its lockfile records a version, not a commit. These tests cover reading that version, asking GitHub
// for the tag's commit, and PinConsistency's offline checks of such a package.
import { spawnSync } from "node:child_process"
import { describe, expect, it, vi } from "vitest"
import {
  RELEASE_REPOSITORY,
  getRegistryVersion,
  releaseCommit,
  tagCommit,
} from "../scripts/init-lib.mjs"
import { checkPins, getIsRegistryDependency } from "../scripts/pin-consistency.mjs"

vi.mock("node:child_process", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:child_process")>()
  return { ...original, spawnSync: vi.fn(original.spawnSync) }
})

const SHA = "a".repeat(40)
const TAG_SHA = "b".repeat(40)
const getRegistryLock = (version = "0.22.0") =>
  JSON.stringify({
    packages: {
      "node_modules/@maverickcer/internal-package-contract": {
        version,
        resolved: `https://registry.npmjs.org/internal-package-contract/-/internal-package-contract-${version}.tgz`,
      },
    },
  })
const GIT_LOCK = JSON.stringify({
  packages: {
    "node_modules/@maverickcer/internal-package-contract": {
      version: "0.21.0",
      resolved: `git+ssh://git@github.com/MaverickCER/internal-package-contract.git#${SHA}`,
    },
  },
})

describe("getRegistryVersion", () => {
  it("reads the version only for an install from the npm registry", () => {
    expect(getRegistryVersion(getRegistryLock())).toBe("0.22.0")
    expect(getRegistryVersion(GIT_LOCK)).toBeUndefined()
    expect(getRegistryVersion(undefined)).toBeUndefined()
    expect(getRegistryVersion("not json")).toBeUndefined()
    expect(getRegistryVersion(JSON.stringify({ packages: {} }))).toBeUndefined()
  })
})

describe("tagCommit", () => {
  const answer = (status: number | null, stdout: string) => {
    const calls: (readonly string[])[] = []
    const getGit = (args: readonly string[]) => {
      calls.push(args)
      return { status, stdout }
    }
    return { calls, git: getGit }
  }

  it("asks for the release tag and its peeled form, and prefers the commit an annotated tag names", () => {
    const { calls, git } = answer(
      0,
      `${SHA}\trefs/tags/v0.22.0\n${TAG_SHA}\trefs/tags/v0.22.0^{}\n`,
    )
    expect(tagCommit("0.22.0", git)).toBe(TAG_SHA)
    expect(calls).toEqual([
      ["ls-remote", "--", RELEASE_REPOSITORY, "refs/tags/v0.22.0", "refs/tags/v0.22.0^{}"],
    ])
  })

  it("takes a lightweight tag's own commit", () => {
    expect(tagCommit("0.22.0", answer(0, `${SHA}\trefs/tags/v0.22.0\n`).git)).toBe(SHA)
  })

  it("answers undefined when git fails, the tag is absent, or the version names no release", () => {
    expect(tagCommit("0.22.0", answer(128, "").git)).toBeUndefined()
    expect(tagCommit("0.22.0", answer(null, "").git)).toBeUndefined()
    expect(tagCommit("0.22.0", answer(0, "").git)).toBeUndefined()
    expect(tagCommit("0.22.0", answer(128, `${SHA}\trefs/tags/v0.22.0\n`).git)).toBeUndefined()
    expect(tagCommit("0.22.0", answer(0, `${SHA}0\trefs/tags/v0.22.0\n`).git)).toBeUndefined()
    expect(tagCommit("0.22.0", answer(0, `0${SHA}\trefs/tags/v0.22.0\n`).git)).toBeUndefined()
  })

  it("reads the line of the tag it asked for, whatever else git lists", () => {
    const listed = `${TAG_SHA}\trefs/tags/v0.22.0-rc\n${SHA}\trefs/tags/v0.22.0\n`
    expect(tagCommit("0.22.0", answer(0, listed).git)).toBe(SHA)
  })

  it("asks git itself, for at most thirty seconds", () => {
    const answered = { status: 0, stdout: `${SHA}\trefs/tags/v0.22.0\n` }
    // @ts-expect-error: the fake answers with the fields this package reads
    vi.mocked(spawnSync).mockReturnValueOnce(answered)
    expect(tagCommit("0.22.0")).toBe(SHA)
    expect(spawnSync).toHaveBeenCalledWith(
      "git",
      [
        "ls-remote",
        "--",
        "https://github.com/MaverickCER/internal-package-contract.git",
        "refs/tags/v0.22.0",
        "refs/tags/v0.22.0^{}",
      ],
      { encoding: "utf8", timeout: 30_000 },
    )
    expect(tagCommit("0.22.0", answer(0, `short\trefs/tags/v0.22.0\n`).git)).toBeUndefined()
    const never = answer(0, `${SHA}\trefs/tags/v0.22.0\n`)
    for (const version of ["latest", "0.22", "0.22.0;id", "--upload-pack=x"])
      expect(tagCommit(version, never.git), version).toBeUndefined()
    expect(never.calls).toEqual([])
  })
})

describe("releaseCommit", () => {
  it("uses the lockfile's commit for a git dependency and asks for the tag only for an npm install", () => {
    const asked: string[] = []
    const getLookup = (version: string) => {
      asked.push(version)
      return TAG_SHA
    }
    expect(releaseCommit(GIT_LOCK, getLookup)).toBe(SHA)
    expect(releaseCommit(getRegistryLock(), getLookup)).toBe(TAG_SHA)
    expect(releaseCommit(undefined, getLookup)).toBeUndefined()
    expect(asked).toEqual(["0.22.0"])
  })
})

describe("PinConsistency for an install from npm", () => {
  const getManifest = (spec = "^0.22.0") =>
    JSON.stringify({ devDependencies: { "@maverickcer/internal-package-contract": spec } })
  const getWorkflow = (ref: string, comment = "v0.22.0") =>
    `jobs:\n  r:\n    uses: MaverickCER/internal-package-contract/.github/workflows/release-npm-changesets.yml@${ref}${comment === "" ? "" : ` # ${comment}`}\n`

  it("tells a registry range from a git or file dependency", () => {
    for (const spec of [
      "^0.22.0",
      "~0.22.0",
      "0.22.0",
      ">=0.22.0",
      "npm:internal-package-contract@^0.22.0",
    ])
      expect(getIsRegistryDependency(getManifest(spec)), spec).toBe(true)
    for (const spec of [
      "github:MaverickCER/internal-package-contract#v0.22.0",
      "file:../ipc",
      "latest",
    ])
      expect(getIsRegistryDependency(getManifest(spec)), spec).toBe(false)
    expect(getIsRegistryDependency("{")).toBe(false)
  })

  it("passes one commit across the workflows, each named for the installed release", () => {
    expect(
      checkPins({
        packageJson: getManifest(),
        lockfile: getRegistryLock(),
        workflows: [
          { file: ".github/workflows/release.yml", text: getWorkflow(SHA) },
          { file: ".github/workflows/ci.yml", text: getWorkflow(SHA) },
        ],
      }),
    ).toEqual({ applies: true, problems: [] })
  })

  it("names each disagreement with the command that fixes it", () => {
    expect(
      checkPins({
        packageJson: getManifest(),
        lockfile: getRegistryLock(),
        workflows: [
          { file: "a.yml", text: getWorkflow(SHA, "v0.21.0") },
          { file: "b.yml", text: getWorkflow(TAG_SHA) },
          { file: "c.yml", text: getWorkflow("v0", "") },
        ],
      }).problems,
    ).toEqual([
      "a.yml:3: comment says v0.21.0 but package-lock.json installed v0.22.0. Run `internal-package-contract upgrade v0.22.0` to pin v0.22.0.",
      'c.yml:3: workflow is pinned to "v0"; pin a full 40-character commit SHA, never a branch or tag. Run `internal-package-contract upgrade v0.22.0` to pin it.',
      "The workflows pin 2 different commits (aaaaaaa, bbbbbbb) for one installed release; run `internal-package-contract upgrade v0.22.0` to pin them all to it.",
    ])
  })

  it("needs the lockfile to record the version installed from npm", () => {
    expect(
      checkPins({ packageJson: getManifest(), lockfile: GIT_LOCK, workflows: [] }).problems,
    ).toEqual([
      "package-lock.json: no version of @maverickcer/internal-package-contract installed from the npm registry is recorded; run `npm install` so the lockfile records one.",
    ])
  })
})
