// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export declare const SHELLCHECK_SETTING: string
export declare const SHELLCHECK_INSTALL: string
export declare function readShellcheckSetting(cwd: string): unknown
export declare function resolveShellcheck(input: {
  setting: unknown
  env: Record<string, string | undefined>
  cwd: string
  platform: string
}): { ok: true; flag: string; skipped: boolean } | { ok: false; code: string; message: string }
