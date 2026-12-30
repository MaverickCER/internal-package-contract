// SPDX-License-Identifier: MIT
// SPDX-FileCopyrightText: 2026 MaverickCER
import {
  ApiClass,
  ApiDeclaredItem,
  ApiDocumentedItem,
  ApiExportedMixin,
  ApiInitializerMixin,
  ApiInterface,
  ApiItemKind,
  ApiNameMixin,
  ApiOptionalMixin,
  ApiParameterListMixin,
  ApiPropertyItem,
  ApiReadonlyMixin,
  ApiReleaseTagMixin,
  ApiReturnTypeMixin,
  ApiTypeAlias,
  ApiTypeParameterListMixin,
  ApiVariable,
  ReleaseTag,
} from "@microsoft/api-extractor-model"
import type { ApiItem, ApiPackage, Excerpt } from "@microsoft/api-extractor-model"

/**
 * Ported from repo-contract's `scripts/api-contract/model-normalizer.ts`. The engine now lives
 * only here; repo-contract runs it as a devDependency instead of keeping a copy.
 *
 * The highest-risk file in this feature. Build and test it against the installed
 * `@microsoft/api-extractor-model` `ApiItem` subclasses and mixins, never against assumptions about
 * the raw `.api.json` shape. `.api.json` is the persisted historical format.
 * `ApiModel`/`ApiPackage` is the semantic layer, and this file reads through it only.
 *
 * Walks an `ApiPackage` into a flat, deterministic `ReadonlyMap<string, NormalizedMember>`. The key
 * is `ApiItem.canonicalReference.toString()`. `canonicalReference` is an upstream `@beta` API, so
 * this is the only file that uses it as an identity. `compatibility-classifier.ts` sees only the
 * resulting string keys.
 */

export type ReleaseTagLevel = "public" | "beta" | "alpha" | "internal"

export interface NormalizedParameter {
  readonly name: string
  readonly isOptional: boolean
  readonly typeExcerptText: string
}

export interface NormalizedMember {
  readonly canonicalReference: string
  /** Present for items with a declared name (functions, classes, properties, ...); absent for a handful of unnamed kinds (call/construct/index signatures). */
  readonly name?: string | undefined
  readonly scopedName: string
  readonly kind: string
  readonly parentCanonicalReference?: string | undefined
  /** True for an item exported directly from the package's entry point (a top-level export); false for a nested member (a class's property, an enum's member, ...). */
  readonly isTopLevelExport: boolean
  /** Relative to the project folder, e.g. "src/types.ts": present only for declared items. Used only for human-readable explanations; never part of identity or the semantic diff. */
  readonly fileUrlPath?: string | undefined
  readonly releaseTag: ReleaseTagLevel
  readonly isDeprecated: boolean
  readonly isExported?: boolean | undefined
  /** Parameters, for function/method/constructor/call-or-construct-signature kinds. */
  readonly parameters?: readonly NormalizedParameter[] | undefined
  readonly returnTypeExcerptText?: string | undefined
  readonly propertyTypeExcerptText?: string | undefined
  readonly isOptional?: boolean | undefined
  readonly isReadonly?: boolean | undefined
  /** One-based overload position, for kinds that support overloads. */
  readonly overloadIndex?: number | undefined
  readonly typeParameterNames?: readonly string[] | undefined
  readonly extendsExcerptTexts?: readonly string[] | undefined
  readonly implementsExcerptTexts?: readonly string[] | undefined
  readonly initializerExcerptText?: string | undefined
  readonly typeAliasExcerptText?: string | undefined
  readonly variableTypeExcerptText?: string | undefined
}

/**
 * @param tag - The upstream `ReleaseTag` enum value read off an `ApiReleaseTagMixin` item.
 * @returns The corresponding lowercase `ReleaseTagLevel`; both `ReleaseTag.Internal` and `ReleaseTag.None` (an item with no release tag at all) map to `"internal"`.
 */
function releaseTagLevel(tag: ReleaseTag): ReleaseTagLevel {
  switch (tag) {
    case ReleaseTag.Public:
      return "public"
    case ReleaseTag.Beta:
      return "beta"
    case ReleaseTag.Alpha:
      return "alpha"
    case ReleaseTag.Internal:
    case ReleaseTag.None:
      return "internal"
  }
}

const THRESHOLD_RANK: Record<ReleaseTagLevel, number> = {
  internal: 0,
  alpha: 1,
  beta: 2,
  public: 3,
}

/**
 * Whether `level` satisfies (is at least as public as) `threshold`.
 * @param level - The release tag level of the item being tested.
 * @param threshold - The minimum release tag level to admit.
 * @returns True if `level` is at least as public as `threshold`.
 */
function getMeetsThreshold(level: ReleaseTagLevel, threshold: ReleaseTagLevel): boolean {
  return THRESHOLD_RANK[level] >= THRESHOLD_RANK[threshold]
}

/**
 * @param excerpt - The excerpt to render, e.g. a parameter's type excerpt or a property's type excerpt.
 * @returns The excerpt's trimmed source text, or `undefined` if `excerpt` is absent or empty.
 */
function getExcerptText(excerpt: Excerpt | undefined): string | undefined {
  if (!excerpt || excerpt.isEmpty) return undefined
  return excerpt.text.trim()
}

/**
 * `ApiDeclaredItem.fileUrlPath` is `undefined` in two cases upstream does not distinguish. Either
 * the file is unknown, or, per that getter's doc comment, "the path is the same as the parent API
 * item's". The second is the common one: a method declared in its class's file, for example. So
 * `item`'s `fileUrlPath` alone would leave most nested members without a file. The nearest
 * ancestor that carries one supplies it.
 * @param item - The API item to resolve a source file location for.
 * @returns The nearest defined `fileUrlPath` found by walking `item` and its ancestors, or `undefined` if none of them carry one.
 */
function resolveFileUrlPath(item: ApiItem): string | undefined {
  for (const entry of [...item.getHierarchy()].reverse()) {
    if (entry instanceof ApiDeclaredItem && entry.fileUrlPath !== undefined) {
      return entry.fileUrlPath
    }
  }
  return undefined
}

/**
 * @param item - The API item to inspect for a TSDoc `@deprecated` block.
 * @returns True if `item` carries a TSDoc comment with a `deprecatedBlock`.
 */
function getIsDeprecated(item: ApiItem): boolean {
  return item instanceof ApiDocumentedItem && item.tsdocComment?.deprecatedBlock !== undefined
}

/**
 * @param item - The API item to read a release tag from.
 * @returns The item's release tag level; an item that carries no release tag at all (a package, an entry point) is `"public"`, so no threshold ever drops it.
 */
function releaseTagOf(item: ApiItem): ReleaseTagLevel {
  return ApiReleaseTagMixin.isBaseClassOf(item) ? releaseTagLevel(item.releaseTag) : "public"
}

/**
 * @param item - The API item to normalize.
 * @param parent - The item `item` is a member of.
 * @returns The flattened `NormalizedMember` for `item`.
 */
function buildMember(item: ApiItem, parent: ApiItem): NormalizedMember {
  const releaseTag = releaseTagOf(item)
  const member: NormalizedMember = {
    canonicalReference: item.canonicalReference.toString(),
    name: ApiNameMixin.isBaseClassOf(item) ? item.name : undefined,
    scopedName: item.getScopedNameWithinPackage(),
    kind: item.kind,
    parentCanonicalReference: parent.canonicalReference.toString(),
    isTopLevelExport: parent.kind === ApiItemKind.EntryPoint,
    fileUrlPath: item instanceof ApiDeclaredItem ? resolveFileUrlPath(item) : undefined,
    releaseTag,
    isDeprecated: getIsDeprecated(item),
    isExported: ApiExportedMixin.isBaseClassOf(item) ? item.isExported : undefined,
    parameters: ApiParameterListMixin.isBaseClassOf(item)
      ? item.parameters.map((p) => ({
          name: p.name,
          isOptional: p.isOptional,
          typeExcerptText: getExcerptText(p.parameterTypeExcerpt) ?? "",
        }))
      : undefined,
    returnTypeExcerptText: ApiReturnTypeMixin.isBaseClassOf(item)
      ? getExcerptText(item.returnTypeExcerpt)
      : undefined,
    propertyTypeExcerptText:
      item instanceof ApiPropertyItem ? getExcerptText(item.propertyTypeExcerpt) : undefined,
    isOptional: ApiOptionalMixin.isBaseClassOf(item) ? item.isOptional : undefined,
    isReadonly: ApiReadonlyMixin.isBaseClassOf(item) ? item.isReadonly : undefined,
    overloadIndex: ApiParameterListMixin.isBaseClassOf(item) ? item.overloadIndex : undefined,
    typeParameterNames: ApiTypeParameterListMixin.isBaseClassOf(item)
      ? item.typeParameters.map((tp) => tp.name)
      : undefined,
    extendsExcerptTexts:
      item instanceof ApiClass
        ? [getExcerptText(item.extendsType?.excerpt)].filter((v): v is string => v !== undefined)
        : item instanceof ApiInterface
          ? item.extendsTypes
              .map((h) => getExcerptText(h.excerpt))
              .filter((v): v is string => v !== undefined)
          : undefined,
    implementsExcerptTexts:
      item instanceof ApiClass
        ? item.implementsTypes
            .map((h) => getExcerptText(h.excerpt))
            .filter((v): v is string => v !== undefined)
        : undefined,
    initializerExcerptText: ApiInitializerMixin.isBaseClassOf(item)
      ? getExcerptText(item.initializerExcerpt)
      : undefined,
    typeAliasExcerptText:
      item instanceof ApiTypeAlias ? getExcerptText(item.typeExcerpt) : undefined,
    variableTypeExcerptText:
      item instanceof ApiVariable ? getExcerptText(item.variableTypeExcerpt) : undefined,
  }
  return member
}

/**
 * Kinds with no contract signature of their own. They are structural containers for other
 * items, not declarations a consumer could depend on.
 */
const CONTAINER_ONLY_KINDS = new Set<ApiItemKind>([
  ApiItemKind.Model,
  ApiItemKind.Package,
  ApiItemKind.EntryPoint,
])

/**
 * @param pkg - The API package (from a loaded `.api.json` Doc Model) to walk.
 * @param threshold - The minimum release tag level to admit; items below it (and their descendants' own tag checks) are excluded from the result.
 * @returns A flat, deterministic map of every admitted, non-container member keyed by its `canonicalReference` string.
 */
export function normalizeApiPackage(
  pkg: ApiPackage,
  threshold: ReleaseTagLevel,
): ReadonlyMap<string, NormalizedMember> {
  const result = new Map<string, NormalizedMember>()

  /**
   * @param item - The API item (and, recursively, its container children) to visit.
   * @param parent - The item `item` is a member of.
   */
  function visit(item: ApiItem, parent: ApiItem): void {
    if (!getMeetsThreshold(releaseTagOf(item), threshold)) return
    if (ApiExportedMixin.isBaseClassOf(item) && !item.isExported) return

    if (!CONTAINER_ONLY_KINDS.has(item.kind)) {
      const member = buildMember(item, parent)
      result.set(member.canonicalReference, member)
    }

    for (const child of item.members) visit(child, item)
  }

  for (const entryPoint of pkg.entryPoints) visit(entryPoint, pkg)

  return result
}
