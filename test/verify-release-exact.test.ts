import { execFileSync } from "node:child_process"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { gzipSync } from "node:zlib"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { QUERY_LIMIT_MS } from "../scripts/command-limits.mjs"
import { compareRelease, getRealSources, run } from "../scripts/verify-release/run.mjs"
import type { Sources } from "../scripts/verify-release/run.mjs"

// The exact text each difference prints, and the real sources: `npm pack` through a stand-in command, `git` for real.

const getFile = (name: string, content: string) => ({ name, content: Buffer.from(content) })
const getTagged = (files: Record<string, string>) => (file: string) => {
  const text = files[file]
  return text === undefined ? undefined : Buffer.from(text)
}
const NEXT = "Make the next release from the tagged commit, so the two agree."

describe("compareRelease()", () => {
  it("prints both digests of a file that differs, twelve characters each", () => {
    expect(
      compareRelease({
        published: [getFile("README.md", "published")],
        tagged: getTagged({ "README.md": "tagged" }),
        built: [],
      }),
    ).toEqual({
      problems: [
        `README.md differs from the tagged file (tarball sha256 b04e5ea201bb, tag 2ea11021a75a). ${NEXT}`,
      ],
      compared: 1,
      built: 0,
    })
  })

  it("lists the problems by file name, and names every built prefix", () => {
    const { problems, built } = compareRelease({
      published: [getFile("c.js", ""), getFile("lib/x.js", ""), getFile("a.js", "")],
      tagged: getTagged({}),
      built: ["dist/", "lib/"],
    })
    expect(problems).toEqual(
      ["a.js", "c.js"].map(
        (name) =>
          `${name} is in the tarball but not in the tagged tree, and is not under a built prefix (dist/, lib/). Pass --built <prefix> if it is build output; otherwise make the next release from the tagged commit.`,
      ),
    )
    expect(built).toBe(1)
  })

  it("prints a manifest field as JSON with its keys in order, however each side orders them", () => {
    const published = { exports: { b: ["x", "y"], a: null }, files: ["dist"], main: "a.js" }
    const same = { main: "a.js", files: ["dist"], exports: { a: null, b: ["x", "y"] } }
    const getProblems = (manifest: unknown) =>
      compareRelease({
        published: [getFile("package.json", JSON.stringify(published))],
        tagged: getTagged({ "package.json": JSON.stringify(manifest) }),
        built: [],
      })
    expect(getProblems(same)).toEqual({ problems: [], compared: 1, built: 0 })
    expect(getProblems({ exports: { b: ["y", "x"], a: null }, files: { 0: "dist" } })).toEqual({
      problems: [
        `package.json "main" differs: the tarball has "a.js", the tag has undefined. ${NEXT}`,
        `package.json "exports" differs: the tarball has {"a":null,"b":["x","y"]}, the tag has {"a":null,"b":["y","x"]}. ${NEXT}`,
        `package.json "files" differs: the tarball has ["dist"], the tag has {"0":"dist"}. ${NEXT}`,
      ],
      compared: 1,
      built: 0,
    })
  })

  it("counts no package.json that cannot be compared, and says which side to fix", () => {
    const published = [getFile("package.json", "{}")]
    expect(
      compareRelease({ published, tagged: getTagged({ "package.json": "{" }), built: [] }),
    ).toEqual({
      problems: [
        "package.json does not parse as JSON in the tarball or the tag. Make the next release from a tree whose package.json is valid.",
      ],
      compared: 0,
      built: 0,
    })
    expect(compareRelease({ published, tagged: getTagged({}), built: [] }).compared).toBe(0)
  })
})

describe("run()", () => {
  let cwd: string
  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), "ipc-verify-exact-"))
    writeFileSync(path.join(cwd, "package.json"), MANIFEST)
  })
  afterEach(() => rmSync(cwd, { recursive: true, force: true }))

  const MANIFEST = JSON.stringify({ name: "@acme/w", version: "1.0.0" })
  const USAGE =
    "Usage: internal-package-contract verify-release [--tag vX.Y.Z] [--built <prefix>]...\n"
  const PUBLISHED = [getFile("package.json", MANIFEST)]
  const runWith = (argv: string[], over: Partial<Sources> = {}) => {
    const asked: string[] = []
    let out = ""
    let err = ""
    const code = run({
      argv,
      cwd,
      io: {
        writeOut: (text) => {
          out += text
        },
        writeError: (text) => {
          err += text
        },
      },
      sources: {
        published: (name, version) => {
          asked.push(`${name}@${version}`)
          return PUBLISHED
        },
        tagged: (tag) => {
          asked.push(tag)
          return getTagged({ "package.json": MANIFEST })
        },
        ...over,
      },
    })
    return { code, out, err, asked }
  }

  it("refuses each wrong argument with the problem and the usage, before it asks anyone", () => {
    for (const [argv, problem] of [
      [["--wat"], "unknown argument --wat"],
      [["--wat", "x"], "unknown argument --wat"],
      [["--tag"], "--tag needs a value"],
      [["--built"], "--built needs a value"],
      [["--tag", "v1.0.0", "--built"], "--built needs a value"],
      [["--tag", "v1.0.0", "v2.0.0"], "unknown argument v2.0.0"],
    ] as const)
      expect(runWith([...argv])).toEqual({
        code: 2,
        out: "",
        err: `verify-release: ${problem}.\n${USAGE}`,
        asked: [],
      })
  })

  it("takes only a leading v off the tag, and every --built prefix, each ending in one slash", () => {
    const files = ["lib/a.js", "library.js", "out/b.js", "dist/c.js"].map((name) =>
      getFile(name, ""),
    )
    const result = runWith(["--built", "lib", "--tag", "v2.0.0-dev.1", "--built", "out/"], {
      published: () => files,
    })
    expect(result.asked).toEqual(["v2.0.0-dev.1"])
    expect(result.code).toBe(1)
    expect(result.err).toBe(
      `verify-release: @acme/w@2.0.0-dev.1 does not match v2.0.0-dev.1:\n${[
        "dist/c.js",
        "library.js",
      ]
        .map(
          (name) =>
            `- ${name} is in the tarball but not in the tagged tree, and is not under a built prefix (lib/, out/). Pass --built <prefix> if it is build output; otherwise make the next release from the tagged commit.`,
        )
        .join(
          "\n",
        )}\nThe published tarball holds something the tag does not. Find how it was packed, then publish a corrected patch release and deprecate this one.\n`,
    )
    expect(runWith(["--tag", "dev-v3"]).asked).toEqual(["dev-v3", "@acme/w@dev-v3"])
  })

  it("counts built files in the plural unless there is one", () => {
    const getOut = (count: number) =>
      runWith([], {
        published: () => [
          ...PUBLISHED,
          ...Array.from({ length: count }, (_, index) => getFile(`dist/${String(index)}.js`, "")),
        ],
      }).out
    const START = "[verify-release] @acme/w@1.0.0 matches v1.0.0: 1 files identical; "
    expect(getOut(0)).toBe(`${START}0 built files not compared.\n`)
    expect(getOut(1)).toBe(`${START}1 built file not compared.\n`)
    expect(getOut(2)).toBe(`${START}2 built files not compared.\n`)
  })

  it("prints why a source could not answer, trimmed, and the next step", () => {
    expect(runWith([], { published: () => ({ error: "\n404 Not Found\n\n" }) }).err).toBe(
      "verify-release: the registry did not give @acme/w@1.0.0: 404 Not Found\nA release can take a minute to appear. Check the name and version, wait, and run it again.\n",
    )
    expect(runWith([], { tagged: () => ({ error: "no tag" }) }).err).toBe(
      "verify-release: no tag\n",
    )
    rmSync(path.join(cwd, "package.json"))
    expect(runWith([])).toEqual({
      code: 2,
      out: "",
      err: "verify-release: there is no readable package.json here. Run it from the package's root.\n",
      asked: [],
    })
  })
})

/** A gzipped tar of one `package/<name>` entry, as `npm pack` writes one. */
const getTarball = (name: string, text: string) => {
  const body = Buffer.from(text)
  const header = Buffer.alloc(512)
  header.write(`package/${name}`, 0, "utf8")
  header.write(body.length.toString(8).padStart(11, "0"), 124, "utf8")
  header.write("0", 156, "utf8")
  return gzipSync(
    Buffer.concat([header, body, Buffer.alloc(512 - (body.length % 512)), Buffer.alloc(1024)]),
  )
}

describe("getRealSources()", () => {
  type Call = { command: string; args: string[]; options: Record<string, unknown> }
  const calls: Call[] = []
  /** Stands in for `execFileSync`: records the call, then answers as given. */
  const getExecute = (answer: (call: Call) => unknown) =>
    ((command: string, args: string[], options: Record<string, unknown>) => {
      const call = { command, args, options }
      calls.push(call)
      return answer(call)
    }) as unknown as typeof execFileSync
  beforeEach(() => {
    calls.length = 0
  })

  it("packs the version the registry serves into a folder of its own, without scripts, and removes the folder", () => {
    const { published } = getRealSources(
      "/nowhere",
      getExecute(({ options }) => {
        writeFileSync(
          path.join(String(options["cwd"]), "w-1.0.0.tgz"),
          getTarball("LICENSE", "MIT"),
        )
        return JSON.stringify([{ filename: "w-1.0.0.tgz" }])
      }),
    )
    expect(published("@acme/w", "1.0.0")).toEqual([
      { name: "LICENSE", content: Buffer.from("MIT") },
    ])
    const scratch = String(calls[0]?.options["cwd"])
    expect(path.dirname(scratch)).toBe(path.resolve(tmpdir()))
    expect(path.basename(scratch)).toMatch(/^ipc-verify-release-/u)
    expect(calls).toEqual([
      {
        command: "npm",
        args: [
          "pack",
          "@acme/w@1.0.0",
          "--pack-destination",
          scratch,
          "--json",
          "--ignore-scripts",
        ],
        options: {
          cwd: scratch,
          encoding: "utf8",
          timeout: QUERY_LIMIT_MS,
          stdio: ["ignore", "pipe", "pipe"],
        },
      },
    ])
    expect(existsSync(scratch)).toBe(false)
  })

  it("gives npm's own error text, or the error's message when npm printed none, and still removes the folder", () => {
    const throwing = getRealSources(
      "/nowhere",
      getExecute(() => {
        throw Object.assign(new Error("Command failed"), { stderr: "npm error 404" })
      }),
    )
    expect(throwing.published("@acme/w", "1.0.0")).toEqual({ error: "npm error 404" })
    const missing = getRealSources(
      "/nowhere",
      getExecute(() => {
        throw new Error("spawn npm ENOENT")
      }),
    )
    expect(missing.published("@acme/w", "1.0.0")).toEqual({ error: "spawn npm ENOENT" })
    for (const { options } of calls) expect(existsSync(String(options["cwd"]))).toBe(false)
  })

  describe("the tag", () => {
    let repo: string
    beforeEach(() => {
      repo = mkdtempSync(path.join(tmpdir(), "ipc-verify-tag-"))
      const runGit = (...args: string[]) =>
        execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
          cwd: repo,
          stdio: "ignore",
        })
      runGit("init", "-q")
      writeFileSync(path.join(repo, "a.txt"), "tagged")
      runGit("add", "a.txt")
      runGit("-c", "commit.gpgsign=false", "commit", "-q", "--no-gpg-sign", "-m", "a")
      runGit("-c", "tag.gpgsign=false", "tag", "v1.0.0")
      writeFileSync(path.join(repo, "a.txt"), "changed since")
    })
    afterEach(() => rmSync(repo, { recursive: true, force: true }))

    it("reads a file as the tag holds it, and nothing for one it lacks", () => {
      const real = getExecute(({ command, args, options }) => execFileSync(command, args, options))
      const read = getRealSources(repo, real).tagged("v1.0.0")
      if (typeof read !== "function") throw new Error(read.error)
      expect(read("a.txt")?.toString()).toBe("tagged")
      expect(read("b.txt")).toBeUndefined()
      expect(calls).toEqual([
        {
          command: "git",
          args: ["rev-parse", "--verify", "-q", "v1.0.0^{commit}"],
          options: { cwd: repo, stdio: "ignore", timeout: QUERY_LIMIT_MS },
        },
        ...["a.txt", "b.txt"].map((file) => ({
          command: "git",
          args: ["show", `v1.0.0:${file}`],
          options: {
            cwd: repo,
            maxBuffer: 256 * 1024 * 1024,
            timeout: QUERY_LIMIT_MS,
            stdio: ["ignore", "pipe", "ignore"],
          },
        })),
      ])
    })

    it("says how to get a tag that is not here, through the command it runs by default", () => {
      expect(getRealSources(repo).tagged("v9.9.9")).toEqual({
        error:
          "the tag v9.9.9 does not exist here. Fetch it with `git fetch --tags`, or pass the right --tag.",
      })
    })
  })
})
