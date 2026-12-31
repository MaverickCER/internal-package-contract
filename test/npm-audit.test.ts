import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { Readable } from "node:stream"
import { text } from "node:stream/consumers"
import spawn from "cross-spawn"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { RUNTIME_AUDIT, WHOLE_TREE_AUDIT, getAuditProblem } from "../scripts/npm-audit.mjs"

const NEXT =
  "Nothing was checked, so this is not a pass. Run it by hand, fix what it prints and run the check again."

describe("getAuditProblem", () => {
  const getProblem = (report: unknown) => getAuditProblem(report, ["audit", "--json"])

  it("finds none in a version 2 report, with or without findings", () => {
    expect(getProblem({ auditReportVersion: 2, vulnerabilities: {} })).toBeUndefined()
    const vulnerabilities = { tar: { severity: "high" }, semver: {} }
    expect(getProblem({ auditReportVersion: 2, vulnerabilities })).toBeUndefined()
  })

  it.each([
    [{ message: "request to x failed", error: { summary: "", detail: "" } }, "request to x failed"],
    [
      { error: { code: "ENOLOCK", summary: "This command requires an existing lockfile." } },
      "ENOLOCK This command requires an existing lockfile",
    ],
    [{ message: "404 Not Found" }, "404 Not Found"],
    [{ error: null }, "npm gave no reason"],
    // An error is believed over the findings beside it: npm did not finish.
    [{ auditReportVersion: 2, vulnerabilities: {}, error: { code: "E500" } }, "E500"],
  ])("says what npm said when it could not check: %j", (report, said) => {
    expect(getProblem(report)).toBe(
      `\`npm audit --json\` could not check the dependencies: ${said}. ${NEXT}`,
    )
  })

  it.each([
    [null],
    ["text"],
    [[]],
    [{}],
    [{ vulnerabilities: {} }],
    [{ auditReportVersion: 1, vulnerabilities: {} }],
    [{ auditReportVersion: 3, vulnerabilities: {} }],
    [{ auditReportVersion: 2 }],
    [{ auditReportVersion: 2, vulnerabilities: null }],
    [{ auditReportVersion: 2, vulnerabilities: [] }],
    [{ auditReportVersion: 2, vulnerabilities: "none" }],
    [{ auditReportVersion: 2, vulnerabilities: { tar: null } }],
    [{ auditReportVersion: 2, vulnerabilities: { tar: "high" } }],
    // The form npm 6 prints.
    [{ actions: [], advisories: {}, metadata: {} }],
  ])("refuses JSON it cannot read as a report: %j", (report) => {
    expect(getProblem(report)).toBe(
      `\`npm audit --json\` printed JSON that is not a version 2 audit report, the form npm 7 and later print. ${NEXT}`,
    )
  })
})

describe("npm itself, against a registry on this machine that knows one advisory", () => {
  const ADVISORY = {
    id: 1,
    url: "https://github.com/advisories/GHSA-test-test-test",
    title: "Slow on long input",
    severity: "high",
    vulnerable_versions: "<5.7.2",
  }
  const PACKUMENT = {
    name: "semver",
    "dist-tags": { latest: "5.7.2" },
    versions: Object.fromEntries(
      ["5.7.1", "5.7.2"].map((version) => [version, { name: "semver", version }]),
    ),
  }
  let cwd = ""
  let registry = ""
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json")
    response.end(JSON.stringify(request.method === "POST" ? { semver: [ADVISORY] } : PACKUMENT))
  })
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    registry = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
    cwd = mkdtempSync(path.join(tmpdir(), "ipc-npm-audit-"))
    const root = { name: "p", version: "1.0.0", devDependencies: { semver: "5.7.1" } }
    const packages = { "": root, "node_modules/semver": { version: "5.7.1", dev: true } }
    writeFileSync(path.join(cwd, "package.json"), JSON.stringify(root))
    writeFileSync(
      path.join(cwd, "package-lock.json"),
      JSON.stringify({ name: "p", version: "1.0.0", lockfileVersion: 3, packages }),
    )
  })
  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve))
    rmSync(cwd, { recursive: true, force: true })
  })

  /** What `npm <args>` prints, parsed. Not `spawnSync`: the registry answers from this process. */
  const getReport = async (args: readonly string[], env: Record<string, string> = {}) => {
    const child = spawn("npm", [...args], {
      cwd,
      env: {
        ...process.env,
        npm_config_registry: registry,
        npm_config_fetch_retries: "0",
        npm_config_cache: path.join(cwd, "cache"),
        ...env,
      },
    })
    const report: unknown = JSON.parse(await text(child.stdout ?? Readable.from([])))
    return {
      problem: getAuditProblem(report, args),
      found: Object.keys((report as { vulnerabilities?: object }).vulnerabilities ?? {}),
    }
  }
  const FOUND = { problem: undefined, found: ["semver"] }

  it("finds the advisory in the whole tree, and none in what users install", async () => {
    expect(await getReport(WHOLE_TREE_AUDIT)).toEqual(FOUND)
    expect(await getReport(RUNTIME_AUDIT)).toEqual({ problem: undefined, found: [] })
  })

  it("asks the registry when npm is set to work offline, where a plain audit reports nothing", async () => {
    const offline = { npm_config_offline: "true" }
    expect(await getReport(["audit", "--json"], offline)).toEqual({ problem: undefined, found: [] })
    expect(await getReport(WHOLE_TREE_AUDIT, offline)).toEqual(FOUND)
  })

  it("audits development packages under NODE_ENV=production, where a plain audit leaves them out", async () => {
    const production = { NODE_ENV: "production" }
    expect(await getReport(["audit", "--json"], production)).toMatchObject({ found: [] })
    expect(await getReport(WHOLE_TREE_AUDIT, production)).toEqual(FOUND)
  })

  it("is a problem, not an empty report, when nothing answers", async () => {
    const closed = { npm_config_registry: "http://127.0.0.1:9" }
    expect((await getReport(WHOLE_TREE_AUDIT, closed)).problem).toContain(
      "could not check the dependencies: request to http://127.0.0.1:9/",
    )
  })
})
