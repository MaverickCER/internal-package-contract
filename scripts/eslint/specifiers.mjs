// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// Which modules a file loads, and which strings its expressions hold, for the baseline's own rules. A name joined from
// constants, a template with no unknown part and a `const` in the same file all read as the text they hold.
import { findVariable, getPropertyName, getStringIfConstant } from "@eslint-community/eslint-utils"

/**
 * @param {import("eslint").Rule.RuleContext} context - the rule's context.
 * @returns {{ getText: (node: any) => string | undefined, getKey: (node: any) => string | undefined }} `getText`: the
 *   text an expression always holds, or undefined when it can differ; `getKey`: the name a member or property has.
 */
export function createReader({ sourceCode }) {
  return {
    getText: (node) => getStringIfConstant(node, sourceCode.getScope(node)) ?? undefined,
    getKey: (node) => getPropertyName(node, sourceCode.getScope(node)) ?? undefined,
  }
}

/**
 * Listeners that hand over every module a file loads by a name the rule can read: `import`, `export ... from`,
 * `import()`, `require()`, `module.require()`, a function made by `createRequire()`, and `process.getBuiltinModule()`.
 * An import or export of types only loads nothing and is left out.
 * @param {import("eslint").Rule.RuleContext} context - the rule's context.
 * @param {(node: any, specifier: string) => void} visit - given the node that names the module, and the name.
 * @returns {import("eslint").Rule.RuleListener} the listeners.
 */
export function createSpecifierListeners(context, visit) {
  const { getText, getKey } = createReader(context)
  const visitText = (node) => {
    const specifier = node ? getText(node) : undefined
    if (specifier !== undefined) visit(node, specifier)
  }
  const getIsLoader = (callee) => {
    if (callee.type === "MemberExpression") {
      const path = `${String(callee.object.name)}.${String(getKey(callee))}`
      return path === "module.require" || path === "process.getBuiltinModule"
    }
    if (callee.name === "require") return true
    const variable = findVariable(context.sourceCode.getScope(callee), callee)
    const made = variable?.defs[0]?.node.init?.callee
    return made?.name === "createRequire" || made?.property?.name === "createRequire"
  }
  return {
    ImportDeclaration(node) {
      if (node.importKind !== "type") visitText(node.source)
    },
    // ESLint's AST carries `source: null` for a local export list.
    "ExportNamedDeclaration, ExportAllDeclaration"(node) {
      if (node.exportKind !== "type") visitText(node.source)
    },
    ImportExpression(node) {
      visitText(node.source)
    },
    CallExpression(node) {
      if (getIsLoader(node.callee)) visitText(node.arguments[0])
    },
  }
}
