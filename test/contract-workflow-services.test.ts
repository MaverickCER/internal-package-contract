// The scaffolded contract.yml starts a test service only for a package that asks for it. These tests run the
// workflow's own `ci-options` script, the one GitHub runs, against package.json files, and pin the wiring that
// turns its output into a service container and the two environment variables tests read.
import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { parse } from "yaml"
import { CI_SERVICES } from "../scripts/contract-options.mjs"

const REPO = path.resolve(import.meta.dirname, "..")
interface Step {
  readonly id?: string
  readonly run?: string
  readonly if?: string
  readonly name?: string
}
interface Job {
  readonly needs?: string | readonly string[]
  readonly outputs?: Record<string, string>
  readonly steps: readonly Step[]
  readonly services?: Record<string, { image: string; env?: Record<string, string> }>
  readonly env?: Record<string, string>
}
const WORKFLOW = parse(readFileSync(path.join(REPO, "template", "contract.yml"), "utf8")) as {
  jobs: Record<string, Job>
}
const JOBS = WORKFLOW.jobs
const DIGEST =
  "docker.io/library/postgres@sha256:e7642ac3e515e24afb33f63eb6a21f3326e4c0ae6110129f5ef206ee48502c93"
/** MongoDB 8.0.40: the OCI index the `8.0.40` and `8.0` tags named on registry-1.docker.io, read 2026-12-23. */
const MONGODB_DIGEST =
  "docker.io/library/mongo@sha256:409c6c0c62512e19f2b24460e17d5114ed147d555ef4b782d72c902cb816c81c"

/** The JavaScript the `read` step hands to `node -e`, as GitHub's shell receives it. */
const SCRIPT = (() => {
  const run = JOBS["ci-options"]?.steps.find((step) => step.id === "read")?.run ?? ""
  const match = /^node -e "([\s\S]*)"$/u.exec(run.trim())
  return match?.[1] ?? ""
})()

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-ci-options-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** Runs the step's script in a package whose package.json is `manifest`. */
function readOptions(manifest: unknown) {
  writeFileSync(path.join(dir, "package.json"), JSON.stringify(manifest))
  const output = path.join(dir, "github-output")
  writeFileSync(output, "")
  const run = spawnSync(process.execPath, ["-e", SCRIPT], {
    cwd: dir,
    encoding: "utf8",
    env: { PATH: process.env["PATH"] ?? "", GITHUB_OUTPUT: output },
  })
  return { status: run.status, stderr: run.stderr, output: readFileSync(output, "utf8") }
}

describe("contract.yml ci-options", () => {
  it("is a script the step runs", () => {
    expect(SCRIPT).toContain("GITHUB_OUTPUT")
  })

  it("gives an empty image to a package that asks for no service, so GitHub starts none", () => {
    for (const manifest of [
      { name: "p" },
      { name: "p", "internal-package-contract": {} },
      { name: "p", "internal-package-contract": { ci: { services: [] } } },
    ]) {
      expect(readOptions(manifest)).toEqual({
        status: 0,
        stderr: "",
        output: "postgres-image=\nmongodb-image=\ncode-scanning=\n",
      })
    }
  })

  it("gives the digest-pinned Postgres 16 image to a package that lists postgres16", () => {
    expect(
      readOptions({ name: "p", "internal-package-contract": { ci: { services: ["postgres16"] } } }),
    ).toEqual({
      status: 0,
      stderr: "",
      output: `postgres-image=${DIGEST}\nmongodb-image=\ncode-scanning=\n`,
    })
  })

  it("gives the digest-pinned MongoDB 8.0 image to a package that lists mongodb8, alone or with postgres16", () => {
    expect(
      readOptions({ name: "p", "internal-package-contract": { ci: { services: ["mongodb8"] } } }),
    ).toEqual({
      status: 0,
      stderr: "",
      output: `postgres-image=\nmongodb-image=${MONGODB_DIGEST}\ncode-scanning=\n`,
    })
    expect(
      readOptions({
        name: "p",
        "internal-package-contract": { ci: { services: ["postgres16", "mongodb8"] } },
      }).output,
    ).toBe(`postgres-image=${DIGEST}\nmongodb-image=${MONGODB_DIGEST}\ncode-scanning=\n`)
  })

  it("fails on a service it does not offer, naming it and the ones it does", () => {
    const result = readOptions({
      name: "p",
      "internal-package-contract": { ci: { services: ["postgres16", "redis"] } },
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(
      "::error::package.json internal-package-contract.ci.services names redis, which this workflow does not offer. Use one of: postgres16, mongodb8.",
    )
    expect(result.output).toBe("")
  })

  it("fails on a services value that is not a list", () => {
    const result = readOptions({
      name: "p",
      "internal-package-contract": { ci: { services: "postgres16" } },
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("names postgres16, which this workflow does not offer")
  })

  it("turns the code scanning upload on only for codeScanning: true", () => {
    expect(
      readOptions({ name: "p", "internal-package-contract": { ci: { codeScanning: true } } })
        .output,
    ).toBe("postgres-image=\nmongodb-image=\ncode-scanning=true\n")
    expect(
      readOptions({ name: "p", "internal-package-contract": { ci: { codeScanning: false } } })
        .output,
    ).toBe("postgres-image=\nmongodb-image=\ncode-scanning=\n")
    const bad = readOptions({
      name: "p",
      "internal-package-contract": { ci: { codeScanning: "yes" } },
    })
    expect(bad.status).toBe(1)
    expect(bad.stderr).toContain(
      "::error::package.json internal-package-contract.ci.codeScanning must be true or false. Set it to one of them, or remove it.",
    )
  })

  it("does not take a service name from the object prototype", () => {
    const result = readOptions({
      name: "p",
      "internal-package-contract": { ci: { services: ["toString"] } },
    })
    expect(result.status).toBe(1)
  })
})

describe("contract.yml wiring", () => {
  it("starts the contract job's service from the ci-options output", () => {
    const contract = JOBS["contract"]
    expect(contract?.needs).toBe("ci-options")
    expect(JOBS["ci-options"]?.outputs).toEqual({
      "postgres-image": "${{ steps.read.outputs.postgres-image }}",
      "mongodb-image": "${{ steps.read.outputs.mongodb-image }}",
      "code-scanning": "${{ steps.read.outputs.code-scanning }}",
    })
    expect(contract?.services?.["postgres"]?.image).toBe(
      "${{ needs.ci-options.outputs.postgres-image }}",
    )
  })

  it("sets the test variables only when the service runs, and installs psql only then", () => {
    const contract = JOBS["contract"]
    expect(contract?.env).toEqual({
      CONTRACT_TEST_PG_URL:
        "${{ needs.ci-options.outputs.postgres-image != '' && 'postgresql://contract@localhost:5432/contract' || '' }}",
      CONTRACT_TEST_PSQL:
        "${{ needs.ci-options.outputs.postgres-image != '' && '/usr/bin/psql' || '' }}",
      CONTRACT_TEST_MONGODB_URL:
        "${{ needs.ci-options.outputs.mongodb-image != '' && 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true' || '' }}",
    })
    expect(contract?.steps[0]).toMatchObject({
      name: "Install the Postgres client",
      if: "needs.ci-options.outputs.postgres-image != ''",
    })
  })

  it("gives CONTRACT_TEST_PG_URL as a postgresql:// URI, which both libpq and the pg client parse the same way", () => {
    // The keyword form (host=localhost port=5432 ...) is libpq's alone: pg-connection-string reads it as a relative
    // URL and connects to the wrong host. A URI means the same thing to every client.
    const value =
      /&& '([^']*)' \|\|/u.exec(String(JOBS["contract"]?.env?.["CONTRACT_TEST_PG_URL"]))?.[1] ?? ""
    expect(() => new URL(value)).not.toThrow()
    const url = new URL(value)
    expect([url.protocol, url.hostname, url.port, url.username, url.pathname]).toEqual([
      "postgresql:",
      "localhost",
      "5432",
      "contract",
      "/contract",
    ])
  })

  it("starts MongoDB only when asked, as a one-member replica set on the runner alone, and fails with a next step", () => {
    const step = JOBS["contract"]?.steps[1] as Step & { env?: Record<string, string> }
    expect(step).toMatchObject({
      name: "Start MongoDB as a one-member replica set",
      if: "needs.ci-options.outputs.mongodb-image != ''",
      env: { MONGODB_IMAGE: "${{ needs.ci-options.outputs.mongodb-image }}" },
    })
    const run = step.run ?? ""
    expect(run).toContain('--publish 127.0.0.1:27017:27017 "$MONGODB_IMAGE" --replSet rs0')
    // The image's own HOME is /data/db, where the readiness probe's files would race its start script's chown.
    expect(run).toMatch(/^docker run [^\n]*--env HOME=\/tmp [^\n]*"\$MONGODB_IMAGE"/mu)
    expect(run).toContain(
      "rs.initiate({ _id: 'rs0', members: [{ _id: 0, host: '127.0.0.1:27017' }] })",
    )
    expect(run).toContain("db.hello().isWritablePrimary")
    expect(run).toContain(
      "::error::MongoDB did not become a writable replica set primary within 120 seconds. Rerun the job; if it fails again, read the container log printed above.",
    )
    expect(run.trimEnd().endsWith("exit 1")).toBe(true)
  })

  it("keeps ci-options and code-scanning among the jobs the required aggregate waits for", () => {
    expect(JOBS["required"]?.needs).toEqual([
      "ci-options",
      "code-scanning",
      "node-floor",
      "node-26",
      "typescript-7",
      "windows",
    ])
  })

  it("uploads the SARIF report only when asked, never from a fork, with write access in that job alone", () => {
    const upload = JOBS["code-scanning"] as Job & {
      permissions?: Record<string, string>
      if?: string
    }
    expect(upload.needs).toEqual(["ci-options", "contract"])
    expect(upload.if).toBe("always() && needs.contract.result != 'cancelled'")
    expect(upload.permissions).toEqual({ contents: "read", "security-events": "write" })
    expect(upload.env?.["UPLOAD"]).toBe(
      "${{ needs.ci-options.outputs.code-scanning == 'true' && (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) }}",
    )
    expect(upload.steps.map((step) => step.if)).toEqual([
      "env.UPLOAD == 'true'",
      "env.UPLOAD == 'true'",
    ])
    expect(JSON.stringify(upload.steps)).toContain('"sarif_file":"reports/contract/report.sarif"')
    for (const [name, job] of Object.entries(JOBS))
      if (name !== "code-scanning")
        expect(
          JSON.stringify((job as { permissions?: unknown }).permissions ?? {}),
          name,
        ).not.toContain("write")
  })

  it("offers the services the contract run accepts in package.json", () => {
    const offered = /const SERVICES = \{([^}]*)\}/u.exec(SCRIPT)?.[1] ?? ""
    expect([...offered.matchAll(/(\w+): '/gu)].map((match) => match[1])).toEqual(CI_SERVICES)
  })

  it("pins every service image it can start by digest", () => {
    for (const match of SCRIPT.matchAll(/'(docker\.io\/[^']+)'/gu))
      expect(match[1]).toMatch(/@sha256:[0-9a-f]{64}$/u)
  })
})

describe("this repository's CI", () => {
  const ci = parse(readFileSync(path.join(REPO, ".github", "workflows", "ci.yml"), "utf8")) as {
    jobs: Record<string, Job & { permissions?: Record<string, string> }>
  }

  it("runs the template's MongoDB step against its pinned image and commits a transaction, and self-check waits for it", () => {
    const job = ci.jobs["service-mongodb"]
    expect(job?.permissions).toEqual({ contents: "read" })
    const run = job?.steps.at(-1)?.run ?? ""
    expect(run).toContain('eval "$(node .github/scripts/template-mongodb-step.mjs)"')
    expect(run).toContain("session.commitTransaction()")
    expect(ci.jobs["self-check"]?.needs).toEqual([
      "contract",
      "node-floor",
      "node-26",
      "mutation",
      "service-mongodb",
    ])
  })

  it("prints the template's step with the pinned image and the URL tests read", () => {
    const printed = spawnSync(
      process.execPath,
      [path.join(REPO, ".github", "scripts", "template-mongodb-step.mjs")],
      {
        encoding: "utf8",
      },
    )
    expect(printed.status).toBe(0)
    const step = JOBS["contract"]?.steps.find(
      (candidate) => candidate.name === "Start MongoDB as a one-member replica set",
    )
    expect(printed.stdout).toBe(
      `export MONGODB_IMAGE='${MONGODB_DIGEST}'\nexport CONTRACT_TEST_MONGODB_URL='mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true'\n(\n${step?.run ?? ""}\n)\n`,
    )
  })
})
