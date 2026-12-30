import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ECOSYSTEM_CATALOG } from "../scripts/generate/ecosystem-catalog.mjs"
import { getSiblingLine, getWorksWithRegion } from "../scripts/generate/ecosystem.mjs"
import { run } from "../scripts/generate/run.mjs"

const DATA_LINE =
  "**Data:** declare the fields a capability owns and the getters and mutators that reach them with [data-cap](https://github.com/MaverickCER/data-cap) (`data-cap`; connects through `@acme/mailer/<bridge>`)."

const getPackage = (ecosystem: unknown) => ({
  name: "@acme/mailer",
  "internal-package-contract": { ecosystem },
})
const ABOUT = "Send mail from an app."
const BRIDGES = ["./env", "./server/data-cap", "./errors", "./data"]

describe("the catalog", () => {
  it("names the five packages with their GitHub repository", () => {
    expect(ECOSYSTEM_CATALOG.map((s) => s.id)).toEqual([
      "internal-package-contract",
      "repo-contract",
      "error-cap",
      "env-cap",
      "data-cap",
    ])
    for (const s of ECOSYSTEM_CATALOG)
      expect(s.repository).toBe(`https://github.com/MaverickCER/${s.id}`)
  })
})

describe("getSiblingLine", () => {
  it("renders data-cap in the fixture's shape", () => {
    const dataCap = ECOSYSTEM_CATALOG.find((s) => s.id === "data-cap")!
    expect(getSiblingLine(dataCap, ["@acme/mailer/<bridge>"])).toBe(`- ${DATA_LINE}`)
  })
  it("omits the bridge when the package declares none, and uses the id for an unpublished package", () => {
    expect(getSiblingLine(ECOSYSTEM_CATALOG[0]!, undefined)).toContain(
      "(`internal-package-contract`).",
    )
  })
})

describe("getWorksWithRegion", () => {
  it("lists the siblings a package bridges to, each with its import path, after its own summary", () => {
    const { problems, markdown } = getWorksWithRegion(
      getPackage({ summary: ABOUT, bridges: BRIDGES }),
    )
    expect(problems).toEqual([])
    const lines = markdown.split("\n")
    expect(lines[0]).toBe(ABOUT)
    expect(lines.slice(2)).toEqual([
      "Works with these packages and needs none of them:",
      "",
      "- **Errors:** normalize errors and show a client only what a default-deny policy allows with [error-cap](https://github.com/MaverickCER/error-cap) (`@maverickcer/error-cap`; connects through `@acme/mailer/errors`).",
      "- **Environment:** validate environment variables against typed contracts with [env-cap](https://github.com/MaverickCER/env-cap) (`@maverickcer/env-cap`; connects through `@acme/mailer/env`).",
      "- **Data:** declare the fields a capability owns and the getters and mutators that reach them with [data-cap](https://github.com/MaverickCER/data-cap) (`data-cap`; connects through `@acme/mailer/server/data-cap`, `@acme/mailer/data`).",
    ])
  })
  it("lists every sibling but itself when it declares no bridge", () => {
    const { markdown } = getWorksWithRegion({
      ...getPackage({ summary: "About." }),
      name: "data-cap",
    })
    const items = markdown.split("\n").filter((line) => line.startsWith("- "))
    expect(items).toHaveLength(ECOSYSTEM_CATALOG.length - 1)
    expect(markdown).not.toContain("[data-cap]")
    expect(markdown).not.toContain("connects through")
  })
  it("says what to fix for each wrong shape", () => {
    const getProblems = (ecosystem: unknown) =>
      getWorksWithRegion(getPackage(ecosystem)).problems.join("\n")
    expect(getWorksWithRegion({ name: "x" }).problems[0]).toContain("is missing")
    expect(getProblems("x")).toContain("must be an object")
    expect(getProblems({ summary: "a\nb" })).toContain("summary must be one non-empty line")
    expect(getProblems({ summary: "ok", bridges: ["env"] })).toContain('start with "./"')
    expect(getProblems({ summary: "ok", bridges: ["./nothing"] })).toContain(
      '"./nothing" names no sibling package. Name one of',
    )
    expect(getProblems({ summary: "ok", extra: 1 })).toContain(
      'has a key that is not read: "extra"',
    )
  })
})

describe("getWorksWithRegion, exactly", () => {
  const WHERE = 'package.json "internal-package-contract.ecosystem"'
  const FIX = 'Add { "summary": "<one line about the package>", "bridges": ["./env"] }.'
  const NOT_OBJECT = `${WHERE} must be an object. ${FIX}`
  const SUMMARY = `${WHERE}.summary must be one non-empty line about the package. Write it.`
  const BRIDGE_LIST = `${WHERE}.bridges must be a list of import paths such as "./env" or "./server/data-cap". Fix each entry to start with "./".`
  const IDS = ECOSYSTEM_CATALOG.map((sibling) => sibling.id).join(", ")
  const describeNoSibling = (bridge: string) =>
    `${WHERE}.bridges: "${bridge}" names no sibling package. Name one of ${IDS} in the path, or remove the entry.`

  it("writes nothing and names each problem", () => {
    const missing = {
      problems: [`${WHERE} is missing, and the "works-with" region reads it. ${FIX}`],
      markdown: "",
    }
    expect(getWorksWithRegion(null)).toEqual(missing)
    expect(getWorksWithRegion({ name: "x" })).toEqual(missing)
    const cases: [unknown, string[]][] = [
      [null, [NOT_OBJECT]],
      ["x", [NOT_OBJECT]],
      [[], [NOT_OBJECT]],
      [
        { summary: "ok", extra: 1, more: 2 },
        [
          `${WHERE} has a key that is not read: "extra", "more". Remove it; the keys are "summary" and "bridges".`,
        ],
      ],
      [{}, [SUMMARY]],
      [{ summary: 1 }, [SUMMARY]],
      [{ summary: "" }, [SUMMARY]],
      [{ summary: "  " }, [SUMMARY]],
      [{ summary: "a\rb" }, [SUMMARY]],
      [{ summary: "ok", bridges: "./env" }, [BRIDGE_LIST]],
      [{ summary: "ok", bridges: [["./env"]] }, [BRIDGE_LIST]],
      [{ summary: "ok", bridges: ["a./env"] }, [BRIDGE_LIST]],
      [{ summary: "ok", bridges: ["./env x"] }, [BRIDGE_LIST]],
      [
        { summary: "ok", bridges: ["./one", "./env", "./two"] },
        [describeNoSibling("./one"), describeNoSibling("./two")],
      ],
    ]
    for (const [ecosystem, problems] of cases)
      expect(getWorksWithRegion(getPackage(ecosystem)), JSON.stringify(ecosystem)).toEqual({
        problems,
        markdown: "",
      })
  })

  it("reads a bridge by its last segment that names a sibling, in any case", () => {
    const listIds = (bridge: string) =>
      [
        ...getWorksWithRegion(getPackage({ summary: "ok", bridges: [bridge] })).markdown.matchAll(
          /^- .*? with \[(.*?)\]/gmu,
        ),
      ].map((match) => match[1])
    expect(listIds("./env/data-cap")).toEqual(["data-cap"])
    expect(listIds("./env/client")).toEqual(["env-cap"])
    expect(listIds("./Server/ENV")).toEqual(["env-cap"])
  })

  it("leaves the package itself out by its npm name or its repository name, and needs no name", () => {
    const getText = (name: string | undefined) =>
      getWorksWithRegion({ ...getPackage({ summary: " About. ", bridges: [] }), name }).markdown
    const getLines = (left?: string) =>
      [
        "About.",
        "",
        "Works with these packages and needs none of them:",
        "",
        ...ECOSYSTEM_CATALOG.filter((sibling) => sibling.id !== left).map((sibling) =>
          getSiblingLine(sibling, undefined),
        ),
      ].join("\n")
    expect(getText("@maverickcer/error-cap")).toBe(getLines("error-cap"))
    expect(getText("internal-package-contract")).toBe(getLines("internal-package-contract"))
    expect(getText(undefined)).toBe(getLines())
    expect(
      getWorksWithRegion({ ...getPackage({ summary: "ok", bridges: ["./env"] }), name: undefined })
        .markdown,
    ).toContain("connects through `/env`")
  })

  it("writes the whole line of a sibling, with and without its bridges", () => {
    const sibling = { ...ECOSYSTEM_CATALOG[4]!, summary: "hold data" }
    const start = "- **Data:** hold data with [data-cap](https://github.com/MaverickCER/data-cap)"
    expect(getSiblingLine(sibling, undefined)).toBe(`${start} (\`data-cap\`).`)
    expect(getSiblingLine(sibling, ["a", "b"])).toBe(
      `${start} (\`data-cap\`; connects through \`a\`, \`b\`).`,
    )
  })
})

describe("generate with a works-with region", () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-works-with-"))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const getIo = () => {
    const err: string[] = []
    return { err, io: { writeOut: () => undefined, writeError: (t: string) => err.push(t) } }
  }
  const setup = (readme: string) => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify(getPackage({ summary: "Notifications for apps.", bridges: ["./env"] })),
    )
    writeFileSync(path.join(dir, "README.md"), readme)
  }
  const getReadme = (body: string) =>
    `# P\n\n<!-- ipc:begin works-with -->\n${body}<!-- ipc:end works-with -->\n`

  it("fails --check while the region is stale, and generate rewrites it", async () => {
    setup(getReadme("old\n"))
    const check = getIo()
    expect(await run({ argv: ["--check"], cwd: dir, io: check.io })).toBe(1)
    expect(check.err.join("")).toContain("stale: README.md")
    expect(await run({ argv: [], cwd: dir, io: getIo().io })).toBe(0)
    const text = readFileSync(path.join(dir, "README.md"), "utf8")
    expect(text).toContain("Notifications for apps.")
    expect(text).toContain("`@acme/mailer/env`")
    expect(await run({ argv: ["--check"], cwd: dir, io: getIo().io })).toBe(0)
  })
  it("writes nothing and says what to fix when the package declares no ecosystem", async () => {
    setup(getReadme("old\n"))
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "p" }))
    const h = getIo()
    expect(await run({ argv: [], cwd: dir, io: h.io })).toBe(1)
    expect(h.err.join("")).toContain('"internal-package-contract.ecosystem" is missing')
    expect(readFileSync(path.join(dir, "README.md"), "utf8")).toContain("old")
  })
})
