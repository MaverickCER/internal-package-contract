// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
/** A production dependency whose license the policy does not approve. */
export interface Unapproved {
  readonly name: string
  readonly version: string
  /** The license metadata as found, after any correction: a string, or whatever else the package declared. */
  readonly license: unknown
}
/** The package's `.licensee.json`, or licensee's `--osi` policy when there is none. */
export function getLicensePolicy(cwd: string): {
  source: ".licensee.json" | "--osi"
  configuration: unknown
}
/** Judges every production dependency in `package-lock.json` by licensee 13's rules. */
export function evaluateLicenses(
  cwd: string,
  configuration: unknown,
): { evaluated: number; unapproved: Unapproved[] }
