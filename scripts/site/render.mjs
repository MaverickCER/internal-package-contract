// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Renders a package's landing page and one-page brief from its validated content (docs/site.json). Pure:
// content in, HTML out. The markup uses the class names in assets/styles.css. Every package gets the same
// structure, so a fix to the page or its accessibility lands once. Text is escaped; a link whose URL is neither
// https nor a relative path stays literal text. A pre-1.0 package shows its `maturity` note on both pages.

import { LEGAL_NOTICE } from "../documentation/manifest.mjs"
import { getPolicyTags } from "../page-policy.mjs"

/** @param {unknown} value @returns {string} text safe for HTML content or a double-quoted attribute. */
function getEsc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

const SAFE_URL = /^(?:https:\/\/[^\s"'<>)]+|(?!\/\/)[^:\s"'<>)]+)$/

/**
 * Escapes text, then turns `code`, **bold** and [text](url) into markup. A link whose URL is neither https
 * nor a relative path is left as the literal text it was written as.
 * @param {string} text
 * @returns {string}
 */
export function getInline(text) {
  return getEsc(text)
    .replace(/\[([^\]]+)\]\(([^)\s`*]+)\)/g, (whole, label, url) => {
      return SAFE_URL.test(url) ? `<a href="${url}">${label}</a>` : whole
    })
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
}

/** @param {string} name @returns {string} a storage-safe key made from a package name. */
export function getSlugOf(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
}

const getIsPreOne = (version) => {
  const major = /^(\d+)\./.exec(String(version))
  return major === null || Number(major[1]) === 0
}

/** The small line under the headline: maturity, version, licence. */
function getHeroMeta(pkg) {
  return [getIsPreOne(pkg.version) ? "Pre-1.0" : null, `v${pkg.version}`, pkg.license ?? null]
    .filter(Boolean)
    .join(" · ")
}

const getHeading = (level, id, text) => `<h${level} id="${id}">${getInline(text)}</h${level}>`
const getEyebrow = (text) => `<p class="section-eyebrow">${getInline(text)}</p>`

/** @param {string} text - a block as the manifest holds it, one `- ` bullet per line. @returns {string} a list. */
const getBulletList = (text) =>
  `<ul>${text
    .split("\n")
    .map((line) => `<li>${getInline(line.replace(/^- /u, ""))}</li>`)
    .join("")}</ul>`

/**
 * @param {readonly { name: string, specifier: string, legalConsiderations?: string, tradeoffs?: string }[]} legal
 * @returns {string} the section that indexes every export's legal considerations, ending with the notice.
 */
function getLegalSection(legal) {
  const items = legal
    .map(
      (item) =>
        `<h3><code>${getEsc(item.name)}</code> from <code>${getEsc(item.specifier)}</code></h3>${
          item.legalConsiderations ? getBulletList(item.legalConsiderations) : ""
        }${item.tradeoffs ? `<p><strong>Trade-offs</strong></p>${getBulletList(item.tradeoffs)}` : ""}`,
    )
    .join("")
  return getSection({
    id: "legal",
    body: `${getHeading(2, "legal-heading", "Legal considerations")}<p class="section-lede">${getInline(
      "What each export below touches, the rules that commonly apply, its default and what changes if you change it, as its doc comment records them.",
    )}</p>${items}<p><strong>${getEsc(LEGAL_NOTICE)}</strong></p>`,
  })
}

function getSection({ id, muted = false, narrow = true, body }) {
  return `<section class="section${muted ? " section--muted" : ""}" id="${id}" aria-labelledby="${id}-heading"><div class="container${narrow ? " container--narrow" : ""}">${body}</div></section>`
}

/** @param {string} description the text for assistive technology @param {string[]} htmlLines already-escaped markup, one per line of the drawing */
function getDiagram(description, htmlLines) {
  return `<div class="diagram"><p class="sr-only">${getInline(description)}</p><ol class="diagram-tree" aria-hidden="true">${htmlLines.map((line) => `<li>${line}</li>`).join("")}</ol></div>`
}

function getCodeBlock({ label, id, code }) {
  return `<div class="code-block"><div class="code-block-header"><span class="code-block-filename">${getInline(label)}</span><button class="copy-button" type="button" data-copy-target="${id}">Copy</button></div><pre tabindex="0"><code id="${id}">${getEsc(code)}</code></pre></div>`
}

/** The flags an `npm install` line may carry and still map to the other managers. */
const INSTALL_FLAGS = new Set(["--save-dev", "-D", "--save", "-S"])
/** A registry package spec: `name`, `@scope/name`, either with `@range`. Not a URL, a path or a `github:` shorthand. */
const REGISTRY_SPEC = /^(?:@[a-z0-9~][\w.~-]*\/)?[a-z0-9~][\w.~-]*(?:@[^\s:/]+)?$/u

/**
 * Maps an `npm install` line to the same install in pnpm, the command pnpm's own documentation gives for adding a
 * package (`pnpm add`). These two are the package managers the support matrix covers.
 * @param {string} command - the first line of `install.commands`.
 * @returns {{ id: string, label: string, command: string }[] | undefined} the two commands, or undefined when the
 *   line is not a plain registry install, so the page shows the commands as written.
 */
export function installCommands(command) {
  const written = command.trim()
  const [program, verb, ...rest] = written.split(/\s+/u)
  if (program !== "npm" || !["install", "i", "add"].includes(String(verb))) return undefined
  if (rest.length === 0) return undefined
  const spec = String(rest.at(-1))
  const flags = rest.slice(0, -1)
  if (!flags.every((flag) => INSTALL_FLAGS.has(flag)) || !REGISTRY_SPEC.test(spec)) return undefined
  const dev = flags.some((flag) => flag === "--save-dev" || flag === "-D")
  return [
    { id: "npm", label: "npm", command: written },
    { id: "pnpm", label: "pnpm", command: `pnpm add ${dev ? "--save-dev " : ""}${spec}` },
  ]
}

/**
 * The install block. Every manager's panel is in the markup, so with no script each command is visible under its
 * own label; `script.js` turns the panels into the tabs of the WAI-ARIA Authoring Practices tabs pattern. A first
 * command that is not a plain registry install renders as one block, as written.
 * @param {{ label: string, commands: string[] }} install
 * @returns {string}
 */
function installBlock(install) {
  const managers = installCommands(install.commands[0])
  if (managers === undefined)
    return getCodeBlock({
      label: install.label,
      id: "hero-install",
      code: install.commands.join("\n"),
    })
  const rest = install.commands.slice(1)
  return `<div class="install-tabs" data-install-tabs><p class="install-tabs-label">${getInline(install.label)}</p>${managers
    .map(
      ({ id, label, command }) =>
        `<div class="install-panel" id="install-${id}" data-install-label="${getEsc(label)}">${getCodeBlock({ label, id: `install-${id}-code`, code: command })}</div>`,
    )
    .join(
      "",
    )}</div>${rest.length > 0 ? getCodeBlock({ label: "Then", id: "hero-install-rest", code: rest.join("\n") }) : ""}`
}

/** @param {string} license @returns {string} the SPDX page for a single licence id, else the text as written. */
function getSpdxUrl(license) {
  return /^[A-Za-z0-9.+-]+$/u.test(license) ? `https://spdx.org/licenses/${license}.html` : license
}

/**
 * @param {Record<string, any>} site
 * @param {{ name: string, version: string, license?: string, types?: string, typings?: string, dependencies?: Record<string, string>, devDependencies?: Record<string, string> }} pkg
 * @returns {string} the page's schema.org `SoftwareSourceCode` description as one JSON-LD string. `<` is escaped, so
 *   the text cannot end its `<script>` element.
 */
export function getSoftwareSourceCode(site, pkg) {
  const isTypeScript =
    pkg.types !== undefined ||
    pkg.typings !== undefined ||
    pkg.devDependencies?.["typescript"] !== undefined ||
    pkg.dependencies?.["typescript"] !== undefined
  const data = {
    "@context": "https://schema.org",
    "@type": "SoftwareSourceCode",
    name: pkg.name,
    description: site.description,
    url: site.siteUrl,
    codeRepository: site.repoUrl,
    programmingLanguage: site.programmingLanguage ?? (isTypeScript ? "TypeScript" : "JavaScript"),
    ...(pkg.license === undefined ? {} : { license: getSpdxUrl(pkg.license) }),
    version: pkg.version,
  }
  return JSON.stringify(data, null, 2).replaceAll("<", "\\u003c")
}

function getButton(link, kind) {
  return `<a class="button button--${kind}" href="${getEsc(link.url)}">${getInline(link.label)}</a>`
}

/**
 * @param {Record<string, any>} site - validated content.
 * @param {Parameters<typeof getSoftwareSourceCode>[1]} pkg
 * @param {readonly { name: string, specifier: string, legalConsiderations?: string, tradeoffs?: string }[]} [legal] -
 *   the exports and properties whose doc comment has a `@legalConsiderations` or `@tradeoffs` block; with none, the
 *   page has no legal section.
 * @returns {string} the whole landing page.
 */
export function renderIndex(site, pkg, legal = []) {
  const {
    hero,
    install,
    cta,
    problem,
    model,
    guarantees,
    comparison,
    demo,
    adoption,
    resources,
    brief,
    fit,
    footer,
  } = site
  const preOne = getIsPreOne(pkg.version)
  const nav = [
    ["why", "Why it exists"],
    ["how", "How it works"],
    ["see-it", "See it"],
    ["guarantees", "Guarantees"],
    ["adoption", "Adoption"],
    ...(legal.length > 0 ? [["legal", "Legal considerations"]] : []),
    ["proof", "Proof"],
  ]

  const heroSection = `<section class="hero" id="top" aria-labelledby="hero-heading"><div class="container">${getEyebrow(hero.eyebrow)}${getHeading(1, "hero-heading", hero.heading)}<p class="hero-lede">${getInline(hero.lede)}</p><p class="hero-support">${getInline(hero.support)}</p><p class="hero-outcome">${getInline(hero.outcome)}</p><p class="hero-meta">${getEsc(getHeroMeta(pkg))}</p>${installBlock(install)}${install.note ? `<p class="hero-note">${getInline(install.note)}</p>` : ""}<div class="hero-actions">${getButton(cta.primary, "primary")}${getButton(cta.secondary, "secondary button--on-dark")}<a class="hero-link" href="brief.html">${getInline("For your manager: the one-page brief")}</a></div></div></section>`

  const problemLines = [
    `<span class="diagram-branch-label">${getEsc(problem.listLabel)}</span><ol>${problem.items.map((item) => `<li>${getEsc(item)}</li>`).join("")}</ol>`,
    `<span class="diagram-branch-label">&rarr; ${getEsc(problem.conclusion)}</span>`,
  ]
  const problemSection = getSection({
    id: "why",
    body: `${getEyebrow(problem.eyebrow)}${getHeading(2, "why-heading", problem.heading)}<p class="section-lede">${getInline(problem.lede)}</p>${getDiagram(`${problem.listLabel}: ${problem.items.join(", ")} — ${problem.conclusion}${/[.!?]$/.test(problem.conclusion) ? "" : "."}`, problemLines)}<p>${getInline(problem.closing)}</p>`,
  })

  const modelLines = model.flow.map(
    (line) => `<span class="diagram-branch-label">${getInline(line)}</span>`,
  )
  const modelSection = getSection({
    id: "how",
    muted: true,
    body: `${getEyebrow(model.eyebrow)}${getHeading(2, "how-heading", model.heading)}<p class="section-lede">${getInline(model.lede)}</p>${getDiagram(model.flowDescription, modelLines)}<p>${getInline(model.note)}</p>`,
  })

  const demoSection = getSection({
    id: "see-it",
    body: `${getEyebrow(demo.eyebrow)}${getHeading(2, "see-it-heading", demo.heading)}<p class="section-lede">${getInline(demo.intro)}</p>${getCodeBlock({ label: demo.command, id: "demo-output", code: demo.output })}<p class="source-note">Source: <a href="${getEsc(demo.source.url)}">${getInline(demo.source.label)}</a></p><p>${getInline(demo.explanation)}</p>`,
  })

  const guaranteeSection = getSection({
    id: "guarantees",
    muted: true,
    narrow: false,
    body: `${getEyebrow(guarantees.eyebrow)}${getHeading(2, "guarantees-heading", guarantees.heading)}<p class="section-lede">${getInline(guarantees.lede)}</p><div class="adoption-grid">${guarantees.items.map((item) => `<div class="adoption-card guarantee"><span class="adoption-card-title">${getInline(item.claim)}</span><span class="adoption-card-desc"><strong>Scope:</strong> ${getInline(item.scope)}</span><a class="external-link-note" href="${getEsc(item.url)}">${getInline(item.linkLabel)} ↗</a></div>`).join("")}</div>`,
  })

  const comparisonSection = getSection({
    id: "why-not-ci",
    narrow: false,
    body: `${getEyebrow(comparison.eyebrow)}${getHeading(2, "why-not-ci-heading", comparison.heading)}<p class="section-lede">${getInline(comparison.lede)}</p><div class="table-scroll"><table class="comparison-table"><caption>${getInline(comparison.caption)}</caption><thead><tr>${comparison.columns.map((column) => `<th scope="col">${getInline(column)}</th>`).join("")}</tr></thead><tbody>${comparison.rows.map(([first, ...rest]) => `<tr><th scope="row">${getInline(first)}</th>${rest.map((cell) => `<td>${getInline(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`,
  })

  const adoptionSection = getSection({
    id: "adoption",
    muted: true,
    body: `${getEyebrow(adoption.eyebrow)}${getHeading(2, "adoption-heading", adoption.heading)}<p class="section-lede">${getInline(adoption.lede)}</p><div class="callout callout--note"><p class="callout-title">${getInline(adoption.calloutTitle)}</p><ol class="callout-steps">${adoption.steps.map((step) => `<li>${getInline(step)}</li>`).join("")}</ol></div>${adoption.notFor ? `<div class="callout callout--note"><p class="callout-title">${getInline(adoption.notFor.title)}</p><p>${getInline(adoption.notFor.text)}</p></div>` : ""}`,
  })

  const briefSection = getSection({
    id: "brief",
    body: `${getEyebrow("For decision-makers")}${getHeading(2, "brief-heading", brief.heading)}<p class="section-lede">${getInline(brief.oneLine)}</p><p>It answers what this is, why it matters, what it costs, what could go wrong and what is being asked, in plain language, on one printable page.</p><div class="hero-actions"><a class="button button--secondary" href="brief.html">Open the one-page brief</a></div>`,
  })

  const proofSection = getSection({
    id: "proof",
    muted: true,
    narrow: false,
    body: `${getEyebrow(resources.eyebrow)}${getHeading(2, "proof-heading", resources.heading)}<p class="section-lede">${getInline(resources.lede)}</p><div class="adoption-grid">${resources.items.map((item) => `<a class="adoption-card" href="${getEsc(item.url)}"><span class="adoption-card-title">${getInline(item.title)}</span><span class="adoption-card-desc">${getInline(item.description)}</span><span class="external-link-note">${getInline(item.label)} ↗</span></a>`).join("")}</div>`,
  })

  const fitSection = getSection({
    id: "fit",
    body: `${getEyebrow(fit.eyebrow)}${getHeading(2, "fit-heading", fit.heading)}<p class="section-lede">${getInline(fit.lede)}</p>${preOne ? `<p class="maturity">${getInline(site.maturity)}</p>` : ""}<div class="hero-actions">${getButton(cta.primary, "primary")}${getButton(cta.secondary, "secondary")}</div>${fit.links?.length ? `<p class="fit-links">${fit.links.map((link) => `<a href="${getEsc(link.url)}">${getInline(link.label)}</a>`).join(" · ")}</p>` : ""}`,
  })

  const footerNav = [
    ...nav.map(([id, label]) => `<li><a href="#${id}">${getEsc(label)}</a></li>`),
    `<li><a href="brief.html">One-page brief</a></li>`,
    ...footer.links.map(
      (link) => `<li><a href="${getEsc(link.url)}">${getInline(link.label)}</a></li>`,
    ),
  ].join("")

  const themeKey = `${getSlugOf(pkg.name)}-theme`
  // Inline, so the stored theme applies before the first paint; the page's policy allows it by its hash.
  const themeScript = `
;(function () {
  var KEY = ${JSON.stringify(themeKey)}
  try {
    var stored = window.localStorage.getItem(KEY)
    var isDark = stored === "dark" ? true : stored === "light" ? false : window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
    document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light")
    document.documentElement.setAttribute("data-theme-key", KEY)
  } catch (error) {}
})()
`
  const og = site.ogImage
    ? `<meta property="og:image" content="${getEsc(site.siteUrl)}${getEsc(site.ogImage)}" /><meta name="twitter:card" content="summary_large_image" /><meta name="twitter:image" content="${getEsc(site.siteUrl)}${getEsc(site.ogImage)}" />`
    : `<meta name="twitter:card" content="summary" />`

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
${getPolicyTags({ scripts: [themeScript], scriptFiles: true, styleFiles: true })}
<script>${themeScript}</script>
<title>${getEsc(site.title)}</title>
<meta name="description" content="${getEsc(site.description)}" />
<link rel="canonical" href="${getEsc(site.siteUrl)}" />
<script type="application/ld+json">${getSoftwareSourceCode(site, pkg)}</script>
<meta property="og:type" content="website" />
<meta property="og:url" content="${getEsc(site.siteUrl)}" />
<meta property="og:title" content="${getEsc(site.title)}" />
<meta property="og:description" content="${getEsc(site.description)}" />
<meta name="twitter:title" content="${getEsc(site.title)}" />
<meta name="twitter:description" content="${getEsc(site.description)}" />
${og}
<link rel="icon" href="favicon.svg" type="image/svg+xml" />
<link rel="icon" href="favicon.png" type="image/png" sizes="48x48" />
<link rel="stylesheet" href="styles.css" />
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<header class="site-header"><div class="container"><a class="site-logo" href="#top">${getEsc(pkg.name)}</a><nav class="primary-nav" id="primary-nav" aria-label="Primary"><ul class="primary-nav-list">${nav.map(([id, label]) => `<li><a href="#${id}">${getEsc(label)}</a></li>`).join("")}</ul></nav><div class="header-actions"><button class="icon-button" type="button" id="theme-toggle" aria-pressed="false"><span aria-hidden="true" class="theme-toggle-icon">◐</span><span class="sr-only">Toggle dark mode</span></button><a class="github-link" href="${getEsc(site.repoUrl)}">GitHub ↗</a><button class="nav-toggle" type="button" aria-expanded="false" aria-controls="primary-nav">Menu</button></div></div></header>
<main id="main">
${heroSection}
${problemSection}
${modelSection}
${demoSection}
${guaranteeSection}
${comparisonSection}
${adoptionSection}
${briefSection}
${legal.length > 0 ? `${getLegalSection(legal)}\n` : ""}${proofSection}
${fitSection}
</main>
<footer class="site-footer"><div class="container footer-inner"><ul class="footer-nav">${footerNav}</ul><p class="footer-meta"><span>© ${getEsc(footer.copyright)}</span><span><a href="${getEsc(footer.license.url)}">${getInline(footer.license.label)}</a></span></p></div></footer>
<div class="sr-only" role="status" aria-live="polite" id="copy-status"></div>
<script src="script.js"></script>
</body>
</html>
`
}

/**
 * @param {Record<string, any>} site - validated content.
 * @param {{ name: string, version: string, license?: string }} pkg
 * @returns {string} the one-page brief a developer can hand to a manager: plain language, fixed order, printable.
 */
export function renderBrief(site, pkg) {
  const { brief, cta } = site
  const risks = [
    ...(getIsPreOne(pkg.version) && site.maturity ? [site.maturity] : []),
    ...brief.whatCouldGoWrong,
  ]
  const block = (title, content) =>
    `<section class="brief-block"><h2>${getEsc(title)}</h2>${content}</section>`
  const list = (items) => `<ul>${items.map((item) => `<li>${getInline(item)}</li>`).join("")}</ul>`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
${getPolicyTags({ styleFiles: true })}
<title>${getEsc(pkg.name)}: a one-page brief</title>
<meta name="description" content="${getEsc(brief.oneLine)}" />
<link rel="canonical" href="${getEsc(site.siteUrl)}brief.html" />
<link rel="icon" href="favicon.svg" type="image/svg+xml" />
<link rel="stylesheet" href="styles.css" />
</head>
<body class="brief-page">
<a class="skip-link" href="#main">Skip to content</a>
<main id="main" class="brief">
<p class="brief-back"><a href="index.html">&larr; ${getEsc(pkg.name)}</a></p>
<h1>${getEsc(pkg.name)}: a one-page brief</h1>
<p class="brief-oneline">${getInline(brief.oneLine)}</p>
${block("The problem", `<p>${getInline(brief.problem)}</p>`)}
${block("What it does", `<p>${getInline(brief.whatItDoes)}</p>`)}
${block("Why it matters", list(brief.whyItMatters))}
${block("What it costs", `<p>${getInline(brief.whatItCosts)}</p>`)}
${block("What could go wrong", list(risks))}
${block("What we are asking for", `<p>${getInline(brief.whatWeAsk)}</p>`)}
<p class="brief-next">To judge it yourself: <a href="${getEsc(cta.primary.url)}">${getInline(cta.primary.label)}</a> · <a href="${getEsc(cta.secondary.url)}">${getInline(cta.secondary.label)}</a></p>
<p class="brief-print">Print this page or save it as a PDF to share.</p>
</main>
</body>
</html>
`
}
