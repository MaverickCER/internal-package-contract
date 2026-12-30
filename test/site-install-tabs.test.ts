import { readFileSync } from "node:fs"
import path from "node:path"
import vm from "node:vm"
import { describe, expect, it } from "vitest"
import { installCommands, renderIndex } from "../scripts/site/render.mjs"
import { type Loose, getValidSite } from "./support-site.js"

const PKG = { name: "demo-pkg", version: "0.4.2", license: "MIT" }
const SCRIPT = readFileSync(
  path.resolve(import.meta.dirname, "../scripts/site/assets/script.js"),
  "utf8",
)
const getPage = (mutate: (s: Loose) => void = () => {}) => {
  const site = structuredClone(getValidSite()) as Loose
  mutate(site)
  return renderIndex(site, PKG)
}

describe("installCommands", () => {
  it("maps a dev-dependency npm install to each manager's own add command", () => {
    expect(installCommands("npm install --save-dev demo-pkg")).toEqual([
      { id: "npm", label: "npm", command: "npm install --save-dev demo-pkg" },
      { id: "pnpm", label: "pnpm", command: "pnpm add --save-dev demo-pkg" },
    ])
  })
  it("maps a production install, a scoped name, a range and the short forms", () => {
    expect(installCommands("npm install @scope/demo-pkg@^1.2.0")?.map((m) => m.command)).toEqual([
      "npm install @scope/demo-pkg@^1.2.0",
      "pnpm add @scope/demo-pkg@^1.2.0",
    ])
    expect(installCommands("npm i -D demo-pkg")?.[1]?.command).toBe("pnpm add --save-dev demo-pkg")
    expect(installCommands("npm add demo-pkg")?.map((m) => m.command)).toEqual([
      "npm add demo-pkg",
      "pnpm add demo-pkg",
    ])
  })
  it("reads any spacing and --save, and shows the command without the space around it", () => {
    expect(installCommands("  npm   install   --save   demo-pkg ")).toEqual([
      { id: "npm", label: "npm", command: "npm   install   --save   demo-pkg" },
      { id: "pnpm", label: "pnpm", command: "pnpm add demo-pkg" },
    ])
    expect(installCommands("npm i -S demo-pkg")?.[1]?.command).toBe("pnpm add demo-pkg")
  })
  it("offers npm and pnpm only, the package managers of the support matrix", () => {
    expect(installCommands("npm install demo-pkg")?.map((m) => m.id)).toEqual(["npm", "pnpm"])
    const source = readFileSync(
      path.resolve(import.meta.dirname, "../scripts/site/render.mjs"),
      "utf8",
    )
    expect(source).not.toMatch(/\bBun\b|\bDeno\b|bun add|deno add/u)
  })
  it("returns nothing for a line that is not a plain registry install", () => {
    for (const command of [
      "npx demo-pkg init",
      "npm install github:owner/demo-pkg#v1.0.0",
      "npm install ./demo-pkg",
      "npm install --global demo-pkg",
      "npm install demo-pkg other-pkg",
      "pnpm add demo-pkg",
      "npm install",
      "npm run demo-pkg",
      "npm",
      "",
    ])
      expect(installCommands(command), command).toBeUndefined()
  })
})

describe("renderIndex: the commands of the install block", () => {
  const getInstall = (...commands: string[]) =>
    /<p class="install-tabs-label">.*?(?=<div class="hero-actions">)/su.exec(
      getPage((s) => {
        s["install"].commands = commands
        delete s["install"].note
      }),
    )?.[0] ?? ""
  it("puts every command of an install it cannot map in one block, each on its line", () => {
    expect(
      getPage((s) => (s["install"].commands = ["npm i github:o/demo-pkg", "npx demo-pkg init"])),
    ).toContain(
      '<pre tabindex="0"><code id="hero-install">npm i github:o/demo-pkg\nnpx demo-pkg init</code></pre>',
    )
  })
  it("adds the commands after the first under the tabs, and nothing when there are none", () => {
    const rest = getInstall("npm i demo-pkg", "a", "b")
    expect(rest).toContain('<code id="hero-install-rest">a\nb</code>')
    const alone = getInstall("npm i demo-pkg")
    expect(alone.endsWith("</code></pre></div></div></div>")).toBe(true)
    expect(alone).not.toContain("hero-install-rest")
  })
})

describe("renderIndex: install tabs", () => {
  const html = getPage()
  it("renders every manager's command as visible content, with no script needed", () => {
    for (const command of ["npm install --save-dev demo-pkg", "pnpm add --save-dev demo-pkg"])
      expect(html).toContain(`>${command}</code>`)
    expect(html).not.toMatch(/install-panel"[^>]*hidden/)
    expect(html).not.toContain('role="tablist"')
  })
  it("gives each panel a copy button that targets its own command", () => {
    for (const id of ["npm", "pnpm"]) {
      expect(html).toContain(`<div class="install-panel" id="install-${id}"`)
      expect(html).toContain(`data-copy-target="install-${id}-code"`)
      expect(html).toContain(`<code id="install-${id}-code">`)
    }
  })
  it("keeps the commands after the install as one block under the tabs", () => {
    expect(html).toContain('<code id="hero-install-rest">npx demo-pkg init</code>')
    expect(getPage((s) => (s["install"].commands = ["npm install demo-pkg"]))).not.toContain(
      "hero-install-rest",
    )
  })
  it("shows the commands as written when the first is not a plain registry install", () => {
    const plain = getPage((s) => (s["install"].commands = ["npm install github:o/demo-pkg", "x"]))
    expect(plain).not.toContain("data-install-tabs")
    expect(plain).toContain('<code id="hero-install">npm install github:o/demo-pkg\nx</code>')
  })
  it("loads no script besides the site's own file and the hashed theme script", () => {
    expect(html).toContain('<script src="script.js"></script>')
    expect(html).not.toMatch(/\son[a-z]+="/)
  })
})

/** A DOM with only what the tabs code touches, so the shipped script runs unchanged. */
class FakeElement {
  attributes = new Map<string, string>()
  children: FakeElement[] = []
  listeners = new Map<string, ((event: Loose) => void)[]>()
  hidden = false
  className = ""
  textContent = ""
  parent?: FakeElement
  constructor(
    readonly doc: FakeDocument,
    readonly tag: string,
  ) {}
  get id() {
    return this.attributes.get("id") ?? ""
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value)
  }
  addEventListener(type: string, fn: (event: Loose) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn])
  }
  appendChild(child: FakeElement) {
    child.parent = this
    this.children.push(child)
  }
  insertBefore(child: FakeElement, before: FakeElement) {
    child.parent = this
    this.children.splice(this.children.indexOf(before), 0, child)
  }
  focus() {
    this.doc.activeElement = this
  }
  querySelectorAll(selector: string): FakeElement[] {
    return selector === ".install-panel"
      ? this.children.filter((c) => c.className === selector.slice(1))
      : []
  }
  getFire(type: string, event: Loose) {
    for (const fn of this.listeners.get(type) ?? []) fn(event)
  }
}
class FakeDocument {
  activeElement?: FakeElement
  groups: FakeElement[] = []
  documentElement = { getAttribute: () => null, setAttribute: () => {} }
  createElement(tag: string) {
    return new FakeElement(this, tag)
  }
  querySelector() {
    return null
  }
  getElementById() {
    return null
  }
  querySelectorAll(selector: string) {
    return selector === "[data-install-tabs]" ? this.groups : []
  }
}

function mount(html: string) {
  const doc = new FakeDocument()
  const group = new FakeElement(doc, "div")
  for (const m of html.matchAll(
    /<div class="install-panel" id="([^"]+)" data-install-label="([^"]+)"/g,
  )) {
    const panel = new FakeElement(doc, "div")
    panel.className = "install-panel"
    panel.setAttribute("id", m[1]!)
    panel.setAttribute("data-install-label", m[2]!)
    group.appendChild(panel)
  }
  doc.groups = [group]
  vm.runInNewContext(SCRIPT, {
    document: doc,
    window: { matchMedia: () => ({ matches: false }) },
    navigator: {},
  })
  const list = group.children[0]!
  const getPress = (key: string, extra: Loose = {}) => {
    const tabs = list.children
    const target = doc.activeElement ?? tabs[0]!
    let prevented = false
    list.getFire("keydown", { key, target, preventDefault: () => (prevented = true), ...extra })
    return prevented
  }
  return { doc, group, list, tabs: list.children, panels: group.children.slice(1), press: getPress }
}
const getState = (m: ReturnType<typeof mount>) => ({
  selected: m.tabs.map((t) => t.getAttribute("aria-selected")),
  tabindex: m.tabs.map((t) => t.getAttribute("tabindex")),
  hidden: m.panels.map((p) => p.hidden),
})

describe("the install tabs script", () => {
  const m = mount(getPage())
  it("turns the panels into a labelled tablist whose tabs control and are labelled by them", () => {
    expect(m.list.getAttribute("role")).toBe("tablist")
    expect(m.list.getAttribute("aria-label")).toBe("Package manager")
    expect(m.tabs.map((t) => t.textContent)).toEqual(["npm", "pnpm"])
    m.tabs.forEach((tab, i) => {
      expect(tab.getAttribute("role")).toBe("tab")
      expect(tab.getAttribute("aria-controls")).toBe(m.panels[i]!.id)
      expect(m.panels[i]!.getAttribute("role")).toBe("tabpanel")
      expect(m.panels[i]!.getAttribute("aria-labelledby")).toBe(tab.id)
    })
    expect(m.group.getAttribute("data-tabs-ready")).toBe("")
  })
  it("selects the first tab, puts only it in the Tab sequence and shows only its panel", () => {
    expect(getState(m)).toEqual({
      selected: ["true", "false"],
      tabindex: ["0", "-1"],
      hidden: [false, true],
    })
  })
  it("moves focus and selection with Right Arrow, wrapping from the last tab to the first", () => {
    expect(m.press("ArrowRight")).toBe(true)
    expect(m.doc.activeElement).toBe(m.tabs[1])
    expect(getState(m).selected).toEqual(["false", "true"])
    expect(getState(m).hidden).toEqual([true, false])
    m.press("ArrowRight")
    expect(m.doc.activeElement).toBe(m.tabs[0])
    expect(getState(m).tabindex).toEqual(["0", "-1"])
  })
  it("moves with Left Arrow, wrapping from the first tab to the last", () => {
    m.press("ArrowLeft")
    expect(m.doc.activeElement).toBe(m.tabs[1])
    expect(getState(m).selected).toEqual(["false", "true"])
    m.press("ArrowLeft")
    expect(m.doc.activeElement).toBe(m.tabs[0])
  })
  it("goes to the first tab on Home and the last on End", () => {
    m.press("Home")
    expect(m.doc.activeElement).toBe(m.tabs[0])
    expect(getState(m).hidden).toEqual([false, true])
    m.press("End")
    expect(m.doc.activeElement).toBe(m.tabs[1])
    expect(getState(m).hidden).toEqual([true, false])
  })
  it("leaves other keys and modified keys to the browser", () => {
    const before = getState(m)
    expect(m.press("a")).toBe(false)
    expect(m.press("ArrowDown")).toBe(false)
    expect(m.press("ArrowRight", { shiftKey: true })).toBe(false)
    expect(m.press("ArrowRight", { altKey: true })).toBe(false)
    expect(m.press("Home", { ctrlKey: true })).toBe(false)
    expect(m.press("End", { metaKey: true })).toBe(false)
    expect(getState(m)).toEqual(before)
  })
  it("selects a clicked tab without moving focus", () => {
    // End left the second tab selected, so the click goes to the first.
    const click = m.tabs[0]!
    const focused = m.doc.activeElement
    click.getFire("click", {})
    expect(getState(m).selected).toEqual(["true", "false"])
    expect(m.doc.activeElement).toBe(focused)
  })
  it("ignores a key from outside the tabs", () => {
    const outside = new FakeElement(m.doc, "div")
    const before = getState(m)
    let prevented = false
    m.list.getFire("keydown", {
      key: "End",
      target: outside,
      preventDefault: () => (prevented = true),
    })
    expect(prevented).toBe(false)
    expect(getState(m)).toEqual(before)
  })
  it("leaves a group with no panels alone", () => {
    const doc = new FakeDocument()
    doc.groups = [new FakeElement(doc, "div")]
    expect(() =>
      vm.runInNewContext(SCRIPT, {
        document: doc,
        window: { matchMedia: () => ({}) },
        navigator: {},
      }),
    ).not.toThrow()
    expect(doc.groups[0]!.children).toEqual([])
  })
})
