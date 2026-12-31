// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// The rule behind the `LockfileAgreement` check (checks/lockfile-agreement.ts): package-lock.json records each
// package's dependency fields as its package.json declares them. npm copies the four fields into the lockfile's entry
// for the package, `packages[""]` for the root and `packages["<folder>"]` for a workspace package, so an entry that
// differs is a lockfile written before the last package.json edit.

/** The dependency fields npm records in a package's lockfile entry, in the order the check reads them. */
export const DEPENDENCY_FIELDS = /** @type {const} */ ([
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
])

/** Each field's name for one entry of it, as a message names it. */
const SINGULAR = {
  dependencies: "dependency",
  devDependencies: "devDependency",
  peerDependencies: "peerDependency",
  optionalDependencies: "optionalDependency",
}

const FIX = "Run `npm install` and commit package-lock.json."

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>} whether it is a plain object, not an array.
 */
const getIsRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * @param {{ manifests: readonly { dir: string, manifest: Record<string, unknown> }[], lock: unknown }} input -
 *   each package's folder relative to the root (`""` for the root, posix separators) with its package.json, and the
 *   root's parsed package-lock.json.
 * @returns {string[]} each disagreement, naming the file, the field, the name and both specs.
 */
export function judgeLockfileAgreement({ manifests, lock }) {
  const packages = getIsRecord(lock) ? lock.packages : undefined
  if (!getIsRecord(packages)) {
    const version = getIsRecord(lock) ? String(lock.lockfileVersion) : "unknown"
    return [
      `package-lock.json: has no "packages" map (lockfileVersion ${version}), so the check cannot compare it with package.json. ${FIX}`,
    ]
  }
  /** @type {string[]} */
  const problems = []
  for (const { dir, manifest } of manifests) {
    const file = dir === "" ? "package.json" : `${dir}/package.json`
    const entry = packages[dir]
    if (!getIsRecord(entry)) {
      problems.push(
        `package-lock.json: has no "${dir}" entry for ${file}, so the lock does not match it. ${FIX}`,
      )
      continue
    }
    const owner = dir === "" ? "the root package" : `the package in ${dir}`
    for (const field of DEPENDENCY_FIELDS) {
      const declared = manifest[field] ?? {}
      if (!getIsRecord(declared)) {
        problems.push(
          `${file}: "${field}" is not an object of names and specs, so the check cannot compare it with package-lock.json. Make it one.`,
        )
        continue
      }
      if (entry[field] !== undefined && !getIsRecord(entry[field])) {
        problems.push(
          `package-lock.json: the "${field}" of the "${dir}" entry is not an object of names and specs, so the check cannot compare it with ${file}. ${FIX}`,
        )
        continue
      }
      const recorded = getIsRecord(entry[field]) ? entry[field] : {}
      for (const [name, spec] of Object.entries(declared)) {
        if (!Object.hasOwn(recorded, name))
          problems.push(
            `${file}: ${SINGULAR[field]} "${name}" (${JSON.stringify(spec)}) is not in package-lock.json, so the lock does not match package.json. ${FIX}`,
          )
        else if (recorded[name] !== spec)
          problems.push(
            `${file}: ${SINGULAR[field]} "${name}" is ${JSON.stringify(spec)}, but package-lock.json records ${JSON.stringify(recorded[name])}. ${FIX}`,
          )
      }
      for (const [name, spec] of Object.entries(recorded))
        if (!Object.hasOwn(declared, name))
          problems.push(
            `package-lock.json: records the ${SINGULAR[field]} "${name}" (${JSON.stringify(spec)}) for ${owner}, which ${file} does not declare. ${FIX}`,
          )
    }
  }
  return problems
}
