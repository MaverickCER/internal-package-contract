# Legal considerations and trade-offs

For a maintainer who documents exports that touch data that laws govern.

Some exports touch data that laws govern: reading browser storage, keeping personal data, setting a retention
period. Their doc comment carries two block tags, shown on hover, in `documentation.json`, on the API site and on
the landing page:

```ts
/**
 * Reads entries from browser storage into an error report.
 *
 * @legalConsiderations
 * - Data it touches: whatever the app keeps in storage, often identifiers and order details.
 * - Rules that commonly apply: ePrivacy Directive art. 5(3) (read 2026-12-22); GDPR art. 5(1)(c) (read 2026-12-22).
 * - Default and why: nothing is read unless `collect` calls this; keys named like secrets are hidden.
 * - If you enable or change it: prefer `keys` or `prefix`; list the reports in your privacy notice.
 *
 * @tradeoffs
 * - More state, faster fixes, more personal data held. Setting: `keys`, `prefix`, `maxEntries`.
 */
```

A package lists these exports in `docs/surface.json` as `"legalSurface": ["readStorage", "ReportProps.collect"]`,
by name or as `Interface.property`. Write `[]` when no export carries legal weight. When the package exports
`./documentation.json`, `DocComments` fails:

- when the list is missing, or names something that is no public export or property;
- when a listed one has no `@legalConsiderations` or no `@tradeoffs`;
- when a `@legalConsiderations` line is not a `-` bullet that starts with one of the four labels, in the order above, or
  the block has no "Default and why:" line;
- when a rule under "Rules that commonly apply:" has no `(read YYYY-MM-DD)` date (rules are separated by `;`);
- when either block runs past 8 lines (link a longer guide with `@see`);
- when either block uses one of the promise words other doc text may not use.

The two tags inform; they do not advise. Write "commonly applies", never "applies" or "requires you to". Every
place that shows a `@legalConsiderations` block shows "This is not legal advice. Check your obligations with a
qualified adviser." with it, so no comment repeats it:

- the hover ends the block with it;
- `documentation.json` gives each export and property with the block a `legalNotice` field;
- the bundled TypeDoc plugin `config/typedoc-legal-notice.mjs` ends the block with it on the API site;
- the landing page ends its "Legal considerations" section with it.

One constant holds the text (`LEGAL_NOTICE`, `test/typedoc-config.test.ts`). `TypeDocConfig` fails when a package's
own `plugin` list leaves the plugin out. API
Extractor keeps both tags in the API model without a `tsdoc.json` of the package's own
(`test/extractor-adapter-exact.test.ts`).

**Next:** [Customizing](customizing.md).
