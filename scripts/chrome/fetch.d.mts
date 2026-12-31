// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export declare const CHROME_FETCH_VARIABLE: string
export declare function getCodesignVerify(app: string): { ok: boolean; detail: string }
export declare function fetchChrome(options: {
  cacheDir: string
  env: Record<string, string | undefined>
  platform?: string | undefined
  baseUrl?: string
  hashes?: Readonly<Record<string, string>>
  installer?: (options: Record<string, unknown>) => Promise<unknown>
  verifySignature?: (app: string) => { ok: boolean; detail: string }
}): Promise<{ ok: true; executablePath: string; fetched: boolean } | { ok: false; reason: string }>
export declare function resolveChromeExecutable(options: {
  findInstalled: () => Promise<string | undefined>
  fetchPinned: () => Promise<
    { ok: true; executablePath: string; fetched: boolean } | { ok: false; reason: string }
  >
}): Promise<{ executablePath: string | undefined; fetchProblem: string | undefined }>
