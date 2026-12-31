import { SaxesParser } from "saxes"
import { describe, expect, it } from "vitest"
import { buildReport } from "../scripts/contract-report.mjs"
import { escapeXml, renderJunit } from "../scripts/contract-junit.mjs"

interface Node {
  name: string
  attributes: Record<string, string>
  text: string
  children: Node[]
}

/** Parses with a strict XML 1.0 parser, so a character a consumer's parser would refuse fails here. */
function parse(xml: string): Node {
  const parser = new SaxesParser()
  const stack: Node[] = []
  let root: Node | undefined
  parser.on("error", (error) => {
    throw error
  })
  parser.on("opentag", (tag) => {
    const node: Node = {
      name: tag.name,
      attributes: { ...(tag.attributes as Record<string, string>) },
      text: "",
      children: [],
    }
    stack.at(-1)?.children.push(node)
    stack.push(node)
    root ??= node
  })
  parser.on("text", (text) => {
    const top = stack.at(-1)
    if (top) top.text += text
  })
  parser.on("closetag", () => {
    stack.pop()
  })
  parser.write(xml).close()
  if (root === undefined) throw new Error("no root element")
  return root
}

function report(
  results: Record<string, { outcome: string; rationale: string }>,
  extra: { skipped?: string[]; advisory?: string[]; strict?: boolean } = {},
) {
  return buildReport({
    results,
    evidenceChecks: Object.fromEntries(
      Object.keys(results).map((id) => [id, { durationMs: 1500 }]),
    ),
    skipped: extra.skipped ?? [],
    strict: extra.strict ?? false,
    generatedAt: "2026-01-02T03:04:05.000Z",
    ...(extra.advisory ? { advisory: extra.advisory } : {}),
  })
}

describe("renderJunit()", () => {
  it("writes one testcase per check with the counts a CI reader shows", () => {
    const xml = renderJunit(
      report(
        {
          Lint: { outcome: "fail", rationale: "Lint: 2 errors\nsrc/a.ts:1" },
          Tests: { outcome: "pass", rationale: "ok" },
          Docs: { outcome: "warn", rationale: "Docs: a finding" },
        },
        { skipped: ["SecuritySocket"] },
      ),
      { title: "Contract" },
    )
    const root = parse(xml)
    expect(root.name).toBe("testsuites")
    expect(root.attributes).toMatchObject({
      name: "Contract",
      tests: "4",
      failures: "1",
      errors: "0",
      skipped: "1",
    })
    const [suite] = root.children
    expect(suite?.name).toBe("testsuite")
    expect(suite?.attributes).toMatchObject({
      name: "Contract",
      tests: "4",
      failures: "1",
      skipped: "1",
      timestamp: "2026-01-02T03:04:05.000Z",
      time: "4.500",
    })
    expect(suite?.children.map((c) => c.attributes["name"])).toEqual([
      "Lint",
      "Tests",
      "Docs",
      "SecuritySocket",
    ])
    const [lint, tests, docs, socket] = suite?.children ?? []
    expect(lint?.attributes).toMatchObject({ classname: "Contract", time: "1.500" })
    expect(lint?.children.map((c) => c.name)).toEqual(["failure"])
    expect(lint?.children[0]?.attributes).toEqual({ message: "Lint: 2 errors", type: "fail" })
    expect(lint?.children[0]?.text).toBe("Lint: 2 errors\nsrc/a.ts:1")
    expect(tests?.children.map((c) => c.name)).toEqual(["system-out"])
    expect(docs?.children.map((c) => c.name)).toEqual(["system-out"])
    expect(docs?.children[0]?.text).toBe("Docs: a finding")
    expect(socket?.children.map((c) => c.name)).toEqual(["skipped"])
    expect(socket?.children[0]?.attributes["message"]).toMatch(/^Not run: /)
  })

  it("writes names over several lines as references, and a check with nothing to say as an empty element", () => {
    const check = { id: "A\tB\nC", class: "pass", rationale: "", durationMs: 1 }
    const xml = renderJunit(
      { checks: [check], strict: false, generatedAt: "x\ny", totalDurationMs: 1 },
      { title: "T\tU\nV" },
    )
    expect(xml).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<testsuites name="T&#9;U&#10;V" tests="1" failures="0" errors="0" skipped="0" time="0.001">',
        '  <testsuite name="T&#9;U&#10;V" tests="1" failures="0" errors="0" skipped="0" time="0.001" timestamp="x&#10;y">',
        '    <testcase classname="T&#9;U&#10;V" name="A&#9;B&#10;C" time="0.001"/>',
        "  </testsuite>",
        "</testsuites>",
        "",
      ].join("\n"),
    )
  })

  it("counts the same as the elements it wrote", () => {
    const xml = renderJunit(
      report({
        A: { outcome: "fail", rationale: "a" },
        B: { outcome: "fail", rationale: "b" },
        C: { outcome: "pass", rationale: "c" },
      }),
      { title: "T" },
    )
    expect((xml.match(/<failure /g) ?? []).length).toBe(2)
    expect(xml).toContain('tests="3" failures="2"')
  })

  it("reports a check that could not run as skipped, or as a failure when strict decides the run", () => {
    const results = {
      Env: {
        outcome: "warn",
        rationale: "Not evaluated (no exception recorded for Env). Record one.",
      },
      Chrome: { outcome: "warn", rationale: "Not evaluated (accepted by environment:Chrome:ci)" },
    }
    const lax = parse(renderJunit(report(results), { title: "T" }))
    expect(lax.children[0]?.children.map((c) => c.children[0]?.name)).toEqual([
      "skipped",
      "skipped",
    ])
    expect(lax.attributes["failures"]).toBe("0")
    const strict = parse(renderJunit(report(results, { strict: true }), { title: "T" }))
    expect(strict.children[0]?.children.map((c) => c.children[0]?.name)).toEqual([
      "failure",
      "skipped",
    ])
    expect(strict.attributes).toMatchObject({ failures: "1", skipped: "1" })
  })

  it("types an advisory failure as advisory", () => {
    const root = parse(
      renderJunit(report({ Lint: { outcome: "fail", rationale: "x" } }, { advisory: ["Lint"] }), {
        title: "T",
      }),
    )
    expect(root.children[0]?.children[0]?.children[0]?.attributes["type"]).toBe("advisory")
  })

  it("starts with the XML declaration and ends with a newline", () => {
    const xml = renderJunit(report({ A: { outcome: "pass", rationale: "x" } }), { title: "T" })
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<testsuites ')).toBe(true)
    expect(xml.endsWith("</testsuites>\n")).toBe(true)
  })

  it("produces the exact document for one failing check", () => {
    const xml = renderJunit(report({ Lint: { outcome: "fail", rationale: "Lint: bad" } }), {
      title: "Contract",
    })
    expect(xml).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<testsuites name="Contract" tests="1" failures="1" errors="0" skipped="0" time="1.500">',
        '  <testsuite name="Contract" tests="1" failures="1" errors="0" skipped="0" time="1.500" timestamp="2026-01-02T03:04:05.000Z">',
        '    <testcase classname="Contract" name="Lint" time="1.500">',
        '      <failure message="Lint: bad" type="fail">Lint: bad</failure>',
        "    </testcase>",
        "  </testsuite>",
        "</testsuites>",
        "",
      ].join("\n"),
    )
  })

  describe("with a hostile rationale", () => {
    const hostile = [
      "a < b & c > d",
      "quote \" and ' apostrophe",
      "cdata ]]> end",
      "nul \u0000 bell \u0007 escape \u001b del \u007f",
      "tab\there\r\ncarriage",
      "lone \ud800 surrogate and \ufffe and \uffff",
      "&amp; &lt;script&gt; already escaped",
      "<![CDATA[ x ]]><!-- c --><?pi?>",
      "emoji \u{1F600} stays",
    ]
    for (const rationale of hostile) {
      it(`stays well-formed: ${JSON.stringify(rationale).slice(0, 40)}`, () => {
        const xml = renderJunit(
          report({ "Che<ck&\"'": { outcome: "fail", rationale: `${rationale}\n${rationale}` } }),
          { title: `T<&>"${rationale}` },
        )
        const root = parse(xml)
        const testcase = root.children[0]?.children[0]
        expect(testcase?.attributes["name"]).toBe("Che<ck&\"'")
        const failure = testcase?.children[0]
        expect(failure?.attributes["type"]).toBe("fail")
        // Text survives the round trip, except what XML 1.0 cannot carry, which is replaced and never dropped.
        const expected = `${rationale}\n${rationale}`.replace(
          /[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/gu,
          "\ufffd",
        )
        expect(failure?.text).toBe(expected)
        expect(failure?.attributes["message"]).toBe(expected.split("\n")[0])
      })
    }
  })
})

describe("escapeXml()", () => {
  it("escapes the five markup characters, in text and in attributes", () => {
    expect(escapeXml(`<&>"'`)).toBe("&lt;&amp;&gt;&quot;&apos;")
  })

  it("keeps a newline in text and writes it as a character reference in an attribute", () => {
    expect(escapeXml("a\nb")).toBe("a\nb")
    expect(escapeXml("a\nb\tc\rd", { attribute: true })).toBe("a&#10;b&#9;c&#13;d")
    expect(escapeXml("a\rb")).toBe("a&#13;b")
  })

  it("never lets ]]> through", () => {
    expect(escapeXml("]]>")).toBe("]]&gt;")
  })

  it("replaces a character XML 1.0 forbids with U+FFFD", () => {
    expect(escapeXml("a\u0000b\u0008c\u000bd\u001fe\ufffe\uffff")).toBe(
      "a\ufffdb\ufffdc\ufffdd\ufffde\ufffd\ufffd",
    )
    expect(escapeXml("\ud800x\udc00")).toBe("\ufffdx\ufffd")
    expect(escapeXml("\u{1F600}")).toBe("\u{1F600}")
  })
})
