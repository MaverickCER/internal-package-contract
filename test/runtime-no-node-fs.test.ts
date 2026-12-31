import { RuleTester } from "eslint"
import type { Rule } from "eslint"
import tseslint from "typescript-eslint"
import { describe, expect, it } from "vitest"
import { createNoNodeFs } from "../runtime/no-node-fs.js"

const NO_NODE_FS = createNoNodeFs({
  formatDocsUrl: (name) => `https://example.test/docs#${name}`,
  adr: "ADR 7",
  guide: "the demo guide",
})

// RuleTester needs vitest's `describe`/`it` and a rule typed as eslint's own RuleModule.
RuleTester.describe = describe
RuleTester.it = it

// typescript-eslint types the rule as its RuleModule; ESLint's RuleTester takes ESLint's own rule type. The object is
// the same rule at run time; the two packages' types do not line up.
// @ts-expect-error: typescript-eslint's rule type is not assignable to ESLint core's rule type
const NO_NODE_FS_RULE: Rule.RuleModule = NO_NODE_FS
const RULE_TESTER = new RuleTester({ languageOptions: { ecmaVersion: 2022, sourceType: "module" } })

RULE_TESTER.run("no-node-fs", NO_NODE_FS_RULE, {
  valid: [
    // The executable capability boundary: explicitly allowed.
    {
      code: `import fs from "node:fs/promises";`,
      filename: "src/cli/index.ts",
      options: [{ allow: ["src/cli/**"] }],
    },
    // Not a filesystem module.
    { code: `import path from "node:path";`, filename: "src/build/discover.ts" },
    { code: `import { foo } from "./local-fs.js";`, filename: "src/build/discover.ts" },
    { code: `import { foo } from "fs-extra";`, filename: "src/build/discover.ts" },
    // A same-line disable still works.
    {
      code: `// eslint-disable-next-line\nimport fs from "node:fs";`,
      filename: "src/build/discover.ts",
    },
    // require() of something else.
    { code: `const x = require("node:path");`, filename: "src/build/discover.ts" },
    // A call that isn't `require`: must fall straight through the guard,
    // even when its argument names a filesystem module.
    { code: `loadModule("node:fs");`, filename: "src/build/discover.ts" },
    // A member-expression callee named `require` (e.g. `foo.require(...)`) is
    // not the global `require`: also falls through.
    { code: `mod.require("node:fs");`, filename: "src/build/discover.ts" },
    // `require` with no argument, or a non-literal argument: nothing to check.
    { code: `require();`, filename: "src/build/discover.ts" },
    { code: `const spec = "node:fs"; require(spec);`, filename: "src/build/discover.ts" },
    // A non-string literal argument to `require`: `getFsSpecifier` must reject it.
    { code: `require(42);`, filename: "src/build/discover.ts" },
    // dynamic import of something else.
    { code: `const p = import("./other.js");`, filename: "src/build/discover.ts" },
    // dynamic import with a non-literal source: nothing statically to check.
    { code: `const name = "node:fs"; const p = import(name);`, filename: "src/build/discover.ts" },
  ],
  invalid: [
    {
      code: `import fs from "node:fs/promises";`,
      filename: "src/build/discover.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "node:fs/promises" } }],
    },
    {
      code: `import { readFile } from "node:fs";`,
      filename: "src/build/generate-manifest.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "node:fs" } }],
    },
    {
      code: `import { promises as fs } from "fs";`,
      filename: "src/build/check-artifacts.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "fs" } }],
    },
    {
      code: `import x from "fs/promises";`,
      filename: "src/helpers/index.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "fs/promises" } }],
    },
    {
      code: `const fs = require("node:fs");`,
      filename: "src/build/discover.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "node:fs" } }],
    },
    {
      code: `const fs = require("fs/promises");`,
      filename: "src/build/discover.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "fs/promises" } }],
    },
    {
      code: `const fs = await import("node:fs");`,
      filename: "src/build/discover.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "node:fs" } }],
    },
    // The allow list doesn't match this file: still flagged.
    {
      code: `import fs from "node:fs";`,
      filename: "src/build/discover.ts",
      options: [{ allow: ["src/cli/**"] }],
      errors: [{ messageId: "noNodeFs" }],
    },
  ],
})

// ESLint gives a rule the absolute path of the file; an allow pattern is written relative to the working directory.
const CWD = process.cwd()
const ALLOW_CLI = [{ allow: ["src/cli/**"] }]

RULE_TESTER.run("no-node-fs: re-exports and allow patterns", NO_NODE_FS_RULE, {
  valid: [
    { code: `export const x = 1;`, filename: "src/build/discover.ts" },
    { code: `const x = 1; export { x };`, filename: "src/build/discover.ts" },
    { code: `export { x } from "./local.js";`, filename: "src/build/discover.ts" },
    { code: `export * from "node:path";`, filename: "src/build/discover.ts" },
    // An absolute path inside the working directory, as a real run passes it.
    {
      code: `import fs from "node:fs";`,
      filename: `${CWD}/src/cli/index.ts`,
      options: ALLOW_CLI,
    },
    // The same on Windows, where the separator is a backslash.
    {
      code: `import fs from "node:fs";`,
      filename: `${CWD}\\src\\cli\\index.ts`,
      options: ALLOW_CLI,
    },
  ],
  invalid: [
    {
      code: `export { readFile } from "node:fs";`,
      filename: "src/build/discover.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "node:fs" } }],
    },
    {
      code: `export * from "fs/promises";`,
      filename: "src/build/discover.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "fs/promises" } }],
    },
    // A folder whose name only starts like the working directory is not inside it.
    {
      code: `import fs from "node:fs";`,
      filename: `${CWD}Xsrc/cli/index.ts`,
      options: ALLOW_CLI,
      errors: [{ messageId: "noNodeFs" }],
    },
    // A path outside the working directory is matched only as given.
    {
      code: `import fs from "node:fs";`,
      filename: `${"z".repeat(CWD.length)}/src/cli/index.ts`,
      options: ALLOW_CLI,
      errors: [{ messageId: "noNodeFs" }],
    },
  ],
})

RULE_TESTER.run("no-node-fs: templates and getBuiltinModule", NO_NODE_FS_RULE, {
  valid: [
    // A template with a substitution cannot be read statically.
    { code: "const x = 'fs'; const p = import(`node:${x}`);", filename: "src/build/discover.ts" },
    { code: "const x = 'fs'; require(`node:${x}`);", filename: "src/build/discover.ts" },
    { code: 'process.getBuiltinModule("node:path");', filename: "src/build/discover.ts" },
    // Only the text before a `${}` would name `fs`: still not statically known.
    { code: "const x = '/promises'; require(`fs${x}`);", filename: "src/build/discover.ts" },
    // A computed member, even one whose key is a variable named like the method.
    {
      code: 'const getBuiltinModule = "x"; process[getBuiltinModule]("node:fs");',
      filename: "src/build/discover.ts",
    },
    // Not the global `process`, not the method, or a computed property name.
    { code: 'other.getBuiltinModule("node:fs");', filename: "src/build/discover.ts" },
    { code: 'process.getOtherModule("node:fs");', filename: "src/build/discover.ts" },
    { code: 'process["getBuiltinModule"]("node:fs");', filename: "src/build/discover.ts" },
    { code: "process.getBuiltinModule;", filename: "src/build/discover.ts" },
    { code: 'getBuiltinModule("node:fs");', filename: "src/build/discover.ts" },
    { code: 'a.b.getBuiltinModule("node:fs");', filename: "src/build/discover.ts" },
    { code: 'process.versions.getBuiltinModule("node:fs");', filename: "src/build/discover.ts" },
    // A chained call's callee is itself a call, with no object or property to read.
    { code: 'factory()("node:fs");', filename: "src/build/discover.ts" },
  ],
  invalid: [
    {
      code: "const fs = await import(`node:fs`);",
      filename: "src/build/discover.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "node:fs" } }],
    },
    {
      code: "const fs = require(`fs/promises`);",
      filename: "src/build/discover.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "fs/promises" } }],
    },
    {
      code: 'const fs = process.getBuiltinModule("node:fs");',
      filename: "src/build/discover.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "node:fs" } }],
    },
    {
      code: "const fs = process.getBuiltinModule(`fs`);",
      filename: "src/build/discover.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "fs" } }],
    },
  ],
})

const TYPESCRIPT_TESTER = new RuleTester({
  languageOptions: { parser: tseslint.parser, ecmaVersion: 2022, sourceType: "module" },
})

TYPESCRIPT_TESTER.run("no-node-fs: TypeScript import-equals", NO_NODE_FS_RULE, {
  valid: [
    { code: `import path = require("node:path");`, filename: "src/build/discover.ts" },
    {
      code: `namespace A { export const b = 1 } import x = A.b;`,
      filename: "src/build/discover.ts",
    },
  ],
  invalid: [
    {
      code: `import fs = require("node:fs");`,
      filename: "src/build/discover.ts",
      errors: [{ messageId: "noNodeFs", data: { specifier: "node:fs" } }],
    },
  ],
})

describe("createNoNodeFs wording", () => {
  const rule = createNoNodeFs({
    formatDocsUrl: (name) => `https://example.test/docs#${name}`,
    adr: "ADR 7",
    guide: "the demo guide",
  })
  it("links the rule's documentation through the supplied function", () => {
    expect(rule.meta.docs?.url).toBe("https://example.test/docs#no-node-fs")
  })
  it("cites the supplied decision record and guide, and no other package's", () => {
    expect(rule.meta.messages["noNodeFs"]).toContain(
      "(see ADR 7 / the demo guide for the allow-list escape hatch).",
    )
  })
})

describe("createNoNodeFs default options", () => {
  const rule = createNoNodeFs({
    formatDocsUrl: (name) => `https://example.test/docs#${name}`,
    adr: "ADR 7",
    guide: "the demo guide",
  })

  it("exempts nothing when no options are configured, in both places a version of @typescript-eslint/utils reads them", () => {
    // `meta.defaultOptions` is read from 8.55 on; the top-level property by every release before that, and
    // by the later ones as a fallback. Read through a cast: the property is deprecated, and this checks it
    // is still passed.
    const legacy = (rule as { defaultOptions?: unknown }).defaultOptions
    expect(rule.meta.defaultOptions).toEqual([{ allow: [] }])
    expect(legacy).toEqual([{ allow: [] }])
  })
})

describe("no-node-fs under an ESLint that passes a rule no default options", () => {
  it.each([[[]], [[{}]]])("still checks a file when the options are %j", (options) => {
    // @ts-expect-error: the two fields `create` reads before it returns its listeners
    const listeners = NO_NODE_FS_RULE.create({ options, filename: `${CWD}/src/a.ts`, cwd: CWD })
    expect(Object.keys(listeners)).toContain("ImportDeclaration")
  })
})
