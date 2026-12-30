import { describe, expect, it } from "vitest"
import { getCitationFile, getRepositoryUrl } from "../scripts/generate/citation.mjs"

const PKG = {
  name: "demo",
  version: "1.2.3",
  license: "MIT",
  repository: "o/demo",
  author: "Jo",
}
const NO_NAME = 'package.json has no "name" for CITATION.cff. Add it.'
const NO_VERSION = 'package.json has no "version" for CITATION.cff. Add it.'
const NO_REPOSITORY =
  'package.json has no "repository" URL for CITATION.cff. Add it as an https or git+https URL.'
const NO_LICENSE =
  'package.json "license" must be an SPDX identifier such as "MIT" for CITATION.cff. Set it.'
const NO_AUTHOR =
  'package.json has no "author" with a name for CITATION.cff. Add { "name": "..." }.'

/** The lines from `authors:` to `repository-code:`, which are all an author can change. */
const listAuthorLines = (author: unknown) => {
  const { text, problems } = getCitationFile({ ...PKG, author })
  const lines = text.split("\n")
  return problems.length > 0
    ? problems
    : lines.slice(
        lines.indexOf("authors:") + 1,
        lines.indexOf('repository-code: "https://github.com/o/demo"'),
      )
}

describe("getRepositoryUrl", () => {
  it("reads the short form, an https URL and an ssh address", () => {
    for (const [repository, url] of [
      ["my-org/a.b-c", "https://github.com/my-org/a.b-c"],
      ["git+https://x.dev/o/a.git", "https://x.dev/o/a"],
      [{ url: "http://x.dev/o/a" }, "http://x.dev/o/a"],
      ["https://x.dev/git+/a.gits/b.git", "https://x.dev/git+/a.gits/b"],
      ["git@x.dev:o/a.git", "https://x.dev/o/a"],
      ["git@x:a", "https://x/a"],
    ] as const)
      expect(getRepositoryUrl(repository)).toBe(url)
  })

  it("answers nothing for any other form", () => {
    for (const repository of [
      undefined,
      null,
      {},
      { url: 1 },
      "demo",
      "a/b/c",
      "a.b/c",
      "x git@x.dev:o/a",
      "git@x.dev:o/a\nb",
      "git@:a",
      "ftp://x.dev/https://y.dev",
    ])
      expect(getRepositoryUrl(repository), String(repository)).toBeUndefined()
  })
})

describe("the author", () => {
  it("reads each part of the text form that is there", () => {
    const name = '  - name: "Jo Lee"'
    const email = '    email: "jo@x.dev"'
    const website = '    website: "https://x.dev"'
    for (const [author, lines] of [
      ["Jo Lee", [name]],
      ["  Jo Lee  ", [name]],
      ["Jo Lee <jo@x.dev>", [name, email]],
      ["Jo Lee (https://x.dev)", [name, website]],
      ["Jo Lee <jo@x.dev>(https://x.dev)", [name, email, website]],
      ["Jo Lee  <jo@x.dev>  (https://x.dev) ", [name, email, website]],
      ["Jo Lee <> ()", [name]],
    ] as const)
      expect(listAuthorLines(author), author).toEqual(lines)
  })

  it("reads the object form, without what is empty", () => {
    expect(listAuthorLines({ name: "Jo", email: "jo@x.dev", url: "https://x.dev" })).toEqual([
      '  - name: "Jo"',
      '    email: "jo@x.dev"',
      '    website: "https://x.dev"',
    ])
    expect(listAuthorLines({ name: "Jo", email: "", url: "" })).toEqual(['  - name: "Jo"'])
  })

  it("asks for a name when there is none to read", () => {
    for (const author of [
      undefined,
      null,
      1,
      {},
      { name: 1 },
      "",
      "<jo@x.dev>",
      "(https://x.dev)",
      "Jo <jo@x.dev> and (https://x.dev)",
      "Jo <jo@x.dev> and more",
    ])
      expect(listAuthorLines(author), JSON.stringify(author)).toEqual([NO_AUTHOR])
  })
})

describe("getCitationFile", () => {
  it("names everything missing at once, and writes nothing", () => {
    const everything = {
      problems: [NO_NAME, NO_VERSION, NO_REPOSITORY, NO_LICENSE, NO_AUTHOR],
      text: "",
    }
    for (const pkg of [
      undefined,
      null,
      {},
      { name: "", version: "", license: "" },
      { name: 1, version: 1, license: 1 },
    ])
      expect(getCitationFile(pkg)).toEqual(everything)
  })

  it("refuses a license that is no SPDX identifier", () => {
    for (const license of ["SEE LICENSE IN LICENSE.md", "UNLICENSED"])
      expect(getCitationFile({ ...PKG, license }).problems).toEqual([NO_LICENSE])
  })

  it("lists each license of a choice, whatever the space around OR", () => {
    const listLicenses = (license: string) => {
      const { text } = getCitationFile({ ...PKG, license })
      return text.slice(text.indexOf("license:"))
    }
    expect(listLicenses("MIT")).toBe('license: "MIT"\n')
    expect(listLicenses("LicenseRef-UNLICENSED")).toBe('license: "LicenseRef-UNLICENSED"\n')
    for (const license of ["MIT OR Apache-2.0", "MIT  OR  Apache-2.0"])
      expect(listLicenses(license)).toBe('license:\n  - "MIT"\n  - "Apache-2.0"\n')
  })
})
