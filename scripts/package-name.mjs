// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The names this package goes by. The npm package is scoped; the command and the package.json
// settings key keep the unscoped name, so what a person types and configures does not change.
// `LEGACY_PACKAGE_NAME` is the name releases before 0.22.0 installed under: `sync`, `upgrade` and
// the checks accept it for this release, and `upgrade` rewrites it to `PACKAGE_NAME`.

/** The npm package name, used in `devDependencies` and in import specifiers. */
export const PACKAGE_NAME = "@maverickcer/internal-package-contract"

/** The unscoped name releases before 0.22.0 installed under. */
export const LEGACY_PACKAGE_NAME = "internal-package-contract"

/** The package.json key the settings live under. It stays unscoped. */
export const CONFIG_KEY = "internal-package-contract"

/** The command `bin` installs. It stays unscoped. */
export const COMMAND = "internal-package-contract"

/**
 * The dependency entry a manifest has for this package, under the scoped name or the old one.
 * @param {{ devDependencies?: Record<string, string>, dependencies?: Record<string, string> } | undefined} manifest
 * @returns {{ name: string, spec: string, legacy: boolean } | undefined}
 */
export function getStandardDependency(manifest) {
  for (const name of [PACKAGE_NAME, LEGACY_PACKAGE_NAME]) {
    const spec = manifest?.devDependencies?.[name] ?? manifest?.dependencies?.[name]
    if (typeof spec === "string") return { name, spec, legacy: name === LEGACY_PACKAGE_NAME }
  }
  return undefined
}

/**
 * The lockfile entry for this package, under the scoped name or the old one.
 * @param {{ packages?: Record<string, { resolved?: string, version?: string }> } | undefined} lock
 * @returns {{ resolved?: string, version?: string } | undefined}
 */
export function lockEntry(lock) {
  return (
    lock?.packages?.[`node_modules/${PACKAGE_NAME}`] ??
    lock?.packages?.[`node_modules/${LEGACY_PACKAGE_NAME}`]
  )
}
