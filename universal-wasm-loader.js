// @ts-self-types="./universal-wasm-loader.d.ts"
// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/**
 * A lightweight, zero-dependency WebAssembly loader.
 *
 * Loads a `.wasm` module like an ES import: it auto-detects the companion `.wit`
 * file and applies the Canonical ABI (wasmtime) so the caller receives a typed
 * proxy keyed by the module's export names. If no `.wit` exists (absent on disk, or
 * HTTP 404 / 410), raw {@linkcode WebAssembly.Exports} are returned; any other `.wit`
 * failure throws (SPEC 4.0.0 §2). Works in Node.js 22.18+, Bun, Deno,
 * and modern browsers without any configuration.
 *
 * @example Basic usage
 * ```ts
 * import { wasmImport } from "@jrmarcum/universal-wasm-loader";
 *
 * const { greet, isEven } = await wasmImport("./mod.wasm");
 * greet("World"); // "Hello, World!"
 * ```
 *
 * @module
 */
/** @import { HostCallbacks, LoadOptions, ModuleExports } from "./universal-wasm-loader.js" */
import { parseWit } from "./wit-parser.js";
import { buildComponentImportEnv, buildComponentExportProxy } from "./abi.js";
import { buildWasiShim } from "./wasi.js";
// Reading a file and fetching a URL: the only calls to the system, both in host.js (letter H39).
import { fetchUrl, readFileUrl } from "./host.js";

/**
 * Call the reactor `_initialize` export once, if present (SPEC §10). `wasmtk modc`
 * libraries (and other reactor-shaped modules) export `_initialize` for one-time
 * setup that must run before any other export is called. No-op for command-style
 * or pure-data modules that don't export it.
 * @param {WebAssembly.Exports} rawExports
 */
function callInitialize(rawExports) {
  const init = rawExports._initialize;
  if (typeof init === "function") init();
}

/** The default per-fetch time limit (SPEC 4.0.0 §11). */
const DEFAULT_TIMEOUT_MS = 30_000;

/** For a failure that changes nothing: cancelling a body that is already gone. */
const ignore = () => undefined;

/** The longest delay a runtime's timer holds: 2^31 - 1 ms, about 24.8 days. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** The default size limit of a fetched `.wasm` body: 256 MiB (SPEC 4.1.0 §11.5). */
const DEFAULT_MAX_BYTES = 2 ** 28;

/** The fixed size limit of a fetched `.wit` body: 1 MiB (SPEC 4.1.0 §11.5). */
const MAX_WIT_BYTES = 2 ** 20;

/**
 * @typedef {{ timeoutMs: number, maxBytes: number, signal: AbortSignal | undefined }} Resolved
 */

/**
 * Validate the caller's options and fill in the defaults.
 * @param {LoadOptions | undefined} options
 * @returns {Resolved}
 */
function resolveOptions(options) {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (typeof timeoutMs !== "number" || Number.isNaN(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError(`wasmImport: options.timeoutMs must be a positive number or Infinity, got ${String(timeoutMs)}`);
  }
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES;
  // A count of bytes: a whole number (a fraction would only be shown, never reached).
  if (typeof maxBytes !== "number" || !(Number.isInteger(maxBytes) || maxBytes === Number.POSITIVE_INFINITY) || maxBytes <= 0) {
    throw new TypeError(`wasmImport: options.maxBytes must be a positive integer or Infinity, got ${String(maxBytes)}`);
  }
  const signal = options?.signal;
  if (signal !== undefined && (typeof signal !== "object" || signal === null || typeof signal.aborted !== "boolean")) {
    throw new TypeError("wasmImport: options.signal must be an AbortSignal");
  }
  return { timeoutMs, maxBytes, signal };
}

/**
 * Every error a size limit raised. A timeout or an abort that lands while the loader is still
 * stopping the read does not replace one: the first failure is the one reported (SPEC §11.5).
 * @type {WeakSet<Error>}
 */
const sizeErrors = new WeakSet();

/**
 * @param {URL} url
 * @param {number} max
 * @param {string} limitName what set the limit, for the message
 */
function sizeError(url, max, limitName) {
  const e = new Error(`wasmImport: ${url.href} is larger than the limit of ${max} bytes (${limitName})`);
  sizeErrors.add(e);
  return e;
}

/**
 * A body read that failed (a connection cut mid-body), as an error naming the URL.
 * @param {URL} url
 * @param {unknown} e
 */
function readError(url, e) {
  return new Error(`wasmImport: could not read the response from ${url.href}: ${/** @type {Error} */ (e)?.message ?? e}`, { cause: e });
}

/**
 * @typedef {{ over: Error | null, cut: Error | null, length: number | null }} BodyState
 *   `over`: the size error, if the limit was passed; `cut`: the read error, if the body broke
 *   off; `length`: the declared length of a body with no content coding, else `null`.
 */

/**
 * The body of `res`, as a stream that fails once more than `max` bytes have come through
 * (SPEC §11.5): the only bound on a body used to be the time limit, and a fast endless one is
 * gigabytes inside it. A `Content-Length` over the limit fails before a byte is read. `null`
 * when the response has no body stream (the caller reads it whole and checks the size after).
 * The failure is also kept in `state`, for a consumer that reports a stream error as its own.
 * @param {URL} url
 * @param {Response} res
 * @param {number} max
 * @param {string} limitName what set the limit, for the message
 * @param {BodyState} state
 * @returns {ReadableStream<Uint8Array> | null}
 */
function capped(url, res, max, limitName, state) {
  const tooBig = () => {
    state.over = sizeError(url, max, limitName);
    return state.over;
  };
  // Content-Length counts the bytes on the wire. With a content coding (gzip, br) those are not
  // the bytes the limit is on, so only an uncoded body is judged by its declared length; a
  // coded one is judged by counting, below. A length that is not a whole number is ignored.
  const coding = (res.headers.get("content-encoding") ?? "").trim().toLowerCase();
  const declared = Number(res.headers.get("content-length") ?? "");
  if ((coding === "" || coding === "identity") && res.headers.has("content-length") && Number.isSafeInteger(declared) && declared >= 0) {
    if (declared > max) {
      res.body?.cancel().catch(ignore);
      throw tooBig();
    }
    state.length = declared;
  }
  if (!res.body) return null;
  const reader = res.body.getReader();
  let seen = 0;
  return new ReadableStream({
    async pull(controller) {
      let chunk;
      try {
        chunk = await reader.read();
      } catch (e) {
        state.cut = readError(url, e);
        return controller.error(state.cut);
      }
      if (chunk.done) return controller.close();
      seen += chunk.value.byteLength;
      if (seen > max) {
        reader.cancel().catch(ignore);
        return controller.error(tooBig());
      }
      controller.enqueue(chunk.value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}

/**
 * The whole body of `res`, at most `max` bytes (SPEC §11.5). A read failure (a connection cut
 * mid-body) becomes an error naming the URL; a timeout or an abort still wins, in `fetchOnce`.
 *
 * Read straight from the counting stream into ONE buffer of our own (through
 * `new Response(stream).arrayBuffer()`, Bun and Deno held a second whole copy of the body:
 * measured, 96 MiB, +100 MiB). No piece the runtime hands over is kept past its read: Deno hands
 * each piece over as a view into a far larger buffer, so keeping a million 1-byte pieces kept
 * gigabytes. The buffer is the declared length when there is one, else it doubles, never past
 * the limit. Only a first piece that is the whole body (Bun hands one over) is used as it is.
 * @param {URL} url
 * @param {Response} res
 * @param {number} max
 * @param {string} limitName
 * @returns {Promise<Uint8Array<ArrayBuffer>>}
 */
async function bodyBytes(url, res, max, limitName) {
  /** @type {BodyState} */
  const state = { over: null, cut: null, length: null };
  const stream = capped(url, res, max, limitName, state);
  if (stream === null) {
    // No body stream to count while it arrives: read whole, then judged.
    let whole;
    try {
      whole = new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      throw readError(url, e);
    }
    if (whole.byteLength > max) throw sizeError(url, max, limitName);
    return whole;
  }
  const reader = stream.getReader();
  /** @type {Uint8Array | null} the first piece, used as it is while it is the only one */
  let first = null;
  /** @type {Uint8Array<ArrayBuffer>} our buffer, once a second piece arrives */
  let buf = new Uint8Array(0);
  let total = 0;
  /** Room for `need` bytes: the declared length if it holds them, else double, within the limit. */
  const room = (/** @type {number} */ need) => {
    if (need <= buf.byteLength) return;
    const size = state.length !== null && need <= state.length
      ? state.length
      : Math.max(need, Math.min(Math.max(buf.byteLength * 2, 1 << 16), max));
    const grown = new Uint8Array(size);
    grown.set(buf.subarray(0, total));
    buf = grown;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength === 0) continue; // an empty piece carries nothing
      if (total === 0 && first === null) {
        first = value;
        total = value.byteLength;
        continue;
      }
      if (first !== null) {
        // A second piece: from here on, our own buffer (the runtime's pieces are not kept).
        const held = first;
        first = null;
        total = 0;
        room(held.byteLength + value.byteLength);
        buf.set(held, 0);
        total = held.byteLength;
      } else {
        room(total + value.byteLength);
      }
      buf.set(value, total);
      total += value.byteLength;
    }
  } catch (e) {
    throw state.over ?? state.cut ?? readError(url, e);
  }
  if (first !== null) {
    // One piece is the whole body. A view into a far larger buffer is copied, so that buffer is
    // not held for as long as the caller keeps the bytes.
    return first.byteLength * 2 < first.buffer.byteLength
      ? first.slice()
      : /** @type {Uint8Array<ArrayBuffer>} */ (first);
  }
  return total === buf.byteLength ? buf : buf.subarray(0, total);
}

/**
 * The statusText is empty over HTTP/2.
 * @param {Response} res
 */
function httpStatus(res) {
  return res.statusText ? `${res.status} ${res.statusText}` : `${res.status}`;
}

/**
 * Fetch `url` once and hand the response to `use`, all under ONE time limit (request to the
 * last byte of the body) and the caller's signal. A timeout, an abort and a network error each
 * become an error naming the URL; an error thrown by `use` reaches the caller as it is.
 * @template T
 * @param {URL} url
 * @param {Resolved} opts
 * @param {(res: Response) => Promise<T>} use
 * @returns {Promise<T>}
 */
async function fetchOnce(url, opts, use) {
  if (opts.signal?.aborted) throw opts.signal.reason;
  // One controller per fetch, driven by a plain timer and by the caller's signal, both taken
  // down again in `finally`. Not `AbortSignal.timeout` + `AbortSignal.any`: on Node the first
  // refuses a fractional or a large delay (a raw RangeError, or a limit that fires at once),
  // and the second keeps every combined signal alive as long as a shared caller's signal lives.
  const controller = new AbortController();
  let timedOut = false;
  // A fractional limit rounds up. A limit no timer can hold (above 2^31 - 1 ms, about 24.8
  // days) is treated as no limit, like Infinity.
  const ms = Number.isFinite(opts.timeoutMs) && opts.timeoutMs <= MAX_TIMER_MS ? Math.ceil(opts.timeoutMs) : null;
  const timer = ms === null ? undefined : setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  /** @param {unknown} e */
  const why = (e) => {
    // The size limit was passed first: a timeout or abort while the read is being stopped
    // does not replace that error.
    if (e instanceof Error && sizeErrors.has(e)) return undefined;
    if (opts.signal?.aborted) return opts.signal.reason;
    if (timedOut) return new Error(`wasmImport: timed out after ${opts.timeoutMs} ms fetching ${url.href}`, { cause: e });
    return undefined;
  };
  try {
    let res;
    try {
      res = await fetchUrl(url, controller.signal);
    } catch (e) {
      throw why(e) ?? new Error(`wasmImport: could not fetch ${url.href}: ${/** @type {Error} */ (e)?.message ?? e}`, { cause: e });
    }
    try {
      return await use(res);
    } catch (e) {
      throw why(e) ?? e;
    }
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

/**
 * Read a local file through the host module, with any failure but "absent" turned into an error
 * that names the URL and the reason (SPEC §2): the runtime's own read error may name nothing.
 * @param {URL} url
 * @returns {Promise<Uint8Array<ArrayBuffer> | null | undefined>}
 */
async function readLocal(url) {
  try {
    return await readFileUrl(url);
  } catch (e) {
    throw new Error(`wasmImport: could not read ${url.href}: ${/** @type {Error} */ (e)?.message ?? e}`, { cause: e });
  }
}

/**
 * Instantiate a .wasm file from a URL, returning raw exports.
 * @param {URL} url
 * @param {WebAssembly.Imports} importObject
 * @param {Resolved} opts
 * @returns {Promise<WebAssembly.Exports>}
 */
async function instantiateWasm(url, importObject, opts) {
  const fileBytes = await readLocal(url);
  if (fileBytes === null) throw new Error(`wasmImport: file not found: ${url.href}`);
  if (fileBytes !== undefined) {
    const { instance } = await WebAssembly.instantiate(fileBytes, importObject);
    return instance.exports;
  }
  // One fetch. An HTTP error is reported as one; a compile or link error reaches the
  // caller as it is (never swallowed and retried).
  return fetchOnce(url, opts, async (response) => {
    if (!response.ok) {
      await response.body?.cancel().catch(ignore); // the error page is not downloaded
      throw new Error(`wasmImport: HTTP ${httpStatus(response)} for ${url.href}`);
    }
    // instantiateStreaming refuses any other Content-Type, so a server that sends
    // `.wasm` as e.g. application/octet-stream takes the arrayBuffer path instead.
    const mime = (response.headers.get("content-type") ?? "").replace(/;.*$/s, "").trim().toLowerCase();
    if (typeof WebAssembly.instantiateStreaming === "function" && mime === "application/wasm") {
      /** @type {BodyState} */
      const state = { over: null, cut: null, length: null };
      const stream = capped(url, response, opts.maxBytes, "options.maxBytes", state);
      // The same response, its body counted. A runtime reports the stream's failure as an error
      // of its own: the size error, or the read error naming the URL (as on the other path), is
      // the one the caller gets. A compile or link error reaches the caller as it is.
      const counted = stream === null ? response : new Response(stream, { status: response.status, headers: response.headers });
      try {
        const { instance } = await WebAssembly.instantiateStreaming(counted, importObject);
        return instance.exports;
      } catch (e) {
        throw state.over ?? state.cut ?? e;
      }
    }
    const bytes = await bodyBytes(url, response, opts.maxBytes, "options.maxBytes");
    const { instance } = await WebAssembly.instantiate(bytes, importObject);
    return instance.exports;
  });
}

/**
 * The companion `.wit` URL: the `.wasm` path's suffix replaced, query and fragment dropped.
 * `null` when the path does not end in `.wasm` (there is no companion name to look for).
 * @param {URL} wasmUrl
 * @returns {URL | null}
 */
function witUrlFor(wasmUrl) {
  if (!/\.wasm$/i.test(wasmUrl.pathname)) return null;
  const wit = new URL(wasmUrl.href);
  wit.pathname = wit.pathname.replace(/\.wasm$/i, ".wit");
  wit.search = "";
  wit.hash = "";
  return wit;
}

/**
 * Read the companion `.wit` (SPEC 4.0.0 §2). `null` ONLY when it is absent — no file on disk,
 * or HTTP 404 / 410 — which selects raw exports. Every other failure throws: another HTTP
 * status, a network error, a timeout, an unreadable file.
 * @param {URL | null} witUrl
 * @param {Resolved} opts
 * @returns {Promise<string | null>}
 */
async function readWit(witUrl, opts) {
  if (witUrl === null) return null;
  const bytes = await readLocal(witUrl);
  if (bytes !== undefined) return bytes === null ? null : new TextDecoder().decode(bytes);
  return fetchOnce(witUrl, opts, async (res) => {
    if (res.status === 404 || res.status === 410) {
      await res.body?.cancel().catch(ignore);
      return null;
    }
    if (!res.ok) {
      await res.body?.cancel().catch(ignore); // the error page is not downloaded
      throw new Error(`wasmImport: HTTP ${httpStatus(res)} for ${witUrl.href}`);
    }
    const bytes = await bodyBytes(witUrl, res, MAX_WIT_BYTES, "the fixed limit for a .wit");
    return new TextDecoder().decode(bytes);
  });
}

/**
 * Parse an optional `@N` version suffix from a wasm path string.
 * Returns the clean path and the requested version (or null if absent).
 * @param {string | URL} wasmPath
 * @returns {{ cleanPath: string, requestedVersion: string | null }} the version as its digits,
 *   leading zeros dropped: compared as text, so a number past 2^53 is not rounded into a match
 */
function parseVersionSuffix(wasmPath) {
  const raw = typeof wasmPath === "string" ? wasmPath : wasmPath.href;
  const atIdx = raw.lastIndexOf("@");
  if (atIdx !== -1) {
    const suffix = raw.slice(atIdx + 1);
    if (/^\d+$/.test(suffix)) {
      return { cleanPath: raw.slice(0, atIdx), requestedVersion: suffix.replace(/^0+(?=\d)/, "") };
    }
  }
  return { cleanPath: raw, requestedVersion: null };
}

/**
 * The URL of a `wasmPath` string. A Windows absolute path (`D:\dir\m.wasm`, `D:/dir/m.wasm`) is
 * a path, not a URL whose scheme is the drive letter; any other string is a URL reference,
 * resolved against this module (README, "Where your modules live").
 * @param {string} path
 * @returns {URL}
 */
function urlOf(path) {
  if (/^[A-Za-z]:[\\/]/.test(path)) {
    const escaped = path.replace(/\\/g, "/").replace(/%/g, "%25").replace(/#/g, "%23").replace(/\?/g, "%3F");
    return new URL(`file:///${escaped}`);
  }
  return new URL(path, import.meta.url);
}

/**
 * Assert that a loaded module's exported `version` global matches the requested version.
 * @param {WebAssembly.Exports} rawExports
 * @param {string} requestedVersion
 * @param {string} wasmPath
 */
function assertVersion(rawExports, requestedVersion, wasmPath) {
  const versionExport = /** @type {WebAssembly.Global|undefined} */ (rawExports.version);
  if (!versionExport || typeof versionExport.value !== "number") {
    throw new Error(
      `wasmImport: version @${requestedVersion} requested for "${wasmPath}" but the module does not export a "version" global`,
    );
  }
  if (String(versionExport.value) !== requestedVersion) {
    throw new Error(
      `wasmImport: version mismatch for "${wasmPath}" — requested @${requestedVersion}, module exports version ${versionExport.value}`,
    );
  }
}

/**
 * A universal WebAssembly loader that mimics ESM import behavior.
 * Works in Node.js 22.18+, Bun, Deno, and all modern browsers.
 *
 * Auto-detects the companion `.wit` file and applies the Canonical ABI.
 * If no `.wit` file exists (absent on disk, or HTTP 404 / 410), raw `WebAssembly.Exports`
 * are returned. Any other `.wit` failure throws, as do a `.wit` that does not parse, a WIT
 * import with no host callback, and a typed call with wrong arguments (SPEC 4.0.0).
 *
 * An optional `@N` version suffix on the path pins to a specific module
 * version, matching the C shared-library (SONAME) convention.
 *
 * ```js
 * // Destructure individual exports
 * const { greet, isEven } = await wasmImport("./mod.wasm");
 *
 * // Or use as a namespace
 * const m = await wasmImport("./mod.wasm");
 * m.greet("World");
 *
 * // Pin to a specific module version
 * const { greet } = await wasmImport("./mod.wasm@2");
 *
 * // With host import callbacks (flat, camelCase): one for every WIT import
 * const { scale } = await wasmImport("./mod.wasm", {
 *   envMul: (a, b) => a * b,
 *   envAdd: (a, b) => a + b,
 * });
 *
 * // A 5 s limit per fetch instead of the default 30 s
 * const m2 = await wasmImport("https://example.com/mod.wasm", {}, { timeoutMs: 5000 });
 * ```
 *
 * @param {string | URL} wasmPath - Path or URL to the .wasm file. Append `@N` to pin to a version.
 * @param {HostCallbacks} [hostCallbacks] - Host import callbacks keyed by camelCase WIT name.
 * @param {LoadOptions} [options] - Per-fetch time limit, size limit and an abort signal (SPEC §11).
 * @returns {Promise<WebAssembly.Exports | ModuleExports>}
 */
export async function wasmImport(wasmPath, hostCallbacks = {}, options = {}) {
  if (typeof wasmPath !== "string" && typeof (/** @type {{ href?: unknown } | null} */ (wasmPath)?.href) !== "string") {
    throw new TypeError(`wasmImport: wasmPath must be a string or a URL, got ${wasmPath === null ? "null" : typeof wasmPath}`);
  }
  const opts = resolveOptions(options);
  opts.signal?.throwIfAborted();
  const { cleanPath, requestedVersion } = parseVersionSuffix(wasmPath);
  // An empty path would resolve, as a URL reference, to the loader's own file.
  if (cleanPath.trim() === "") throw new TypeError("wasmImport: wasmPath is empty: it names no module");
  const wasmUrl = urlOf(cleanPath);
  // So would a reference that is only a query or a fragment (`?x`, `#x`): judged on the result,
  // whatever the spelling.
  const self = new URL(import.meta.url);
  // Compared as decoded text, so `%75niversal-wasm-loader.js` is the same file. Not compared
  // without case: a server's paths are case-sensitive, and folding them would refuse real modules.
  /** @param {string} p */
  const decoded = (p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p; // a malformed escape: compared as written
    }
  };
  if (wasmUrl.protocol === self.protocol && wasmUrl.host === self.host && decoded(wasmUrl.pathname) === decoded(self.pathname)) {
    throw new TypeError(`wasmImport: wasmPath ${JSON.stringify(cleanPath)} names no module: it resolves to the loader's own file`);
  }

  // WIT auto-detection: absent → raw exports; any other failure throws (SPEC §2).
  const witUrl = witUrlFor(wasmUrl);
  const witSrc = await readWit(witUrl, opts);

  // SPEC §10: always provide a minimal WASI-P1 shim so an I/O-using library
  // module (e.g. a `modc` library that calls `console.log` → `fd_write`)
  // instantiates even in a host with no native WASI. Unused import namespaces are
  // ignored by `WebAssembly.instantiate`, so pure-compute modules are unaffected.
  const wasiMemRef = { current: /** @type {WebAssembly.Memory | null} */ (null) };
  const wasi = buildWasiShim(wasiMemRef);

  if (witSrc === null) {
    const rawExports = await instantiateWasm(wasmUrl, { wasi_snapshot_preview1: wasi }, opts);
    wasiMemRef.current = /** @type {WebAssembly.Memory} */ (rawExports.memory) ?? null;
    callInitialize(rawExports); // SPEC §10
    if (requestedVersion !== null) assertVersion(rawExports, requestedVersion, cleanPath);
    return rawExports;
  }

  let parsed;
  try {
    parsed = parseWit(witSrc);
  } catch (e) {
    throw new Error(`wasmImport: invalid .wit ${/** @type {URL} */ (witUrl).href}: ${/** @type {Error} */ (e).message}`, { cause: e });
  }
  const { env, memRef } = buildComponentImportEnv(parsed.imports, hostCallbacks);
  /** @type {WebAssembly.Imports} */
  const imports = { wasi_snapshot_preview1: wasi };
  if (parsed.imports.length) imports.env = env;
  const rawExports = await instantiateWasm(wasmUrl, imports, opts);
  const mem = /** @type {WebAssembly.Memory | null} */ (rawExports.memory) ?? null;
  memRef.current = mem; // for env string-param decoding
  wasiMemRef.current = mem; // for the WASI shim
  callInitialize(rawExports); // SPEC §10
  if (requestedVersion !== null) assertVersion(rawExports, requestedVersion, cleanPath);
  return buildComponentExportProxy(parsed.exports, rawExports);
}

/**
 * Create a singleton accessor that loads the WASM instance on the first call and
 * caches it. Subsequent calls return the same instance immediately.
 *
 * Appropriate for CLI tools and bounded-call scenarios where memory growth under
 * a bump allocator is not a concern.
 *
 * ```js
 * const getMod = createSingleton("./mod.wasm@2");
 * const { greet } = await getMod();   // loads on first call, version verified
 * const same = await getMod();        // returns cached instance
 * ```
 *
 * @param {string | URL} wasmPath
 * @param {HostCallbacks} [hostCallbacks]
 * @param {LoadOptions} [options]
 * @returns {() => Promise<WebAssembly.Exports | ModuleExports>}
 */
export function createSingleton(wasmPath, hostCallbacks = {}, options = {}) {
  /** @type {Promise<WebAssembly.Exports | ModuleExports> | null} */
  let _promise = null;
  return () => {
    if (!_promise) {
      const load = wasmImport(wasmPath, hostCallbacks, options);
      _promise = load;
      // A FAILED load is not kept: the next call tries again. (Kept, one network blip or one
      // timeout disabled the singleton until the process restarted.)
      load.catch(() => {
        if (_promise === load) _promise = null;
      });
    }
    return _promise;
  };
}

/**
 * A pool of pre-instantiated WASM instances for concurrent or high-throughput scenarios.
 *
 * Manages acquire/release semantics so no two concurrent callers share the same instance.
 * Use `run()` for an atomic checkout-call-release pattern.
 *
 * Appropriate for servers and loop-intensive workloads where distributing memory pressure
 * across multiple independent linear memories improves longevity under bump allocators.
 *
 * ```js
 * const pool = new InstancePool("./mod.wasm@2", {}, 4);
 * const result = await pool.run(mod => mod.compute(42));
 * ```
 */
export class InstancePool {
  /**
   * @param {string | URL} wasmPath
   * @param {HostCallbacks} [hostCallbacks]
   * @param {number} [size] - Number of instances to maintain. Default: 4.
   * @param {LoadOptions} [options] - Load options applied to every instance.
   */
  constructor(wasmPath, hostCallbacks = {}, size = 4, options = {}) {
    if (!Number.isInteger(size) || size < 1) {
      throw new TypeError(`InstancePool: size must be a positive integer, got ${String(size)}`);
    }
    /** The instances handed out and not yet released. @type {Set<WebAssembly.Exports | ModuleExports>} */
    this._out = new Set();
    this._wasmPath = wasmPath;
    this._hostCallbacks = hostCallbacks;
    this._size = size;
    this._options = options;
    /** @type {Promise<void>|null} */
    this._initPromise = null;
    /** @type {Array<WebAssembly.Exports | ModuleExports>} */
    this._available = [];
    /** @type {Array<(inst: WebAssembly.Exports | ModuleExports) => void>} */
    this._waiters = [];
  }

  /** @returns {Promise<void>} */
  _ensureInit() {
    if (!this._initPromise) {
      const init = Promise.all(
        Array.from({ length: this._size }, () => wasmImport(this._wasmPath, this._hostCallbacks, this._options)),
      ).then(instances => { this._available = [...instances]; });
      this._initPromise = init;
      // A FAILED initialization is not kept: the next acquire() tries again.
      init.catch(() => {
        if (this._initPromise === init) this._initPromise = null;
      });
    }
    return this._initPromise;
  }

  /**
   * Acquire an available instance. Resolves immediately if one is free; otherwise
   * waits until a concurrent caller releases one.
   * @returns {Promise<WebAssembly.Exports | ModuleExports>}
   */
  async acquire() {
    await this._ensureInit();
    const free = this._available.pop();
    if (free !== undefined) {
      this._out.add(free);
      return free;
    }
    return new Promise(resolve => this._waiters.push(resolve));
  }

  /**
   * Release an instance back to the pool. Releasing an instance that is not checked out (a
   * second release, or an object the pool never handed out) does nothing: counted twice, one
   * instance would be given to two callers at once.
   * @param {WebAssembly.Exports | ModuleExports} instance
   */
  release(instance) {
    if (!this._out.has(instance)) return;
    const waiter = this._waiters.shift();
    if (waiter !== undefined) {
      waiter(instance); // it stays checked out, now by the waiter
    } else {
      this._out.delete(instance);
      this._available.push(instance);
    }
  }

  /**
   * Atomically acquire an instance, call `fn` with it, then release it.
   * The instance is released even if `fn` throws.
   * @template T
   * @param {(instance: WebAssembly.Exports | ModuleExports) => T | Promise<T>} fn
   * @returns {Promise<T>}
   */
  async run(fn) {
    const instance = await this.acquire();
    try {
      return await fn(instance);
    } finally {
      this.release(instance);
    }
  }
}
