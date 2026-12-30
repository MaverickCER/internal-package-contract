// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Stryker copies a package into its `tempDirName` folder: `.stryker-tmp` unless the package names another, such as
// `.stryker-tmp-shard1` for a sharded run. Each tool that skips generated folders skips every one of them.

/** A path inside Stryker's sandbox at the package root, under the default or a custom `tempDirName`. */
export const STRYKER_SANDBOX = /^\.stryker-tmp[^/\\]*[/\\]/u

/**
 * @param {string} name - one folder name.
 * @returns {boolean} whether it is Stryker's sandbox, under the default or a custom `tempDirName`.
 */
export const getIsStrykerSandboxName = (name) => name.startsWith(".stryker-tmp")
