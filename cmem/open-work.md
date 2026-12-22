# open-work.md: what is open, by ID

Last verified: 2026-11-30; OW1, OW2, OW9, OW12, OW14, OW20 and OW21 on 2026-12-22. Open items only; details live in the linked files. Closed items are in
[archive/closed-to-2026-11-30.md](archive/closed-to-2026-11-30.md).

## Open

- **OW1. The first review under the final standard is COMPLETE at `0e0402f`** (2026-12-01: five
  classes, re-reviews until one was empty in every class; then SPEC 4.1.0's size limit and every
  below-floor note, re-reviewed the same way). Merged to `main` and pushed on the owner's
  "merge to main", 2026-12-01; the branch `review-2026-11-30` is deleted. Any change
  outside `cmem/` after `0e0402f` needs a review again ([review-process.md](review-process.md)).
  The changes up to `ecd17e0` had theirs on 2026-12-22, complete: the Bun pin, OW20, OW22.
- **OW2. The changed `publish.yml` has not run a RELEASE on GitHub.** Its not-a-release path ran
  green on 2026-11-30 (run 46467949843 on `f677728`: the version job passed, the other four were
  skipped), and again on 2026-12-22 (run 51111619933 on `27729ba`; the jobs that download Bun 1.5.0
  were among the skipped, so CI has not used that pin yet). The release path was only rehearsed locally ([release.md](release.md)); its first real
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
  recorded "read" as of 2026-12-22. Closes when they have and the owner has ruled (OW3).
- **OW10. The nine ports copy the new fixtures stamp** (C49, re-stamped here 2026-11-30, `384d8ea`).
  Theirs to do; nothing more here.
- **OW11. macOS is `pending`** ([platforms.md](platforms.md)): `host.js --self-check` and the suite
  have not run on a Mac. Run them in a test clone (`../../workspace/tools/test-clone.ts`, letter
  H46) when the machine is at hand; this repo needs no `cmem/local/test-inputs.txt`.
- **OW12. The size limit of a fetched body is in SPEC 4.1.0 § 11.5 and in the code, NOT released**
  (R34; owner, 2026-11-30: "add the spec 11 limit"). `options.maxBytes`, default 256 MiB, for the
  `.wasm`; a fixed 1 MiB for the `.wit`. The DEFAULT and the VERSION (a minor, though the limits
  refuse what 4.0.1 took) were this session's choice: the owner may change either until release.
  The nine ports have notice in workspace letter C60. Answered there
  2026-12-22: `main` carries it since 2026-12-01, not released. No port has answered yet. If the
  owner moves the default or the version, or a release carries it, C60 gets another bullet.
- **OW13. GitHub settings: closed on the owner's word** (R48; 2026-11-30: "github settings are
  live"). Read that day without a session: `main` blocks deletion and force-push; `v*` blocks
  deletion, force-push and update; both rulesets last changed 2026-11-20. The rest (bypass actors,
  keys, apps, secret scanning, Actions permissions, 2FA) is not readable from outside.
- **OW14. One licensor: answered** (R46; owner, 2026-11-30: "Jon Marcum and J.R. Marcum are one in
  the same"). Nothing in this repo differs. The three wasmtk notices that do, and the two
  binaryang texts quoting them, are asked for in workspace letter C59 (this repo created it).
  Read on GitHub 2026-12-22: wasmtk's three say "Jon Marcum" (`main` `5e0bc79`); binaryang's two
  still say "J.R. Marcum" (`main` `72fcae3`). This repo closes C59 when binaryang's change.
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
- **OW20. H49: tests, fixtures and committed binaries carry attribution** (owner, 2026-12-11).
  Done 2026-12-22 (`45228d5`); the owner chose the shipped files too. Binaries: 7
  `.wasm`, 68 to 533 bytes, no toolchain string in any; 5 from wasmtk (same licensor), 2 hand-written;
  no third-party notice needed. No copied upstream data. Sources without a header: 36 → 2, both
  exempt with a reason in `scripts/check-headers.ts`: `tests/init_check.wat` (stamped, copied by the
  ports) and `scripts/check-cmem.ts` (the workspace's tool, copied verbatim; its header is the
  workspace's to add). New: `bun run headers` in the gate, its self-test, `tests/PROVENANCE.md`.
  Merged to `main` and answered in H49 the same day. Reviewed (OW1).
- **OW21. C69 (wasmtk, a DRAFT): wasmtk 4.0.0 makes an exported `number` `f64`.** Every `s32` in the
  five wasmtk fixtures' `.wit` becomes `f64`. This repo acts first: when `v4.0.0` is released, run
  `scripts/regen-fixtures.ts` on a scratch clone at that tag, move the tests, publish the set; the nine
  ports copy it. Not released on 2026-12-22 (newest tag `v3.0.0`). OW4 and OW5 fit the same re-stamp.

- **OW22. C73: `bun lint` in place of Biome** (binaryang, 2026-12-22; owner). Done the same day on the
  local branch `review-2026-12-22`, not merged: [linting.md](linting.md). Two lines of the shipped `host.js`
  changed (a rethrown error carries `cause`; an unread first value gone). 32 packages in the lockfile
  → 23. Reviewed (OW1). Left: the merge, then the
  answer in C73 with the commit and one more trap: on a Bun below 1.5.0 `bun lint` inside a `lint`
  script is the script itself, without end; our canary goes first and refuses such a Bun.
- **OW23. Below-floor notes of the review of 2026-12-22, not applied:** `host.js --self-check` removes its
  temp folder with a plain `rm`, which could fail on an exFAT temp folder (inferred, not seen);
  `check-headers.ts --fix` would write through a tracked symlink (none exists); no self-test covers
  the canary's CALL of its version check, only the check itself and the script's order.

## To hand over (not this repo's to fix)

- **wasmtk has no linter** (🔒 owner, 2026-10-13, of Biome then: "We are making the same switch for those projects
  also"). Measured 2026-11-30: wasmtk has no `biome.json` and no `lint` script. The reference is
  [linting.md](linting.md); since 2026-12-22 the linter is `bun lint` (C73, which does not address wasmtk).
