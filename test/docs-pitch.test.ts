import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { getHelpText } from "../scripts/contract-help.mjs"

const ROOT = path.resolve(import.meta.dirname, "..")
const read = (file: string): string => readFileSync(path.join(ROOT, file), "utf8")

/** package.json `description` is the pitch's source; its first sentence is the pitch every first screen shows. */
function getPitch(): string {
  const description = (JSON.parse(read("package.json")) as { description: string }).description
  return /^[^.]*\./.exec(description)?.[0] ?? ""
}

describe("the one-line pitch", () => {
  it("is the first sentence of package.json's description", () => {
    expect(getPitch().split(" ").length).toBeGreaterThan(5)
  })

  it("is the README's bold line under the title", () => {
    const [title, blank, line] = read("README.md").split("\n")
    expect([title, blank, line]).toEqual(["# internal-package-contract", "", `**${getPitch()}**`])
  })

  it("opens the --help overview", () => {
    expect(getHelpText().split("\n")[2]).toBe(getPitch())
  })
})
