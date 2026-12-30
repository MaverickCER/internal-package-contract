import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { runSmoke } from "../scripts/smoke-floor.mjs"

const HELP = "Usage: internal-package-contract [command] [options]\n  node-floor  read the floor\n"

let dir: string
beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), "ipc-smoke-floor-")))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const run = async (consumer: string | undefined) => {
  const out: string[] = []
  const err: string[] = []
  const code = await runSmoke(consumer, {
    writeOut: (text) => out.push(text),
    writeError: (text) => err.push(text),
  })
  return { code, out: out.join(""), err: err.join("") }
}

/** Installs a stand-in for the packed package into `<dir>/consumer`, with the command and the errors export given. */
const install = (options: {
  help?: string
  code?: number
  errors?: string
  entry?: unknown
  into?: string
}): string => {
  const consumer = path.join(dir, "consumer")
  const bin = path.join(consumer, "node_modules", ".bin")
  const root = path.join(
    options.into ?? consumer,
    "node_modules/@maverickcer/internal-package-contract",
  )
  mkdirSync(bin, { recursive: true })
  mkdirSync(root, { recursive: true })
  writeFileSync(path.join(consumer, "package.json"), "{}")
  writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({
      type: "module",
      exports: { "./package.json": "./package.json", "./errors": options.entry ?? "./errors.js" },
    }),
  )
  writeFileSync(path.join(root, "errors.js"), options.errors ?? "export const ERRORS = {}\n")
  writeFileSync(path.join(root, "nothing.js"), "export {}\n")
  const tool = path.join(bin, "internal-package-contract")
  writeFileSync(
    tool,
    `#!/bin/sh\n[ "$1" = "--help" ] || exit 9\n[ -d node_modules/.bin ] || exit 8\nprintf '%s' '${options.help ?? HELP}'\necho broken >&2\nexit ${String(options.code ?? 0)}\n`,
  )
  chmodSync(tool, 0o755)
  return consumer
}

describe("smoke-floor", () => {
  it("asks for the consumer folder when it is given none", async () => {
    expect(await run(undefined)).toEqual({
      code: 2,
      out: "",
      err: "Usage: node scripts/smoke-floor.mjs <consumer folder>\n",
    })
  })
})

describe.skipIf(process.platform === "win32")("smoke-floor in a consumer", () => {
  it("passes when the command runs and the errors catalog loads, however the export is written", async () => {
    const passed = {
      code: 0,
      out: `smoke-floor: internal-package-contract works on Node.js ${process.versions.node}\n`,
      err: "",
    }
    expect(await run(install({}))).toEqual(passed)
    const both = { import: "./errors.js", default: "./nothing.js" }
    expect(await run(install({ entry: both }))).toEqual(passed)
    expect(await run(install({ entry: { default: "./errors.js" } }))).toEqual(passed)
  })

  it("fails when the command fails, showing what it printed", async () => {
    await expect(run(install({ code: 3 }))).rejects.toThrow(
      "internal-package-contract --help exited 3:\nbroken\n",
    )
  })

  it("fails when the help is not the package's, or does not list the command the job calls", async () => {
    await expect(run(install({ help: `x ${HELP}` }))).rejects.toThrow(/\^Usage/)
    await expect(run(install({ help: HELP.replace("node-floor", "nodefloor") }))).rejects.toThrow(
      /node-floor/,
    )
  })

  it("fails when the package comes from outside the consumer", async () => {
    const consumer = install({ into: dir })
    await expect(run(consumer)).rejects.toThrow(
      `the package resolved outside the consumer: ${path.join(dir, "node_modules", "@maverickcer", "internal-package-contract")}`,
    )
  })

  it("fails when the installed package is a link to a folder beside node_modules", async () => {
    const consumer = install({})
    const installed = path.join(consumer, "node_modules/@maverickcer/internal-package-contract")
    renameSync(installed, path.join(consumer, "linked"))
    symlinkSync(path.join(consumer, "linked"), installed)
    await expect(run(consumer)).rejects.toThrow(
      `the package resolved outside the consumer: ${path.join(consumer, "linked")}`,
    )
  })

  it("fails when the errors catalog exports nothing", async () => {
    await expect(run(install({ entry: "./nothing.js" }))).rejects.toThrow(
      "the errors catalog exports nothing",
    )
  })
})
