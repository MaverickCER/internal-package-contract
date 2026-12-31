// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export declare const SECRET_NAME: RegExp
export declare const MIN_SECRET_LENGTH: number
export declare function getSecretValues(
  env: Readonly<Record<string, string | undefined>>,
): [string, string][]
export declare function redact(value: unknown, secrets: readonly [string, string][]): unknown
export declare function getRedactorFor(
  env: Readonly<Record<string, string | undefined>>,
): <T>(value: T) => T
