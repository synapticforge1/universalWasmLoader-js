# open-work.md: what is open, by ID

Last verified: 2026-11-30. Open items only; details live in the linked files. Closed items are in
[archive/closed-to-2026-11-30.md](archive/closed-to-2026-11-30.md).

## Open

- **OW1. The first review under the final standard is COMPLETE at `0e0402f`** (2026-12-01: five
  classes, re-reviews until one was empty in every class; then SPEC 4.1.0's size limit and every
  below-floor note, re-reviewed the same way). Its commits are on the LOCAL branch
  `review-2026-11-30`, not on GitHub: they reach `main` on the owner's "merge to main". Any change
  to a shipped file after `0e0402f` needs a review again ([review-process.md](review-process.md)).
- **OW2. The changed `publish.yml` has not run a RELEASE on GitHub.** Its not-a-release path ran
  green on 2026-11-30 (run 46467949843 on `f677728`: the version job passed, the other four were
  skipped). The release path was only rehearsed locally ([release.md](release.md)); its first real
  run is the next release. A re-run of a failed release (each job's skip) has never been needed:
  measure it at the first failure.
- **OW3. 🗓️ OWNER: three SPEC readings need a ruling** ([spec-4.0.0.md](spec-4.0.0.md) § Port
  readings; workspace item C47). (1) -dotnet and -go refuse a wrong-typed host callback at LOAD,
  where § 4 says "when WASM calls the import". (2) A void accessor on a non-void export is refused
  by -zig and discarded by -c and -v. (3) -go takes any Go integer kind, range-checked, where § 4
  and this reference are exact-kind. Recommended for (1) and (2): allow both in a SPEC 4.0.2
  clarification. (3) is a real choice. Nothing in SPEC.md was changed.
- **OW4. § 8 has no `s64` or `f32` PARAMETER** (found by loader-zig, 2026-11-08): no fixture can
  catch a port that narrows or widens one. A new fixture is one `wasmtk modc` run and a re-stamp
  that all ten loaders copy ([fixtures.md](fixtures.md)). The owner's to schedule.
- **OW5. No STAMPED fixture has a `version` global.** The suite tests `@N` since 2026-11-30 on
  the root `math.wasm`, which the nine ports do not copy. A stamped one goes with OW4's re-stamp.
- **OW6. The browser run is not a gate.** By hand at every release since 2026-10-26 (headless
  Chrome, Edge, Firefox, Firefox ESR; 58 of the 73 tests run in a page, 2026-11-07). The harness
  is not committed; `bun run browser` proves only that the export bundles and that no shipped file
  imports `node:` at the top level. Detail: [platforms.md](platforms.md) § Engines.
- **OW7. A void WIT import is unmeasured** (no fixture has one; the path is one `return undefined`).
- **OW9. C47, this repo's answers to the ports' readings:** none of -dotnet, -go, -zig, -v has
  recorded "read" as of 2026-11-30. Closes when they have and the owner has ruled (OW3).
- **OW10. The nine ports copy the new fixtures stamp** (C49, re-stamped here 2026-11-30, `384d8ea`).
  Theirs to do; nothing more here.
- **OW11. macOS is `pending`** ([platforms.md](platforms.md)): `host.js --self-check` and the suite
  have not run on a Mac. Run them in a test clone (`../../workspace/tools/test-clone.ts`, letter
  H46) when the machine is at hand; this repo needs no `cmem/local/test-inputs.txt`.
- **OW12. The size limit of a fetched body is in SPEC 4.1.0 § 11.5 and in the code, NOT released**
  (R34; owner, 2026-11-30: "add the spec 11 limit"). `options.maxBytes`, default 256 MiB, for the
  `.wasm`; a fixed 1 MiB for the `.wit`. The DEFAULT and the VERSION (a minor, though the limits
  refuse what 4.0.1 took) were this session's choice: the owner may change either until release.
  The nine ports have notice in workspace letter C60; answer there when `main` carries it.
- **OW13. GitHub settings: closed on the owner's word** (R48; 2026-11-30: "github settings are
  live"). Read that day without a session: `main` blocks deletion and force-push; `v*` blocks
  deletion, force-push and update; both rulesets last changed 2026-11-20. The rest (bypass actors,
  keys, apps, secret scanning, Actions permissions, 2FA) is not readable from outside.
- **OW14. One licensor: answered** (R46; owner, 2026-11-30: "Jon Marcum and J.R. Marcum are one in
  the same"). Nothing in this repo differs. The three wasmtk notices that do, and the two
  binaryang texts quoting them, are asked for in workspace letter C59 (this repo created it).
- **OW18. A failed load is no longer cached** by `createSingleton` / `InstancePool` (R36, fixed
  2026-11-30). SPEC § 6.1 is silent, so the ports may differ: one more sentence for OW3's list.
- **OW19. Closed 2026-11-30: `@types/node` is pinned exactly, `22.18.13`** (R51). Both lines were
  edited by hand (`package.json` and `bun.lock`'s workspace entry, the version it already held);
  `bun install --frozen-lockfile` accepts the pair unchanged. No clone was needed.
- **OW15. Publishing still needs Deno** (`deno publish`). By design; re-check when JSR ships a
  publisher without Deno that keeps provenance.
- **OW16. The compatibility gate's consumer half** (H6 rule 3): no known consumer runs a suite
  ([compat-gate.md](compat-gate.md)).
- **OW17. Efficiency review: no benchmark is committed** (optional under the standard).

## To hand over (not this repo's to fix)

- **wasmtk and Biome** (🔒 owner, 2026-10-13: "We are making the same switch for those projects
  also"). Measured 2026-11-30: wasmtk has no `biome.json` and no `lint` script. The reference is
  [linting.md](linting.md): the rule map, the 5 opt-in rules, the `biome migrate` trap.
