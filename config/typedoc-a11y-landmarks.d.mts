// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
export function restructurePage(html: string, url?: string): string
export function formatBannerText(project: {
  packageName?: string
  name: string
  packageVersion?: string
}): string
/** The part of TypeDoc's render context a hook the plugin adds reads: the project of the page being rendered. */
export interface LandmarkHookContext {
  readonly page: {
    readonly project: {
      readonly packageName?: string
      readonly name: string
      readonly packageVersion?: string
    }
  }
}
/** The element a hook returns, as TypeDoc's `JSX.createElement` builds it. */
export interface LandmarkElement {
  readonly tag: string
  readonly props: Record<string, unknown> | null
  readonly children: readonly unknown[]
}
export function load(app: {
  renderer: {
    hooks: { on(name: string, callback: (context: LandmarkHookContext) => LandmarkElement): void }
    on(name: string, callback: (page: { contents: string; url: string }) => void): void
  }
}): void
