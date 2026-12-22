// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * Self-test of the release gates that judge by rule, not by running the product (workspace
 * best-practices 2.1: a gate that has never failed has not been shown to gate anything):
 * `review-gate.ts`, `check-privacy.ts`, `is-entry.ts`, and the two callers of the review gate,
 * `bump.ts` and `release.ts`, each run as a process in a scratch git repository.
 *
 * ```sh
 * bun run gates:selftest
 * ```
 *
 * It needs `git`. Every git call it makes passes its own identity and switches and an environment
 * without `GIT_DIR` and its like, so a developer's configuration, or a run from a git hook, cannot
 * turn it red or point it at the real repository (review of 2026-11-13, retest 5).
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { EXEMPT, HEADER, hasHeader, check as headerCheck, marker, withHeader } from "./check-headers.ts";
import { codeOnly, HOST, check as hostCheck, violations } from "./check-host.ts";
import { type Inventory, installedLicence, check as licenceCheck, lockedPackages } from "./check-licences.ts";
import { CANARIES, check as canaryCheck, silent, tooOld } from "./check-lint-canary.ts";
import { findLeaks, mask, parseArgs, privateFilesTracked, textOf } from "./check-privacy.ts";
import { sameProgram } from "./is-entry.ts";
import { distDigest, driftFromGit, mismatch, recordedDigest, writeDigest } from "./npm/digest.ts";
import { install } from "./regen-fixtures.ts";
import { check, foreignGitVars, gitEnv, ISSUES_FILE, reviewedCommit, unreviewedFiles } from "./review-gate.ts";

// Before any git call: with GIT_DIR or its like set (a git hook sets them) this self-test's own
// `git init` and `git push` would act on the repository those variables name, not the scratch one.
const foreign = foreignGitVars();
if (foreign.length > 0) {
  console.error(`gates self-test: ${foreign.join(", ")} is set: git would act on another repository. Unset it and run again. Nothing was run.`);
  process.exit(1);
}

let passed = 0;
const failures: string[] = [];
function test(name: string, fn: () => boolean): void {
  let ok: boolean;
  try {
    ok = fn();
  } catch (e) {
    failures.push(`${name}: threw ${(e as Error).message}`);
    return;
  }
  if (ok) passed++;
  else failures.push(name);
}
const dirs: string[] = [];
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "uwl-js-gates-"));
  dirs.push(dir);
  return dir;
}
const git = (cwd: string, ...args: string[]) =>
  spawnSync("git", [
    "-c", "user.name=selftest", "-c", "user.email=selftest@example.invalid", "-c", "core.autocrlf=false",
    "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", `core.hooksPath=${join(cwd, ".no-hooks")}`,
    ...args,
  ], { cwd, encoding: "utf8", env: gitEnv(), timeout: 60_000 });
const head = (cwd: string) => git(cwd, "rev-parse", "HEAD").stdout.trim();
const refusal = (root: string, re: RegExp) => {
  const r = check(root).refusals;
  return r.length === 1 && re.test(r[0] as string);
};

// ── is-entry.ts ──────────────────────────────────────────────────────────────────────────────
const realOf = (map: Record<string, string>) => (p: string) => {
  const r = map[p];
  if (r === undefined) throw new Error(`ENOENT ${p}`);
  return r;
};
const fs1 = realOf({ "/real/s.ts": "/real/s.ts", "/link/s.ts": "/real/s.ts", "/other/t.ts": "/other/t.ts", "C:/Real/S.ts": "C:/Real/S.ts", "c:/link/s.ts": "c:/real/s.ts" });
test("sameProgram: the same path", () => sameProgram("/real/s.ts", "/real/s.ts", fs1, false));
test("sameProgram: backslashes and slashes are one path", () => sameProgram("C:\\Real\\S.ts", "C:/Real/S.ts", fs1, true));
test("sameProgram: reached through a link", () => sameProgram("/real/s.ts", "/link/s.ts", fs1, false));
test("sameProgram: another file is an import", () => !sameProgram("/real/s.ts", "/other/t.ts", fs1, false));
test("sameProgram: no argv[1]", () => !sameProgram("/real/s.ts", undefined, fs1, false));
test("sameProgram: an unresolvable path is not the program, no throw", () => !sameProgram("/real/s.ts", "/gone/s.ts", fs1, false));
test("sameProgram: real paths differing in case, on Windows", () => sameProgram("C:/Real/S.ts", "c:/link/s.ts", fs1, true));
test("sameProgram: real paths differing in case, elsewhere", () => !sameProgram("C:/Real/S.ts", "c:/link/s.ts", fs1, false));

// ── review-gate.ts: the record ───────────────────────────────────────────────────────────────
const ID = "0123456789abcdef0123456789abcdef01234567";
const refused = (text: string, re: RegExp) => {
  const r = reviewedCommit(text);
  return "refusal" in r && re.test(r.refusal);
};
test("record: a commit id", () => {
  const r = reviewedCommit(`# issues\n\nReview complete: ${ID}\n`);
  return "commit" in r && r.commit === ID;
});
test("record: a short id, CRLF, trailing space", () => {
  const r = reviewedCommit(`x\r\nReview complete: 0123abc \r\ny\r\n`);
  return "commit" in r && r.commit === "0123abc";
});
test("record: behind a byte-order mark", () => "commit" in reviewedCommit(`${String.fromCharCode(0xfeff)}Review complete: ${ID}\n`));
test("record: none", () => refused("Review complete: none\n", /no review is complete/));
test("record: empty value", () => refused("Review complete:\n", /no review is complete/));
test("record: no line", () => refused("# issues\n", /no "Review complete:" line/));
test("record: two lines", () => refused(`Review complete: ${ID}\nReview complete: none\n`, /2 "Review complete:" lines/));
test("record: not a commit id", () => refused("Review complete: yes\n", /is not a commit id/));
test("record: an indented or quoted line is not the record", () => refused(`  Review complete: ${ID}\n> Review complete: ${ID}\n`, /no "Review complete:" line/));
test("unreviewed: cmem/ may change, the issues file and code may not", () =>
  unreviewedFiles(["cmem/open-work.md", "cmem/archive/x.md", ISSUES_FILE, "README.md", "abi.js", "jsr.json"]).join() === `${ISSUES_FILE},README.md,abi.js,jsr.json`);
test("gitEnv drops what points git elsewhere and keeps the rest", () => {
  const e = gitEnv({ GIT_DIR: "x", GIT_WORK_TREE: "y", GIT_INDEX_FILE: "z", GIT_COMMON_DIR: "w", PATH: "p", GIT_EDITOR: "e" });
  return Object.keys(e).sort().join() === "GIT_EDITOR,PATH";
});

// ── check-privacy.ts ─────────────────────────────────────────────────────────────────────────
// Every sample is assembled here, so this file holds none of the shapes it tests for.
const kinds = (text: string) => findLeaks("f", text).map((l) => l.kind).join();
const drive = ["C:", "Users", "someone", "notes.txt"].join("\\");
const programs = ["D:", "Programs", "proj"].join("/");
const macHome = ["", "Users", "someone", "x"].join("/");
const linuxHome = ["", "home", "someone", "x"].join("/");
const runner = ["", "home", "runner", "work"].join("/");
const person = ["someone", "mailbox.org"].join("@");
test("privacy: a drive path, either slash", () => kinds(`a ${drive} b`) === "drive path" && kinds(programs) === "drive path");
test("privacy: a macOS and a Linux home", () => kinds(macHome) === "home path" && kinds(linuxHome) === "home path");
test("privacy: the CI runner's home is not one machine's", () => kinds(runner) === "");
test("privacy: a personal address", () => kinds(`mail ${person}`) === "email address");
test("privacy: service and example addresses are not personal", () =>
  kinds(["noreply", "anthropic.com"].join("@")) === "" && kinds(["a", "example.com"].join("@")) === "" && kinds(["x", "users.noreply.github.com"].join("@")) === "");
test("privacy: a GitHub token shape", () => kinds(`ghp_${"a".repeat(36)}`) === "GitHub token");
test("privacy: an npm token shape", () => kinds(`npm_${"b".repeat(36)}`) === "npm token");
test("privacy: a private key header", () => kinds(["-----BEGIN", "RSA", "PRIVATE", "KEY-----"].join(" ")) === "private key");
test("privacy: a quoted secret assignment", () => kinds(`pass${"word"} = "${"hunter2".repeat(2)}"`) === "secret assignment");
test("privacy: a password inside a URL, not a placeholder host", () =>
  kinds(`https://u:${"p".repeat(6)}@db.internal.net/x`) === "URL password" && kinds(`https://u:${"p".repeat(6)}@localhost/x`) === "");
test("privacy: repo-relative paths and plain prose are clean", () => kinds("see ../../workspace/cmem/ and scripts/npm/build.ts, drive D: alone") === "");
test("privacy: the line number is reported, the match masked", () => {
  const l = findLeaks("f", `ok\n${drive}`)[0];
  return l !== undefined && l.where === "f:2" && l.masked.startsWith("C:\\") && l.masked.includes("***") && !l.masked.includes("someone");
});
test("privacy: mask keeps three characters", () => mask("abcdefgh") === "abc*****");
test("privacy: private files, if tracked, are named", () =>
  privateFilesTracked(["README.md", "CLAUDE.md", "cmem/review-issues.md", "cmem/local/environment.md", ".claude/settings.local.json", "cmem/INDEX.md"]).join() ===
    "CLAUDE.md,cmem/review-issues.md,cmem/local/environment.md,.claude/settings.local.json");
test("privacy: UTF-16 text is read (LE without a mark, BE with one)", () => {
  const le = Buffer.from(drive, "utf16le");
  const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(drive, "utf16le").swap16()]);
  return findLeaks("f", textOf(le)).length > 0 && findLeaks("f", textOf(be)).length > 0;
});
// ── check-headers.ts ─────────────────────────────────────────────────────────────────────────
const headed = (mark: string) => `${HEADER.map((h) => `${mark} ${h}`).join("\n")}\n`;
test("headers: sources are read; data, generated files and the exempt are not", () =>
  ["a.js", "a.d.ts", "scripts/npm/b.ts", "c.mjs", "d.cjs"].every((f) => marker(f) === "//") && marker("math.wat") === ";;" &&
  ["a.json", "a.wit", "a.wasm", "a.md", ".github/workflows/publish.yml", ...Object.keys(EXEMPT)].every((f) => marker(f) === null));
test("headers: on top, or under a #! line and the types pragma, CRLF too", () =>
  hasHeader(`${headed("//")}x\n`, "//") && hasHeader(`#!/usr/bin/env bun\n${headed("//")}x\n`, "//") &&
  hasHeader(`// @ts-self-types="./a.d.ts"\n${headed("//")}x\n`, "//") && hasHeader(headed("//").replaceAll("\n", "\r\n"), "//"));
test("headers: missing, half, lower down, another licence, another owner or marker is not a header", () =>
  !hasHeader("", "//") && !hasHeader(`// ${HEADER[0]}\nx\n`, "//") && !hasHeader(`// ${HEADER[1]}\nx\n`, "//") &&
  !hasHeader(`x\n${headed("//")}`, "//") && !hasHeader(`// ${HEADER[0]}\n// ${HEADER[1]} OR Apache-2.0\n`, "//") &&
  !hasHeader(`// Copyright (c) 2026 Someone Else\n// ${HEADER[1]}\n`, "//") && !hasHeader(headed("//"), ";;"));
test("headers: the fix puts them in place, keeps the rest, and runs twice without a change", () => {
  const pragma = '// @ts-self-types="./a.d.ts"\n';
  const once = withHeader(`${pragma}/** doc */\n`, "//");
  return once === `${pragma}${headed("//")}/** doc */\n` && withHeader(once, "//") === once && withHeader("(module)\n", ";;") === `${headed(";;")}(module)\n`;
});
test("headers: tracked and new files are read, ignored ones are not; the fix repairs them", () => {
  const d = scratch();
  git(d, "init", "-q");
  writeFileSync(join(d, ".gitignore"), "ignored.ts\n");
  writeFileSync(join(d, "good.ts"), `${headed("//")}x;\n`);
  writeFileSync(join(d, "tracked.js"), "x;\n");
  git(d, "add", "good.ts", "tracked.js");
  writeFileSync(join(d, "new.wat"), "(module)\n");
  writeFileSync(join(d, "ignored.ts"), "x;\n");
  const before = headerCheck(d);
  headerCheck(d, true);
  const after = headerCheck(d);
  return before.files.length === 3 && before.problems.map((p) => p.split(":")[0]).sort().join() === "new.wat,tracked.js" &&
    after.problems.length === 0 && readFileSync(join(d, "ignored.ts"), "utf8") === "x;\n";
});
test("headers: nothing to read, or no repository, is a problem", () => {
  const d = scratch();
  const none = headerCheck(d).problems;
  git(d, "init", "-q");
  const empty = headerCheck(d).problems;
  return none.length === 1 && /git ls-files failed/.test(none[0] as string) && empty.length === 1 && /no source file was read/.test(empty[0] as string);
});
test("headers: the lines agree with LICENSE and jsr.json, and every exempt file exists", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const licence = (JSON.parse(readFileSync(join(root, "jsr.json"), "utf8")) as { license: string }).license;
  return readFileSync(join(root, "LICENSE"), "utf8").includes(HEADER[0]) && HEADER[1] === `SPDX-License-Identifier: ${licence}` &&
    Object.keys(EXEMPT).every((f) => readFileSync(join(root, f), "utf8").length > 0);
});
// ── check-lint-canary.ts ─────────────────────────────────────────────────────────────────────
const report = (change: (m: { ruleId: string; severity: number; line: number }) => object | null) =>
  JSON.stringify([{ messages: CANARIES.map(([ruleId], i) => change({ ruleId, severity: 2, line: i + 1 })).filter((m) => m !== null) }]);
test("lint canary: every rule as an error on its line is a pass; a missing one, a warning or another line is named", () =>
  silent(report((m) => m)).length === 0 && silent(report((m) => (m.ruleId === "eqeqeq" ? null : m))).join() === "eqeqeq" &&
  silent(report((m) => (m.ruleId === "no-var" ? { ...m, severity: 1 } : m))).join() === "no-var" &&
  silent(report((m) => (m.ruleId === "no-var" ? { ...m, line: 99 } : m))).join() === "no-var" && silent("[]").length === CANARIES.length);
test("lint canary: this project's bunfig.toml passes; with one rule off, or no file, it fails and names what is silent", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const config = readFileSync(join(root, "bunfig.toml"), "utf8");
  const d = scratch();
  const absent = canaryCheck(d).join("\n");
  writeFileSync(join(d, "bunfig.toml"), config.replace(/^"no-var" = "error"$/m, '"no-var" = "off"'));
  const off = canaryCheck(d);
  return canaryCheck(root).length === 0 && ["eqeqeq", "require-await", "no-restricted-globals", "no-empty-function"].every((r) => absent.includes(r)) &&
    off.length === 1 && (off[0] as string).startsWith("no-var did not fire");
});
test("lint canary: a Bun without the linter, or none, is refused by name", () =>
  ["1.5.0", "1.5.1-canary.1", "1.10.0", "2.0.0"].every((v) => tooOld(v) === null) &&
  ["1.4.5", "1.0.0", "0.9.9"].every((v) => (tooOld(v) ?? "").endsWith(`found Bun ${v}`)) && (tooOld("") ?? "").endsWith("found no Bun"));
test("lint canary: it runs before `bun lint` in the lint script, so an old Bun never gets there", () => {
  const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8")) as { scripts: { lint: string } };
  return pkg.scripts.lint === "bun scripts/check-lint-canary.ts && bun lint --max-warnings 0 .";
});
// ── check-host.ts ────────────────────────────────────────────────────────────────────────────
const hits = (src: string) => violations("f.js", src).map((v) => v.replace(/^f\.js:\d+: /, "").replace(` outside ${HOST}`, "")).join();
test("host: each way of reaching the system is named", () =>
  hits("const p = process.argv;") === "process" && hits("if (globalThis.process) x();") === "process" &&
  hits("Deno.readFile(p);") === "Deno" && hits("Bun.file(p);") === "Bun" && hits("const x = require('y');") === "require()" &&
  hits("const r = await fetch(url);") === "a fetch call" && hits("globalThis.fetch(u)") === "a fetch call");
test("host: a runtime module import is caught on its own line, static or dynamic, any quote", () =>
  hits('import { readFileSync } from "node:fs";\nconst t = readFileSync(p);') === "a runtime module import" &&
  hits("const { readFile } = await import('node:fs/promises');") === "a runtime module import" &&
  hits("import os from `node:os`;") === "a runtime module import" && hits('import x from "bun";') === "a runtime module import" &&
  hits('import { parseWit } from "./wit-parser.js";') === "");
test("host: comments and string contents are not code", () =>
  hits(["// process.exit, fetch(x), Deno, Bun, require(y), from \"node:fs\"", "/* import(\"node:fs\")", " fetch(u) */",
    "const m = \"process and fetch(x), node:fs is a module\"; const t = `Deno.x and Bun`;"].join("\n")) === "");
test("host: a method or property of that name is not the global", () =>
  hits("this.process(x); obj.fetch(u); a.Deno; my_fetch(u); prefetch(u); subprocess;") === "");
test("host: code after a string on the same line is still read", () => hits('const s = "ok"; process.exit(1);') === "process");
test("host: line numbers survive blanked comments", () => violations("f.js", "/* a\n b */\n\nfetch(u);")[0] === `f.js:4: a fetch call outside ${HOST}`);
test("host: codeOnly keeps length and newlines", () => {
  const src = "a /* x\ny */ b // c\n'd\\'e' `f\ng`";
  const out = codeOnly(src);
  return out.length === src.length && out.split("\n").length === src.split("\n").length && !/[xycdefg]/.test(out);
});
test("host: this repository's shipped files pass, and four are read", () => {
  const r = hostCheck(fileURLToPath(new URL("..", import.meta.url)));
  return r.problems.length === 0 && r.files.length === 4;
});
test("host: a package without host.js in its list, or with nothing to read, is a problem", () => {
  const d = scratch();
  writeFileSync(join(d, "jsr.json"), JSON.stringify({ publish: { include: ["a.js", "README.md"] } }));
  writeFileSync(join(d, "a.js"), "export const a = fetch;\nfetch(a);\n");
  const r = hostCheck(d).problems;
  writeFileSync(join(d, "jsr.json"), JSON.stringify({ publish: { include: ["host.js"] } }));
  writeFileSync(join(d, "host.js"), "fetch(1);\n");
  const empty = hostCheck(d).problems;
  return r.length === 2 && /host\.js is not in jsr\.json/.test(r[0] as string) && /a\.js:2: a fetch call/.test(r[1] as string) &&
    empty.length === 1 && /no shipped \.js file was read/.test(empty[0] as string);
});

test("privacy: arguments", () => {
  let threw = 0;
  for (const bad of [["--commits"], ["--what"], ["--commits", "--x"]]) {
    try {
      parseArgs(bad);
    } catch {
      threw++;
    }
  }
  return threw === 3 && parseArgs(["--commits", "v1..HEAD"]).commits === "v1..HEAD" && parseArgs([]).commits === undefined;
});

// ── check-licences.ts ────────────────────────────────────────────────────────────────────────
const inv = (packages: Record<string, string>): Inventory => ({ allow: ["MIT", "Apache-2.0"], packages, shipped: "", nonCode: {} });
const licences = (i: Inventory, locked: string[], installed: Record<string, string>, manifest: Record<string, unknown> = {}) =>
  licenceCheck(i, locked, (n) => installed[n] ?? null, manifest);
test("licences: every locked package recorded, allowed and as installed → no problem; uninstalled ones are named unread", () => {
  const r = licences(inv({ a: "MIT", b: "Apache-2.0", "b-linux": "Apache-2.0" }), ["a", "b", "b-linux"], { a: "MIT", b: "Apache-2.0" });
  return r.problems.length === 0 && r.unread.join() === "b-linux";
});
test("licences: a new dependency is a problem naming it", () =>
  /^c is in bun\.lock and not in licences\.json/.test(licences(inv({ a: "MIT" }), ["a", "c"], { a: "MIT", c: "MIT" }).problems[0] ?? ""));
test("licences: a licence that changed with a version bump is a problem", () =>
  /a: the installed package says "GPL-3\.0", licences\.json says "MIT"/.test(licences(inv({ a: "MIT" }), ["a"], { a: "GPL-3.0" }).problems[0] ?? ""));
test("licences: a recorded licence outside the allowed list is a problem, installed or not", () =>
  licences(inv({ a: "GPL-3.0", b: "GPL-3.0" }), ["a", "b"], { a: "GPL-3.0" }).problems.filter((p) => /is not in the allowed list/.test(p)).length === 2);
test("licences: an entry the lockfile no longer has is a problem", () =>
  /^gone is in licences\.json and no longer in bun\.lock/.test(licences(inv({ a: "MIT", gone: "MIT" }), ["a"], { a: "MIT" }).problems[0] ?? ""));
test("licences: a published manifest with a dependency is a problem", () =>
  /published manifest has "dependencies"/.test(licences(inv({ a: "MIT" }), ["a"], { a: "MIT" }, { dependencies: { x: "1" } }).problems[0] ?? ""));
test("licences: nothing installed at all is a problem, not a pass", () =>
  licences(inv({ a: "MIT" }), ["a"], {}).problems.some((p) => /no package is installed/.test(p)));
test("licences: the lockfile's package names are read, scoped ones included; an empty reading throws", () => {
  const lock = '{\n  "workspaces": { "": { "devDependencies": { "x": "1" } } },\n  "packages": {\n    "x": ["x@1.0.0", "", {}, "sha512-a"],\n\n    "@s/y-z": ["@s/y-z@2.0.0", "", {}, "sha512-b"],\n  }\n}\n';
  let threw = false;
  try {
    lockedPackages('{ "packages": {\n  }\n}');
  } catch {
    threw = true;
  }
  return lockedPackages(lock).join() === "@s/y-z,x" && threw;
});
test("licences: this repository's own inventory passes", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const inventory = JSON.parse(readFileSync(join(root, "licences.json"), "utf8")) as Inventory;
  const locked = lockedPackages(readFileSync(join(root, "bun.lock"), "utf8"));
  const r = licenceCheck(inventory, locked, (n) => installedLicence(root, n), {});
  return r.problems.length === 0 && locked.length - r.unread.length >= 4;
});

// ── host.js --self-check runs only as host.js ────────────────────────────────────────────────
{
  const run = (file: string, ...args: string[]) =>
    spawnSync(process.execPath, [...("deno" in process.versions ? ["run", "-A"] : []), file, ...args], { encoding: "utf8", timeout: 60_000 });
  const hostFile = fileURLToPath(new URL("../host.js", import.meta.url));
  const asHost = run(hostFile, "--self-check");
  test("host.js --self-check: runs, every line ok, exit 0", () =>
    asHost.status === 0 && asHost.stdout.includes("host self-check: passed") && !/^FAIL/m.test(asHost.stdout));
  // A bundler inlines host.js into an application's one entry file: the same code under another
  // name, run with the application's own --self-check flag, must NOT run this check or exit.
  const dir = scratch();
  const bundled = join(dir, "bundle.mjs");
  writeFileSync(bundled, `${readFileSync(hostFile, "utf8")}\nconsole.log("the application ran");\n`);
  const asBundle = run(bundled, "--self-check");
  test("host.js inlined into another entry file: its --self-check is the application's, not ours", () =>
    asBundle.status === 0 && asBundle.stdout.trim() === "the application ran");
  const noFlag = run(hostFile);
  test("host.js run without the flag does nothing", () => noFlag.status === 0 && noFlag.stdout === "");
}

// ── review-gate.ts on a repository; then its callers as processes ────────────────────────────
try {
  const work = scratch();
  const here = fileURLToPath(new URL(".", import.meta.url));
  mkdirSync(join(work, "cmem"));
  cpSync(here, join(work, "scripts"), { recursive: true });
  const manifest = (v: string) => `${JSON.stringify({ name: "@x/y", version: v }, null, 2)}\n`;
  writeFileSync(join(work, "jsr.json"), manifest("9.9.8"));
  writeFileSync(join(work, "README.md"), "# x\n");
  writeFileSync(join(work, "cmem", "notes.md"), "n\n");
  writeFileSync(join(work, ".gitignore"), `${ISSUES_FILE}\ndist/\n`);
  const issues = join(work, ISSUES_FILE);
  const bare = join(scratch(), "origin.git");
  const setup = [
    git(work, "init", "-q", "-b", "main"),
    git(work, "add", "-A"),
    git(work, "commit", "-q", "-m", "base"),
    git(work, "init", "-q", "--bare", bare),
    git(work, "remote", "add", "origin", bare),
    git(work, "push", "-q", "origin", "main"),
  ];
  test("scratch repository set up (git)", () => setup.every((r) => r.status === 0));
  const base = head(work);

  test("gate: no issues file", () => refusal(work, /review-issues\.md is missing/));
  writeFileSync(issues, "Review complete: none\n");
  test("gate: 'none'", () => refusal(work, /no review is complete/));
  writeFileSync(issues, `Review complete: ${"f".repeat(40)}\n`);
  test("gate: a commit this repository does not have", () => refusal(work, /is not in this repository/));
  writeFileSync(issues, `Review complete: ${base}\n`);
  test("gate: reviewed = HEAD passes", () => check(work).refusals.length === 0 && check(work).candidate === "HEAD");
  test("gate: git pointed elsewhere by the environment → refused, the variable named (every runtime)", () => {
    process.env.GIT_DIR = join(bare);
    try {
      return refusal(work, /GIT_DIR is set: git would read another repository/) && foreignGitVars().join() === "GIT_DIR";
    } finally {
      delete process.env.GIT_DIR;
    }
  });
  test("foreignGitVars: only the variables that redirect git, and only when set", () =>
    foreignGitVars({ GIT_DIR: "x", GIT_WORK_TREE: "", GIT_INDEX_FILE: "i", GIT_EDITOR: "e", PATH: "p" }).join() === "GIT_DIR,GIT_INDEX_FILE");

  writeFileSync(join(work, "cmem", "notes.md"), "n2\n");
  git(work, "commit", "-q", "-am", "memory only");
  test("gate: memory changed since the review passes", () => check(work).refusals.length === 0);
  writeFileSync(join(work, "jsr.json"), manifest("9.9.9"));
  git(work, "commit", "-q", "-am", "bump to v9.9.9");
  test("gate: under a bump commit the candidate is its parent, and jsr.json is not counted", () =>
    check(work).refusals.length === 0 && check(work).candidate === "HEAD~1");
  git(work, "reset", "-q", "--hard", "HEAD~1");
  writeFileSync(join(work, "jsr.json"), manifest("9.9.9"));
  git(work, "commit", "-q", "-am", "version by hand");
  test("gate: jsr.json changed in any other commit is unreviewed", () => refusal(work, /outside cmem\/: jsr\.json/));
  git(work, "reset", "-q", "--hard", "HEAD~1");
  writeFileSync(join(work, "README.md"), "# changed\n");
  git(work, "commit", "-q", "-am", "docs");
  test("gate: a shipped file changed since the review is named", () => refusal(work, /changed since the review .*outside cmem\/: README\.md/));
  const docs = head(work);
  git(work, "checkout", "-q", "-b", "side", base);
  test("gate: a reviewed commit that is not an ancestor", () => {
    writeFileSync(issues, `Review complete: ${docs}\n`);
    return refusal(work, /is not an ancestor/);
  });
  git(work, "checkout", "-q", "main");
  git(work, "reset", "-q", "--hard", base);

  // The callers. Each runs the review gate FIRST, so a scratch repository is enough to see the
  // refusal, and to see that it is THIS refusal: no report, no stack trace, nothing written.
  const runtime = (file: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
    spawnSync(process.execPath, [...("deno" in process.versions ? ["run", "-A"] : []), file, ...args], {
      cwd: work,
      encoding: "utf8",
      timeout: 120_000,
      env: { ...gitEnv(), ...env },
    });
  const version = () => (JSON.parse(readFileSync(join(work, "jsr.json"), "utf8")) as { version: string }).version;
  writeFileSync(issues, "Review complete: none\n");
  for (const [level, next] of [["patch", "9.9.9"], ["minor", "9.10.0"], ["major", "10.0.0"]] as const) {
    const r = runtime(join(work, "scripts", "bump.ts"), [level]);
    const all = `${r.stdout}${r.stderr}`;
    test(`bump ${level}: no review → exit 1, the gate's refusal for ${next}, no report, no stack trace, no ✅`, () =>
      r.status === 1 && r.stderr.includes(`bump ${level} refused: ${next} is not ready for release (the review gate)`) &&
        r.stderr.includes("no review is complete") && !all.includes("compatibility gate against") && !/^\s+at /m.test(all) && !all.includes("✅"));
  }
  test("bump: nothing was written (jsr.json, the tree, the log)", () =>
    version() === "9.9.8" && git(work, "status", "--porcelain", "--untracked-files=all").stdout === "" && head(work) === base);
  for (const mode of [["--dry-run"], []]) {
    const r = runtime(join(work, "scripts", "release.ts"), mode, {
      RELEASE_REMOTE: "origin",
      RELEASE_SKIP_GATE: "1",
      JSR_API_URL: "http://127.0.0.1:9",
      NPM_REGISTRY_URL: "http://127.0.0.1:9",
    });
    test(`release ${mode[0] ?? "(the real run)"}: no review → exit 1, the gate's refusal, nothing pushed`, () =>
      r.status === 1 && r.stderr.includes("release refused: 9.9.8 is not ready (the review gate)") && r.stderr.includes("no review is complete") &&
        r.stderr.includes("nothing was pushed") && !/^\s+at /m.test(r.stderr) &&
        git(work, "ls-remote", "origin", "refs/heads/main").stdout.split(/\s+/)[0] === base);
  }
  // The npm digest and the working-copy drift it guards against (scripts/npm/digest.ts).
  const tiny = scratch();
  mkdirSync(join(tiny, "sub"));
  writeFileSync(join(tiny, "a.txt"), "a\n");
  writeFileSync(join(tiny, "sub", "b.txt"), "b");
  writeFileSync(join(tiny, "B.txt"), "x");
  test("digest: equals the Linux shell pipeline's (constant measured in Ubuntu, 2026-11-30)", () =>
    distDigest(tiny) === "31f6f2ccba4fc3866cfdb8e86e612d49d7b5d4ad7924383f8751fa17e16f2c20");
  test("digest: an empty folder is refused, not hashed", () => {
    try {
      distDigest(scratch());
      return false;
    } catch (e) {
      return /holds no file/.test((e as Error).message);
    }
  });
  writeFileSync(join(work, "jsr.json"), `${JSON.stringify({ name: "@x/y", version: "9.9.8", publish: { include: ["README.md"] } }, null, 2)}\n`);
  writeFileSync(join(work, "LICENSE"), "line one\nline two\n");
  writeFileSync(join(work, ".gitattributes"), "* text=auto eol=lf\n");
  git(work, "add", "-A");
  git(work, "commit", "-q", "-m", "licence");
  const licensed = head(work);
  test("drift: a clean working copy has none", () => driftFromGit(work).length === 0);
  writeFileSync(join(work, "LICENSE"), "line one\r\nline two\r\n");
  git(work, "add", "LICENSE"); // same blob after the eol filter: nothing staged, git now calls the file clean
  test("drift: CRLF in the working copy of an eol=lf file — git calls the tree clean, the drift names the file", () =>
    git(work, "status", "--porcelain", "--untracked-files=all").stdout === "" && driftFromGit(work).join() === "LICENSE");
  mkdirSync(join(work, "dist"));
  writeFileSync(join(work, "dist", "x"), "x");
  test("digest --check: a drifted shipped file is the refusal, before any digest is compared", () => /LICENSE is not what git holds/.test(mismatch(work, join(work, "dist")) ?? ""));
  writeFileSync(issues, `Review complete: ${licensed}\n`);
  const drifted = runtime(join(work, "scripts", "bump.ts"), ["patch"]);
  test("bump: a reviewed tree with a drifted shipped file → exit 1, the file named, nothing written", () =>
    drifted.status === 1 && drifted.stderr.includes("the working copy of LICENSE is not what git holds") && !/^\s+at /m.test(drifted.stderr) &&
      !`${drifted.stdout}${drifted.stderr}`.includes("✅") && version() === "9.9.8" && head(work) === licensed);
  writeFileSync(join(work, "LICENSE"), "line one\nline two\n");
  git(work, "add", "LICENSE"); // same blob after the eol filter: nothing staged, git now calls the file clean
  rmSync(join(work, "dist"), { recursive: true, force: true });
  test("digest --check: no record is a named refusal", () => {
    mkdirSync(join(work, "dist"));
    writeFileSync(join(work, "dist", "x"), "x");
    return mismatch(work, join(work, "dist")) === "npm-dist.sha256 is missing";
  });
  test("digest: written, then matched; one changed byte in dist/ is a mismatch", () => {
    const d = writeDigest(work, join(work, "dist"));
    const same = mismatch(work, join(work, "dist")) === null && "digest" in recordedDigest(work);
    writeFileSync(join(work, "dist", "x"), "y");
    const differs = /not the package the bump recorded/.test(mismatch(work, join(work, "dist")) ?? "");
    rmSync(join(work, "dist"), { recursive: true, force: true });
    rmSync(join(work, "npm-dist.sha256"));
    return /^[0-9a-f]{64}$/.test(d) && same && differs;
  });
  git(work, "reset", "-q", "--hard", licensed);
  writeFileSync(issues, "Review complete: none\n");

  const gate = runtime(join(work, "scripts", "review-gate.ts"), []);
  test("review-gate as a process: exit 1 and the refusal on stderr", () => gate.status === 1 && gate.stderr.includes("review gate:") && gate.stdout === "");
  writeFileSync(issues, `Review complete: ${licensed}\n`);
  const ok = runtime(join(work, "scripts", "review-gate.ts"), []);
  test("review-gate as a process: exit 0 and the ✓ line", () => ok.status === 0 && ok.stdout.includes("✓ review gate: HEAD is covered"));

  // ── regen-fixtures.ts: the copy into tests/ ────────────────────────────────────────────────
  const built = scratch();
  const kept = scratch();
  const listing = () => readdirSync(kept).sort().map((f) => `${f}=${readFileSync(join(kept, f), "utf8")}`).join(" ");
  writeFileSync(join(kept, "a.wasm"), "old");
  writeFileSync(join(kept, "a.wit"), "old");
  writeFileSync(join(built, "a.wasm"), "new");
  test("fixtures: a build that left one output out copies nothing, and names it", () => {
    let said = "";
    try {
      install(built, kept, ["a.wasm", "a.wit"]);
    } catch (e) {
      said = (e as Error).message;
    }
    return said === "the build left no a.wit: nothing was copied" && listing() === "a.wasm=old a.wit=old";
  });
  writeFileSync(join(built, "a.wit"), "");
  test("fixtures: an EMPTY output is a missing one", () => {
    let threw = false;
    try {
      install(built, kept, ["a.wasm", "a.wit"]);
    } catch {
      threw = true;
    }
    return threw && listing() === "a.wasm=old a.wit=old";
  });
  writeFileSync(join(built, "a.wit"), "new");
  test("fixtures: a whole build replaces every file and leaves no temporary name behind", () => {
    install(built, kept, ["a.wasm", "a.wit"]);
    return listing() === "a.wasm=new a.wit=new";
  });
  // A failure after the first file was replaced (in real use: a target held open by another
  // program). Made here by taking the second target's `.old` name with a non-empty folder, so
  // moving that target aside fails on every platform.
  writeFileSync(join(built, "a.wasm"), "newer");
  writeFileSync(join(built, "a.wit"), "newer");
  mkdirSync(join(kept, "a.wit.old"));
  writeFileSync(join(kept, "a.wit.old", "held"), "x");
  test("fixtures: a failure at the SECOND rename puts the first file back and leaves no copy", () => {
    let said = "";
    try {
      install(built, kept, ["a.wasm", "a.wit"]);
    } catch (e) {
      said = (e as Error).message;
    }
    const files = readdirSync(kept).sort().join(" ");
    const same = readFileSync(join(kept, "a.wasm"), "utf8") === "new" && readFileSync(join(kept, "a.wit"), "utf8") === "new";
    return /^the fixtures could not be replaced \(.+\); every file was put back as it was$/.test(said) && same && files === "a.wasm a.wit a.wit.old";
  });
  writeFileSync(join(built, "0new.wasm"), "newer");
  test("fixtures: a file that was NOT there before is taken away again when a later one fails", () => {
    let threw = false;
    try {
      install(built, kept, ["0new.wasm", "a.wasm", "a.wit"]);
    } catch {
      threw = true;
    }
    const same = readFileSync(join(kept, "a.wasm"), "utf8") === "new" && readFileSync(join(kept, "a.wit"), "utf8") === "new";
    return threw && same && readdirSync(kept).sort().join(" ") === "a.wasm a.wit a.wit.old";
  });
} finally {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
}

console.log(`gates self-test: ${passed} passed, ${failures.length} failed`);
if (failures.length > 0) {
  for (const f of failures) console.log(`  FAILED: ${f}`);
  process.exit(1);
}
