// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Takes secret values out of what a contract run writes: the per-check logs, reports/contract, the step summary and
// the console. A check's tool can print what it was given, such as a token in an error message or a URL, and the
// runner keeps that output word for word. A value counts as secret when the name of the environment variable that
// holds it says so (it contains TOKEN, SECRET, PASSWORD, PASSPHRASE, KEY, CREDENTIAL or AUTH, in any case) and it is
// long enough to be one.

/** A variable name that says its value is a secret. */
export const SECRET_NAME = /TOKEN|SECRET|PASSWORD|PASSPHRASE|KEY|CREDENTIAL|AUTH/iu

/** Values shorter than this are left alone: a short one, such as "1" or "true", would mangle ordinary output. */
export const MIN_SECRET_LENGTH = 8

/**
 * @param {Readonly<Record<string, string | undefined>>} env - the run's environment.
 * @returns {[string, string][]} each secret's variable name and value, longest value first, so a value that holds
 *   another is replaced whole.
 */
export function getSecretValues(env) {
  return Object.entries(env)
    .filter(
      /** @returns {entry is [string, string]} */
      (entry) =>
        SECRET_NAME.test(entry[0]) &&
        typeof entry[1] === "string" &&
        entry[1].length >= MIN_SECRET_LENGTH,
    )
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
}

/**
 * @param {unknown} value - a string, or a tree of arrays and objects holding strings.
 * @param {readonly [string, string][]} secrets - from {@link getSecretValues}.
 * @returns {unknown} the same shape, with each secret value in a string written as `[redacted NAME]`.
 */
export function redact(value, secrets) {
  if (secrets.length === 0) return value
  if (typeof value === "string") {
    return secrets.reduce(
      (text, [name, secret]) => text.replaceAll(secret, `[redacted ${name}]`),
      value,
    )
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, secrets))
  if (value !== null && typeof value === "object") {
    // Object.fromEntries defines each key as an own property, so a key such as __proto__ stays a key.
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redact(item, secrets)]),
    )
  }
  return value
}

/**
 * @param {Readonly<Record<string, string | undefined>>} env - the run's environment.
 * @returns {<T>(value: T) => T} redacts the environment's secret values from a value.
 */
export function getRedactorFor(env) {
  const secrets = getSecretValues(env)
  return (value) => /** @type {any} */ (redact(value, secrets))
}
