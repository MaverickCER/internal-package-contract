// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The actionlint release the GithubActions check runs, pinned byte for byte. Each archive's SHA-256 comes from the
// release's own checksums file (SOURCE), which matches the digest GitHub's releases API reports for each asset. Each
// binary's SHA-256 was computed from the verified archive, so a cached binary is checked again before every run.
// test/actionlint.test.ts holds this table to the checksums file's text.

/** The actionlint version, as its release tag names it without the `v`. */
export const ACTIONLINT_VERSION = "1.7.12"

/** Where the archive hashes come from, and when they were read. */
export const SOURCE = Object.freeze({
  url: "https://github.com/rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_checksums.txt",
  read: "2026-12-24",
  sha256: "433028cf0ba3c42163ea1a668dedce30fcdbe84fe912b1a5e288c006eab8a4f5",
})

/**
 * @typedef {object} ActionlintAsset
 * @property {string} archive - the release asset's file name.
 * @property {string} sha256 - the archive's SHA-256, from the checksums file.
 * @property {string} binary - the binary's name inside the archive.
 * @property {string} binarySha256 - the binary's SHA-256.
 */

/** @type {Readonly<Record<string, ActionlintAsset>>} keyed by `${process.platform}-${process.arch}`. */
export const ASSETS = Object.freeze({
  "darwin-x64": {
    archive: "actionlint_1.7.12_darwin_amd64.tar.gz",
    sha256: "5b44c3bc2255115c9b69e30efc0fecdf498fdb63c5d58e17084fd5f16324c644",
    binary: "actionlint",
    binarySha256: "d1f7cee75ae2873609bd9567b4600bebc5315a5e733e73202987a44fafdd53b2",
  },
  "darwin-arm64": {
    archive: "actionlint_1.7.12_darwin_arm64.tar.gz",
    sha256: "aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f",
    binary: "actionlint",
    binarySha256: "8db11704dc296f096216db4db65d86cd7f0ebfdf4c38453a1da276b137b88388",
  },
  "linux-x64": {
    archive: "actionlint_1.7.12_linux_amd64.tar.gz",
    sha256: "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8",
    binary: "actionlint",
    binarySha256: "c872d6db8c6bf83a8eaa704fc93999f027d55dffbc63b8a6abdccb47df5f4cd4",
  },
  "linux-arm64": {
    archive: "actionlint_1.7.12_linux_arm64.tar.gz",
    sha256: "325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6",
    binary: "actionlint",
    binarySha256: "ac0323433c2853ec3fb978c611430c5b3dc5d43c58d1a1ec031b00ab572beb60",
  },
  "win32-x64": {
    archive: "actionlint_1.7.12_windows_amd64.zip",
    sha256: "6e7241b51e6817ea6a047693d8e6fed13b31819c9a0dd6c5a726e1592d22f6e9",
    binary: "actionlint.exe",
    binarySha256: "54ca21be3de4c7cfa26914aa8b61bd76bf573ef3caac5f80d110558cdf241718",
  },
  "win32-arm64": {
    archive: "actionlint_1.7.12_windows_arm64.zip",
    sha256: "cadcf7ea4efe3a68728893813643cebe1185e5b1d4be5b96245f65c9a4d5ea41",
    binary: "actionlint.exe",
    binarySha256: "dc172c9dd32275b4a563143a318a48c91dff44fabafb23b7d1a05ed9c106a488",
  },
})

/**
 * @param {string} archive - a release asset's file name.
 * @returns {string} the URL GitHub serves it from.
 */
export function getAssetUrl(archive) {
  return `https://github.com/rhysd/actionlint/releases/download/v${ACTIONLINT_VERSION}/${archive}`
}
