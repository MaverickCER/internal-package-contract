import { spawnSync } from "node:child_process"
import path from "node:path"
import { describe, expect, it } from "vitest"
import {
  COMMANDS,
  getCommandHelp,
  getHelpText,
  getNearest,
  getUnknownCommand,
  getWantsHelp,
} from "../scripts/contract-help.mjs"
import { OPTIONAL_SETTINGS } from "../scripts/recipes/optional-settings.mjs"

const BIN = path.resolve(import.meta.dirname, "../bin/contract.mjs")

describe("getWantsHelp", () => {
  it("is true for --help or -h anywhere, and for nothing else", () => {
    expect(getWantsHelp(["--help"])).toBe(true)
    expect(getWantsHelp(["--checks", "a", "-h"])).toBe(true)
    expect(getWantsHelp(["--checks", "a"])).toBe(false)
    expect(getWantsHelp([])).toBe(false)
  })
  it("does not take the value of an init option for a request for help", () => {
    expect(getWantsHelp(["init", "--name", "demo", "--description", "-h"])).toBe(false)
    expect(getWantsHelp(["init", "--owner", "--help"])).toBe(false)
    expect(getWantsHelp(["init", "--name", "-h"])).toBe(false)
    expect(getWantsHelp(["init", "--force", "-h"])).toBe(true)
    expect(getWantsHelp(["init", "--name=demo", "--help"])).toBe(true)
    expect(getWantsHelp(["--checks", "-h"])).toBe(true)
    expect(getWantsHelp(["sync", "--name", "-h"])).toBe(true)
  })
})

describe("getHelpText", () => {
  it("documents every subcommand and flag the dispatcher accepts", () => {
    const text = getHelpText()
    for (const word of [
      "init",
      "doctor",
      "exceptions",
      "sync-benchmark-guides",
      "node-floor",
      "update-baseline",
      "install-hooks",
      "site",
      "sync",
      "add",
      "new",
      "generate",
      "promote",
      "upgrade",
      "--changed",
      "--json",
      "--logs",
      "--checks",
      "--skip",
      "--strict",
      "--no-strict",
      "--help",
    ]) {
      expect(text).toContain(word)
    }
    expect(text.startsWith("Usage: internal-package-contract")).toBe(true)
    expect(text).toContain(
      "\n\nReusable CI checks, workflows and document generators shared by every MaverickCER package, added and kept current with one command.\nTogether they are the standard: `init` adds it, `upgrade` keeps it current. With no command, runs every check.\n\nStart:\n",
    )
    expect(text.endsWith("\n")).toBe(true)
  })
})

describe("bin/contract.mjs --help", () => {
  it("prints the usage and exits 0 without running any check, from any directory", () => {
    const result = spawnSync(process.execPath, [BIN, "--help"], {
      cwd: path.dirname(BIN),
      encoding: "utf8",
      timeout: 180_000,
    })
    expect(result.status).toBe(0)
    expect(result.stdout).toBe(getHelpText())
    expect(result.stderr).toBe("")
  })
  it("answers -h after a subcommand with that command's own page, without running it", () => {
    const result = spawnSync(process.execPath, [BIN, "init", "-h"], {
      cwd: path.dirname(BIN),
      encoding: "utf8",
      timeout: 180_000,
    })
    expect(result.status).toBe(0)
    expect(result.stdout).toBe(getCommandHelp("init"))
    expect(result.stdout.startsWith("Usage: internal-package-contract init")).toBe(true)
  })
  it("answers --help after an option with the overview", () => {
    const result = spawnSync(process.execPath, [BIN, "--checks", "Lint", "--help"], {
      cwd: path.dirname(BIN),
      encoding: "utf8",
      timeout: 180_000,
    })
    expect(result.stdout).toBe(getHelpText())
  })
})

describe("the command table", () => {
  it("groups every command, and lists each exactly once in the overview", () => {
    const text = getHelpText()
    for (const group of ["Start:", "Daily:", "Maintain:"]) expect(text).toContain(`\n${group}\n`)
    for (const command of COMMANDS) {
      expect(text.split("\n").filter((line) => line.startsWith(`  ${command.name} `))).toHaveLength(
        1,
      )
    }
    expect(new Set(COMMANDS.map((command) => command.name)).size).toBe(COMMANDS.length)
  })
  it("gives each command a page with its usage, what it does and its options", () => {
    for (const command of COMMANDS) {
      const page = getCommandHelp(command.name)
      expect(page?.startsWith(`Usage: internal-package-contract ${command.usage}\n\n`)).toBe(true)
      expect(page).toContain(command.details)
      for (const [option, text] of command.options ?? []) {
        expect(page).toContain(option)
        expect(page).toContain(text)
      }
      expect(page?.endsWith("\n")).toBe(true)
    }
    expect(getCommandHelp("init")).toContain("\nOptions:\n")
    expect(getCommandHelp("doctor")).not.toContain("Options:")
  })
  it("has no page for something that is not a command", () => {
    expect(getCommandHelp("nope")).toBeUndefined()
    expect(getCommandHelp(undefined)).toBeUndefined()
  })
})

describe("getUnknownCommand", () => {
  it("says nothing for a command, an option, or no arguments", () => {
    for (const argv of [
      [],
      ["doctor"],
      ["init", "--name", "x"],
      ["--checks", "Lint"],
      ["--json"],
    ]) {
      expect(getUnknownCommand(argv)).toBeUndefined()
    }
  })

  it("rejects a word that is neither, and suggests the nearest command when one is close", () => {
    expect(getUnknownCommand(["doctr"])).toContain(
      '"doctr" is not a command. Did you mean `doctor`?',
    )
    expect(getUnknownCommand(["upgarde"])).toContain("Did you mean `upgrade`?")
  })

  it("does not guess when nothing is close", () => {
    expect(getUnknownCommand(["zzzzzzzzzz"])).toBe(
      'internal-package-contract: "zzzzzzzzzz" is not a command. Run `internal-package-contract --help` to see them.\n',
    )
  })

  it("treats the run itself, which has no name to type, as no command and never suggests it", () => {
    const message = getUnknownCommand(["(none)"]) ?? ""
    expect(message).toContain('"(none)" is not a command.')
    expect(message).not.toContain("`(none)`")
    expect(getUnknownCommand(["(non"]) ?? "").not.toContain("`(none)`")
  })
})

describe("the entry point on a mistyped command", () => {
  it("stops at once with exit code 1 instead of starting the contract", () => {
    const result = spawnSync("node", [BIN, "doctr"], { encoding: "utf8", timeout: 180_000 })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("Did you mean `doctor`?")
    expect(result.stdout).toBe("")
  })
})

describe("nearest", () => {
  it("returns the closest name within three edits, ignoring case, and nothing otherwise", () => {
    expect(getNearest("LINT", ["Format", "Lint"])).toBe("Lint")
    expect(getNearest("Lnt", ["Lint"])).toBe("Lint")
    expect(getNearest("abcdefgh", ["Lint"])).toBeUndefined()
    expect(getNearest("x", [])).toBeUndefined()
    expect(getNearest("abcd", ["abcdefg"])).toBe("abcdefg")
    expect(getNearest("abcd", ["abcdefgh"])).toBeUndefined()
    expect(getNearest("kitten", ["sitting"])).toBe("sitting")
  })
})

describe("the entry point on a mistyped check", () => {
  it("fails in one line, before building anything", () => {
    const result = spawnSync("node", [BIN, "--checks", "Lnt"], {
      encoding: "utf8",
      timeout: 180_000,
      cwd: import.meta.dirname,
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Unknown check "Lnt". Did you mean Lint?')
    expect(result.stderr).not.toContain("    at ")
  })
})

describe("add's help", () => {
  it("names every optional check that add check can turn on", () => {
    const details = COMMANDS.find((command) => command.name === "add")?.details ?? ""
    for (const name of Object.keys(OPTIONAL_SETTINGS)) expect(details, name).toContain(name)
  })
})
