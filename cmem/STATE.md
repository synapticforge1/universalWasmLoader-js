# STATE: universalWasmLoader-js

Updated: 2026-12-22, the Bun pin and the attribution headers (H49) merged to main

## Version
- Released: 2.0.3 on 2026-11-10 (SPEC 4.0.1), on JSR and npm, the same bytes, both with provenance
- Working branch: `review-2026-12-22` (local; the review, and C73). `bun-1.5.0` and `attribution-h49` were merged and deleted on 2026-12-22.

## Now
- Letters read 2026-12-22. New since 2026-12-01: H49 (attribution: every source has a header now,
  shipped files too, OW20) and C69 (a draft: the fixtures change with wasmtk 4.0.0, not released,
  OW21). C60 is answered (OW12). H37 to H46 were done or recorded by 2026-12-01.
- The shipped code changed: `host.js` holds the loader's two system calls. The package is 13 files
  on JSR, 14 on npm. Not released.
- CI only publishes now. Every gate and suite runs in `bun run release`. The changed workflow's
  release path has not run on GitHub yet; its not-a-release path is green (open-work.md OW2).
- Bun 1.5.0 is the installed and pinned version (moved 2026-12-22, every gate and suite green on it).
  The pin is in `publish.yml`, which the review covers: the review gate refuses a release until
  that change is reviewed.

## Review
- Run for: the next release (none scheduled). IN PROGRESS since 2026-12-22 on `review-2026-12-22`: the
  changes since `0e0402f`, `bun lint` in place of Biome (C73, OW22) among them.
- Position: COMPLETE on 2026-12-01 at `0e0402f`: the five classes, SPEC 4.1.0's size limit and
  every below-floor note (R67–R81), each change re-reviewed by new agents until a round was empty
  in every class. Merged to `main` and pushed on 2026-12-01. The review gate REFUSES HEAD since
  `bb5a5e1` (2026-12-22): the Bun pin and H49's headers and gate (`45228d5`) are not reviewed.
- Open issues: none accepted and unfixed. For the owner: the size limit's default and version.
- Platforms passed at `0e0402f`, 2026-12-01: win-x64 (every gate of `release`; 151 tests on Bun,
  Node 22 / 24 / 26, Deno) and linux-x64 (Ubuntu under WSL, Bun).

## Next
1. A release, when the owner says so (the review of the changes since `0e0402f` first): the first
   real run of the publish-only workflow (OW2).
2. macOS: `host.js --self-check` and the suite in a test clone (OW11).

## Waiting on owner
- The size limit's default and SPEC version, if not as chosen (OW12).
- Three SPEC readings (OW3) and the missing `s64` / `f32` parameter fixture (OW4).
- The Mac test machines for the `pending` platforms (platforms.md).

## Read next
- [open-work.md](open-work.md): the open items, by ID
- [review-process.md](review-process.md): before "review"
- [release.md](release.md): before a release; how it runs now
