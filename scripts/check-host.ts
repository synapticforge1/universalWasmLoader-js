// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * The host gate (workspace letter H39, owner 2026-11-19): every call the shipped loader makes to
 * the system it runs on lives in ONE module, `host.js`. This fails when any other shipped `.js`
 * file reaches for a file system, a process, a runtime's own API or the network: an import of a
 * runtime module (`node:`, `bun`, `deno`), `process`, `Deno`, `Bun`, `require(`, or a call of `fetch`.
 *
 * Why it matters: what the loader computes is tested once per engine (JavaScriptCore, V8), not
 * once per operating system. That is only sound while nothing outside `host.js` can behave
 * differently from one OS to the next.
 *
 * Comments and string contents are not code and are not searched (`console.log → fd_write` in a
 * comment, "process" in a message). Web-standard globals (`URL`, `TextDecoder`, `WebAssembly`,
 * `AbortSignal`, `console`, `crypto`, `Date`) are the runtime's portable surface and are allowed.
 *
 * ```sh
 * bun run host            # the gate (in `bun run gate`)
 * bun run host:selfcheck  # host.js --self-check on this machine, on demand
 * ```
 *
 * Written on `node:` builtins only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { isEntry } from "./is-entry.ts";

/** The one module allowed to touch the system. */
export const HOST = "host.js";

/**
 * A module specifier names a runtime's own module: `from "node:fs"`, `import("node:url")`,
 * `require("fs")` is caught by the `require(` rule below. A specifier is a string, so this rule
 * reads the source with comments blanked but strings KEPT.
 */
const RUNTIME_MODULE = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'`](?:node|bun|deno|npm|jsr):?[^"'`]*["'`]/;

const FORBIDDEN: { what: string; re: RegExp }[] = [
  { what: "process", re: /(?<![\w$.])process\b|\bglobalThis\s*\.\s*process\b/ },
  { what: "Deno", re: /(?<![\w$.])Deno\b|\bglobalThis\s*\.\s*Deno\b/ },
  { what: "Bun", re: /(?<![\w$.])Bun\b|\bglobalThis\s*\.\s*Bun\b/ },
  { what: "require()", re: /(?<![\w$.])require\s*\(/ },
  { what: "a fetch call", re: /(?<![\w$.])fetch\s*\(|\bglobalThis\s*\.\s*fetch\b/ },
];

/**
 * `source` with comments and the contents of string and template literals blanked (newlines
 * kept, so line numbers hold). A small scanner, enough for this hand-written code: it knows
 * `//`, block comments, the three quote kinds and backslash escapes. A regular-expression
 * literal holding a quote would confuse it; none of the shipped files has one, and a confusion
 * can only HIDE less (it blanks to the end of a line or literal), which the self-test pins.
 */
export function codeOnly(source: string, keepStrings = false): string {
  let out = "";
  let i = 0;
  const n = source.length;
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  while (i < n) {
    const c = source[i] as string;
    const two = source.slice(i, i + 2);
    if (two === "//") {
      const end = source.indexOf("\n", i);
      const stop = end < 0 ? n : end;
      out += blank(source.slice(i, stop));
      i = stop;
    } else if (two === "/*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end < 0 ? n : end + 2;
      out += blank(source.slice(i, stop));
      i = stop;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n && source[j] !== c) {
        if (source[j] === "\\") j++;
        else if (c !== "`" && source[j] === "\n") break; // an unterminated quote ends at its line
        j++;
      }
      const inner = source.slice(i + 1, Math.min(j, n));
      out += c + (keepStrings ? inner : blank(inner)) + (j < n && source[j] === c ? c : "");
      i = Math.min(j + 1, n);
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** What `source` (a shipped file other than the host module) reaches for, with line numbers. */
export function violations(name: string, source: string): string[] {
  const found: string[] = [];
  const withStrings = codeOnly(source, true).split("\n");
  codeOnly(source).split("\n").forEach((line, i) => {
    if (RUNTIME_MODULE.test(withStrings[i] ?? "")) found.push(`${name}:${i + 1}: a runtime module import outside ${HOST}`);
    for (const { what, re } of FORBIDDEN) if (re.test(line)) found.push(`${name}:${i + 1}: ${what} outside ${HOST}`);
  });
  return found;
}

/** Every violation in the shipped `.js` files of the package at `root`. */
export function check(root: string): { files: string[]; problems: string[] } {
  const jsr = JSON.parse(readFileSync(join(root, "jsr.json"), "utf8")) as { publish?: { include?: string[] } };
  const shipped = (jsr.publish?.include ?? []).filter((f) => f.endsWith(".js"));
  const problems: string[] = [];
  if (!shipped.includes(HOST)) problems.push(`${HOST} is not in jsr.json publish.include: the system calls have no home`);
  const files = shipped.filter((f) => f !== HOST);
  if (files.length === 0) problems.push("no shipped .js file was read: the listing is broken");
  for (const f of files) problems.push(...violations(f, readFileSync(join(root, f), "utf8")));
  return { files, problems };
}

if (isEntry(import.meta.url)) {
  const result = check(fileURLToPath(new URL("..", import.meta.url)));
  if (result.problems.length > 0) {
    for (const p of result.problems) console.error(`❌ host gate: ${p}`);
    process.exit(1);
  }
  console.log(`✓ host gate: ${result.files.length} shipped files (${result.files.join(", ")}) make no system call; only ${HOST} does`);
}
