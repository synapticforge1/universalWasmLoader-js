# open-work.md: what is open, by ID

Last verified: 2026-11-30. Open items only; details live in the linked files. Closed items are in
[archive/closed-to-2026-11-30.md](archive/closed-to-2026-11-30.md).

## Open

- **OW1. The first review under the final standard.** Started 2026-11-24, stopped 2026-11-27: only
  the basic class reported (R16–R24 in the git-ignored `review-issues.md`, not triaged). The code
  changed on 2026-11-30 (`host.js`, the release tooling), so the review starts again from basic,
  on the release as it would ship from HEAD. `Review complete: none` until it ends; `bump` and
  `release` refuse until then ([review-process.md](review-process.md)).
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
- **OW12. 🗓️ OWNER: a cap on a fetched `.wit` / `.wasm` body** (review finding R34). Today the only
  bound is the time limit: an endless `.wit` reached 4.8 GB inside 4 s on Node. A cap is a new
  limit in SPEC § 11 and an option name, so it reaches the nine ports. A suggestion to start from:
  a fixed 1 MiB for the `.wit`, `options.maxBytes` for the `.wasm`, SPEC 4.1.0.
- **OW13. 🗓️ OWNER: GitHub settings** (R48). The `main` ruleset blocks only deletion and
  force-push, and CI no longer tests: a push of `main` with a new version publishes with nothing
  in between. The `v*` ruleset does not block tag CREATION. Not readable without the owner's
  session: bypass actors and collaborators, deploy keys, webhooks, installed apps, secret scanning
  with push protection, dependency alerts, Actions permissions, the registry publisher links, 2FA.
- **OW14. 🗓️ OWNER: confirm one licensor** (R46): `LICENSE` here says "Jon Marcum", 2026; wasmtk's
  says "J.R. Marcum", 2024.
- **OW18. A failed load is no longer cached** by `createSingleton` / `InstancePool` (R36, fixed
  2026-11-30). SPEC § 6.1 is silent, so the ports may differ: one more sentence for OW3's list.
- **OW19. `@types/node` is a `~22.18.0` range in `package.json`** (R51; the lockfile pins it).
  An exact pin rewrites `bun.lock`, which cannot be written on the exFAT drive: do it in a clone.
- **OW15. Publishing still needs Deno** (`deno publish`). By design; re-check when JSR ships a
  publisher without Deno that keeps provenance.
- **OW16. The compatibility gate's consumer half** (H6 rule 3): no known consumer runs a suite
  ([compat-gate.md](compat-gate.md)).
- **OW17. Efficiency review: no benchmark is committed** (optional under the standard).

## To hand over (not this repo's to fix)

- **wasmtk and Biome** (🔒 owner, 2026-10-13: "We are making the same switch for those projects
  also"). Measured 2026-11-30: wasmtk has no `biome.json` and no `lint` script. The reference is
  [linting.md](linting.md): the rule map, the 5 opt-in rules, the `biome migrate` trap.
