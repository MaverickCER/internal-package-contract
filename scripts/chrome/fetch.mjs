// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Fetches the pinned Chrome for Testing build (./pinned.mjs) for the `Accessibility` check when no Chrome is on the
// machine. The archive is downloaded through @puppeteer/browsers with the SHA-256 this package recorded, so an
// archive that differs is refused and deleted before anything is unpacked. On macOS the unpacked app's code
// signature is checked as well (`codesign --verify --deep --strict`). After a checked install, the executable's own
// SHA-256 is written beside it; a later run reuses the copy only while the executable still has that hash, and
// fetches again otherwise. Nothing here runs Chrome.

import { Browser, computeExecutablePath, detectBrowserPlatform, install } from "@puppeteer/browsers"
import { sync as spawnSync } from "cross-spawn"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { writeFileAtomic } from "../write-file-atomic.mjs"
import { CHROME_BUILD, CHROME_SHA256 } from "./pinned.mjs"

/** The variable that turns fetching off: `IPC_CHROME_FETCH=0`. */
export const CHROME_FETCH_VARIABLE = "IPC_CHROME_FETCH"

/**
 * @param {string} file
 * @returns {string} the file's SHA-256, hex.
 */
const getSha256Of = (file) => createHash("sha256").update(readFileSync(file)).digest("hex")

/**
 * Checks a macOS app bundle's code signature.
 * @param {string} app - the `.app` folder.
 * @returns {{ ok: boolean, detail: string }}
 */
export function getCodesignVerify(app) {
  const result = spawnSync("codesign", ["--verify", "--deep", "--strict", app], {
    encoding: "utf8",
  })
  return {
    ok: result.status === 0,
    detail: result.error?.message ?? result.stderr.trim(),
  }
}

/**
 * @param {object} options
 * @param {string} options.cacheDir - where builds are kept, such as node_modules/.cache/internal-package-contract/chrome.
 * @param {Record<string, string | undefined>} options.env - the environment; only {@link CHROME_FETCH_VARIABLE} is read.
 * @param {string | undefined} [options.platform] - a platform name of `@puppeteer/browsers`; this machine's when the key
 *   is left out. An explicit `undefined` means a platform with no build, as `detectBrowserPlatform()` returns one.
 * @param {string} [options.baseUrl] - where archives are downloaded from; Chrome for Testing's storage by default.
 * @param {Readonly<Record<string, string>>} [options.hashes] - the archive SHA-256 per platform; the pinned table by default.
 * @param {typeof install} [options.installer] - downloads, checks and unpacks an archive.
 * @param {(app: string) => { ok: boolean, detail: string }} [options.verifySignature] - checks a macOS app bundle.
 * @returns {Promise<{ ok: true, executablePath: string, fetched: boolean } | { ok: false, reason: string }>}
 */
export async function fetchChrome(options) {
  const {
    cacheDir,
    env,
    baseUrl,
    hashes = CHROME_SHA256,
    installer = install,
    verifySignature = getCodesignVerify,
  } = options
  // A default parameter would also replace an explicit undefined, so the key's presence decides.
  const platform = Object.hasOwn(options, "platform") ? options.platform : detectBrowserPlatform()
  if (env[CHROME_FETCH_VARIABLE] === "0") {
    return {
      ok: false,
      reason: `${CHROME_FETCH_VARIABLE}=0 turns fetching off. Install Chrome or Chromium, or set PUPPETEER_EXECUTABLE_PATH to one.`,
    }
  }
  const expectedHash = hashes[String(platform)]
  if (expectedHash === undefined) {
    return {
      ok: false,
      reason: `Chrome for Testing has no build this package recorded for this platform (${String(platform ?? process.platform)}). Install Chrome or Chromium, or set PUPPETEER_EXECUTABLE_PATH to one.`,
    }
  }
  const buildOptions = { browser: Browser.CHROME, buildId: CHROME_BUILD, cacheDir, platform }
  const executablePath = computeExecutablePath(buildOptions)
  const installDir = path.join(cacheDir, Browser.CHROME, `${platform}-${CHROME_BUILD}`)
  const marker = path.join(cacheDir, `verified-${CHROME_BUILD}-${platform}.json`)
  const getRecorded = () => {
    try {
      return JSON.parse(readFileSync(marker).toString()).executableSha256
    } catch {
      // No record, or a damaged one: the copy counts as unchecked.
    }
    return undefined
  }
  if (existsSync(executablePath) && getRecorded() === getSha256Of(executablePath)) {
    return { ok: true, executablePath, fetched: false }
  }
  // A copy without a matching record was not installed by a checked run, or changed after one: fetch it again.
  rmSync(installDir, { recursive: true, force: true })
  rmSync(marker, { force: true })
  try {
    await installer({
      ...buildOptions,
      expectedHash,
      unpack: true,
      ...(baseUrl === undefined ? {} : { baseUrl }),
    })
  } catch (error) {
    rmSync(installDir, { recursive: true, force: true })
    return {
      ok: false,
      reason: `Chrome ${CHROME_BUILD} for ${platform} was not installed: ${error instanceof Error ? error.message : String(error)}. An archive that does not match the sha256 this package recorded is deleted unread. Install Chrome or Chromium, or set PUPPETEER_EXECUTABLE_PATH to one.`,
    }
  }
  if (platform === "mac" || platform === "mac_arm") {
    const app = executablePath.slice(0, executablePath.indexOf(".app") + ".app".length)
    const signature = verifySignature(app)
    if (!signature.ok) {
      rmSync(installDir, { recursive: true, force: true })
      return {
        ok: false,
        reason: `Chrome ${CHROME_BUILD} matched its recorded sha256 but its code signature did not verify (${signature.detail}); it was deleted. Install Chrome, or set PUPPETEER_EXECUTABLE_PATH to one.`,
      }
    }
  }
  writeFileAtomic(
    marker,
    `${JSON.stringify({ build: CHROME_BUILD, platform, archiveSha256: expectedHash, executableSha256: getSha256Of(executablePath) }, null, 2)}\n`,
  )
  return { ok: true, executablePath, fetched: true }
}

/**
 * Picks the Chrome the `Accessibility` check drives: the one on the machine when there is one, and the pinned build
 * fetched only when there is none.
 * @param {object} options
 * @param {() => Promise<string | undefined>} options.findInstalled - the Chrome or Chromium on the machine, if any.
 * @param {() => ReturnType<typeof fetchChrome>} options.fetchPinned - fetches the pinned build.
 * @returns {Promise<{ executablePath: string | undefined, fetchProblem: string | undefined }>} the executable, or why
 * the fetch did not give one.
 */
export async function resolveChromeExecutable({ findInstalled, fetchPinned }) {
  const installed = await findInstalled()
  if (installed !== undefined) return { executablePath: installed, fetchProblem: undefined }
  const fetched = await fetchPinned()
  return fetched.ok
    ? { executablePath: fetched.executablePath, fetchProblem: undefined }
    : { executablePath: undefined, fetchProblem: fetched.reason }
}
