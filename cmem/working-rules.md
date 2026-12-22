# Working rules — the checklist for every change

Rules, not lessons (the lessons are [best-practices.md](best-practices.md)). The workspace floor is
`../../workspace/cmem/working-rules.md` and, for the numbered Tooling rules, `tooling-rules.md`
beside it (the workspace moved into its own repository on 2026-11-19, letters H41 / H42); where
this file is silent, the floor applies. Written 2026-10-12 (letter H6).

## Session start and end

- **Start:** `STATE.md`, `INDEX.md`, then `../../workspace/cmem/workspace-correspondence.md` (every
  line whose "to" names this repo, or whose subject touches the work) and that item's file in
  `../../workspace/cmem/letters/` (🔒 owner, 2026-10-26; read again before each new work item).
- **An answer** is ONE bullet appended under `## Answers` in the item's file; only the item's
  creator closes it. That file is the one write this repo's session makes outside the repo.
  Nothing is ever written into this repo from outside (owner, 2026-09-20).
- **End:** rewrite `STATE.md`, move closed items to `archive/`, run `bun run cmem` and fix what it
  reports, leave the scratchpad empty.
- The root `CLAUDE.md` is untracked and holds two links, to `STATE.md` and `INDEX.md`, nothing else.

## Git

- **Branch → gate → `merge --no-ff` to `main`**, docs and memory in the same commit as the code
  they describe. Commit granularity is decided before editing (no hunk staging here). The merge
  and every push follow the owner's words below: a "push" does not merge.
- **Messages go through a file**: `git commit -F <file>` written with `Write`; never a heredoc,
  never `-m` with backticks or `$`.
- **Nothing is pushed, tagged or published unless the owner says so.** The `jsr.json` version line
  stays at the released version until a deliberate `bun run bump <level>`. 🔒 **Since 2026-11-10
  the version line ARMS a release:** `publish.yml` runs on every push of `main`, and a `jsr.json`
  version with no tag on GitHub is a release — CI tags it and publishes. So a bump happens only on
  the owner's "release", and only through `bun run bump` → `bun run release`; no tag is ever made
  or pushed from a machine ([release.md](release.md)).
- **Prefer a new commit over `--amend`.** Never `git checkout <file>` to drop a probe; copy aside.

## The gate

- **Every gate runs locally; CI only publishes** (🔒 owner, 2026-11-17, letter H37 (e); there is
  no `ci.yml` since 2026-11-30). Before a commit: `bun run gate` (`check`, `lint`, `manifest`,
  `surface --check`, `fixtures`, `host`, `headers`, `browser`, `test`). Before a push of code, and always in
  `bun run release`: also `privacy`, `licences`, `host:selfcheck`, `gates:selftest`, `compat:selftest`, `release:selftest`,
  `compat`, `npm:prove`, `publish:dry`, `cmem`, `lts` (every Node LTS line) and `test:deno`.
  Run on the COMMITTED tree, after the last edit.
- **Diff the output, not the exit code**: 151 tests on every runtime (2026-12-01, after the review; 73 before it); a lower count is
  a failure even at exit 0.
- **Every bump goes through `bun run bump <level>`** (the level is required; gated,
  [compat-gate.md](compat-gate.md); it commits `bump to vX.Y.Z` itself). An intended
  surface change re-baselines `api-surface.json` in its own commit, with the reason, first.
- **Invert every new test or gate** before trusting it, in a scratch copy where possible.
- 🔒 **Every committed source opens with the two header lines** (copyright, SPDX), the shipped files
  too (owner, 2026-12-11 and 2026-12-22, letter H49). `bun run headers` checks, `--fix` adds them;
  its `EXEMPT` list gives each exception's reason. Copied or generated test data is described in
  `tests/PROVENANCE.md`; code taken from a third party also needs that party's notice.

## Tooling (workspace hard rules, 🔒 2026-09-19/20; Bun form since 2026-10-12)

1. **Scripts are TypeScript on `node:` builtins**, run by `bun run` (and runnable on Node and Deno).
   Never `Bun.*` or `Deno.*` in scripts or shipped code; `tsc` (`types: ["node"]`) enforces it.
   No Python, no shell / PowerShell / `.bat` scripts; ad-hoc probes are `.ts` files in the session
   scratchpad. CI YAML `run:` steps are the one accepted shell.
2. **No heredocs, ever**, for any content: not `<<'EOF'`, not `@'…'@`, not `node -e` / `bun -e`.
   Content goes through `Write` / `Edit`.
3. **Use the dedicated tools** (`Grep`, `Read`, `Edit`, `Write`) for matching and editing content.
4. **Read back** the lines a scripted edit changed; "0 replacements" is a failure.
5. **When the exit code IS the measurement, do not pipe**: redirect to a file, then read the code.
6. **Line endings are LF**, pinned in `.gitattributes` wildcard-first; verify with `git check-attr`.
7. **Never run a formatter on `cmem/`** or on `tests/` fixtures.
8. **`.github/workflows/*` use `run:` steps only** — under the old `jrmarcum` owner the Actions
   policy turned any `uses:` into a `startup_failure`; the `synapticforge1` organization (since
   2026-10-21) has "the same policy as before, and … as was used with binaryang" (owner), and
   `run:` works under any policy ([overview.md](overview.md) § Release flow).
9. 🔒 **No `gh`, in CI too** (owner, 2026-11-08, letter H30): check the repo instead (`git
   ls-remote`, the repo's files, registry APIs); a workflow talks to GitHub through its REST API
   from a Bun step with `GITHUB_TOKEN` (`scripts/github-release.ts`); a web-UI task is an OWNER
   item, never "blocked on gh". 🔒 **Every tagged release gets its GitHub Release page from CI**
   (owner, 2026-11-09, letter H32; only NEW tags, no backfill), in this order: the tag exists and
   peels to `github.sha`; an existing page = done, NO write; else POST with the registry links on
   top of generated notes, read back, peel again. The `release` job checks out nothing (the one
   script is fetched at `github.sha`), and every request has its own time limit (workspace
   best-practices 7.21).
10. 🔒 **A publishing job runs nothing it does not have to** (owner, 2026-11-09, ledgers C30 /
    C34): a job holding `id-token: write` runs no installer script, no dependency code (`bun
    install` only with `--ignore-scripts`), no tests and no build of its own; every clone is
    token-less; every tool is downloaded by version and checked by sha256, each pin matched
    against two sources (our own hash + the publisher's sums or GitHub's release digest). A pin
    is changed only that way, never copied from memory. `scripts/check-github-release.ts` checks
    the release step ([overview.md](overview.md) § Release flow).
11. 🔒 **Every Bun-version notation is the latest installed Bun** (owner, 2026-11-09, letter H31:
    "update any notations on bun version to the latest installed version always"): the pins
    (`publish.yml` `BUN_VERSION` + `BUN_SHA256`, moved together as in 10) and a minimum supported
    Bun: the README's "Bun 1.5.0 or later" for development (since 2026-12-22, `bun lint` needs it).
    They move at the first session after the owner installs a newer Bun, gate first, never
    mid-release; `bun --version` is the measurement. A DATED test result that names a Bun (e.g.
    `check-browser.ts`'s "measured 2026-10-12 with Bun 1.4.3") stays until that test is re-run.
    1.5.0, measured 2026-12-22 (its Linux archive's sha256 = the publisher's `SHASUMS256.txt`).
12. 🔒 **Scratch space is bounded and cleaned by the session that used it** (owner, 2026-11-19,
    letter H43, workspace Tooling rule 15). Throwaway files go only in the session's own scratchpad
    folder, never another temp location; 200 MB per session folder. A one-time script is deleted
    after its run, a reviewer's folder when its round is triaged, and "commit" ends with an empty
    scratchpad. 🔒 **Project data lives in the project folder, nowhere else:** notes, results and
    state go in `cmem/` (private ones in the gitignored `cmem/local/`), never only in scratch or
    in the assistant's per-project memory folder; a fact found outside is copied in and the
    outside copy removed. A scratch path is a machine fact and is never written in a tracked file.

## Boundaries

- **Never write into a sibling repo.** Findings about a sibling go to the owner (and the workspace
  letters); [open-work.md](open-work.md) § "To hand over".
- **Machine-SPECIFIC facts** (paths, names, setting values, what is installed where) live in the
  workspace's `cmem/local/environment.md` and this repo's gitignored `cmem/local/`, never in a
  committed file. The test is the privacy rule's "is it machine-specific?": that the project
  drive is exFAT, or that Node is reached through fnm, names nothing about one machine (the
  workspace's public `machine-setup.md` says both) and may stand beside the tool it shaped.

## No secrets or personal information (🔒 owner, 2026-10-22/23/26; letters H18, H22, H28)

- **The path test is "is it machine-specific?", not "is it absolute?"** Not public: any path that
  records the owner's own machine layout — a user profile, the project tree, other drives, scoop /
  AppData installs, scratchpad or session ids. Fine: repo- or sibling-relative paths, env vars,
  placeholders (`<repo-root>`), and a convention path that names nothing about one machine. A scan
  hit is a CANDIDATE judged by that test. Full rule: `../../workspace/cmem/working-rules.md` § Records.
- **No secrets** (tokens, keys, passwords) in any committed file, commit message, package or issue.
- **One maintainer contact address**, allowed only in a registry manifest's maintainer field, as
  the commit author/committer address, and in ONE committed `cmem/` contact note. This repo uses
  only the commit address: neither `jsr.json` nor the npm manifest carries an email, and no
  `cmem/` note names one (checked 2026-10-26).
- **Scan before committing memory, binaries included** (`git grep -a`, not `-I`: DWARF in a
  `.wasm` carries build paths). 2026-10-26: no hit at HEAD in text or binary files; H25 measured
  no drive path in any commit of any ref, so no history purge is needed here. Re-measured
  2026-11-13 at the blob level (loader-jvm found H25's method had missed a tracked binary there,
  ledger H19 / C36): `git grep -a` over every one of the 104 commits of `git rev-list --all`,
  and every commit message — 0 hits (a control pattern hits). Still no purge needed.
- `.claude/settings.local.json` is per-machine and gitignored (2026-10-26, H25 (b)'s lesson).

## Owner commands: "commit", "push", "merge to main", "release"

🔒 Owner, 2026-11-10 (letter H34), amended 2026-11-27 (letter H44, workspace Tooling rule 12):
"pushing should mean push to the branch on github. 'merge to main' should merge the branch to main
and prune the branch afterwards." When the owner says:

- **"commit"**: first "update the project memory files" (re-derive this repo's `cmem/` from its
  current state), then commit to the working branch. Nothing reaches GitHub.
- **"push"**: "commit", then push the working branch to ITS OWN branch on GitHub and read it back
  with `git ls-remote`. Nothing is merged; `main` does not change.
- **"merge to main"**: "push", then in this order: merge the work branch into `main`; push `main`
  and read it back; delete the work branch on GitHub, then locally with `git branch -d` (it
  refuses an unmerged branch; never `-D`).
- **"release"**: "merge to main" when the work is on a work branch, then the release process
  ([release.md](release.md)). The release runs from `main`. The level (patch / minor / major) is
  the owner's: ask if it was not given.

Each command includes the one before it, and none goes further than its own word. Only the work
branch that "merge to main" has just merged is deleted: release branches and review branches kept
on GitHub as a record stay, and old branches are cleared only on the owner's word. On `main`
already: "push" pushes `main`, and "merge to main" has nothing to merge or delete. This repo's own
gate and merge rules apply at each step. A push of `main` is what starts `publish.yml`.

## Owner commands: the seven review words (owner, 2026-11-17, letter H37)

The standard is the workspace's `../../workspace/cmem/review-process.md` (final); this repo's slots
are [review-process.md](review-process.md). It replaces the 2026-11-12 / 13 standard (letter H35).

- **"review"** runs the five required classes in order: basic, hardening, licensing, security, privacy.
- **"basic review"**, **"hardening review"**, **"licensing review"**, **"security review"**,
  **"privacy review"** run that class alone, through the same loop.
- **"efficiency review"** is optional, never blocks a release, and runs BEFORE the five when it runs.

The loop: a first review, one agent per class in class order; the main agent triages, then fixes
all accepted findings of one class together, class by class, with targeted tests; a NEW agent per
class re-reviews the fixes only; the first empty re-review ends it, then the full suite runs once.
Findings live in the git-ignored `cmem/review-issues.md`. Fixes are made on a local review branch,
merged to `main` when the review is complete. A reviewing agent never commits, pushes or releases.
All five are required before every release.


## Project memory: the policy and the two triggers

Moved here from `INDEX.md` on 2026-11-30 (the memory guide, letter H38 step 2: the index is a
router). The layout, the limits and the session routine are in the workspace's
`../../workspace/cmem/memory-guide.md`; `bun run cmem` holds the limits.

- **`cmem/` is the single home for ALL project memory.** When the owner (or anyone) says "**update
  the project memory**," update the matching `cmem/` topic file with the latest decisions, found
  bugs, design changes, and current state — then add/refresh its line in `INDEX.md`.
  Convert relative dates to absolute; update existing entries rather than duplicating.
- **`README.md` and `SPEC.md` are NOT project memory.** They are the public, user-facing docs (how to
  use the loader; the cross-language conformance spec). Keep internal decision logs / bug
  post-mortems out of them — those live here in `cmem/`.

### The "update the project memory" trigger (binding on every agent)

When the owner says **"update the project memory"** (or any clear synonym — "update memory", "record
this", "remember this for the project"), the required action is BOTH of:

1. **Revise all relevant `cmem/` files** — fold the latest decisions, found bugs, design changes, and
   current state into the matching topic file(s); refresh its line in `INDEX.md`;
   convert relative dates to absolute; update existing entries instead of duplicating.
2. **Sync `README.md` / `SPEC.md` where, and only where, the change is user-relevant** — i.e. update
   the user-facing API surface, usage, the conformance spec, and status so they *match* the new
   reality. Do NOT copy internal decision logs / bug post-mortems into them.

### The "look for code issues" trigger (binding on every agent)

When the owner says **"look for code issues"** (or a clear synonym — "code audit", "audit the code",
"hunt for bugs"), perform a **comprehensive audit** across both tested AND untested paths for:
(1) workarounds / temporary hacks (still-needed vs. stale); (2) dead code (unused exports/helpers,
duplicates); (3) bugs (wrong ABI marshalling, off-by-one pointer/length math, endianness, missing
`cabi_post` calls, fall-back paths that mask errors); and (4) silent fall-throughs (returning a
default instead of erroring). Report `file:line` + severity, fix the safe/clear ones, and keep the
reference test suite green (`bun run gate`, plus `bun run test:node` / `test:deno`).

