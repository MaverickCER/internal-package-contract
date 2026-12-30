// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import type { CheckOptions } from "linkinator"

export function getIsAllowedRequest(href: string, localOrigin: string): boolean
export function getIsSpecialAddress(address: string, family: 4 | 6): boolean
export function getLinkinatorOptions(
  crawl: { path: string; recurse: boolean; markdown?: boolean },
  port: number,
  refused: (href: string) => void,
  resolve?: (host: string) => Promise<readonly { address: string; family: number }[]>,
  isKnownGood?: (href: string) => boolean,
  isAnsweredLocally?: (href: string) => boolean,
): CheckOptions
