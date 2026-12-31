// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export declare const PACKAGE_NAME: "@maverickcer/internal-package-contract"
export declare const LEGACY_PACKAGE_NAME: "internal-package-contract"
export declare const CONFIG_KEY: "internal-package-contract"
export declare const COMMAND: "internal-package-contract"
export declare function getStandardDependency(
  manifest:
    { devDependencies?: Record<string, string>; dependencies?: Record<string, string> } | undefined,
): { name: string; spec: string; legacy: boolean } | undefined
export declare function lockEntry(
  lock: { packages?: Record<string, { resolved?: string; version?: string }> } | undefined,
): { resolved?: string; version?: string } | undefined
