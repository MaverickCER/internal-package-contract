// Tests behind the never/only security promises in README.md and SECURITY.md that no other test title names. Each
// title repeats the promise's key words, so the docs claims review can match a promise to the test that holds it.
import { readFileSync, readdirSync, statSync } from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

const ROOT = path.resolve(import.meta.dirname, "..")
const read = (file: string): string => readFileSync(path.join(ROOT, file), "utf8")

/** Every file under a folder whose name matches, node_modules left out. */
function getFilesUnder(dir: string, name: RegExp): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(dir, entry.name)
    if (entry.isDirectory())
      return entry.name === "node_modules" ? [] : getFilesUnder(relative, name)
    return name.test(entry.name) ? [relative] : []
  })
}

/** The shipped source files: what package.json `files` publishes, scaffold templates and typings left out. */
function getShippedSource(): string[] {
  const files = (JSON.parse(read("package.json")) as { files: string[] }).files
  return files
    .filter((entry) => entry !== "template" && !entry.startsWith("!"))
    .flatMap((entry) => {
      // A listed file is source only when its name says so (`tsconfig.json` is not); a folder is walked.
      if (statSync(path.join(ROOT, entry)).isFile())
        return /\.[cm]?[jt]s$/u.test(entry) ? [entry] : []
      return getFilesUnder(entry, /\.(?:ts|mts|mjs|cjs|js)$/u)
    })
    .filter((file) => !/\.d\.m?ts$/u.test(file))
}

describe("verify-consumers", () => {
  it("runs on demand only, never in CI: no workflow IPC runs or scaffolds calls verify-consumers", () => {
    const workflows = [
      ...getFilesUnder(".github/workflows", /\.ya?ml$/u),
      ...getFilesUnder("template", /\.ya?ml$/u),
    ]
    expect(workflows.length).toBeGreaterThan(5)
    const calling = workflows.filter((file) => /verify-consumers/u.test(read(file)))
    expect(calling).toEqual([])
  })
})

describe("SOCKET_SECURITY_API_KEY", () => {
  const READS = [
    // `secrets.SOCKET_SECURITY_API_KEY` inside a `${{ }}` workflow expression is text a message shows, not a read.
    /(?<!secrets)\.\s*SOCKET_SECURITY_API_KEY\b/u,
    /\[\s*["'`]SOCKET_SECURITY_API_KEY["'`]\s*\]/u,
    /\{[^}]*\bSOCKET_SECURITY_API_KEY\b[^}]*\}\s*=/u,
  ]

  it("is read only by the socket CLI: shipped code never reads SOCKET_SECURITY_API_KEY from the environment", () => {
    const source = getShippedSource()
    expect(source.length).toBeGreaterThan(100)
    const reading = source.filter((file) => READS.some((pattern) => pattern.test(read(file))))
    expect(reading).toEqual([])
  })

  it("would see a read: each pattern catches the ways code reads a variable", () => {
    const samples = [
      "const key = process.env.SOCKET_SECURITY_API_KEY",
      'const key = env["SOCKET_SECURITY_API_KEY"]',
      "const { SOCKET_SECURITY_API_KEY } = process.env",
    ]
    for (const sample of samples) expect(READS.some((pattern) => pattern.test(sample))).toBe(true)
    expect(READS.some((pattern) => pattern.test("named SOCKET_SECURITY_API_KEY: ${url}"))).toBe(
      false,
    )
  })
})

describe("what IPC writes", () => {
  const section =
    read("SECURITY.md")
      .split("## What it writes, and how each kind is protected")[1]
      ?.split("\n## ")[0] ?? ""
  const rows = section
    .split("\n")
    .filter((line) => /^\| (?!-|Kind)/u.test(line))
    .map((line) => line.split("|").map((cell) => cell.trim()))

  it("has nothing encrypted at rest: each kind is never written, kept on the machine that made it, or committed to be public", () => {
    expect(rows.length).toBeGreaterThan(3)
    for (const [, kind, , where] of rows) {
      expect(["Secret", "Internal", "Public"]).toContain(kind)
      if (kind === "Secret") expect(where).toBe("Never written")
    }
    expect(rows.some(([, kind]) => kind === "Public")).toBe(true)
  })
})
