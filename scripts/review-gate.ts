// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * The review gate: the release tooling's FIRST step (workspace review standard § 9, letter H37 (d)).
 * A review is run by agents, not by a script; what a script can check is that one was COMPLETED on
 * the code being released. When the five required reviews end in an empty re-review and the full
 * suite passes, the main agent writes ONE line in the git-ignored `cmem/review-issues.md`:
 *
 *   Review complete: <commit>
 *
 * (`Review complete: none` until then.) This gate refuses unless that commit is an ancestor of the
 * release candidate and nothing the review covers changed since it. The candidate is HEAD, or
 * HEAD's parent when HEAD is the `bump to vX.Y.Z` commit. What may change after the reviewed
 * commit: project memory (`cmem/`) and, in the bump commit only, `jsr.json`'s version line.
 *
 * Adapted 2026-11-30 from loader-c's and S3D-ReportCompiler's gates (the same logic); it replaces
 * `scripts/release-record.ts`, the previous standard's check of two record paragraphs.
 *
 * ```sh
 * bun run review:gate     # prints what it found; exit 1 on a refusal
 * ```
 *
 * Run by `scripts/bump.ts` and `scripts/release.ts` before anything else. Written on `node:`
 * builtins only. Every subprocess has a time limit. With `GIT_DIR` or its like set (a git hook
 * sets them) the gate refuses: it must read THIS repository, never the one a hook points at.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { isEntry } from "./is-entry.ts";

/** The file the gate reads (git-ignored; `scripts/check-privacy.ts` refuses it tracked). */
export const ISSUES_FILE = "cmem/review-issues.md";

const FOREIGN = /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|NAMESPACE|PREFIX)$/;

/**
 * The variables, set in `env`, that point git at another repository (a git hook, `git rebase
 * --exec` and some wrappers export them). A gate that finds one REFUSES: leaving them out of a
 * child's environment is not enough, because Deno hands a child the parent's variables whatever
 * `env` says (measured 2026-11-30 on Windows: a variable left out of `env` was still seen).
 */
export function foreignGitVars(env: NodeJS.ProcessEnv = process.env): string[] {
  return Object.keys(env).filter((k) => FOREIGN.test(k) && (env[k] ?? "") !== "").sort();
}

/** `process.env` without those variables: what every git child of a gate is given, as well. */
export function gitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!FOREIGN.test(k)) out[k] = v;
  return out;
}

/**
 * The reviewed commit recorded in the issues file's text, or why there is none. One line,
 * `Review complete: <7–40 hex digits>`; `none`, a missing line or two such lines are refusals.
 */
export function reviewedCommit(text: string): { commit: string } | { refusal: string } {
  // A UTF-8 byte-order mark (a Windows editor's) would hide a first-line match.
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const lines = [...body.matchAll(/^Review complete:[ \t]*(\S*)[ \t]*\r?$/gm)];
  if (lines.length === 0) return { refusal: `no "Review complete:" line in ${ISSUES_FILE}` };
  if (lines.length > 1) return { refusal: `${lines.length} "Review complete:" lines in ${ISSUES_FILE}: keep only the last review's` };
  const value = (lines[0] as RegExpMatchArray)[1] ?? "";
  if (value === "none" || value === "") return { refusal: `${ISSUES_FILE} says no review is complete ("Review complete: none")` };
  if (!/^[0-9a-f]{7,40}$/.test(value)) return { refusal: `"Review complete: ${value}" is not a commit id` };
  return { commit: value };
}

/**
 * The paths (as `git diff --name-only` prints them) that changed and that the review did not
 * read. `bump` is true when the candidate's child is the bump commit, whose `jsr.json` is exempt.
 */
export function unreviewedFiles(changed: readonly string[]): string[] {
  return changed.filter((p) => !(p.startsWith("cmem/") && p !== ISSUES_FILE));
}

function git(root: string, args: string[]): { ok: boolean; out: string } {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 60_000, env: gitEnv() });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim() };
}

/** Reads the record and the repository at `root`; `refusals` is empty when the review covers the candidate. */
export function check(root: string): { reviewed: string | null; candidate: string; refusals: string[] } {
  const foreign = foreignGitVars();
  if (foreign.length > 0) {
    return { reviewed: null, candidate: "HEAD", refusals: [`${foreign.join(", ")} is set: git would read another repository. Unset it and run again`] };
  }
  let text: string;
  try {
    text = readFileSync(join(root, ISSUES_FILE), "utf8");
  } catch {
    return { reviewed: null, candidate: "HEAD", refusals: [`${ISSUES_FILE} is missing: run "review" first (the five required reviews)`] };
  }
  const subject = git(root, ["log", "-1", "--format=%s", "HEAD"]).out;
  const candidate = /^bump to v\d+\.\d+\.\d+$/.test(subject) ? "HEAD~1" : "HEAD";
  const record = reviewedCommit(text);
  if ("refusal" in record) return { reviewed: null, candidate, refusals: [`${record.refusal}: run "review" first`] };
  const resolved = git(root, ["rev-parse", "--verify", "-q", `${record.commit}^{commit}`]);
  if (!resolved.ok || resolved.out === "") {
    return { reviewed: null, candidate, refusals: [`the reviewed commit ${record.commit} is not in this repository`] };
  }
  if (!git(root, ["merge-base", "--is-ancestor", resolved.out, candidate]).ok) {
    return { reviewed: resolved.out, candidate, refusals: [`the reviewed commit ${record.commit} is not an ancestor of the release candidate (${candidate})`] };
  }
  const diff = git(root, ["diff", "--name-only", resolved.out, candidate]);
  if (!diff.ok) return { reviewed: resolved.out, candidate, refusals: [`git diff ${record.commit} ${candidate} failed`] };
  const code = unreviewedFiles(diff.out.split(/\r?\n/).filter(Boolean));
  if (code.length > 0) {
    return { reviewed: resolved.out, candidate, refusals: [`changed since the review (${record.commit}), outside cmem/: ${code.join(", ")}: re-review the changes first`] };
  }
  return { reviewed: resolved.out, candidate, refusals: [] };
}

/** The command line; returns the exit code. */
export function main(root: string): number {
  const result = check(root);
  if (result.refusals.length > 0) {
    for (const f of result.refusals) console.error(`❌ review gate: ${f}`);
    return 1;
  }
  console.log(`✓ review gate: ${result.candidate} is covered by the review of ${(result.reviewed ?? "").slice(0, 12)}`);
  return 0;
}

if (isEntry(import.meta.url)) process.exit(main(fileURLToPath(new URL("..", import.meta.url))));
