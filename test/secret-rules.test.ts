import { describe, expect, it } from "vitest"
import {
  PATTERN_RULE,
  PRESET_RULE,
  getSecretRuleProblems,
  withBundledPatterns,
} from "../scripts/secret-rules.mjs"

const AWS = "@secretlint/secretlint-rule-aws"

describe("getSecretRuleProblems()", () => {
  it("accepts a config that keeps the preset, allows named values and adds rules", () => {
    const own = {
      rules: [
        { id: PRESET_RULE, disabled: false, rules: [{ id: AWS, options: { allows: ["/^x$/"] } }] },
        { id: PATTERN_RULE, options: { patterns: [{ name: "ours", patterns: ["/ours/"] }] } },
        { id: "@secretlint/secretlint-rule-other", disabled: true },
      ],
    }
    expect(getSecretRuleProblems(own)).toEqual([])
  })

  it.each([
    [undefined],
    [null],
    [{}],
    [{ rules: "all" }],
    [{ rules: [] }],
    [{ rules: [{ id: AWS }] }],
  ])("refuses a config without the preset: %j", (own) => {
    expect(getSecretRuleProblems(own)).toEqual([
      `It does not list ${PRESET_RULE}. Add { "id": "${PRESET_RULE}" } to its "rules".`,
    ])
  })

  it("names each switch that turns the preset, one of its rules or the token formats off", () => {
    const own = {
      rules: [
        {
          id: PRESET_RULE,
          disabled: true,
          rules: [{ id: AWS, allowMessageIds: ["AWSAccountID"] }],
        },
        { id: PATTERN_RULE, disabled: true },
      ],
    }
    const next = `Remove that, and list the exact value to allow in the rule's "allows" option.`
    expect(getSecretRuleProblems(own)).toEqual([
      `It sets "disabled" on ${PRESET_RULE}. ${next}`,
      `It sets "allowMessageIds" on ${AWS}. ${next}`,
      `It sets "disabled" on ${PATTERN_RULE}. ${next}`,
    ])
  })
})

describe("withBundledPatterns()", () => {
  const bundled = {
    rules: [{ id: PRESET_RULE }, { id: PATTERN_RULE, options: { patterns: ["bundled"] } }],
  }

  it("adds the bundled formats and keeps everything the config has", () => {
    const own = { sharedOptions: { a: 1 }, rules: [{ id: PRESET_RULE, rules: [{ id: AWS }] }] }
    expect(withBundledPatterns(own, bundled)).toEqual({
      sharedOptions: { a: 1 },
      rules: [
        { id: PRESET_RULE, rules: [{ id: AWS }] },
        { id: PATTERN_RULE, options: { allows: [], patterns: ["bundled"] } },
      ],
    })
  })

  it("joins the package's own formats and allows into the one pattern rule", () => {
    const own = {
      rules: [
        { id: PATTERN_RULE, options: { allows: ["/^x$/"], patterns: ["own"] } },
        { id: PATTERN_RULE },
        { id: PRESET_RULE },
      ],
    }
    expect(withBundledPatterns(own, bundled).rules).toEqual([
      { id: PRESET_RULE },
      { id: PATTERN_RULE, options: { allows: ["/^x$/"], patterns: ["own", "bundled"] } },
    ])
  })

  it("takes nothing from the options of another rule", () => {
    const aws = { id: AWS, options: { allows: ["/^y$/"], patterns: ["theirs"] } }
    expect(withBundledPatterns({ rules: [aws] }, bundled).rules).toEqual([
      aws,
      { id: PATTERN_RULE, options: { allows: [], patterns: ["bundled"] } },
    ])
  })

  it("keeps what the bundled preset allows when the package lists the preset itself", () => {
    const shipped = {
      rules: [
        { id: PATTERN_RULE, options: { patterns: ["bundled"] } },
        {
          id: PRESET_RULE,
          rules: [{ id: AWS, options: { allows: ["/^sample$/"] } }, { id: "no-options" }],
        },
      ],
    }
    const pattern = { id: PATTERN_RULE, options: { allows: [], patterns: ["bundled"] } }
    expect(withBundledPatterns({ rules: [{ id: PRESET_RULE }] }, shipped).rules).toEqual([
      { id: PRESET_RULE, rules: [{ id: AWS, options: { allows: ["/^sample$/"] } }] },
      pattern,
    ])
    expect(
      withBundledPatterns({ rules: [{ id: PRESET_RULE, rules: [{ id: AWS }] }] }, shipped).rules,
    ).toEqual([
      { id: PRESET_RULE, rules: [{ id: AWS, options: { allows: ["/^sample$/"] } }] },
      pattern,
    ])
    const other = { id: "other", options: { allows: ["/^z$/"] } }
    const own = { id: AWS, disabled: false, options: { allows: ["/^x$/"], strict: true } }
    expect(
      withBundledPatterns({ rules: [{ id: PRESET_RULE, rules: [other, own] }, other] }, shipped)
        .rules,
    ).toEqual([
      {
        id: PRESET_RULE,
        rules: [
          other,
          { id: AWS, disabled: false, options: { allows: ["/^x$/", "/^sample$/"], strict: true } },
        ],
      },
      other,
      pattern,
    ])
  })

  it("gives a config that lists no rules the bundled formats alone", () => {
    expect(withBundledPatterns({}, bundled)).toEqual({
      rules: [{ id: PATTERN_RULE, options: { allows: [], patterns: ["bundled"] } }],
    })
  })
})
