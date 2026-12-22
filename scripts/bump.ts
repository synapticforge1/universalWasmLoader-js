// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * Raises the `version` field in jsr.json, the package's one manifest (Bun migration, 2026-10-12;
 * deno.json before that), and commits it on its own as `bump to vX.Y.Z` (workspace
 * `release-process.md` § 5, U1–U3, owner 2026-11-10).
 *
 * Run via:  bun run bump patch      # 1.0.5 → 1.0.6
 *           bun run bump minor      # 1.0.5 → 1.1.0
 *           bun run bump major      # 1.0.5 → 2.0.0
 *
 * The level is the owner's and is REQUIRED: there is no default (U1).
 *
 * GATED, in this order: it refuses a tree with any change or untracked file (the bump is its own
 * commit, U2 / U3); it REFUSES unless the review gate passes (`review-gate.ts`: the five required
 * reviews are complete on this commit; workspace `review-process.md` § 9, letter H37 (d)); then
 * it runs `compat.ts` against the last release tag (letter H6) and REFUSES when the bump is below
 * the surface floor, when a patch/minor meets red previous-tag tests, or when `api-surface.json`
 * is stale. Nothing is written on a refusal. `bun run release` then runs every gate and pushes
 * `main`; CI tags and publishes.
 *
 * Written on `node:` builtins only, so it runs on Bun, Node and Deno alike.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { judge, lastTag } from "./compat.ts";
import { build } from "./npm/build.ts";
import { DIGEST_FILE, driftFromGit, writeDigest } from "./npm/digest.ts";
import { check as reviewGate } from "./review-gate.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const manifestPath = fileURLToPath(new URL("../jsr.json", import.meta.url));

const git = (...args: string[]) => spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 60000 });

const kind = (process.argv[2] ?? "").toLowerCase();
if (kind !== "patch" && kind !== "minor" && kind !== "major") {
  console.error(`❌ bump: the level is required — bun run bump patch | minor | major${kind ? ` (got "${kind}")` : ""}`);
  process.exit(1);
}

const dirty = git("status", "--porcelain", "--untracked-files=all");
if (dirty.status !== 0 || dirty.stdout.trim() !== "") {
  console.error(`❌ bump: the tree is not clean (the bump is its own commit):\n${dirty.stdout || dirty.stderr}`);
  process.exit(1);
}

const text = readFileSync(manifestPath, "utf8");
const m = text.match(/("version"\s*:\s*)"(\d+)\.(\d+)\.(\d+)"/);
if (!m) {
  console.error('❌ bump: could not find a "version": "X.Y.Z" field in jsr.json');
  process.exit(1);
}

let [major, minor, patch] = [Number(m[2]), Number(m[3]), Number(m[4])];
const from = `${major}.${minor}.${patch}`;
if (kind === "major") {
  major += 1;
  minor = 0;
  patch = 0;
} else if (kind === "minor") {
  minor += 1;
  patch = 0;
} else {
  patch += 1;
}
const to = `${major}.${minor}.${patch}`;

// The review gate first (letter H37 (d)): the five required reviews are complete on this commit.
// Before the compatibility gate: its refusal should not come after a report that reads like a pass.
const review = reviewGate(root);
if (review.refusals.length > 0) {
  console.error([`❌ bump ${kind} refused: ${to} is not ready for release (the review gate):`, ...review.refusals.map((p) => `  ${p}`)].join("\n"));
  process.exit(1);
}

// The npm package is built from the working copy: every shipped file must be, byte for byte, what
// git holds, or no clean checkout (CI's) can rebuild the digest recorded below.
let drift: string[];
try {
  drift = driftFromGit(root);
} catch (e) {
  console.error(`❌ bump ${kind} refused: ${(e as Error).message}`);
  process.exit(1);
}
if (drift.length > 0) {
  console.error(`❌ bump ${kind} refused: the working copy of ${drift.join(", ")} is not what git holds (line endings?).\n   Restore each with: git show HEAD:<file> > <file>`);
  process.exit(1);
}

const problems = judge(lastTag(), kind);
if (problems.length > 0) {
  console.error(["", `❌ bump ${kind} refused:`, ...problems.map((p) => `  ${p}`)].join("\n"));
  process.exit(1);
}

// Targeted replace so the rest of jsr.json's formatting is untouched.
const updated = text.replace(/("version"\s*:\s*)"\d+\.\d+\.\d+"/, `$1"${to}"`);
writeFileSync(manifestPath, updated);

// The digest of the npm package of THIS version, committed with it: `release` proves that dist/
// and CI's npm job must rebuild it byte for byte before it may publish (scripts/npm/digest.ts).
const digestPath = `${root}/${DIGEST_FILE}`;
const digestBefore = existsSync(digestPath) ? readFileSync(digestPath, "utf8") : null;
/** Puts both files back as they were and unstages them: a failed bump leaves nothing bumped. */
const putBack = (): void => {
  writeFileSync(manifestPath, text);
  if (digestBefore === null) rmSync(digestPath, { force: true });
  else writeFileSync(digestPath, digestBefore);
  git("reset", "-q", "--", "jsr.json", DIGEST_FILE);
};
let digest: string;
try {
  build(root, `${root}/dist`);
  digest = writeDigest(root, `${root}/dist`);
} catch (e) {
  putBack();
  console.error(`❌ bump ${kind} refused: the npm package could not be built: ${(e as Error).message}\n   jsr.json and ${DIGEST_FILE} were put back.`);
  process.exit(1);
}

const add = git("add", "jsr.json", DIGEST_FILE);
const commit = add.status === 0 ? git("commit", "-q", "-m", `bump to v${to}`) : add;
if (commit.status !== 0) {
  putBack();
  console.error(`❌ bump ${kind} failed: the commit was refused (a hook?), so jsr.json and ${DIGEST_FILE} were put back:\n${commit.stderr || commit.stdout}`);
  process.exit(1);
}
console.log(`✅ jsr.json → ${to}  (${kind} bump from ${from}), ${DIGEST_FILE} ${digest.slice(0, 12)}…, committed as "bump to v${to}"`);
console.log("   next: bun run release   (every gate here, then pushes main; CI verifies the version, tags, makes the page, publishes)");
