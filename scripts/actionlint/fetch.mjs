// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Gets the pinned actionlint binary for this platform, verified, and caches it. The archive's SHA-256 is checked
// before a byte of it is unpacked, and the binary's before it is written; a mismatch stops with an ActionlintError
// and nothing is written or run. A cached binary is checked again on every call. The download sends no token.
// Nothing here reads process.env: the cache folder comes from the caller.

import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import path from "node:path"
import AdmZip from "adm-zip"
import { entries } from "tar"
import { createGuard } from "../network-guard.mjs"
import { writeFileAtomic } from "../write-file-atomic.mjs"
import { ACTIONLINT_VERSION, ASSETS, getAssetUrl } from "./assets.mjs"

/** Why getting actionlint stopped. */
export class ActionlintError extends Error {
  /**
   * @param {string} message - what happened and what to do next.
   * @param {"unsupported-platform" | "download-failed" | "archive-mismatch" | "missing-entry" | "binary-mismatch"} code
   */
  constructor(message, code) {
    super(message)
    this.name = "ActionlintError"
    this.code = code
  }
}

/**
 * @param {Uint8Array} bytes
 * @returns {string} the bytes' SHA-256, in hex.
 */
export function getSha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex")
}

/**
 * @param {Uint8Array} archive - a verified release archive.
 * @param {import("./assets.mjs").ActionlintAsset} asset
 * @returns {Promise<Uint8Array | undefined>} the binary's bytes, or undefined when the archive has no such entry.
 */
async function unpack(archive, asset) {
  if (asset.archive.endsWith(".zip")) {
    return new AdmZip(Buffer.from(archive)).getEntry(asset.binary)?.getData()
  }
  for await (const entry of entries(archive, {
    filter: (entryPath) => entryPath === asset.binary,
  })) {
    return await entry.bytes()
  }
  return undefined
}

/**
 * @param {object} input
 * @param {string} input.cacheDir - the folder that keeps verified binaries.
 * @param {string} input.platform - `process.platform` of the machine that runs actionlint.
 * @param {string} input.arch - `process.arch` of that machine.
 * @param {Readonly<Record<string, import("./assets.mjs").ActionlintAsset>>} [input.assets] - a test seam; the pinned table otherwise.
 * @param {typeof fetch} [input.fetch] - a test seam; the global `fetch` otherwise.
 * @param {ReturnType<typeof createGuard>} [input.guard] - the time limit and rate-limit handling for the download.
 * @returns {Promise<string>} the path of the verified binary.
 */
export async function ensureActionlint({
  cacheDir,
  platform,
  arch,
  assets = ASSETS,
  fetch: fetchImpl = globalThis.fetch,
  guard = createGuard(),
}) {
  const key = `${platform}-${arch}`
  const asset = assets[key]
  if (asset === undefined) {
    throw new ActionlintError(
      `actionlint ${ACTIONLINT_VERSION} is pinned for ${Object.keys(assets).join(", ")}, not ${key}. Set ACTIONLINT_BIN to an actionlint binary you have verified, then run the check again.`,
      "unsupported-platform",
    )
  }
  const binary = path.join(cacheDir, ACTIONLINT_VERSION, key, asset.binary)
  if (existsSync(binary)) {
    const actual = getSha256(readFileSync(binary))
    if (actual === asset.binarySha256) return binary
    throw new ActionlintError(
      `The cached actionlint at ${binary} has SHA-256 ${actual}, not the pinned ${asset.binarySha256}, so it was not run. Delete ${path.dirname(binary)}, then run the check again to fetch a verified copy.`,
      "binary-mismatch",
    )
  }
  const url = getAssetUrl(asset.archive)
  const response = await guard.request(new URL(url).host, async (signal) => {
    const answer = await fetchImpl(url, { signal, redirect: "follow" })
    return {
      status: answer.status,
      ok: answer.ok,
      headers: answer.headers,
      bytes: new Uint8Array(await answer.arrayBuffer()),
    }
  })
  if (!response.ok) {
    throw new ActionlintError(
      `GitHub answered HTTP ${String(response.status)} for ${url}. Check that the network reaches github.com, then run the check again, or set ACTIONLINT_BIN to an actionlint binary you have verified.`,
      "download-failed",
    )
  }
  const archiveSha = getSha256(response.bytes)
  if (archiveSha !== asset.sha256) {
    throw new ActionlintError(
      `${asset.archive} from ${url} has SHA-256 ${archiveSha}, not the pinned ${asset.sha256}, so it was not unpacked or run. Run the check again; a second mismatch means the download is being changed on the way, so set ACTIONLINT_BIN to an actionlint binary you have verified.`,
      "archive-mismatch",
    )
  }
  const bytes = await unpack(response.bytes, asset)
  if (bytes === undefined) {
    throw new ActionlintError(
      `${asset.archive} has no ${asset.binary}, so nothing was run. Open an issue on internal-package-contract: the pinned archive and its table disagree.`,
      "missing-entry",
    )
  }
  const binarySha = getSha256(bytes)
  if (binarySha !== asset.binarySha256) {
    throw new ActionlintError(
      `${asset.binary} in ${asset.archive} has SHA-256 ${binarySha}, not the pinned ${asset.binarySha256}, so it was not written or run. Open an issue on internal-package-contract: the pinned archive and its table disagree.`,
      "binary-mismatch",
    )
  }
  mkdirSync(path.dirname(binary), { recursive: true })
  writeFileAtomic(binary, bytes, { mode: 0o755 })
  return binary
}
