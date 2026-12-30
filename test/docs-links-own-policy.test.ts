// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// What DocsLinks does with a link the scan script answered from the local tree (`local`), and with an own-repository
// link it requested that did not answer (`own`): see scripts/docs-links-own.mjs and test/docs-links-own.test.ts.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DOCS_LINKS_CHECK, createDocsLinksCheck } from "../checks/docs-links.js"
import { classifyResult } from "../scripts/contract-report.mjs"
import { getLinkinatorOptions } from "../scripts/docs-links-args.mjs"
import { makeContext, makeJsonResult } from "./support.js"

let root: string

beforeEach(() => {
  root = mkdtempSync(path.join(realpathSync(tmpdir()), "ipc-docs-own-policy-"))
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

describe("linkinator and a link answered locally", () => {
  it("does not request it, nor look up its host", async () => {
    const resolve = vi.fn(() => Promise.resolve([{ address: "140.82.112.3", family: 4 }]))
    const options = getLinkinatorOptions(
      { path: "README.md", recurse: true, markdown: true },
      4000,
      () => undefined,
      resolve,
      undefined,
      (href) => href.includes("/blob/"),
    )
    const skip = options.linksToSkip as (href: string) => Promise<boolean>
    expect(await skip("https://github.com/Acme/widget/blob/main/README.md")).toBe(true)
    expect(resolve).not.toHaveBeenCalled()
    expect(await skip("https://github.com/Acme/widget/releases")).toBe(false)
    expect(resolve).toHaveBeenCalledTimes(1)
  })
})

describe("the DocsLinks policy and own-repository links", () => {
  const getLinks = (list: readonly Record<string, unknown>[]) =>
    makeContext(makeJsonResult({ ok: true, value: { links: list } }))

  it("fails a link the tree could not answer as a broken local link, with what to do", async () => {
    writeFileSync(path.join(root, "README.md"), "# hi")
    vi.spyOn(process, "cwd").mockReturnValue(root)
    const result = await DOCS_LINKS_CHECK.policy(
      getLinks([
        {
          url: "https://github.com/Acme/widget/blob/main/gone.md",
          state: "BROKEN",
          status: 404,
          local: true,
          reason:
            "gone.md is not a file git tracks (letter case counts). Point the link at a file in the repository, or commit the file.",
        },
        {
          url: "https://github.com/Acme/widget/blob/main/README.md",
          state: "OK",
          status: 200,
          local: true,
        },
      ]),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Docs (links): 1 broken local link(s). Fix each link:",
        "- https://github.com/Acme/widget/blob/main/gone.md: gone.md is not a file git tracks (letter case counts). Point the link at a file in the repository, or commit the file.",
      ].join("\n"),
    })
  })

  it("leaves an unreachable own-repository link not verified outside a release run, and fails it in one", async () => {
    writeFileSync(path.join(root, "README.md"), "# hi")
    vi.spyOn(process, "cwd").mockReturnValue(root)
    const context = getLinks([
      { url: "https://github.com/Acme/widget/releases", state: "BROKEN", status: 404, own: true },
      { url: "./ok.md", state: "OK", status: 200 },
    ])
    const result = await DOCS_LINKS_CHECK.policy(context)
    expect(result).toEqual({
      outcome: "warn",
      rationale:
        "Not verified (own-repository): DocsLinks: 0 broken local link(s) across 2 checked; 1 link(s) to the package's own repository did not answer, so whether they exist was not checked (a private repository, or one whose default branch does not hold them yet, answers no one): https://github.com/Acme/widget/releases. Run the check again once the service answers; a release run fails on this.",
    })
    expect(classifyResult(result)).toBe("unverified")
    const release = await createDocsLinksCheck({ IPC_RELEASE: "1" }).policy(context)
    expect(release.outcome).toBe("fail")
    expect(release.rationale).toContain("DocsLinks: own-repository. A release run (IPC_RELEASE=1)")
  })

  it("names every own-repository link that did not answer", async () => {
    writeFileSync(path.join(root, "README.md"), "# hi")
    vi.spyOn(process, "cwd").mockReturnValue(root)
    const urls = ["releases", "actions"].map((page) => `https://github.com/Acme/widget/${page}`)
    const context = getLinks(urls.map((url) => ({ url, state: "BROKEN", status: 404, own: true })))
    expect((await DOCS_LINKS_CHECK.policy(context)).rationale).toContain(
      `: ${urls.join(", ")}. Run`,
    )
  })

  it("names the rate-limited links beside an own-repository link that did not answer", async () => {
    writeFileSync(path.join(root, "README.md"), "# hi")
    vi.spyOn(process, "cwd").mockReturnValue(root)
    const own = "https://github.com/Acme/widget"
    const silent = { url: `${own}/releases`, state: "BROKEN", status: 404, own: true }
    const limited = [`${own}/actions`, "https://example.com/a"].map((url) => ({
      url,
      state: "BROKEN",
      status: 429,
      own: url.startsWith(own),
    }))
    const getRationale = async (list: readonly Record<string, unknown>[]) =>
      (await DOCS_LINKS_CHECK.policy(getLinks(list))).rationale
    const limitedText = `2 external link(s) answered HTTP 429, so whether they exist was not checked: ${own}/actions, https://example.com/a`
    const end = ". Run the check again once the service answers; a release run fails on this."
    expect(await getRationale([silent, ...limited])).toBe(
      `Not verified (own-repository): DocsLinks: 0 broken local link(s) across 3 checked; 1 link(s) to the package's own repository did not answer, so whether they exist was not checked (a private repository, or one whose default branch does not hold them yet, answers no one): ${own}/releases; ${limitedText}${end}`,
    )
    // An own link that was rate limited is only that, not one that did not answer.
    expect(await getRationale(limited)).toBe(
      `Not verified (rate-limited): DocsLinks: 0 broken local link(s) across 2 checked; ${limitedText}${end}`,
    )
  })

  it("passes a reachable own-repository link", async () => {
    writeFileSync(path.join(root, "README.md"), "# hi")
    vi.spyOn(process, "cwd").mockReturnValue(root)
    const result = await DOCS_LINKS_CHECK.policy(
      getLinks([
        { url: "https://github.com/Acme/widget/releases", state: "OK", status: 200, own: true },
      ]),
    )
    expect(result).toEqual({
      outcome: "pass",
      rationale: "Docs (links): 0 broken local link(s) across 1 checked.",
    })
  })

  it("keeps an unreachable foreign link a degradation, and names the own one beside it", async () => {
    writeFileSync(path.join(root, "README.md"), "# hi")
    vi.spyOn(process, "cwd").mockReturnValue(root)
    const result = await DOCS_LINKS_CHECK.policy(
      getLinks([
        { url: "https://github.com/Acme/widget/releases", state: "BROKEN", status: 404, own: true },
        { url: "https://example.com/gone", state: "BROKEN", status: 404 },
      ]),
    )
    expect(result.outcome).toBe("warn")
    expect(result.rationale).toContain("environment:DocsLinks:https://example.com/gone")
    expect(result.rationale).toContain(
      "(1 external link(s) unreachable: https://example.com/gone; 1 own-repository link(s) did not answer).",
    )
    expect(result.rationale).not.toContain(
      "environment:DocsLinks:https://github.com/Acme/widget/releases",
    )
  })
})
