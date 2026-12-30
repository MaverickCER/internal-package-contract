// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export interface PagePolicyInput {
  scripts?: readonly string[]
  styles?: readonly string[]
  scriptFiles?: boolean
  styleFiles?: boolean
}
export declare function getContentSecurityPolicy(page: PagePolicyInput): string
export declare function getPolicyTags(page: PagePolicyInput): string
