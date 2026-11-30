# release-process-to-2026-11-30.md: how a release ran before CI only published (verbatim)

Moved from release.md by the memory-guide migration (H38 step 4) when letter H37 (d) / (e) changed the process.

## How a release runs (the owner's order, 2026-11-10)

"The CI to check first, then push the tag, and then create the release page from the tag, then
publish the package to the registry." The owner's words (`working-rules.md` § Owner commands):
"release" = "push" (memory, commit, merge into `main`, push) and then the steps below.

| Slot | Here |
| --- | --- |
| U1 the go and the level | the owner's; `bun run bump` has NO default level. 🔒 **Before it (owner, 2026-11-12, letter H35): a security review and a hardening review**, each run to its empty round on everything since the last tag, recorded in the new version's entry below ([review-process.md](review-process.md)) |
| U2 merge first | release notes / memory — **the entry with both review paragraphs included** — merged into `main` first; `bun run bump <level>` makes the `bump to vX.Y.Z` commit itself, touching only `jsr.json` |
| U3 the bump tool | `scripts/bump.ts`: refuses an unclean tree (untracked files count), a stale `api-surface.json`, a level below the floor (`compat.ts`: the surface diff and the SPEC version since the last tag), red previous-tag tests for a patch / minor, and (2026-11-13) a new version whose entry here does not record both reviews (`scripts/release-record.ts`) |
| U4 the release script | `bun run release` (`scripts/release.ts`): clean tree; on `main`, HEAD = `origin/main` + exactly the bump commit; both reviews recorded (2026-11-13); the tag absent here and on `origin`; JSR 404 and npm's `time` without the version; `gate` + `compat --release` + the JSR dry run; then `git push origin main` ONLY, read back with `ls-remote`. No tag, no `tag -f`. `--dry-run` = guards only |
| U5 `checks` | `publish.yml` on every push to `main`: "is this a release?" (jsr.json's version untagged, or tagged on THIS commit = a re-run); if so, for a new release both reviews recorded (2026-11-13; unmeasured on GitHub until the next release), then the full gate, `compat --release`, the release self-test, `npm:prove` (+ the `dist/` digest), both registries free, the JSR dry run on the exact sparse tree the `jsr` job publishes |
| U6 `tag` | `scripts/github-release.ts tag` (fetched alone): the annotated tag on this commit through the REST API; existing here = done; elsewhere = refused; read back |
| U7 `release` | `github-release.ts page`: the page FROM the tag, H32's order, the JSR + npm links on top, BEFORE the publish |
| U8 `jsr` / `npm` | `jsr`: the sparse published tree, pinned Deno, nothing installed, skip if JSR has it, Rekor read-back fatal. `npm`: pinned Node (npm 11.19.0) + Bun, `build.ts` must reproduce checks' digest (the stand-in for an artifact: no `uses:` here), skip if npm has it, provenance read-back fatal (10 min) |
| U9 pins | no `uses:`; Bun 1.4.4, Deno 2.9.8, Node 24.21.0 by version + sha256 (each matched to a second source); `concurrency` per ref, never cancelled |
| U10 as a user | `npm install …@X.Y.Z` in a scratch folder WITH its own `package.json` (best-practices L5), load `math_50`, see the refusals |
| U11 record | this file |
| U12 failure | "Re-run failed jobs": every job skips what is done (tag here, page there, version served) — never a new tag for the same code, never a moved tag |

**Measured locally 2026-11-10, NOT yet on GitHub:** `release:selftest` 24 checks (tag + page),
six one-line mutants each caught by its own checks; `tag` / `page` `--dry-run` alone against the
real GitHub (v2.0.2 found, a wrong commit refused, an absent tag refused); the "is this a release?"
classification on the real tags (released / rerun / new); the sparse JSR tree passes `deno publish
--dry-run` with nothing installed, and a planted type error fails it; a rehearsal against a scratch
bare `origin` — `bump` refuses no level and an untracked file, then commits `bump to v2.0.3`;
`release.ts` refuses a tag on origin, a local tag, JSR serving the version, npm having had it, an
untracked file, a commit on top of the bump, a branch other than `main`; the real run (full gate)
pushed `main` with the bump commit and NO tag. ✅ **Measured on GitHub by 2.0.3 (2026-11-10, run
42849918410):** every job green in this order; JSR and npm accept OIDC from a run started by a push
of `main`; the tag made by `GITHUB_TOKEN` started no run (one Publish run for the commit). The
non-release path was measured the same day on `a69c7fa` (run 42849639914: `checks` green, the rest
skipped). Still not exercised on GitHub: a re-run of THIS workflow (each job's skip) — JSR's
"already has the version" skip has never been needed.

## An entry's shape (since 2026-11-13, letter H35)

⚠️ **The standard behind this section was replaced on 2026-11-17 (letter H37); the tooling was
not.** The final standard requires FIVE reviews before every release (basic, hardening, licensing,
security, privacy), recorded as one `Review complete: <commit>` line in the gitignored
`cmem/review-issues.md`, with every gate run locally and CI only publishing
([review-process.md](review-process.md)). What `bump`, `release` and `publish.yml` enforce today
is still the two paragraphs described below (`scripts/release-record.ts`); replacing that check
with a review gate, and taking the tests out of CI, is H37 (d) / (e), open
([open-work.md](open-work.md)). Until that lands, a release has to meet BOTH: the five reviews
complete under the final standard, and the two paragraphs below written so the present tooling
passes. Slots U1–U5 above describe the tooling as it is.

Written BEFORE the bump, merged into `main` with the release notes; the run's facts are added
after the release. The two review paragraphs are REQUIRED and machine-checked (`bun run reviews
X.Y.Z`): each starts with its bold name, names the rounds and says "empty round" for the round
that ended it; a word such as "pending" or "not yet" in either refuses the release. A hardening
review run to its empty round is also the security review (the tiers nest): the security paragraph
then says so and names that round. An efficiency review is optional; when one was run, it gets a
paragraph of its own.

```
### X.Y.Z — <date> (SPEC a.b.c)

**What changed:** <for a user, in a sentence or two>.

**Security review** (<date>, `<last tag>..<commit>`): <rounds: reviewers, findings, classes
fixed, ledger rows #a–#b>; round <n> was the empty round.

**Hardening review** (<date>, `<last tag>..<commit>`): <the same>; round <n> was the empty round.

<after the release: the bump commit, the run, what was read back>
```

Releases up to 2.0.3 predate the rule and carry no review paragraphs.

