import { execFileSync } from "node:child_process"
import { generateKeyPairSync, randomInt } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  getScanConfig,
  listPublishedFiles,
  listRepositoryFiles,
  listScannedFiles,
  runSecretlint,
} from "../scripts/secret-scan.mjs"
import { PATTERN_RULE, PRESET_RULE } from "../scripts/secret-rules.mjs"
import { getEmptyHooksPath } from "./support.js"

const HEX = "0123456789abcdef"
const DIGITS = "0123456789"
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"

/** Random text of `length` characters from `alphabet`: each run scans a value nobody ever issued. */
const getRandom = (length: number, alphabet = LETTERS + DIGITS): string =>
  Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join("")

/** A JSON Web Token with `payload`, signed by nobody. */
const getToken = (payload: object): string =>
  [{ alg: "HS256", typ: "JWT" }, payload]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
    .concat(getRandom(43))
    .join(".")

const getPrivateKey = (): string =>
  generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }).toString()

let dir: string
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "ipc-run-secretlint-"))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const runGit = (...args: string[]): void => {
  execFileSync("git", args, { cwd: dir, stdio: "ignore" })
}
const initGit = (): void => runGit("-c", `core.hooksPath=${getEmptyHooksPath()}`, "init", "-q")
const write = (name: string, text: string): void => {
  mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
  writeFileSync(path.join(dir, name), text)
}
/** Scans `dir`, and returns the exit code with what was printed. */
const scan = async (...argv: string[]): Promise<{ code: number; printed: string }> => {
  let printed = ""
  const code = await runSecretlint(argv, dir, (text) => {
    printed += text
  })
  return { code, printed }
}

describe("listRepositoryFiles()", () => {
  it("lists the tracked files, an ignored one included, and the untracked ones git does not ignore", () => {
    initGit()
    write(".gitignore", "generated/\n.env\n")
    write("tracked.txt", "a")
    write(".env", "a")
    runGit("add", "-f", "tracked.txt", ".gitignore", ".env")
    write("untracked.txt", "b")
    write("generated/big.bin", "c")
    expect(listRepositoryFiles(dir).sort()).toEqual([
      ".env",
      ".gitignore",
      "tracked.txt",
      "untracked.txt",
    ])
  })

  it("fails when git does, even when git printed part of a list or did not start", () => {
    const run = vi.fn(() => ({ status: 128, stdout: "a.ts\0", stderr: "fatal: no" }))
    // @ts-expect-error: the fake answers with the fields this script reads
    expect(() => listRepositoryFiles(dir, run)).toThrow(
      "`git ls-files` failed (exit 128), so the files to scan are not known. Run it in the package folder and fix what it prints.\nfatal: no",
    )
    expect(run).toHaveBeenCalledWith(
      "git",
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { cwd: dir, encoding: "utf8", maxBuffer: Infinity },
    )
    // @ts-expect-error: the fake answers with the fields this script reads
    expect(() => listRepositoryFiles(dir, () => ({ status: null }))).toThrow("(exit null)")
  })
})

describe("listPublishedFiles()", () => {
  it("lists what npm would publish, and runs no lifecycle script", () => {
    write(
      "package.json",
      JSON.stringify({
        name: "x",
        version: "1.0.0",
        files: ["dist"],
        scripts: { prepack: "node -e 'process.exit(1)'" },
      }),
    )
    write("dist/a.js", "a")
    write("notes.txt", "b")
    expect(listPublishedFiles(dir).sort()).toEqual(["dist/a.js", "package.json"])
  })

  it("lists nothing for a private package, or with no manifest", () => {
    const run = vi.fn()
    expect(listPublishedFiles(dir, run)).toEqual([])
    write("package.json", JSON.stringify({ name: "x", private: true }))
    expect(listPublishedFiles(dir, run)).toEqual([])
    expect(run).not.toHaveBeenCalled()
  })

  it("fails when npm does", () => {
    write("package.json", JSON.stringify({ name: "x" }))
    expect(() => listPublishedFiles(dir)).toThrow("`npm pack` failed")
  })
})

describe("listScannedFiles()", () => {
  it("lists each file once, sorted, without the lockfiles and the deleted ones", () => {
    const lockfiles = ["npm-shrinkwrap.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock"]
    for (const name of ["b.txt", "a.txt", ...lockfiles, "sub/yarn.lock"]) write(name, "a")
    expect(
      listScannedFiles(dir, ["b.txt", "a.txt", "b.txt", "gone.txt", ...lockfiles, "sub/yarn.lock"]),
    ).toEqual([path.join(dir, "a.txt"), path.join(dir, "b.txt")])
  })
})

describe("getScanConfig()", () => {
  it("uses the bundled rules when the package has none", async () => {
    const { rules } = await getScanConfig(dir, undefined)
    expect(rules.map((rule) => rule.id)).toEqual([PRESET_RULE, PATTERN_RULE])
  })

  it("adds the bundled token formats to the package's own config", async () => {
    write(".secretlintrc.json", JSON.stringify({ rules: [{ id: PRESET_RULE }] }))
    const { rules } = await getScanConfig(dir, path.join(dir, ".secretlintrc.json"))
    expect(rules.map((rule) => rule.id)).toEqual([PRESET_RULE, PATTERN_RULE])
    expect(rules[1]?.options?.["patterns"]).not.toEqual([])
  })
})

describe("runSecretlint()", () => {
  it("finds a token in a committed file git ignores, in a published file, and in an untracked file", async () => {
    initGit()
    write(".gitignore", ".env\ndist\n")
    write("package.json", JSON.stringify({ name: "x", version: "1.0.0", files: ["dist"] }))
    for (const name of [".env", "dist/a.js", "app/[id]/route.ts", "local.log"])
      write(name, `x = "ghp_${getRandom(36)}"\n`)
    runGit("add", "-f", ".env")
    const { code, printed } = await scan()
    expect(code).toBe(1)
    for (const name of [".env", "dist/a.js", "app/[id]/route.ts", "local.log"])
      expect(printed).toContain(path.join(dir, name))
    expect(printed).not.toContain("ghp_")
  })

  it("exits 0 and says nothing when there is no finding", async () => {
    initGit()
    write("a.txt", "a")
    expect(await scan()).toEqual({ code: 0, printed: "" })
  })

  it("scans the named files alone", async () => {
    write("a.txt", "a")
    write("b.txt", `ghp_${getRandom(36)}`)
    expect((await scan("a.txt")).code).toBe(0)
    expect((await scan("a.txt", "b.txt")).code).toBe(1)
  })

  it("writes the JSON report, in a folder that does not exist yet, and leaves the verdict to its reader", async () => {
    write("b.txt", `ghp_${getRandom(36)}`)
    expect(await scan("--output", "out/reports/s.json", "b.txt")).toEqual({ code: 0, printed: "" })
    const report = JSON.parse(readFileSync(path.join(dir, "out/reports/s.json"), "utf8")) as {
      filePath: string
      messages: { ruleId: string }[]
    }[]
    expect(report.map((file) => [file.filePath, file.messages.map((m) => m.ruleId)])).toEqual([
      [path.join(dir, "b.txt"), ["@secretlint/secretlint-rule-github"]],
    ])
  })

  it("scans nothing under a config that turns part of the scan off, and says what to change", async () => {
    write("a.txt", "a")
    write(".secretlintrc.json", JSON.stringify({ rules: [{ id: PRESET_RULE, disabled: true }] }))
    const own = path.join(dir, ".secretlintrc.json")
    expect(await scan("--secretlintrc", own, "a.txt")).toEqual({
      code: 1,
      printed: `.secretlintrc.json turns off part of the secret scan, so nothing was scanned. Fix each one:\n- It sets "disabled" on ${PRESET_RULE}. Remove that, and list the exact value to allow in the rule's "allows" option.\n`,
    })
  })

  it("honors the package's own allow for a bundled token format", async () => {
    write("a.txt", `hf_${"a".repeat(33)}1`)
    expect((await scan("a.txt")).code).toBe(1)
    const rules = [
      { id: PRESET_RULE },
      { id: PATTERN_RULE, options: { allows: ["/^hf_a{33}1$/"] } },
    ]
    write(".secretlintrc.json", JSON.stringify({ rules }))
    const own = path.join(dir, ".secretlintrc.json")
    expect((await scan("--secretlintrc", own, "a.txt")).code).toBe(0)
  })

  it("fails outside a git repository", async () => {
    const { code, printed } = await scan()
    expect(code).toBe(1)
    expect(printed).toContain("`git ls-files` failed")
  })
})

describe("the bundled token formats", () => {
  it.each([
    ["age", () => `AGE-SECRET-KEY-1${getRandom(58, "ABCDEFGHJKLMNPQRSTUVWXYZ")}`],
    ["Airtable", () => `pat${getRandom(14)}.${getRandom(64, HEX)}`],
    ["Atlassian", () => `ATATT3${getRandom(186)}`],
    ["Azure storage", () => `AccountKey=${getRandom(86)}==`],
    ["Azure client secret", () => `${getRandom(3)}8Q~${getRandom(34)}`],
    ["Brevo", () => `xkeysib-${getRandom(64, HEX)}-${getRandom(16)}`],
    ["Cloudflare origin CA", () => `v1.0-${getRandom(24, HEX)}-${getRandom(146, HEX)}`],
    ["DigitalOcean", () => `dop_v1_${getRandom(64, HEX)}`],
    ["Discord bot", () => `M${getRandom(25)}.${getRandom(6)}.${getRandom(38)}`],
    [
      "Discord webhook",
      () => `https://discord.com/api/webhooks/${getRandom(18, DIGITS)}/${getRandom(68)}`,
    ],
    ["Doppler", () => `dp.pt.${getRandom(43)}`],
    ["Fly.io", () => `fo1_${getRandom(43)}`],
    ["Google API", () => `AIza${getRandom(35)}`],
    ["Google OAuth", () => `GOCSPX-${getRandom(28)}`],
    ["Heroku", () => `HRKU-AA${getRandom(58)}`],
    ["Hugging Face", () => `hf_${getRandom(33)}7`],
    ["New Relic", () => `NRAK-${getRandom(27, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}`],
    ["PlanetScale", () => `pscale_tkn_${getRandom(43)}`],
    ["Postman", () => `PMAK-${getRandom(24, HEX)}-${getRandom(34, HEX)}`],
    ["a short private key", getPrivateKey],
    ["a private key in JSON", () => JSON.stringify({ key: getPrivateKey() })],
    [
      "a private key in JSON in JSON",
      () => JSON.stringify(JSON.stringify({ key: getPrivateKey() })),
    ],
    ["Pulumi", () => `pul-${getRandom(40, HEX)}`],
    ["PyPI", () => `pypi-AgEIcHlwaS5vcmc${getRandom(80)}`],
    ["Resend", () => `re_${getRandom(8)}_${getRandom(24)}`],
    ["RubyGems", () => `rubygems_${getRandom(48, HEX)}`],
    ["Sentry user", () => `sntryu_${getRandom(64, HEX)}`],
    ["Sentry organization", () => `sntrys_eyJ${getRandom(80)}_${getRandom(43)}`],
    ["Square", () => `EAAA${getRandom(60)}`],
    ["Square OAuth", () => `sq0csp-${getRandom(43)}`],
    ["Stripe webhook", () => `whsec_${getRandom(32)}`],
    ["Supabase access token", () => `sbp_${getRandom(40, HEX)}`],
    ["Supabase secret key", () => `sb_secret_${getRandom(31)}`],
    ["Supabase service key", () => getToken({ ref: getRandom(20), role: "service_role" })],
    ["Supabase service key, shifted", () => getToken({ ref: getRandom(21), role: "service_role" })],
    ["Supabase service key, again", () => getToken({ ref: getRandom(22), role: "service_role" })],
    ["Telegram", () => `${getRandom(10, "123456789")}:AA${getRandom(33)}`],
    ["Twilio", () => `SK${getRandom(32, HEX)}`],
  ])("finds %s", async (_name, create) => {
    write("a.txt", `value = "${create()}"\n`)
    const { code, printed } = await scan("a.txt")
    expect(printed).toContain(PATTERN_RULE)
    expect(code).toBe(1)
  })

  it.each([
    ["a public key", () => `-----BEGIN PUBLIC KEY-----\n${getRandom(60)}\n`],
    ["an anonymous Supabase key", () => getToken({ ref: "abc", role: "anon" })],
    ["a commit hash", () => getRandom(40, HEX)],
    ["prefixes in prose", () => "re_export_everything whsec_ hf_ dop_v1_ AIza SKU pat pul-request"],
    ["a private key's first line alone", () => "-----BEGIN PRIVATE KEY-----"],
  ])("passes %s", async (_name, create) => {
    write("a.txt", `value = "${create()}"\n`)
    expect(await scan("a.txt")).toEqual({ code: 0, printed: "" })
  })
})
