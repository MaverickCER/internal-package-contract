#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// TypeDoc plugin: gives every page of the default HTML theme the structure assistive technology navigates by, and
// names the package version the page documents.
//
// What TypeDoc's own default theme emits, read from its 0.28 renderer:
//   - the page content sits in `<div class="col-content">`, so the page has no `main` landmark;
//   - nothing lets a keyboard user pass the toolbar to the content or to the navigation tree;
//   - the page title is an `h1` and the member index starts at `h5`, so heading levels jump (h1 to h5);
//   - the version appears only in the browser title, and only when `includeVersion` is on.
//
// What this plugin adds, on every page:
//   - `<main id="tsd-main">` around the content, so the page has a `main` landmark;
//   - two skip links before the toolbar: one to `#tsd-main`, one to `#tsd-nav`, the site navigation tree;
//   - heading levels that never skip a level going down the page (a heading that would is lowered to one below its
//     predecessor), so a screen reader's heading list reads as an outline;
//   - a banner at the start of the content: the package name and the version it documents.
//
// The version comes from TypeDoc's own `includeVersion` option, which `config/typedoc.json` sets: TypeDoc then
// reads the version from the package's `package.json`. A project without it fails the build with the fix.
//
// The landmark and the navigation id are added by rewriting the finished page, because a render hook can only add
// whole elements, never wrap TypeDoc's own. The rewrite looks for the exact markup TypeDoc emits and throws when it
// is not there, so a TypeDoc release that changes its layout stops the build instead of leaving pages without the
// landmark. Dependency-free (only the `typedoc` peer this plugin runs inside), like typedoc-a11y-search-label.mjs.
import { JSX, PageEvent } from "typedoc"

const CONTENT_OPEN = '<div class="col-content">'
const CONTENT_CLOSE = /<\/div>\s*<div class="col-sidebar">/u
const NAV_OPEN = '<div class="site-menu">'
/** One opening or closing heading tag. TypeDoc escapes `<` inside an attribute, so a tag never holds one. */
const HEADING_TAG = /<(\/?)h([1-6])(\s[^<>]*)?>/gu

/**
 * @param {string} html - one finished TypeDoc page.
 * @param {string} [url] - the page's address, for the error message.
 * @returns {string} the page with a `main` landmark, a navigation target and heading levels that do not skip.
 * @throws {Error} when the page lacks the markup TypeDoc's default layout emits.
 */
export function restructurePage(html, url = "a page") {
  if (!html.includes(CONTENT_OPEN) || !CONTENT_CLOSE.test(html) || !html.includes(NAV_OPEN))
    throw new Error(
      `typedoc-a11y-landmarks cannot find the content and navigation containers of TypeDoc's default layout in ${url}. Update internal-package-contract to a release that supports this TypeDoc version, or remove "@maverickcer/internal-package-contract/config/typedoc-a11y-landmarks" from the plugin list while you use a custom theme.`,
    )
  const withLandmarks = html
    .replace(CONTENT_OPEN, '<main class="col-content" id="tsd-main" tabindex="-1">')
    .replace(CONTENT_CLOSE, '</main><div class="col-sidebar">')
    .replace(NAV_OPEN, '<div class="site-menu" id="tsd-nav">')
  // The level the page has and the level it gets, for the last heading opened. Its closing tag takes the same one.
  let last = { level: "", wanted: 0 }
  return withLandmarks.replace(HEADING_TAG, (tag, slash, level, attributes = "") => {
    if (slash === "") last = { level, wanted: Math.min(Number(level), last.wanted + 1) }
    return level === last.level ? `<${slash}h${last.wanted}${attributes}>` : tag
  })
}

/**
 * @param {{ packageName?: string, name: string, packageVersion?: string }} project
 * @returns {string} the banner text.
 * @throws {Error} when TypeDoc did not read a version.
 */
export function formatBannerText(project) {
  if (!project.packageVersion)
    throw new Error(
      'typedoc-a11y-landmarks cannot name the package version because TypeDoc did not read one. Set "includeVersion": true in typedoc.json (the bundled "@maverickcer/internal-package-contract/config/typedoc" does) and give package.json a "version".',
    )
  return `API reference for ${project.packageName ?? project.name} version ${project.packageVersion}`
}

/** @param {import("typedoc").Application} app */
export function load(app) {
  app.renderer.hooks.on("body.begin", () =>
    JSX.createElement(
      "div",
      { class: "tsd-skip-links" },
      JSX.createElement("a", { href: "#tsd-main" }, "Skip to main content"),
      JSX.createElement("a", { href: "#tsd-nav" }, "Skip to navigation"),
    ),
  )
  app.renderer.hooks.on("content.begin", (context) =>
    JSX.createElement("p", { class: "tsd-version-banner" }, formatBannerText(context.page.project)),
  )
  app.renderer.on(PageEvent.END, (page) => {
    page.contents = restructurePage(page.contents, page.url)
  })
}
