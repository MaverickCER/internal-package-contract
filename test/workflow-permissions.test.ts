import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { parse } from "yaml"

const ROOT = path.resolve(import.meta.dirname, "..")
const FOLDER = path.join(ROOT, ".github/workflows")
const FILES = readdirSync(FOLDER).filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))

type Permissions = string | Record<string, string> | undefined
type Workflow = { permissions?: Permissions; jobs: Record<string, { permissions?: Permissions }> }

const WORKFLOWS = FILES.map((name) => ({
  name,
  text: readFileSync(path.join(FOLDER, name), "utf8"),
  parsed: parse(readFileSync(path.join(FOLDER, name), "utf8")) as Workflow,
}))

/** Each job's write grants. A job that sets no permissions takes the workflow's. */
function writeGrants(): Record<string, string[]> {
  const grants: Record<string, string[]> = {}
  for (const { name, parsed } of WORKFLOWS) {
    for (const [job, body] of Object.entries(parsed.jobs)) {
      const permissions = body.permissions ?? parsed.permissions
      if (typeof permissions !== "object") continue
      const writes = Object.entries(permissions)
        .filter(([, level]) => level === "write")
        .map(([scope]) => scope)
      if (writes.length > 0) grants[`${name} ${job}`] = writes.sort()
    }
  }
  return grants
}

/** Every key whose name says it holds a credential, with its value, from any depth of a parsed workflow. */
function getCredentialValues(node: unknown, found: [string, unknown][] = []): [string, unknown][] {
  if (node === null || typeof node !== "object") return found
  for (const [key, value] of Object.entries(node)) {
    // A permissions map names scopes such as id-token, not credentials.
    if (key === "permissions") continue
    if (/token|secret|password|api[-_]?key|auth/iu.test(key) && typeof value !== "object") {
      found.push([key, value])
    }
    getCredentialValues(value, found)
  }
  return found
}

describe("the GitHub Actions workflows", () => {
  it("has workflows to read", () => {
    expect(WORKFLOWS.length).toBeGreaterThan(5)
  })

  it("gives every job permissions it names, in the job or the workflow, and none of them write-all", () => {
    const unset: string[] = []
    for (const { name, parsed } of WORKFLOWS) {
      for (const [job, body] of Object.entries(parsed.jobs)) {
        const permissions = body.permissions ?? parsed.permissions
        if (
          permissions === undefined ||
          permissions === "write-all" ||
          permissions === "read-all"
        ) {
          unset.push(`${name} ${job}`)
        }
      }
    }
    expect(unset).toEqual([])
  })

  it("grants write only where the job's work needs it", () => {
    // A new write grant fails here until it is reviewed and added with the reason beside it.
    expect(writeGrants()).toEqual({
      // Commits the regenerated API baseline to the release pull request.
      "api-baseline-sync.yml update-baseline": ["contents"],
      // Posts the benchmark comparison as one pull request comment.
      "benchmark-pr.yml benchmark-pr": ["pull-requests"],
      // Opens the pull request that records benchmark figures, and starts its checks.
      "benchmark-record.yml record": ["actions", "contents", "pull-requests"],
      // Calls release.yml with tag-only once the contract passes on a push to main. A called workflow gets no more
      // than its caller grants, and npm's trusted publishing asks for id-token on the caller and the called job.
      "ci.yml release": ["contents", "id-token", "pull-requests"],
      // Opens the pull request that moves the pinned dependency commits, and starts its checks.
      "dependency-pin-sync.yml sync": ["actions", "contents", "pull-requests"],
      // Opens the pull request that records the weekly metrics, and starts its checks.
      "metrics.yml record": ["actions", "contents", "pull-requests"],
      // Publishes the docs site through GitHub Pages, which signs in with an OpenID Connect token.
      "deploy-pages-typedoc.yml deploy": ["id-token", "pages"],
      // Opens the version pull request, and starts its checks.
      "release-npm-changesets.yml version": ["actions", "contents", "pull-requests"],
      // Publishes to npm with provenance (OpenID Connect), stores the tarball's build-provenance
      // attestation and creates the GitHub release.
      "release-npm-changesets.yml publish": ["attestations", "contents", "id-token"],
      // Runs changeset version and opens the release pull request.
      "release.yml release": ["contents", "pull-requests"],
      // Publishes this package to npm with provenance through OpenID Connect trusted publishing, once the owner
      // has registered the publisher and set the NPM_PUBLISH variable.
      "release.yml publish": ["id-token"],
      // Uploads the OpenSSF Scorecard results to code scanning and publishes them, which signs in with an OpenID
      // Connect token.
      "scorecard.yml analysis": ["id-token", "security-events"],
      // Opens the pull request that moves the repo-contract version, and starts its checks.
      "sync-repo-contract-version.yml sync": ["actions", "contents", "pull-requests"],
    })
  })

  it("takes every credential from the secrets store or the run's own token, never written inline", () => {
    const inline: string[] = []
    for (const { name, parsed, text } of WORKFLOWS) {
      for (const [key, value] of getCredentialValues(parsed)) {
        if (
          typeof value === "string" &&
          !/^\$\{\{\s*(?:secrets\.[A-Z0-9_]+|github\.token)\b/u.test(value)
        ) {
          inline.push(`${name} ${key}`)
        }
      }
      // Token shapes of GitHub, npm, Socket and Slack, wherever they sit in the file.
      if (
        /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|npm_[A-Za-z0-9]{30,}|sktsec_\w{20,}|xox[abp]-[\w-]{10,})/u.test(
          text,
        )
      ) {
        inline.push(`${name} holds a token`)
      }
    }
    expect(inline).toEqual([])
  })

  it("flags a token written inline, so a clean result means something", () => {
    const sample = { jobs: { a: { env: { GITHUB_TOKEN: "ghp_abcdefghijklmnopqrstuvwx" } } } }
    expect(getCredentialValues(sample)).toEqual([["GITHUB_TOKEN", "ghp_abcdefghijklmnopqrstuvwx"]])
  })
})
