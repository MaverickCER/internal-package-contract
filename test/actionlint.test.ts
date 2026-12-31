// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The actionlint the GithubActions check runs: pinned to the official release's checksums, verified before it is
// unpacked and before every run, and fed only the environment the check hands on.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import AdmZip from "adm-zip"
import { create } from "tar"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { buildActionlintEnv, createGithubActionsCheck } from "../checks/github-actions.js"
import { ACTIONLINT_VERSION, ASSETS, SOURCE, getAssetUrl } from "../scripts/actionlint/assets.mjs"
import { ActionlintError, ensureActionlint, getSha256 } from "../scripts/actionlint/fetch.mjs"
import { runActionlint } from "../scripts/actionlint/run.mjs"
import { makeContext, makeResult } from "./support.js"

// The run script looks for shellcheck on PATH the way the host does; these tests give it one to find.
const HOST = process.platform === "win32" ? "win32" : "linux"
function getFakeShellcheck(root: string): string {
  const file = path.join(root, "sc-bin", HOST === "win32" ? "shellcheck.EXE" : "shellcheck")
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, "#!/bin/sh\nexit 0\n")
  chmodSync(file, 0o755)
  return file
}

// actionlint_1.7.12_checksums.txt as published, byte for byte (SOURCE.url, read 2026-12-24).
const CHECKSUMS = `5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644  actionlint_1.7.12_darwin_amd64.tar.gz
aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f  actionlint_1.7.12_darwin_arm64.tar.gz
7170cc3db006f83154583dc385c84bea3f6ee767a167bb9ca41de6593ebbb186  actionlint_1.7.12_freebsd_386.tar.gz
3de1b027d0b749e81d6d972cbf5d14dc708a275248da1ba4eed4a9af707d1339  actionlint_1.7.12_freebsd_amd64.tar.gz
72a44b32c2d032700e6d0c23ca2f540b67519ec68db098ddfcfa96059e61f723  actionlint_1.7.12_linux_386.tar.gz
8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8  actionlint_1.7.12_linux_amd64.tar.gz
325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6  actionlint_1.7.12_linux_arm64.tar.gz
ae4a0a5227578e66f5d00ee02788d5c64fdae1fa6484ab88ceaeee9359c28fa4  actionlint_1.7.12_linux_armv6.tar.gz
cdc8643b2c8dc890c76ad16095da97e75f86572805cc3573cc13f31ea0f19127  actionlint_1.7.12_windows_386.zip
6e7241b51e6817ea6a047693d8e6fed13b31819c9a0dd6c5a726e1592d22f6e9  actionlint_1.7.12_windows_amd64.zip
cadcf7ea4efe3a68728893813643cebe1185e5b1d4be5b96245f65c9a4d5ea41  actionlint_1.7.12_windows_arm64.zip
`

describe("the pinned actionlint release", () => {
  it("quotes the release's checksums file byte for byte", () => {
    expect(getSha256(new TextEncoder().encode(CHECKSUMS))).toBe(SOURCE.sha256)
    expect(SOURCE.url).toBe(getAssetUrl(`actionlint_${ACTIONLINT_VERSION}_checksums.txt`))
  })

  it("takes every archive hash from that file", () => {
    for (const asset of Object.values(ASSETS)) {
      expect(CHECKSUMS).toContain(`${asset.sha256}  ${asset.archive}\n`)
    }
  })

  it("covers every platform the CI matrix runs on", () => {
    expect(Object.keys(ASSETS).sort()).toEqual([
      "darwin-arm64",
      "darwin-x64",
      "linux-arm64",
      "linux-x64",
      "win32-arm64",
      "win32-x64",
    ])
  })
})

describe("ensureActionlint", () => {
  let dir: string
  let cacheDir: string
  const BINARY = "#!/bin/sh\necho actionlint\n"
  let tarball: Uint8Array
  let zip: Uint8Array

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "ipc-actionlint-"))
    cacheDir = path.join(dir, "cache")
    const src = path.join(dir, "src")
    mkdirSync(src)
    writeFileSync(path.join(src, "actionlint"), BINARY)
    writeFileSync(path.join(src, "README.md"), "not the binary")
    chmodSync(path.join(src, "actionlint"), 0o755)
    const tarFile = path.join(dir, "a.tar.gz")
    await create({ gzip: true, file: tarFile, cwd: src }, ["README.md", "actionlint"])
    tarball = new Uint8Array(await import("node:fs").then((fs) => fs.readFileSync(tarFile)))
    const archive = new AdmZip()
    archive.addFile("README.md", Buffer.from("not the binary"))
    archive.addFile("actionlint.exe", Buffer.from(BINARY))
    zip = new Uint8Array(archive.toBuffer())
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  const getBinarySha = () => getSha256(new TextEncoder().encode(BINARY))
  const getTableFor = (archive: Uint8Array, name: string, binary = "actionlint") => ({
    "linux-x64": {
      archive: name,
      sha256: getSha256(archive),
      binary,
      binarySha256: getBinarySha(),
    },
  })
  const serve = (bytes: Uint8Array, status = 200) =>
    vi.fn<typeof fetch>(async () => new Response(bytes, { status }))
  const getFilesUnder = (folder: string): string[] =>
    existsSync(folder) ? readdirSync(folder, { recursive: true }).map(String) : []

  it("refuses a tampered archive before unpacking it, and writes nothing", async () => {
    const tampered = new Uint8Array(tarball)
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff
    const fetch = serve(tampered)
    const failure = ensureActionlint({
      cacheDir,
      platform: "linux",
      arch: "x64",
      assets: getTableFor(tarball, "a.tar.gz"),
      fetch,
    })
    await expect(failure).rejects.toThrow(ActionlintError)
    await expect(failure).rejects.toMatchObject({
      name: "ActionlintError",
      code: "archive-mismatch",
    })
    await expect(failure).rejects.toThrow(
      /not the pinned .*so it was not unpacked or run\. Run the check again/u,
    )
    expect(getFilesUnder(cacheDir)).toEqual([])
  })

  it("unpacks a verified tar.gz and checks the binary", async () => {
    const fetch = serve(tarball)
    const assets = getTableFor(tarball, "a.tar.gz")
    const binary = await ensureActionlint({
      cacheDir,
      platform: "linux",
      arch: "x64",
      assets,
      fetch,
    })
    expect(binary).toBe(path.join(cacheDir, ACTIONLINT_VERSION, "linux-x64", "actionlint"))
    const { readFileSync } = await import("node:fs")
    expect(readFileSync(binary, "utf8")).toBe(BINARY)
    expect(getFilesUnder(path.dirname(binary))).toEqual(["actionlint"])
    expect(fetch).toHaveBeenCalledWith(
      `https://github.com/rhysd/actionlint/releases/download/v${ACTIONLINT_VERSION}/a.tar.gz`,
      expect.objectContaining({ redirect: "follow" }),
    )
  })

  // Windows keeps no executable bit, so this runs on POSIX only (a frozen platform row).
  it.skipIf(process.platform === "win32")(
    "keeps the unpacked tar.gz binary executable",
    async () => {
      const binary = await ensureActionlint({
        cacheDir,
        platform: "linux",
        arch: "x64",
        assets: getTableFor(tarball, "a.tar.gz"),
        fetch: serve(tarball),
      })
      const { statSync } = await import("node:fs")
      expect(statSync(binary).mode & 0o111).not.toBe(0)
    },
  )

  it("unpacks a verified zip", async () => {
    const assets = getTableFor(zip, "a.zip", "actionlint.exe")
    const binary = await ensureActionlint({
      cacheDir,
      platform: "linux",
      arch: "x64",
      assets,
      fetch: serve(zip),
    })
    expect(path.basename(binary)).toBe("actionlint.exe")
  })

  it("sends no token or other credential with the download", async () => {
    const fetch = serve(tarball)
    await ensureActionlint({
      cacheDir,
      platform: "linux",
      arch: "x64",
      assets: getTableFor(tarball, "a.tar.gz"),
      fetch,
    })
    const init = fetch.mock.calls[0]?.[1]
    expect(init?.headers).toBeUndefined()
    expect(init?.credentials).toBeUndefined()
  })

  it("answers from the cache without a download, once the binary is there and still matches", async () => {
    const assets = getTableFor(tarball, "a.tar.gz")
    await ensureActionlint({
      cacheDir,
      platform: "linux",
      arch: "x64",
      assets,
      fetch: serve(tarball),
    })
    const again = serve(tarball)
    await ensureActionlint({ cacheDir, platform: "linux", arch: "x64", assets, fetch: again })
    expect(again).not.toHaveBeenCalled()
  })

  it("refuses a cached binary that was changed, and says to delete it", async () => {
    const assets = getTableFor(tarball, "a.tar.gz")
    const binary = await ensureActionlint({
      cacheDir,
      platform: "linux",
      arch: "x64",
      assets,
      fetch: serve(tarball),
    })
    writeFileSync(binary, "#!/bin/sh\necho changed\n")
    const failure = ensureActionlint({
      cacheDir,
      platform: "linux",
      arch: "x64",
      assets,
      fetch: serve(tarball),
    })
    await expect(failure).rejects.toMatchObject({ code: "binary-mismatch" })
    await expect(failure).rejects.toThrow(
      `Delete ${path.dirname(binary)}, then run the check again`,
    )
  })

  it("refuses a binary whose hash the table does not pin, and writes nothing", async () => {
    const assets = {
      "linux-x64": {
        ...getTableFor(tarball, "a.tar.gz")["linux-x64"],
        binarySha256: "0".repeat(64),
      },
    }
    const failure = ensureActionlint({
      cacheDir,
      platform: "linux",
      arch: "x64",
      assets,
      fetch: serve(tarball),
    })
    await expect(failure).rejects.toMatchObject({
      code: "binary-mismatch",
      message: `actionlint in a.tar.gz has SHA-256 ${getBinarySha()}, not the pinned ${"0".repeat(64)}, so it was not written or run. Open an issue on internal-package-contract: the pinned archive and its table disagree.`,
    })
    expect(getFilesUnder(cacheDir)).toEqual([])
  })

  it.each(["a.tar.gz", "a.zip"])("names an archive that lacks the binary: %s", async (name) => {
    const archive = name === "a.zip" ? zip : tarball
    const failure = ensureActionlint({
      cacheDir,
      platform: "linux",
      arch: "x64",
      assets: getTableFor(archive, name, "missing"),
      fetch: serve(archive),
    })
    await expect(failure).rejects.toMatchObject({
      code: "missing-entry",
      message: `${name} has no missing, so nothing was run. Open an issue on internal-package-contract: the pinned archive and its table disagree.`,
    })
  })

  it("fails a download GitHub does not serve, with what to do", async () => {
    const failure = ensureActionlint({
      cacheDir,
      platform: "linux",
      arch: "x64",
      assets: getTableFor(tarball, "a.tar.gz"),
      fetch: serve(new Uint8Array(), 404),
    })
    await expect(failure).rejects.toMatchObject({ code: "download-failed" })
    await expect(failure).rejects.toThrow(/HTTP 404 .*set ACTIONLINT_BIN/u)
  })

  it("names the platforms it has, for one it has not", async () => {
    const failure = ensureActionlint({
      cacheDir,
      platform: "aix",
      arch: "ppc64",
      fetch: serve(tarball),
    })
    await expect(failure).rejects.toMatchObject({ code: "unsupported-platform" })
    await expect(failure).rejects.toThrow(
      /pinned for darwin-x64, .*not aix-ppc64\. Set ACTIONLINT_BIN/u,
    )
  })

  describe("the run script", () => {
    it("runs nothing when the archive does not match, and exits 3 with one line saying why", async () => {
      const tampered = new Uint8Array(tarball)
      tampered[0] = (tampered[0] ?? 0) ^ 0xff
      const spawn = vi.fn()
      const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true)
      const code = await runActionlint({ IPC_ACTIONLINT_CACHE: cacheDir }, ["-version"], {
        platform: "linux",
        arch: "x64",
        assets: getTableFor(tarball, "a.tar.gz"),
        fetch: serve(tampered),
        spawn: spawn as never,
      })
      const printed = String(stderr.mock.calls[0]?.[0])
      stderr.mockRestore()
      expect(code).toBe(3)
      expect(spawn).not.toHaveBeenCalled()
      expect(printed).toMatch(/^actionlint was not run \(archive-mismatch\): /u)
    })

    it("runs the verified binary with the arguments and the environment it was given, and returns its code", async () => {
      const spawn = vi.fn(() => ({ status: 1 }))
      const shellcheck = getFakeShellcheck(cacheDir)
      const env = { IPC_ACTIONLINT_CACHE: cacheDir, PATH: path.dirname(shellcheck) }
      const code = await runActionlint(env, ["-format", "{{json .}}"], {
        // No machine that runs these tests has this pair, so neither can come from the host.
        platform: "aix",
        arch: "ppc64",
        assets: { "aix-ppc64": getTableFor(tarball, "a.tar.gz")["linux-x64"] },
        fetch: serve(tarball),
        spawn: spawn as never,
        cwd: cacheDir,
        searchPlatform: HOST,
      })
      expect(code).toBe(1)
      expect(spawn).toHaveBeenCalledWith(
        path.join(cacheDir, ACTIONLINT_VERSION, "aix-ppc64", "actionlint"),
        [`-shellcheck=${shellcheck}`, "-format", "{{json .}}"],
        { stdio: "inherit", env },
      )
    })

    it("runs ACTIONLINT_BIN as given, with no download", async () => {
      const spawn = vi.fn<(binary: string, args: string[], options: object) => { status: number }>(
        () => ({ status: 0 }),
      )
      const fetch = serve(tarball)
      const shellcheck = getFakeShellcheck(cacheDir)
      const code = await runActionlint(
        { ACTIONLINT_BIN: "/opt/actionlint", PATH: path.dirname(shellcheck) },
        [],
        {
          fetch,
          spawn: spawn as never,
          cwd: cacheDir,
          searchPlatform: HOST,
        },
      )
      expect(code).toBe(0)
      expect(fetch).not.toHaveBeenCalled()
      expect(spawn.mock.calls[0]?.[0]).toBe("/opt/actionlint")
    })
  })
})

describe("what the GithubActions check hands the run script", () => {
  it("hands on only the named keys of the passed env, never a token, and starts with nothing ambient", () => {
    const env = {
      PATH: "/usr/bin",
      HOME: "/home/a",
      GITHUB_TOKEN: "ghs_x",
      NPM_TOKEN: "npm_x",
      ACTIONLINT_BIN: "",
      IPC_ACTIONLINT_CACHE: "/tmp/al",
    }
    const check = createGithubActionsCheck(env)
    expect(check.inheritEnv).toBe(false)
    expect(check.env).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/a",
      IPC_ACTIONLINT_CACHE: "/tmp/al",
    })
    expect(check.run).toEqual([
      process.execPath,
      expect.stringMatching(/scripts[\\/]actionlint[\\/]run\.mjs$/u),
      "-format",
      "{{json .}}",
      "-no-color",
    ])
  })

  it("turns on Node's proxy support only when the passed env names a proxy", () => {
    // Exact keys: one that is unset is left out, not passed on as undefined.
    expect(Object.entries(buildActionlintEnv({ PATH: "/bin", HOME: "" }))).toEqual([
      ["PATH", "/bin"],
    ])
    expect(buildActionlintEnv({ ACTIONLINT_BIN: "/opt/actionlint", OTHER: "x" })).toEqual({
      ACTIONLINT_BIN: "/opt/actionlint",
    })
    expect(createGithubActionsCheck({}).output).toEqual({ format: "json" })
    expect(buildActionlintEnv({ HTTPS_PROXY: "http://proxy:3128", NO_PROXY: "localhost" })).toEqual(
      {
        HTTPS_PROXY: "http://proxy:3128",
        NO_PROXY: "localhost",
        NODE_USE_ENV_PROXY: "1",
      },
    )
  })

  it("fails with the run script's reason when actionlint was not run", async () => {
    const check = createGithubActionsCheck({})
    const result = await check.policy(
      makeContext(
        makeResult({
          exitCode: 3,
          stderr:
            "actionlint was not run (archive-mismatch): a.tar.gz has SHA-256 x, not the pinned y. Run the check again.\n",
        }),
      ),
    )
    expect(result).toEqual({
      outcome: "fail",
      rationale:
        "GitHub Actions: actionlint was not run. See docs/checks/GithubActions.md for where it comes from. a.tar.gz has SHA-256 x, not the pinned y. Run the check again.",
    })
  })
})
