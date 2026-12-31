// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export const UPDATE_DAYS: Readonly<{ minor: number; major: number }>
export const DECLINED_PATH: string
export function readDeclined(text: string | undefined): {
  declined: { name: string; major: number; reason: string }[]
  problems: string[]
}
export function getFrameProblems(input: {
  installed: Readonly<Record<string, string>>
  registry: Readonly<Record<string, { latest: string; time: Readonly<Record<string, string>> }>>
  declined: readonly { name: string; major: number }[]
  now: number
  update?: (name: string, version: string) => string
}): string[]
export const PUBLIC_REGISTRY: string
export function getLookupPlan(
  manifest: { dependencies?: Readonly<Record<string, string>> },
  lock:
    | {
        packages?: Readonly<
          Record<string, { version?: string; resolved?: string; name?: string; link?: boolean }>
        >
      }
    | undefined,
): {
  installed: Record<string, string>
  lookup: Record<string, string>
  outside: string[]
  unknown: string[]
}
