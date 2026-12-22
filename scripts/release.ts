// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * The local half of a release (workspace `release-process.md` § 5, U4; owner 2026-11-10): after
 * `bun run bump <level>` has committed `bump to vX.Y.Z`, this checks everything that can be checked
 * here, then PUSHES `main` — and nothing else. It makes and pushes NO tag: CI checks the pushed
 * commit first, then creates the tag, then the GitHub Release page from it, then publishes to JSR
 * and npm (`publish.yml`, U5–U8). A published tag never moves; there is no `git tag -f` here.
 *
 * Guards, in order (any one refuses, nothing is pushed):
 *   0. the review gate (`review-gate.ts`; workspace review standard § 9, letter H37 (d)): the five
 *      required reviews are complete on the commit under the bump, and nothing but `cmem/` changed
 *      since;
 *   1. the tree is clean, untracked files included;
 *   2. the branch is `main`, and HEAD is exactly one commit — `bump to v<jsr.json version>`, which
 *      changes `jsr.json` and `npm-dist.sha256` only — on top of `origin/main` (fetched first);
 *   3. the tag `v<version>` exists neither here nor on `origin`;
 *   4. neither registry has the version: JSR answers 404, and npm's package document has never had
 *      it (its `time` keeps removed numbers too — ledger C34);
 *   5. EVERY gate, here: since 2026-11-30 CI only publishes (letter H37 (e)), so nothing below is
 *      repeated on GitHub — the privacy gate over the tree and the commit messages since the last
 *      tag, the gate (types, lint, manifest, surface, fixtures, host, browser bundle, the suite on
 *      Bun), the self-tests, the compatibility gate in release mode, the npm tarball proved, the
 *      JSR dry run, the memory size check, and the suite on V8 (every Node LTS line, Deno).
 * Then `git push origin main`, read back with `git ls-remote` (HEAD on GitHub = this HEAD), and
 * the `Tested on:` line for this machine, for the release's entry in `cmem/release.md`.
 *
 * ```sh
 * bun run release              # guards, then push main
 * bun run release --dry-run    # guards only
 * ```
 *
 * Written on `node:` builtins and `fetch` only, so it runs on Bun, Node and Deno alike. Every
 * network request has its own time limit (workspace best-practices 7.21).
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { NPM_NAME } from "./npm/build.ts";
import { DIGEST_FILE } from "./npm/digest.ts";
import { gitEnv, check as reviewGate } from "./review-gate.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const dryRun = process.argv.includes("--dry-run");
const remote = process.env.RELEASE_REMOTE ?? "origin";
const jsrApi = process.env.JSR_API_URL ?? "https://api.jsr.io";
const npmRegistry = process.env.NPM_REGISTRY_URL ?? "https://registry.npmjs.org";
const skipGate = process.env.RELEASE_SKIP_GATE === "1"; // the rehearsal's switch, never CI's

const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { cwd: root, encoding: "utf8", shell: false, env: gitEnv(), timeout: 120000 });
const git = (...args: string[]) => run("git", args);
function refuse(why: string): never {
  console.error(`❌ release refused: ${why}\n   nothing was pushed.`);
  process.exit(1);
}
async function status(url: string): Promise<{ code: number; text: string }> {
  try {
    const res = await fetch(url, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(30_000) });
    return { code: res.status, text: await res.text() };
  } catch (e) {
    refuse(`could not read ${url}: ${(e as Error).message}`);
  }
}

const manifest = JSON.parse(readFileSync(`${root}/jsr.json`, "utf8")) as { name: string; version: string };
const version = manifest.version;
const tag = `v${version}`;

// 0. The review gate, before anything else.
const review = reviewGate(root);
if (review.refusals.length > 0) refuse(`${version} is not ready (the review gate):\n   ${review.refusals.join("\n   ")}`);

// 1. A clean tree.
const dirty = git("status", "--porcelain", "--untracked-files=all");
if (dirty.status !== 0) refuse(`git status failed: ${dirty.stderr}`);
if (dirty.stdout.trim() !== "") refuse(`the tree is not clean:\n${dirty.stdout}`);

// 2. main = origin/main + the bump commit, and only that.
if (git("rev-parse", "--abbrev-ref", "HEAD").stdout.trim() !== "main") refuse("not on main");
const fetched = git("fetch", "-q", remote, "main");
if (fetched.status !== 0) refuse(`git fetch ${remote} main failed: ${fetched.stderr.trim()}`);
const head = git("rev-parse", "HEAD").stdout.trim();
const parent = git("rev-parse", "HEAD^").stdout.trim();
const upstream = git("rev-parse", `${remote}/main`).stdout.trim();
if (parent !== upstream) {
  refuse(`HEAD^ (${parent.slice(0, 9)}) is not ${remote}/main (${upstream.slice(0, 9)}): merge and push your work first, then bump`);
}
const subject = git("log", "-1", "--format=%s").stdout.trim();
if (subject !== `bump to ${tag}`) refuse(`HEAD is "${subject}", not the bump commit "bump to ${tag}" (run bun run bump <level>)`);
const changed = git("diff", "--name-only", "HEAD^", "HEAD").stdout.trim();
if (changed.split(/\r?\n/).sort().join(",") !== `jsr.json,${DIGEST_FILE}`) {
  refuse(`the bump commit must change jsr.json and ${DIGEST_FILE}, and only those: it changes ${changed.split(/\r?\n/).join(", ")}`);
}

// 3. The tag is new, here and on GitHub.
if (git("rev-parse", "-q", "--verify", `refs/tags/${tag}`).status === 0) refuse(`tag ${tag} already exists locally`);
const remoteTag = git("ls-remote", remote, `refs/tags/${tag}`);
if (remoteTag.status !== 0) refuse(`git ls-remote ${remote} failed: ${remoteTag.stderr.trim()}`);
if (remoteTag.stdout.trim() !== "") refuse(`tag ${tag} already exists on ${remote}`);

// 4. Neither registry has ever had the version.
const [scope, pkg] = manifest.name.slice(1).split("/");
const jsr = await status(`${jsrApi}/scopes/${scope}/packages/${pkg}/versions/${version}`);
if (jsr.code !== 404) refuse(`JSR ${manifest.name}@${version}: HTTP ${jsr.code} (404 = free)`);
const doc = await status(`${npmRegistry}/${NPM_NAME.replace("/", "%2F")}`);
if (doc.code === 200) {
  const time = (JSON.parse(doc.text) as { time?: Record<string, string> }).time ?? {};
  if (version in time) refuse(`npm ${NPM_NAME} has had ${version} (npm never reuses a number)`);
} else if (doc.code !== 404) {
  refuse(`npm ${NPM_NAME}: HTTP ${doc.code}`);
}
console.log(`✓ clean; main = ${remote}/main + "bump to ${tag}"; ${tag} new; JSR and npm free`);

// 5. Every gate, locally: CI repeats none of them (letter H37 (e)).
if (!skipGate) {
  const last = git("describe", "--tags", "--abbrev=0", "--match", "v[0-9]*", "HEAD^").stdout.trim();
  const gates: [string, string[]][] = [
    ["privacy", ["run", "privacy", ...(last ? ["--commits", `${last}..HEAD`] : [])]],
    ["licences", ["run", "licences"]],
    ["gate", ["run", "gate"]],
    ["host self-check (this machine)", ["host.js", "--self-check"]],
    ["gates:selftest", ["run", "gates:selftest"]],
    ["compat:selftest", ["run", "compat:selftest"]],
    ["release:selftest", ["run", "release:selftest"]],
    ["compat --release", ["run", "compat", "--release"]],
    ["npm:prove", ["run", "npm:prove"]],
    [`npm digest (dist/ = ${DIGEST_FILE})`, ["scripts/npm/digest.ts", "--check"]],
    ["publish:dry", ["run", "publish:dry"]],
    ["cmem", ["run", "cmem"]],
    ["lts (Node, V8)", ["run", "lts"]],
    ["test:deno (V8)", ["run", "test:deno"]],
  ];
  for (const [name, args] of gates) {
    // [win-x64, win-arm64] bun is a .cmd shim on Windows: it starts only through a shell.
    const r = spawnSync("bun", args, { cwd: root, stdio: "inherit", shell: process.platform === "win32", env: gitEnv(), timeout: 1200000 });
    if (r.status !== 0) refuse(`${name} failed`);
  }
  console.log(`✓ every gate: ${gates.map(([n]) => n).join(", ")}`);
}

if (dryRun) {
  console.log(`--dry-run: would push main (${head.slice(0, 9)}) to ${remote}; CI then tags ${tag}`);
  process.exit(0);
}

const pushed = git("push", "-q", remote, "main");
if (pushed.status !== 0) refuse(`git push ${remote} main failed: ${pushed.stderr.trim()}`);
const back = git("ls-remote", remote, "refs/heads/main").stdout.trim().split(/\s+/)[0];
if (back !== head) {
  console.error(`❌ pushed, but ${remote} main reads ${back}, not ${head}`);
  process.exit(1);
}
console.log(`✅ pushed main = ${head.slice(0, 9)} (read back). CI now verifies the version, tags ${tag}, makes the page, publishes.`);
console.log(`   For the ${version} entry in cmem/release.md and for cmem/platforms.md (name the OS version; ID per cmem/platforms.md):`);
console.log(`   Tested on: ${process.platform} ${process.arch}, the full suite on Bun, every Node LTS line and Deno, ${head.slice(0, 9)}`);
