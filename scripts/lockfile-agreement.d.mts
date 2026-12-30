// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/** The dependency fields npm records in a package's lockfile entry, in the order the check reads them. */
export const DEPENDENCY_FIELDS: readonly [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
]
export function judgeLockfileAgreement(input: {
  readonly manifests: readonly {
    readonly dir: string
    readonly manifest: Record<string, unknown>
  }[]
  readonly lock: unknown
}): string[]
