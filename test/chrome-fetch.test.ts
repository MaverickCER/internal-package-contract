// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import { Browser, computeExecutablePath, type BrowserPlatform } from "@puppeteer/browsers"
import AdmZip from "adm-zip"
import { createHash } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import {
  CHROME_FETCH_VARIABLE,
  fetchChrome,
  resolveChromeExecutable,
} from "../scripts/chrome/fetch.mjs"
import { CHROME_BUILD, CHROME_SHA256 } from "../scripts/chrome/pinned.mjs"

const REQUIRE = createRequire(import.meta.url)

// A stand-in for Chrome for Testing's storage: the archive @puppeteer/browsers asks for, at the path it asks for.
const archive = (text: string) => {
  const zip = new AdmZip()
  zip.addFile("chrome-linux64/chrome", Buffer.from(text))
  return zip.toBuffer()
}
const GOOD = archive("#!/bin/sh\necho stand-in chrome\n")
const GOOD_HASH = createHash("sha256").update(GOOD).digest("hex")
let served = GOOD
let requests = 0
let lastUrl = ""
let server: Server
let baseUrl: string
beforeAll(async () => {
  server = createServer((request, response) => {
    requests += 1
    lastUrl = String(request.url)
    if (lastUrl.startsWith(`/${CHROME_BUILD}/`) && lastUrl.endsWith(".zip")) {
      response.writeHead(200, { "content-length": String(served.length) })
      response.end(served)
    } else {
      response.writeHead(404)
      response.end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  baseUrl = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
})
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())))

let cacheDir: string
beforeEach(() => {
  cacheDir = mkdtempSync(path.join(tmpdir(), "ipc-chrome-"))
  served = GOOD
  requests = 0
})
afterEach(() => rmSync(cacheDir, { recursive: true, force: true }))

const fetchLinux = (extra: object = {}) =>
  fetchChrome({
    cacheDir,
    env: {},
    platform: "linux",
    baseUrl,
    hashes: { linux: GOOD_HASH },
    ...extra,
  })
/** Every file under the cache folder, so a refused archive can be shown gone. */
const getFilesIn = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).filter(
    (entry) => !entry.endsWith(path.sep),
  )

describe("the pinned Chrome build", () => {
  it("is the build puppeteer-core pins, so pa11y drives the Chrome it was built for", () => {
    const revisions = readFileSync(
      path.join(
        path.dirname(REQUIRE.resolve("puppeteer-core/package.json")),
        "lib",
        "puppeteer",
        "revisions.js",
      ),
      "utf8",
    )
    const pinned = /chrome: '([^']+)'/u.exec(revisions)?.[1]
    expect(
      CHROME_BUILD,
      `puppeteer-core pins Chrome ${String(pinned)}: measure the six archives' sha256 twice (research/cft/measure.sh) and update scripts/chrome/pinned.mjs`,
    ).toBe(pinned)
  })

  it("records a sha256 for each of the six platforms Chrome for Testing builds", () => {
    expect(Object.keys(CHROME_SHA256).sort()).toEqual([
      "linux",
      "linux_arm",
      "mac",
      "mac_arm",
      "win32",
      "win64",
    ])
    for (const hash of Object.values(CHROME_SHA256)) expect(hash).toMatch(/^[0-9a-f]{64}$/u)
  })
})

describe("fetchChrome()", { timeout: 180_000 }, () => {
  it("downloads the archive that matches its recorded sha256, unpacks it and records the executable", async () => {
    const result = await fetchLinux()
    expect(result).toEqual({
      ok: true,
      executablePath: expect.stringContaining(path.join("chrome-linux64", "chrome")),
      fetched: true,
    })
    if (!result.ok) return
    expect(readFileSync(result.executablePath, "utf8")).toContain("stand-in chrome")
    const marker = JSON.parse(
      readFileSync(path.join(cacheDir, `verified-${CHROME_BUILD}-linux.json`), "utf8"),
    )
    expect(marker).toMatchObject({
      build: CHROME_BUILD,
      platform: "linux",
      archiveSha256: GOOD_HASH,
    })
    expect(getFilesIn(cacheDir).some((file) => file.endsWith(".zip"))).toBe(false)
  })

  it("refuses an archive that differs from the recorded sha256, deletes it, and unpacks nothing", async () => {
    served = archive("#!/bin/sh\necho tampered\n")
    const result = await fetchLinux()
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.reason).toContain("Integrity check failed")
    expect(result.reason).toContain("deleted unread")
    expect(result.reason).toContain("PUPPETEER_EXECUTABLE_PATH")
    expect(getFilesIn(cacheDir).filter((file) => file.endsWith(".zip"))).toEqual([])
    expect(existsSync(path.join(cacheDir, "chrome", `linux-${CHROME_BUILD}`))).toBe(false)
  })

  it("reuses a checked copy without downloading, and fetches again when the executable changed", async () => {
    const first = await fetchLinux()
    expect(first.ok).toBe(true)
    if (!first.ok) return
    const afterFirst = requests
    expect(await fetchLinux()).toEqual({
      ok: true,
      executablePath: first.executablePath,
      fetched: false,
    })
    expect(requests).toBe(afterFirst)
    writeFileSync(first.executablePath, "#!/bin/sh\necho swapped\n")
    expect(await fetchLinux()).toEqual({
      ok: true,
      executablePath: first.executablePath,
      fetched: true,
    })
    expect(readFileSync(first.executablePath, "utf8")).toContain("stand-in chrome")
  })

  it("does nothing with IPC_CHROME_FETCH=0, and says how to supply a Chrome", async () => {
    const installer = vi.fn()
    const result = await fetchChrome({
      cacheDir,
      env: { [CHROME_FETCH_VARIABLE]: "0" },
      platform: "linux",
      installer,
    })
    expect(installer).not.toHaveBeenCalled()
    expect(result).toEqual({
      ok: false,
      reason:
        "IPC_CHROME_FETCH=0 turns fetching off. Install Chrome or Chromium, or set PUPPETEER_EXECUTABLE_PATH to one.",
    })
  })

  it("does nothing on a platform it has no recorded build for", async () => {
    const installer = vi.fn()
    const result = await fetchChrome({ cacheDir, env: {}, platform: undefined, installer })
    expect(installer).not.toHaveBeenCalled()
    const getReason = (platform: string) =>
      `Chrome for Testing has no build this package recorded for this platform (${platform}). Install Chrome or Chromium, or set PUPPETEER_EXECUTABLE_PATH to one.`
    expect(result).toEqual({ ok: false, reason: getReason(process.platform) })
    const unlisted = await fetchChrome({ cacheDir, env: {}, platform: "plan9", installer })
    expect(unlisted).toEqual({ ok: false, reason: getReason("plan9") })
    expect(installer).not.toHaveBeenCalled()
  })

  it("asks for the pinned build and its recorded hash, from the default storage unless told otherwise", async () => {
    const partial = path.join(cacheDir, "chrome", `linux-${CHROME_BUILD}`)
    const installer = vi.fn(() => {
      mkdirSync(partial, { recursive: true })
      return Promise.reject(new Error("offline"))
    })
    const result = await fetchChrome({
      cacheDir,
      env: {},
      platform: "linux",
      installer: installer as never,
    })
    expect(installer.mock.calls).toStrictEqual([
      [
        {
          browser: "chrome",
          buildId: CHROME_BUILD,
          cacheDir,
          platform: "linux",
          expectedHash: CHROME_SHA256["linux"],
          unpack: true,
        },
      ],
    ])
    expect(result).toEqual({
      ok: false,
      reason: `Chrome ${CHROME_BUILD} for linux was not installed: offline. An archive that does not match the sha256 this package recorded is deleted unread. Install Chrome or Chromium, or set PUPPETEER_EXECUTABLE_PATH to one.`,
    })
    expect(existsSync(partial)).toBe(false)
  })

  it("replaces a copy with no record of its check, and leaves other builds alone", async () => {
    const other = path.join(cacheDir, "chrome", "linux-1.2.3.4")
    mkdirSync(other, { recursive: true })
    const first = await fetchLinux()
    if (!first.ok) throw new Error(first.reason)
    rmSync(path.join(cacheDir, `verified-${CHROME_BUILD}-linux.json`))
    expect(await fetchLinux()).toMatchObject({ ok: true, fetched: true })
    expect(existsSync(other)).toBe(true)
  })

  it.each(["mac", "mac_arm"])("checks the code signature of a %s copy", async (platform) => {
    const verifySignature = vi.fn(() => ({ ok: true, detail: "" }))
    const executable = computeExecutablePath({
      browser: Browser.CHROME,
      buildId: CHROME_BUILD,
      cacheDir,
      platform: platform as BrowserPlatform,
    })
    const installer = vi.fn(() => {
      mkdirSync(path.dirname(executable), { recursive: true })
      writeFileSync(executable, "x")
      return Promise.resolve()
    })
    const options = { cacheDir, env: {}, platform, hashes: { [platform]: "0" }, verifySignature }
    expect(await fetchChrome({ ...options, installer: installer as never })).toEqual({
      ok: true,
      executablePath: executable,
      fetched: true,
    })
    expect(verifySignature).toHaveBeenCalledTimes(1)
    // A refused copy is gone even when nothing was left to delete.
    rmSync(path.join(cacheDir, "chrome"), { recursive: true })
    const refused = await fetchChrome({
      ...options,
      installer: (() => Promise.resolve()) as never,
      verifySignature: () => ({ ok: false, detail: "no signature" }),
    })
    expect(refused).toEqual({
      ok: false,
      reason: `Chrome ${CHROME_BUILD} matched its recorded sha256 but its code signature did not verify (no signature); it was deleted. Install Chrome, or set PUPPETEER_EXECUTABLE_PATH to one.`,
    })
  })

  it("deletes a macOS copy whose code signature does not verify", async () => {
    const zip = new AdmZip()
    zip.addFile(
      "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
      Buffer.from("x"),
    )
    served = zip.toBuffer()
    const hash = createHash("sha256").update(served).digest("hex")
    const verifySignature = vi.fn(() => ({ ok: false, detail: "code object is not signed at all" }))
    const result = await fetchChrome({
      cacheDir,
      env: {},
      platform: "mac_arm",
      baseUrl,
      hashes: { mac_arm: hash },
      verifySignature,
    })
    expect(lastUrl).toBe(`/${CHROME_BUILD}/mac-arm64/chrome-mac-arm64.zip`)
    expect(verifySignature).toHaveBeenCalledWith(
      expect.stringMatching(/Google Chrome for Testing\.app$/u),
    )
    expect(result.ok).toBe(false)
    if (!result.ok)
      expect(result.reason).toContain(
        "code signature did not verify (code object is not signed at all)",
      )
    expect(existsSync(path.join(cacheDir, "chrome", `mac_arm-${CHROME_BUILD}`))).toBe(false)
  })
})

describe("resolveChromeExecutable", () => {
  it("uses the Chrome on the machine and fetches nothing when one is installed", async () => {
    const fetchPinned = vi.fn(() =>
      Promise.resolve({ ok: true as const, executablePath: "/cache/chrome", fetched: true }),
    )
    const result = await resolveChromeExecutable({
      findInstalled: () => Promise.resolve("/usr/bin/chromium"),
      fetchPinned,
    })
    expect(result).toEqual({ executablePath: "/usr/bin/chromium", fetchProblem: undefined })
    expect(fetchPinned).not.toHaveBeenCalled()
  })

  it("fetches the pinned build only when none is installed, and passes on why a fetch failed", async () => {
    const found = await resolveChromeExecutable({
      findInstalled: () => Promise.resolve(undefined),
      fetchPinned: () =>
        Promise.resolve({ ok: true as const, executablePath: "/cache/chrome", fetched: true }),
    })
    expect(found).toEqual({ executablePath: "/cache/chrome", fetchProblem: undefined })
    const refused = await resolveChromeExecutable({
      findInstalled: () => Promise.resolve(undefined),
      fetchPinned: () =>
        Promise.resolve({ ok: false as const, reason: "IPC_CHROME_FETCH=0 turns fetching off." }),
    })
    expect(refused).toEqual({
      executablePath: undefined,
      fetchProblem: "IPC_CHROME_FETCH=0 turns fetching off.",
    })
  })
})
