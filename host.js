// @ts-self-types="./host.d.ts"
// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * Every call this loader makes to the system it runs on, in one place (workspace letter H39,
 * owner 2026-11-19: "all of the OS/platform specifics lives in one place"). Two calls: reading a
 * `file:` URL from disk, and fetching any other URL. Nothing else in the package touches a file
 * system, a network or a process, and `bun run host` (`scripts/check-host.ts`) fails if another
 * shipped file starts to.
 *
 * What the loader computes is tested per ENGINE (JavaScriptCore on Bun; V8 on Node and Deno).
 * What differs per OPERATING SYSTEM can only be here, so this module carries a self-check that
 * tries its operations on the machine it runs on, only when asked:
 *
 * ```sh
 * bun host.js --self-check      # or: node host.js --self-check, deno run -A host.js --self-check
 * ```
 *
 * It writes one small file in the system temp folder, reads it back through {@link readFileUrl},
 * and removes it. It makes no network request.
 *
 * This file is `host.js`, not the `host.ts` the letter names: the package is hand-written
 * JavaScript with `.d.ts` files and no build step, and it must load as it is in a browser.
 *
 * @module
 */

/**
 * Read a `file:` URL from disk where the host has a file system (Node, Bun, Deno).
 * Node's `fetch` rejects `file:` URLs, so they cannot go through `fetch` there.
 * `node:fs/promises` is imported only here, when a `file:` URL is actually read,
 * so the module still loads in a browser.
 *
 * Returns `undefined` when the URL is not a `file:` URL or the host has no
 * `process` (a browser), so the caller falls back to {@link fetchUrl}. Returns `null`
 * when the file does not exist (the `fetch` 404 equivalent); any other read
 * error is thrown.
 * @param {URL} url
 * @returns {Promise<Uint8Array<ArrayBuffer> | null | undefined>}
 */
export async function readFileUrl(url) {
  if (url.protocol !== "file:" || typeof globalThis.process === "undefined") return undefined;
  // A `file:` URL that names a HOST (`file://server/share/m.wasm`) is a network path: on Windows
  // reading it opens an SMB connection to that host, with the user's credentials offered. A
  // loader given a URL by its caller must not reach out that way; it is refused by name.
  if (url.hostname !== "" && url.hostname !== "localhost") {
    throw new Error(`a file: URL naming a host is not read (${url.hostname}): only local files`);
  }
  // The same network path can be spelled with an EMPTY host: `file://///host/share/m.wasm` and
  // `file:///\\host\share\m.wasm` both parse to a path that begins `//host/`, which a runtime may
  // hand to the system as `\\host\share`. So the path is judged as well as the host, twice: as
  // the URL spells it, and as the runtime turns it into a file name.
  const { fileURLToPath } = await import("node:url");
  // A URL the runtime cannot turn into a file name at all (Deno drops the extra slashes and then
  // finds no drive) is refused here too, by name, before anything is opened.
  /** @type {string} */
  let name;
  try {
    name = fileURLToPath(url);
  } catch (e) {
    throw new Error(`a file: URL that names no local file is not read (${e instanceof Error ? e.message : String(e)})`, { cause: e });
  }
  if (url.pathname.startsWith("//") || /^[\\/]{2}/.test(name)) {
    throw new Error("a file: URL whose path names a host is not read: only local files");
  }
  // Only a regular file is read. A device or a pipe is refused before a byte is read: `/dev/zero`
  // never ends (a read of it grows until memory runs out), `/dev/stdin`, a FIFO and Windows' `CON`
  // wait for input that may never come, and a local file has no time limit (SPEC §11). Judged on
  // the name first, then again on the open file. The open itself does not wait: a FIFO put in
  // the name's place between the two would block a plain open until a writer came (seen, under
  // Linux, after 620 swaps), so it is opened non-blocking where the system has the flag (Windows
  // has no FIFOs and no flag) and then refused by the second judgement.
  const { open, stat } = await import("node:fs/promises");
  const { constants } = await import("node:fs");
  const notAFile = () => new Error("not a regular file (a folder, a device or a pipe): only files are read");
  /** @param {unknown} e */
  const absent = (e) => /** @type {{ code?: string }} */ (e)?.code === "ENOENT";
  try {
    if (!(await stat(url)).isFile()) throw notAFile();
  } catch (e) {
    if (absent(e)) return null;
    throw e;
  }
  let file;
  try {
    file = await open(url, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch (e) {
    if (absent(e)) return null; // removed between the two: as absent as it would have been before
    throw e;
  }
  try {
    if (!(await file.stat()).isFile()) throw notAFile();
    return new Uint8Array(await file.readFile());
  } finally {
    await file.close();
  }
}

/**
 * The one network call: the runtime's own `fetch`, with the caller's signal (the loader's time
 * limit and abort handling stay in the loader, which decides what a failure means).
 * @param {URL} url
 * @param {AbortSignal | null} signal
 * @returns {Promise<Response>}
 */
export function fetchUrl(url, signal) {
  return fetch(url, { signal });
}

/**
 * Try this module's file operation on the machine it runs on and report what fails. Writes one
 * file in the system temp folder (a name with a space and a non-ASCII letter), reads it back,
 * reads a missing file and a folder, and removes what it wrote. No network request.
 * @returns {Promise<{ ok: boolean, lines: string[] }>} `ok` is false when any check failed; one line per check.
 */
export async function selfCheck() {
  /** @type {string[]} */
  const lines = [];
  let ok = true;
  /** @param {boolean} pass @param {string} what */
  const say = (pass, what) => {
    if (!pass) ok = false;
    lines.push(`${pass ? "ok  " : "FAIL"} ${what}`);
  };
  if (typeof globalThis.process === "undefined") {
    return { ok: true, lines: ["ok   no file system here (a browser): files are fetched, nothing to check"] };
  }
  const { mkdtemp, writeFile, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { pathToFileURL } = await import("node:url");
  const dir = await mkdtemp(join(tmpdir(), "uwl-host-"));
  try {
    const file = join(dir, "self check é.bin");
    const bytes = new Uint8Array([0, 97, 115, 109, 255]);
    await writeFile(file, bytes);
    const back = await readFileUrl(pathToFileURL(file));
    say(back instanceof Uint8Array && back.length === bytes.length && back.every((b, i) => b === bytes[i]),
      "a file whose name has a space and a non-ASCII letter is read back byte for byte");
    say((await readFileUrl(pathToFileURL(join(dir, "missing.bin")))) === null, "a missing file reads as null (the loader's 'not found')");
    let named = "";
    try {
      await readFileUrl(pathToFileURL(dir));
    } catch (e) {
      named = /** @type {{ code?: string }} */ (e)?.code ?? "an error";
    }
    say(named !== "", `reading a folder throws (${named || "it did not"}), it is not taken for a missing file`);
    say((await readFileUrl(new URL("https://example.invalid/x.wasm"))) === undefined, "a URL that is not file: is left to fetch (nothing was requested)");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const { existsSync } = await import("node:fs");
  say(!existsSync(dir), "the temp folder it wrote was removed");
  return { ok, lines };
}

/**
 * The command line: runs {@link selfCheck} only when THIS file, under its own name `host.js`, is
 * the program being run and `--self-check` was given. Never on import, and not when a bundler
 * has inlined this module into another file (no top-level `await` here either: a module with
 * one cannot be loaded by `require`).
 * @param {{ argv: string[], exit: (code: number) => void }} proc
 */
async function commandLine(proc) {
  const { fileURLToPath } = await import("node:url");
  const { realpathSync } = await import("node:fs");
  /** @param {string} p */
  const real = (p) => {
    try {
      return realpathSync(p).replace(/\\/g, "/").toLowerCase();
    } catch {
      return p.replace(/\\/g, "/").toLowerCase();
    }
  };
  const arg = proc.argv[1];
  const self = real(fileURLToPath(import.meta.url));
  // The file being run must be this file AND be named host.js. A bundler that inlines this
  // module into an application's single entry file makes `import.meta.url` that entry file: an
  // application run with its own `--self-check` flag then ran THIS check and exited.
  if (arg === undefined || self !== real(arg) || !self.endsWith("/host.js")) return;
  let result;
  try {
    result = await selfCheck();
  } catch (e) {
    result = { ok: false, lines: [`FAIL the self-check itself threw: ${/** @type {Error} */ (e)?.message ?? e}`] };
  }
  for (const line of result.lines) console.log(line);
  console.log(result.ok ? "host self-check: passed" : "host self-check: FAILED");
  proc.exit(result.ok ? 0 : 1);
}
const proc = globalThis.process;
if (proc !== undefined && Array.isArray(proc.argv) && proc.argv.includes("--self-check")) void commandLine(proc);
