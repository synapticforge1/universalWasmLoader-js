# STATE: universalWasmLoader-js

Updated: 2026-12-22, the reviewed changes since `0e0402f` are on `main` (`372fd4d`)

## Version
- Released: 2.0.3 on 2026-11-10 (SPEC 4.0.1), on JSR and npm, the same bytes, both with provenance
- Working branch: `cmem-2026-12-22` (local, notes only, not merged). `review-2026-12-22` (the review, C73 with it) was merged and deleted on 2026-12-22, as were `bun-1.5.0` and `attribution-h49`.

## Now
- Letters read 2026-12-22. New since 2026-12-01: H49 (attribution: every source has a header now,
  shipped files too) and C73 (`bun lint` for Biome), both done and answered; C69 (a draft: the
  fixtures change with wasmtk 4.0.0, not released,
  OW21). C60 is answered (OW12). H37 to H46 were done or recorded by 2026-12-01.
- The shipped code changed: `host.js` holds the loader's two system calls. The package is 13 files
  on JSR, 14 on npm. Not released.
- CI only publishes now. Every gate and suite runs in `bun run release`. The changed workflow's
  release path has not run on GitHub yet; its not-a-release path is green (open-work.md OW2).
- Bun 1.5.0 is the installed and pinned version (moved 2026-12-22, every gate and suite green on it).

## Review
- Run for: the next release (none scheduled)
- Position: COMPLETE on 2026-12-22 at `ecd17e0`: five classes on the changes since `0e0402f` (the full
  review of 2026-12-01): the Bun pin, H49's headers, `bun lint` for Biome. Two findings (R82, R83),
  fixed; the re-review was empty in every class. The review gate passes HEAD.
- Open issues: none accepted and unfixed. For the owner: the size limit's default and version.
- Platforms passed at `ecd17e0`, 2026-12-22: win-x64 (every gate of `release`; 151 tests on Bun,
  Node 22 / 24 / 26, Deno) and linux-x64 (Ubuntu under WSL, Bun).

## Next
1. A release, when the owner says so: the first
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
