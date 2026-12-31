// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface ActionlintAsset {
  readonly archive: string
  readonly sha256: string
  readonly binary: string
  readonly binarySha256: string
}
export const ACTIONLINT_VERSION: string
export const SOURCE: Readonly<{ url: string; read: string; sha256: string }>
export const ASSETS: Readonly<Record<string, ActionlintAsset>>
export function getAssetUrl(archive: string): string
