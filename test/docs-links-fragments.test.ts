// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// DocsLinks fails on a #fragment that names no element on a page of the built site. GitHub and TypeDoc make heading
// ids differently: TypeDoc gives a heading that is all code span an id of "_" (then "_-1", ...), so a link written
// for GitHub (#pkgentry) is dead on the TypeDoc site. This drives the real linkinator over a site on disk with the
// options DocsLinks gives it, then the check's policy over what linkinator reports.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import path from "node:path"
import { LinkChecker } from "linkinator"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { DOCS_LINKS_CHECK } from "../checks/docs-links.js"
import { getLinkinatorOptions } from "../scripts/docs-links-args.mjs"
import { makeContext, makeJsonResult } from "./support.js"

let root: string

beforeEach(() => {
  // The real path: linkinator reports the folder it served, and macOS reaches tmpdir() through a link.
  root = mkdtempSync(path.join(realpathSync(tmpdir()), "ipc-docs-fragments-"))
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

const getFreePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer()
    probe.once("error", reject)
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address()
      probe.close(() => {
        resolve(typeof address === "object" && address !== null ? address.port : 0)
      })
    })
  })

const getPage = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body>${body}</body></html>`

/** The built site: an index linking to anchors on a page whose second heading is all code span, as TypeDoc writes it. */
function writeSite(): string {
  const site = path.join(root, "docs")
  mkdirSync(site, { recursive: true })
  writeFileSync(
    path.join(site, "index.html"),
    getPage(
      "index",
      '<h1 id="top">Docs</h1><a href="#top">top</a> <a href="entry.html#install">install</a> <a href="entry.html#_">TypeDoc id</a> <a href="entry.html#pkgentry">GitHub id</a>',
    ),
  )
  writeFileSync(
    path.join(site, "entry.html"),
    getPage("entry", '<h2 id="install">Install</h2><h2 id="_"><code>pkg/entry</code></h2>'),
  )
  return site
}

async function getCrawl(site: string) {
  const result = await new LinkChecker().check(
    getLinkinatorOptions({ path: site, recurse: true }, await getFreePort(), () => undefined),
  )
  return result.links
    .filter((link) => link.state !== "SKIPPED")
    .map(({ url, status, state, parent }) => ({ url, status, state, parent }))
}

describe("DocsLinks and #fragments in the built site", () => {
  it("reports only the anchor that names no element, at the page's own status", async () => {
    const links = await getCrawl(writeSite())
    const broken = links.filter((link) => link.state === "BROKEN")
    expect(broken).toEqual([
      expect.objectContaining({
        url: expect.stringMatching(/entry\.html#pkgentry$/u),
        status: 200,
      }),
    ])
    expect(links.filter((link) => link.url.includes("#"))).toHaveLength(1)
  })

  it("fails the check on that anchor, with the fix, even though the page itself exists on disk", async () => {
    const site = writeSite()
    const links = await getCrawl(site)
    vi.spyOn(process, "cwd").mockReturnValue(root)
    const getRelativeTo = (file: string) => path.relative(root, file).split(path.sep).join("/")
    const relative = links.map((link) => ({
      ...link,
      url: getRelativeTo(link.url),
      ...(link.parent === undefined ? {} : { parent: getRelativeTo(link.parent) }),
    }))
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(makeJsonResult({ ok: true, value: { links: relative } })),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale: [
        "Docs (links): 1 broken local link(s). Fix each link:",
        '- docs/entry.html#pkgentry (from docs): the page has no element with this id. Point the link at an id the page has (TypeDoc gives a heading that is all code span the id "_"), or make the heading plain text.',
      ].join("\n"),
    })
  })
})

describe("the DocsLinks policy and a dead #fragment", () => {
  it("fails a BROKEN local link with a 2xx status, though its page exists on disk", async () => {
    const cwd = mkdtempSync(path.join(root, "pkg-"))
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    writeFileSync(path.join(cwd, "guide.md"), "# Guide")
    vi.spyOn(process, "cwd").mockReturnValue(cwd)
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(
        makeJsonResult({
          ok: true,
          value: {
            links: [{ url: "guide.md#gone", state: "BROKEN", status: 200, parent: "README.md" }],
          },
        }),
      ),
    )
    expect(result.outcome).toBe("fail")
    expect(result.rationale).toContain(
      "- guide.md#gone (from README.md): the page has no element with this id.",
    )
  })

  it("still lets through a bare folder link that exists on disk (HTTP 404 from linkinator)", async () => {
    const cwd = mkdtempSync(path.join(root, "pkg-"))
    writeFileSync(path.join(cwd, "README.md"), "# hi")
    mkdirSync(path.join(cwd, "specs", "decisions"), { recursive: true })
    vi.spyOn(process, "cwd").mockReturnValue(cwd)
    const result = await DOCS_LINKS_CHECK.policy(
      makeContext(
        makeJsonResult({
          ok: true,
          value: { links: [{ url: "specs/decisions/", state: "BROKEN", status: 404 }] },
        }),
      ),
    )
    expect(result.outcome).toBe("pass")
  })
})
