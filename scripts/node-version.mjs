// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Whether the Node.js running the CLI is the minimum its `engines.node` promises. An older Node fails later and
// further from the cause, so the CLI says so first and sends the reader to `doctor`.

/**
 * @param {string} version - `process.versions.node`.
 * @param {string} range - `engines.node`, in the form `>=24`.
 * @returns {string | undefined} what to tell the reader when the version is below the minimum, else `undefined`.
 */
export function getNodeProblem(version, range) {
  const minimum = Number(/^>=\s*(\d+)/.exec(range)?.[1])
  const major = Number(version.split(".")[0])
  if (!Number.isFinite(minimum) || major >= minimum) return undefined
  return `This package needs Node.js ${String(minimum)} or later, and this is Node.js ${version}. Run \`npx internal-package-contract doctor\` first, then install Node.js ${String(minimum)} (the .nvmrc names it) and run the command again.\n`
}
