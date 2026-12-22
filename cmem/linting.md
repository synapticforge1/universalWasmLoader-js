# Linting and type checking

🔒 Owner: TypeScript covers what it can (2026-10-13); **`bun lint`**, built into Bun since 1.5.0,
does the rest since 2026-12-22, one dependency fewer (workspace letter C73, from binaryang: "the
other projects can benefit from this effort and they can also eliminate an added dependency"). It
replaced Biome, which had replaced `deno lint` on 2026-10-13. `bun check`, a type checker
equivalent to `tsc`, is not adopted: this repo's own `check` script shadows the name; unmeasured.

## TypeScript (`bun run check` = `tsc -p tsconfig.json`)

- **`checkJs` over the four shipped `.js` files**, which nothing type-checked before. The JSDoc
  imports its types from the published `.d.ts` (`/** @import … from "./x.js" */` resolves to
  `x.d.ts`), so the implementation is checked against what consumers see. 49 errors at the start,
  fixed in `7cb996a`. Inverted: a `number` passed where `wit-parser` needs a `string` → TS2345.
- **Lint-like flags:** `noUnusedLocals`, `noUnusedParameters`, `allowUnreachableCode: false`,
  `allowUnusedLabels: false`, `noImplicitOverride`, on top of `strict`,
  `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`.
- TypeScript also validates regular-expression syntax, which covers deno's `no-invalid-regexp`
  in every checked file.
- **A real defect it found (fixed 2026-10-13):** a string-param import or a WASI call arriving
  while `memRef.current` was still `null` (a module with no exported `memory`, or a call from its
  start function) crashed with a bare `TypeError` on `null`; it now throws an `Error` naming the
  import and the likely cause. Probed before / after; nothing else changed (floor patch).
- `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` each caught one 2.0.0 line before
  CI did (2026-11-07 / 2026-10-26): `fetch(url, { signal })` with a possibly-`undefined` signal,
  and `split(";")[0]` — pass `null` / use an index-free form.

## `bun lint` (`bun run lint` = the canary, then `bun lint --max-warnings 0 .`)

- **Rules:** `bunfig.toml` § `[lint.rules]`: Bun's defaults, plus what they leave out of Biome's
  recommended set and our opt-ins, as errors. An unknown rule name is an error (exit 2).
- **Scope:** every source git does not ignore, 36 files on 2026-12-22: Biome's 35 and the canary's script.
- ⚠️ **Warnings alone exit 0** without `--max-warnings 0`. ⚠️ The `lint` script shadows `bun lint` on
  the command line: `bun lint --no-script` is the linter.
- ⚠️ **The canary goes first: it refuses a Bun older than 1.5.0.** There `bun lint` would mean our own
  `lint` script, which would start itself without end (review, 2026-12-22).
- **The canary** (`scripts/check-lint-canary.ts`) runs before every lint: eight rules must fire as
  errors, four of them turned on only by `bunfig.toml`. It lints from standard input, so it writes no
  file. `gates:selftest` shows it fails with a rule off and without `bunfig.toml`. On day one it
  found `no-explicit-any` only a warning in Bun; Biome had it as an error, and so has `bunfig.toml`.
- **Seven findings Biome did not have, all fixed in the code, none suppressed:** two rethrown errors
  now carry `cause` (`host.js`, `regen-fixtures.ts`); three first values nothing read; in the tests,
  an `async` function with nothing to await and an explicit `undefined`.
- **Lost** (binaryang found no equivalent): `noUselessContinue`, `noThisInStatic`,
  `noUselessStringRaw`, `noDynamicNamespaceImportAccess`, `noRedundantUseStrict`,
  `noStringCaseMismatch`. Nothing in this repo broke one on the day of the switch.
- **NOT lost, though C73's letter lists it:** `noShadowRestrictedNames` is `no-shadow-restricted-names`
  (S3D's answer). Bun has it on as a warning, which `--max-warnings 0` fails; probed 2026-12-22 on
  1.5.0, the tree is clean under it. Nothing to add to `bunfig.toml`.
- CI does not lint, so its pin does not decide this; a machine needs Bun 1.5.0 or later.

## Biome (history, 2026-10-13 to 2026-12-22; 2.5.15)

`biome.json`: linter only (formatter and assist OFF, so no reformatting churn); scope `*.js`,
`*.d.ts`, `scripts/**/*.ts`, `tests/*.js` — never `cmem/` or fixtures. Rules: `"preset":
"recommended"` plus five opt-ins (below). Day one: 25 findings, all fixed, none suppressed.

⚠️ **`biome migrate` is a trap here (2.5.15):** for the deprecated `"recommended": true` it
proposed `"preset": "none"`, which turns every rule OFF and leaves a lint step that cannot fail.
Measured on a probe file: `recommended` → 3 findings, exit 1; `none` → 0, exit 0. The right value
is `"preset": "recommended"` (schema enum: `recommended | all | none`). Re-run the probe after any
Biome upgrade or config migration.

### deno lint's 87 recommended rules, mapped (verified with `biome explain`, 2026-10-13)

- in Biome's recommended preset
  - count: 56
  - rules: every name exists; e.g. `no-unused-vars` → `noUnusedVariables`, `prefer-const` →
    `useConst`, `no-cond-assign` → `noAssignInExpressions`
- Biome has it but OFF by default → **enabled in `biome.json`**
  - count: 5
  - rules: `no-empty` → `noEmptyBlockStatements`, `no-var` → `noVar`, `require-await` → `useAwait`,
    `no-namespace` → `noNamespace`, `prefer-as-const` → `useAsConstAssertion` (inverted on a probe:
    each fires)
- JSX only (no JSX here)
  - count: 11
  - rules: `jsx-*`
- about deno-lint ignore comments
  - count: 3
  - rules: `ban-unknown-rule-code`, `ban-untagged-ignore`, `ban-unused-ignore` (Biome reports unused
    suppressions itself)
- Deno-only, or already a syntax error in a module
  - count: 10
  - rules: `no-sloppy-imports`, `no-unversioned-import`, `no-window`, `no-window-prefix`,
    `no-deprecated-deno-api`, `no-import-assertions`, `no-invalid-triple-slash-reference`,
    `no-await-in-sync-fn`, `no-delete-var`, `no-octal`
- **DROPPED** (no counterpart found)
  - count: 2
  - rules: `no-empty-enum` (no enums here), `no-invalid-regexp` (covered by `tsc` for checked files)

The `no-sloppy-imports` mystery of the Bun migration ends with `deno lint`: Deno now runs only
`deno publish` and the Deno test leg.
