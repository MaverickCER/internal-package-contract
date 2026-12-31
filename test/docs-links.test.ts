import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DOCS_LINKS_CHECK, createDocsLinksCheck } from "../checks/docs-links.js"
import { classifyResult } from "../scripts/contract-report.mjs"
import { makeContext, makeJsonResult, makeResult, getUnexcepted } from "./support.js"

let cwd: string

beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), "ipc-docs-links-test-"))
  vi.spyOn(process, "cwd").mockReturnValue(cwd)
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

/** The scan script's own combined-crawl envelope (see scripts/check-docs-links.mjs): `DOCS_LINKS_CHECK.policy` reads `{ ok: true, value: { links } }`, never a bare `{ links }`. */
function makeLinksResult(links: readonly Record<string, unknown>[]) {
  return makeJsonResult({ ok: true, value: { links } })
}

describe("DOCS_LINKS_CHECK", () => {
  it("passes when there is no README.md and no docs/index.html", async () => {
    const result = await DOCS_LINKS_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "pass",
      rationale: "Docs (links): no README.md or docs/index.html.",
    })
  })

  it("fails when linkinator terminated abnormally, naming linkinator (not a blank tool name) in the rationale", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(makeContext(makeResult({ status: "timed_out" })))
    expect(result).toEqual({
      outcome: "fail",
      rationale: "linkinator did not run to completion (status: timed_out).",
    })
  })

  it("checks docs/index.html specifically -- an index.html at the repo root alone does not count", async () => {
    writeFileSync(path.join(cwd, "index.html"), "<html></html>")
    const result = await DOCS_LINKS_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "pass",
      rationale: "Docs (links): no README.md or docs/index.html.",
    })
  })

  it("checks docs/index.html specifically -- an empty docs/ directory alone does not count", async () => {
    mkdirSync(path.join(cwd, "docs"), { recursive: true })
    const result = await DOCS_LINKS_CHECK.policy(makeContext(makeResult()))
    expect(result).toEqual({
      outcome: "pass",
      rationale: "Docs (links): no README.md or docs/index.html.",
    })
  })

  it("fails, appending printed output, when the scan script's own output could not be parsed as JSON", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(
        makeResult({
          output: { format: "json", success: false, error: "bad" },
          stdout: "raw linkinator output",
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Docs (links): linkinator output could not be parsed as JSON. Fix what the tool printed, shown below or in its log under reports/contract/logs/, then run the check again.\nraw linkinator output",
    })
  })

  it("fails when the scan script itself reported ok: false", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(makeJsonResult({ ok: false, error: "linkinator is not installed" })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Docs (links): linkinator could not be evaluated: linkinator is not installed Fix that, then run the check again.",
    })
  })

  it("passes with 0 broken links, with the exact stock rationale and no external note", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(makeLinksResult([{ url: "./a.md", state: "OK" }])),
    )
    expect(result).toEqual({
      outcome: "pass",
      rationale: "Docs (links): 0 broken local link(s) across 1 checked.",
    })
  })

  it("treats a link whose stripped path is empty (a bare #fragment) as not existing locally -- never resolves to cwd itself", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(
        makeLinksResult([{ url: "#section", state: "BROKEN", status: 404, parent: "README.md" }]),
      ),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("#section")
  })

  it("classifies a bare `http://` link (no s) as external, not local -- the scheme's 's' is optional", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(
        makeLinksResult([{ url: "http://example.com/gone", state: "BROKEN", status: 404 }]),
      ),
    )
    expect(result.outcome).toBe("warn")
  })

  it("does not classify a URL that merely CONTAINS 'https://' mid-string as external -- the scheme must anchor the start", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(
        makeLinksResult([
          {
            url: "./redirect?to=https://example.com",
            state: "BROKEN",
            status: 404,
            parent: "README.md",
          },
        ]),
      ),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("broken local link(s)")
  })

  it("strips a multi-character #fragment/?query entirely, not just its first character, before checking existence", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    writeFileSync(path.join(cwd, "guide.md"), "# guide")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(
        makeLinksResult([{ url: "./guide.md#a-long-section-name", state: "BROKEN", status: 404 }]),
      ),
    )
    expect(result.outcome).toBe("pass")
  })

  it("separates local and external broken links correctly when a report mixes both", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(
        makeLinksResult([
          { url: "./missing.md", state: "BROKEN", status: 404, parent: "README.md" },
          { url: "https://example.com/gone", state: "BROKEN", status: 404 },
        ]),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Docs (links): 1 broken local link(s). Fix each link:",
        "- ./missing.md (from README.md): HTTP 404",
      ].join("\n"),
    })
  })

  it("strips only a LEADING './' or '/', never an interior path separator, before checking existence", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    mkdirSync(path.join(cwd, "guide"), { recursive: true })
    writeFileSync(path.join(cwd, "guide", "index.md"), "# guide")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(makeLinksResult([{ url: "guide/index.md", state: "BROKEN", status: 404 }])),
    )
    expect(result.outcome).toBe("pass")
  })

  it("omits the '(from ...)' suffix entirely when a broken local link carries no parent", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(makeLinksResult([{ url: "./missing.md", state: "BROKEN", status: 404 }])),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Docs (links): 1 broken local link(s). Fix each link:",
        "- ./missing.md: HTTP 404",
      ].join("\n"),
    })
  })

  it("renders a literal '?' (not a blank) for HTTP status when a broken local link carries none", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(makeLinksResult([{ url: "./missing.md", state: "BROKEN" }])),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Docs (links): 1 broken local link(s). Fix each link:",
        "- ./missing.md: HTTP ?",
      ].join("\n"),
    })
  })

  it("treats a broken local link that resolves to a real file/dir on disk as fine (linkinator's own directory-link 404 quirk)", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    mkdirSync(path.join(cwd, "specs"), { recursive: true })
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(makeLinksResult([{ url: "./specs", state: "BROKEN", status: 404 }])),
    )
    expect(result.outcome).toBe("pass")
  })

  it("warns (not fails) on a broken EXTERNAL link that doesn't exist locally", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(
        makeLinksResult([{ url: "https://example.com/gone", state: "BROKEN", status: 404 }]),
      ),
    )
    expect(result).toEqual({
      outcome: "warn",
      rationale: getUnexcepted(
        "environment:DocsLinks:https://example.com/gone",
        "Docs (links): 0 broken local link(s) across 1 checked (1 external link(s) unreachable: https://example.com/gone).",
      ),
    })
  })

  it("is not verified, in its own class, when the only unreachable external links were rate limited (HTTP 429)", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(
        makeLinksResult([
          { url: "https://github.com/o/r/blob/main/A.md", state: "BROKEN", status: 429 },
          { url: "https://github.com/o/r/blob/main/B.md", state: "BROKEN", status: 429 },
          { url: "./ok.md", state: "OK", status: 200 },
        ]),
      ),
    )
    expect(result).toEqual({
      outcome: "warn",
      rationale:
        "Not verified (rate-limited): DocsLinks: 0 broken local link(s) across 3 checked; 2 external link(s) answered HTTP 429, so whether they exist was not checked: https://github.com/o/r/blob/main/A.md, https://github.com/o/r/blob/main/B.md. Run the check again once the service answers; a release run fails on this.",
    })
    expect(classifyResult(result)).toBe("unverified")
  })

  it("fails a rate-limited link in a release run, from the passed env only", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const links = makeLinksResult([
      { url: "https://github.com/o/r/blob/main/A.md", state: "BROKEN", status: 429 },
      { url: "https://example.com/gone", state: "BROKEN", status: 404 },
    ])
    const release = await createDocsLinksCheck({ IPC_RELEASE: "1" }).policy(makeContext(links))
    expect(release.outcome).toBe("fail")
    expect(release.rationale).toContain("DocsLinks: rate-limited. A release run (IPC_RELEASE=1)")
    expect(release.rationale).toContain("Also unreachable: https://example.com/gone.")
    vi.stubEnv("IPC_RELEASE", "1")
    const notPassed = await createDocsLinksCheck({}).policy(makeContext(links))
    expect(notPassed.outcome).toBe("warn")
    vi.unstubAllEnvs()
  })

  it("names every other unreachable link of a release run, separated by commas", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const links = makeLinksResult([
      { url: "https://github.com/o/r/blob/main/A.md", state: "BROKEN", status: 429 },
      { url: "https://example.com/gone", state: "BROKEN", status: 404 },
      { url: "https://example.org/moved", state: "BROKEN", status: 410 },
    ])
    const release = await createDocsLinksCheck({ IPC_RELEASE: "1" }).policy(makeContext(links))
    expect(release.rationale).toContain(
      "Also unreachable: https://example.com/gone, https://example.org/moved.",
    )
  })

  it("runs the scan script with node and reads its JSON", () => {
    const check = createDocsLinksCheck({})
    expect(check.run).toStrictEqual([
      "node",
      path.resolve(import.meta.dirname, "..", "scripts", "check-docs-links.mjs"),
    ])
    expect(check.output).toStrictEqual({ format: "json" })
  })

  it("still needs a record for an unreachable link that was not rate limited, even beside rate-limited ones", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(
        makeLinksResult([
          { url: "https://github.com/o/r/blob/main/A.md", state: "BROKEN", status: 429 },
          { url: "https://example.com/gone", state: "BROKEN", status: 404 },
        ]),
      ),
    )
    expect(result).toEqual({
      outcome: "warn",
      rationale: getUnexcepted(
        "environment:DocsLinks:https://example.com/gone",
        "Docs (links): 0 broken local link(s) across 2 checked (1 external link(s) unreachable: https://example.com/gone; 1 rate limited, HTTP 429).",
      ),
    })
  })

  it("fails, naming the parent, on a broken LOCAL link", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(
        makeLinksResult([
          { url: "./missing.md", state: "BROKEN", status: 404, parent: "README.md" },
        ]),
      ),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain("./missing.md (from README.md): HTTP 404")
  })

  it("names the URLs the allowlist kept it from requesting, passing, degrading or failing", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const note =
      "Not requested, since only https URLs on the default port of a public domain name are: http://127.0.0.1:9/x, https://localhost/."
    const wrapWithRefused = (links: readonly Record<string, unknown>[]) =>
      makeJsonResult({
        ok: true,
        value: { links, refused: ["http://127.0.0.1:9/x", "https://localhost/"] },
      })
    expect(
      await DOCS_LINKS_CHECK.policy(makeContext(wrapWithRefused([{ url: "./a.md", state: "OK" }]))),
    ).toEqual({
      outcome: "pass",
      rationale: `Docs (links): 0 broken local link(s) across 1 checked. ${note}`,
    })
    const unreachable = await DOCS_LINKS_CHECK.policy(
      makeContext(
        wrapWithRefused([{ url: "https://example.com/gone", state: "BROKEN", status: 0 }]),
      ),
    )
    expect(unreachable.rationale).toContain(`unreachable: https://example.com/gone). ${note}`)
    const broken = await DOCS_LINKS_CHECK.policy(
      makeContext(wrapWithRefused([{ url: "./missing.md", state: "BROKEN", status: 404 }])),
    )
    expect(broken.outcome).toBe("fail")
    expect(broken.rationale.split("\n").at(-1)).toBe(note)
  })

  it("fails when the scan script reported ok: true with no links array", async () => {
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(makeJsonResult({ ok: true, value: {} })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "Docs (links): linkinator produced invalid JSON. Run linkinator by hand and fix what it prints.",
    })
  })
})
