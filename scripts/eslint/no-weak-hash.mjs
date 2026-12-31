// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
// An ESLint rule of the baseline (`eslint.config.mjs`): no hash or HMAC with MD5 or SHA-1. Every digest this standard
// writes is SHA-256 or stronger, and a package that adds a weaker one has to say so in an `eslint-disable` comment,
// which `Suppressions` then keeps visible. A rule of its own, not a `no-restricted-syntax` entry, for the reason
// `no-network` gives: a consumer's own block would replace the baseline's entry without any error.
//
// What it reports:
// - a call that names MD2, MD4, MD5, RIPEMD or SHA-1 (any case, with or without the dash, alone or in a signature name
//   such as `RSA-SHA1`) as the digest of a hash, an HMAC, a signature or a derived key, in Node's `crypto`, in Web
//   Crypto or in Bun. The function may be renamed on import, taken out of the module or reached by a quoted name.
// - loading a package that only computes such a hash (WEAK_PACKAGES).
//
// An algorithm the rule cannot read (a parameter, a template with an unknown part) is not judged.
import { findVariable } from "@eslint-community/eslint-utils"
import { createReader, createSpecifierListeners } from "./specifiers.mjs"

/** The algorithms the rule refuses, as written after lower-casing and dropping dashes and underscores. */
export const WEAK_ALGORITHMS = Object.freeze([
  "md2",
  "md4",
  "md5",
  "md5sha1",
  "md5withrsaencryption",
  "ripemd",
  "ripemd160",
  "ripemd160withrsa",
  "rmd160",
  "rsamd5",
  "rsaripemd160",
  "rsasha1",
  "rsasha12",
  "sha1",
  "sha1withrsaencryption",
  "ssl3md5",
  "ssl3sha1",
])

/** Packages that compute an MD5 or SHA-1 hash and nothing else, as they are imported. */
export const WEAK_PACKAGES = Object.freeze([
  "blueimp-md5",
  "crypto-js/md5",
  "crypto-js/sha1",
  "js-md5",
  "js-sha1",
  "md5",
  "sha1",
  "spark-md5",
])

/** The functions that take a digest's name, however they are called. */
const FUNCTIONS = new Set([
  "CryptoHasher",
  "createHash",
  "createHmac",
  "createSign",
  "createVerify",
  "hash",
  "hkdf",
  "hkdfSync",
  "pbkdf2",
  "pbkdf2Sync",
  "sign",
  "verify",
])

/** Web Crypto's methods that take one: common words, so they count only as a member call. */
const METHODS = new Set([
  "deriveBits",
  "deriveKey",
  "digest",
  "generateKey",
  "importKey",
  "unwrapKey",
])

/** The fields of an algorithm object that name a digest. */
const DIGEST_FIELDS = new Set(["hash", "name"])

/**
 * @param {string} name - an algorithm name as a call writes it.
 * @returns {boolean} whether it names a refused algorithm: `MD5`, `sha-1`, `SHA1`, `RSA-SHA1` and the like.
 */
export function getIsWeakAlgorithm(name) {
  return WEAK_ALGORITHMS.includes(name.toLowerCase().replace(/[-_]/gu, ""))
}

/** @type {import("eslint").Rule.RuleModule} */
export const NO_WEAK_HASH = {
  meta: {
    type: "problem",
    docs: { description: "no hash or HMAC with MD5 or SHA-1: use SHA-256 or stronger" },
    schema: [],
    messages: {
      weak: "`{{name}}` is a weak hash: use SHA-256 or stronger (`sha256`, `sha384`, `sha512`). If a protocol you do not control requires it, say why in an `eslint-disable` comment.",
    },
  },
  create(context) {
    const { getText, getKey } = createReader(context)
    /**
     * @param {any} node - an argument.
     * @returns {(string | undefined)[]} the texts it may name a digest with: its own, or those of an algorithm
     *   object's fields. `undefined` stands for one that cannot be read.
     */
    const listNames = (node) => {
      if (node.type !== "ObjectExpression") return [getText(node)]
      return node.properties
        .filter((property) => DIGEST_FIELDS.has(getKey(property)))
        .flatMap((property) => listNames(property.value))
    }
    /**
     * @param {any} callee - what is called, by a plain name.
     * @returns {string | undefined} the name it had where it came from: before `as` in an import, as the key taken
     *   out of an object, or as the member or variable it was set to.
     */
    const getOwnName = (callee) => {
      const definition = findVariable(context.sourceCode.getScope(callee), callee)?.defs[0]
      const { imported, id, init } = definition?.node ?? {}
      if (imported) return imported.name
      if (id?.type === "ObjectPattern")
        return id.properties.filter((property) => property.value === definition.name).map(getKey)[0]
      if (init?.type === "MemberExpression") return getKey(init)
      return init?.type === "Identifier" ? init.name : callee.name
    }
    const checkCall = (node) => {
      const { callee } = node
      const isMember = callee.type === "MemberExpression"
      const name = isMember ? getKey(callee) : getOwnName(callee)
      if (!FUNCTIONS.has(name) && !(isMember && METHODS.has(name))) return
      const weak = node.arguments
        .flatMap(listNames)
        .find((name) => name !== undefined && getIsWeakAlgorithm(name))
      if (weak !== undefined) context.report({ node, messageId: "weak", data: { name: weak } })
    }
    const listeners = createSpecifierListeners(context, (node, specifier) => {
      if (WEAK_PACKAGES.includes(specifier))
        context.report({ node, messageId: "weak", data: { name: specifier } })
    })
    return {
      ...listeners,
      CallExpression(node) {
        listeners.CallExpression(node)
        checkCall(node)
      },
      NewExpression: checkCall,
    }
  },
}
