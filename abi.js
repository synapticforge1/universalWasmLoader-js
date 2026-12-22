// @ts-self-types="./abi.d.ts"
// Copyright (c) 2026 Jon Marcum
// SPDX-License-Identifier: MIT
/** @import { WitFunc } from "./wit-parser.js" */

/**
 * A value crossing the WebAssembly boundary: `number` for i32 / f32 / f64, `bigint` for i64.
 * @typedef {number | bigint} WasmValue
 */

const _enc = new TextEncoder();
const _dec = new TextDecoder();

const S32_MIN = -(2 ** 31);
const S32_MAX = 2 ** 31 - 1;
const S64_MIN = -(2n ** 63n);
const S64_MAX = 2n ** 63n - 1n;

/**
 * What a typed-call argument of WIT type `type` must be, or `null` when `v` is one (SPEC 4.0.0
 * §4: arguments are checked, never coerced).
 * @param {WitFunc["params"][number]["type"]} type
 * @param {unknown} v
 * @returns {string | null}
 */
function argProblem(type, v) {
  switch (type) {
    case "s32":
      return typeof v === "number" && Number.isInteger(v) && v >= S32_MIN && v <= S32_MAX
        ? null
        : "an integer number in [-2147483648, 2147483647]";
    case "s64":
      return typeof v === "bigint" && v >= S64_MIN && v <= S64_MAX ? null : "a bigint in [-2^63, 2^63 - 1]";
    case "f32":
    case "f64":
      return typeof v === "number" ? null : "a number";
    case "bool":
      return typeof v === "boolean" ? null : "a boolean";
    case "string":
      return typeof v === "string" ? null : "a string";
  }
}

/**
 * A rejected value, for an error message. A long one, of any kind, is cut: the message says what
 * KIND of value was wrong, and must not carry a whole document (or a secret) into the caller's
 * logs. A `Date` is shown in UTC (ISO 8601): its own text names the machine's time zone.
 * @param {unknown} v
 */
function showValue(v) {
  if (typeof v === "string") {
    return v.length > 80 ? `${JSON.stringify(v.slice(0, 80))}… (a string of ${v.length} characters)` : JSON.stringify(v);
  }
  const kind = v === null ? "null" : typeof v;
  /** @type {string} */
  let text;
  try {
    if (v instanceof Date) text = Number.isNaN(v.getTime()) ? "Invalid Date" : v.toISOString();
    else text = typeof v === "bigint" ? `${v}n` : typeof v === "symbol" ? v.toString() : String(v);
  } catch {
    // An object with no way to become a string (no prototype, a throwing toString).
    return `a value that cannot be shown (${kind})`;
  }
  // Every kind is cut, not only strings: an array of five thousand strings made a 54,000-character message.
  if (text.length > 80) text = `${text.slice(0, 80)}… (${text.length} characters)`;
  return typeof v === "bigint" || typeof v === "symbol" ? text : `${text} (${kind})`;
}

/**
 * The bytes `[ptr, ptr + len)` of a module's memory. A pointer and a length that come from the
 * module are never trusted: outside the memory they are a named `RangeError`, not a clamped or
 * wrapped view (an i32 the module meant as unsigned arrives negative; `>>> 0` reads it back).
 * @param {ArrayBufferLike} buffer
 * @param {number} ptr
 * @param {number} len
 * @param {string} what - who gave the pointer, for the message
 * @returns {Uint8Array}
 */
function guestBytes(buffer, ptr, len, what) {
  const p = ptr >>> 0;
  const n = len >>> 0;
  if (p + n > buffer.byteLength) {
    throw new RangeError(`wasmImport: ${what}: bytes [${p}, ${p + n}) are outside the module's ${buffer.byteLength}-byte memory`);
  }
  return new Uint8Array(buffer, p, n);
}

/** @param {WitFunc} fn */
function signature(fn) {
  return `${fn.tsName}(${fn.params.map((p) => `${p.name}: ${p.type}`).join(", ")})`;
}

/**
 * Check a host callback's return value against its WIT import's result and encode it for WASM
 * (SPEC 4.0.0 §4: the argument rules in reverse, nothing coerced). A void import ignores the
 * value; a Promise is refused for every import, since WASM cannot await it.
 * @param {WitFunc} fn
 * @param {unknown} ret
 * @returns {WasmValue | undefined}
 */
function encodeCallbackResult(fn, ret) {
  const label = () => `host callback ${fn.tsName} (WIT import "${fn.name}"${fn.result ? ` -> ${fn.result}` : ""})`;
  if (typeof (/** @type {{ then?: unknown }} */ (ret)?.then) === "function") {
    throw new TypeError(`wasmImport: ${label()} returned a Promise; host callbacks must be synchronous (WASM cannot await)`);
  }
  if (fn.result === null) return undefined;
  const expected = argProblem(fn.result, ret);
  if (expected !== null) throw new TypeError(`wasmImport: ${label()} returned ${showValue(ret)}; expected ${expected}`);
  if (fn.result === "bool") return ret ? 1 : 0;
  return /** @type {WasmValue} */ (ret);
}

/**
 * Build the WASM `env` import object for the Canonical ABI (wasmtime) profile.
 *
 * Returns `{ env, memRef }`. After WASM instantiation, set `memRef.current`
 * to `instance.exports.memory` so that string-param imports can decode
 * from linear memory.
 *
 * Every WIT import needs a callback: a missing one throws here, at load time, naming all of
 * them (SPEC 4.0.0 §4) — never a silent `0` when the module calls it. An import with a `string`
 * result is refused here too: returning a string to WASM is not implemented. A callback's
 * return value is checked against the WIT result when the module calls it.
 *
 * @param {WitFunc[]} importFuncs
 * @param {Record<string, (...args: unknown[]) => unknown> | undefined} userCallbacks - keyed by camelCase tsName
 * @returns {{ env: Record<string, (...args: WasmValue[]) => unknown>, memRef: { current: WebAssembly.Memory | null } }}
 */
export function buildComponentImportEnv(importFuncs, userCallbacks) {
  // An OWN property only: `toString`, `constructor` and `valueOf` are functions on every object,
  // and a WIT import of that name with no callback must fail the load like any other.
  /** @param {WitFunc} fn */
  const own = (fn) =>
    userCallbacks !== null && typeof userCallbacks === "object" && Object.hasOwn(userCallbacks, fn.tsName) ? userCallbacks[fn.tsName] : undefined;
  const missing = importFuncs.filter((fn) => typeof own(fn) !== "function");
  if (missing.length > 0) {
    const names = missing.map((fn) => `${fn.tsName} (WIT "${fn.name}")`).join(", ");
    throw new Error(`wasmImport: no host callback for WIT import${missing.length > 1 ? "s" : ""}: ${names}`);
  }
  const stringResult = importFuncs.filter((fn) => fn.result === "string");
  if (stringResult.length > 0) {
    const names = stringResult.map((fn) => `${fn.tsName} (WIT "${fn.name}")`).join(", ");
    throw new Error(`wasmImport: a WIT import returning a string is not supported: ${names}`);
  }

  const memRef = { current: /** @type {WebAssembly.Memory|null} */ (null) };
  // No prototype: a module importing `env.constructor` that the `.wit` does not declare must fail
  // to link, not bind `Object.prototype.constructor`.
  /** @type {Record<string, (...args: WasmValue[]) => unknown>} */
  const env = Object.create(null);

  for (const fn of importFuncs) {
    const wasmKey = fn.name.replace(/-/g, "_");
    const cb = /** @type {(...args: unknown[]) => unknown} */ (own(fn));
    const params = fn.params;
    const hasStrParam = params.some(p => p.type === "string");

    if (hasStrParam) {
      env[wasmKey] = (...rawArgs) => {
        if (memRef.current === null) {
          throw new Error(
            `wasmImport: import "${fn.name}" received a string before the module's memory was ` +
              "available (the module exports no `memory`, or calls it from its start function)",
          );
        }
        const buffer = memRef.current.buffer;
        /** @type {unknown[]} */
        const jsArgs = [];
        let i = 0;
        for (const p of params) {
          if (p.type === "string") {
            // A string arrives as two i32s: (ptr, len).
            const ptr = /** @type {number} */ (rawArgs[i++]);
            const len = /** @type {number} */ (rawArgs[i++]);
            jsArgs.push(_dec.decode(guestBytes(buffer, ptr, len, `import "${fn.name}", string parameter ${p.name}`)));
          } else if (p.type === "bool") {
            jsArgs.push(rawArgs[i++] !== 0);
          } else {
            jsArgs.push(rawArgs[i++]);
          }
        }
        return encodeCallbackResult(fn, cb(...jsArgs));
      };
    } else {
      env[wasmKey] = (...rawArgs) => {
        const jsArgs = rawArgs.map((v, idx) => {
          const p = params[idx];
          if (!p) return v;
          return p.type === "bool" ? v !== 0 : v;
        });
        return encodeCallbackResult(fn, cb(...jsArgs));
      };
    }
  }

  return { env, memRef };
}

/**
 * Build a typed JS proxy over raw WASM exports using the Canonical ABI (wasmtime) profile.
 * Requires the WASM module to export `cabi_realloc`.
 *
 * A WIT export the module does not export throws here, at load time. Each typed call checks
 * its arguments against the WIT signature and throws a `TypeError` on a wrong count or kind
 * (SPEC 4.0.0 §4): nothing is coerced.
 *
 * @param {WitFunc[]} exportFuncs
 * @param {WebAssembly.Exports} rawExports
 * @returns {Record<string, (...args: unknown[]) => unknown>}
 */
export function buildComponentExportProxy(exportFuncs, rawExports) {
  const exp = /** @type {Record<string,unknown>} */ (rawExports);
  const mem = /** @type {WebAssembly.Memory} */ (exp.memory);
  const cabiRealloc = /** @type {(origPtr:number,origLen:number,align:number,newLen:number)=>number} */ (exp.cabi_realloc);

  const absent = exportFuncs.filter((fn) => typeof exp[fn.tsName] !== "function");
  if (absent.length > 0) {
    const names = absent.map((fn) => `${fn.tsName} (WIT "${fn.name}")`).join(", ");
    throw new Error(`wasmImport: the .wit declares export${absent.length > 1 ? "s" : ""} the module does not export: ${names}`);
  }
  // A string crosses through the module's memory, and a string PARAMETER through its allocator:
  // a module without them fails here, at load, naming what is missing — not at the first call.
  const takesString = exportFuncs.filter((fn) => fn.params.some((p) => p.type === "string"));
  const usesString = exportFuncs.filter((fn) => fn.result === "string" || fn.params.some((p) => p.type === "string"));
  if (usesString.length > 0 && !(mem instanceof WebAssembly.Memory)) {
    throw new Error(`wasmImport: the .wit declares string types (${usesString.map((fn) => fn.tsName).join(", ")}) but the module exports no "memory"`);
  }
  if (takesString.length > 0 && typeof cabiRealloc !== "function") {
    throw new Error(`wasmImport: the .wit declares string parameters (${takesString.map((fn) => fn.tsName).join(", ")}) but the module exports no "cabi_realloc"`);
  }

  /** @type {Record<string, (...args: unknown[]) => unknown>} */
  const proxy = {};
  for (const fn of exportFuncs) {
    const wasmFn = /** @type {(...a:unknown[])=>unknown} */ (exp[fn.tsName]);

    proxy[fn.tsName] = (...jsArgs) => {
      if (jsArgs.length !== fn.params.length) {
        throw new TypeError(
          `wasmImport: ${signature(fn)} expects ${fn.params.length} argument${fn.params.length === 1 ? "" : "s"}, got ${jsArgs.length}`,
        );
      }
      for (let i = 0; i < fn.params.length; i++) {
        const p = /** @type {WitFunc["params"][number]} */ (fn.params[i]);
        const expected = argProblem(p.type, jsArgs[i]);
        if (expected !== null) {
          throw new TypeError(
            `wasmImport: ${signature(fn)}: parameter ${p.name} (${p.type}) expects ${expected}, got ${showValue(jsArgs[i])}`,
          );
        }
      }
      /** @type {unknown[]} */
      const wasmArgs = [];
      for (let i = 0; i < fn.params.length; i++) {
        const p = /** @type {WitFunc["params"][number]} */ (fn.params[i]);
        const v = jsArgs[i];
        if (p.type === "string") {
          const bytes = _enc.encode(String(v));
          const ptr = cabiRealloc(0, 0, 1, bytes.length);
          // The allocator's answer is checked: a bump allocator that has run out neither grows
          // the memory nor traps, and writing at its pointer threw a RangeError naming nothing.
          guestBytes(mem.buffer, ptr, bytes.length, `${signature(fn)}: cabi_realloc gave no room for parameter ${p.name} (the module's allocator is exhausted?)`).set(bytes);
          wasmArgs.push(ptr, bytes.length);
        } else if (p.type === "bool") {
          wasmArgs.push(v ? 1 : 0);
        } else {
          wasmArgs.push(v);
        }
      }

      if (fn.result === "string") {
        // Canonical ABI callee-allocated return: the export returns an i32 pointer to a
        // callee-allocated [ptr, len] pair. Read it, decode, then call the paired
        // `cabi_post_<name>` export to release the buffer (no-op under a bump allocator,
        // but part of the contract). Decoding copies the bytes, so the string survives post.
        const retArea = /** @type {number} */ (wasmFn(...wasmArgs));
        // Unsigned: a pointer or length at or above 2^31 is valid in wasm32 and reads negative as an i32.
        const area = guestBytes(mem.buffer, retArea, 8, `${signature(fn)}: the string result's [ptr, len] pair`);
        const dv = new DataView(area.buffer, area.byteOffset, 8);
        const retPtr = dv.getUint32(0, true);
        const retLen = dv.getUint32(4, true);
        const str = _dec.decode(guestBytes(mem.buffer, retPtr, retLen, `${signature(fn)}: the string result`));
        const post = /** @type {((p:number)=>void)|undefined} */ (exp[`cabi_post_${fn.tsName}`]);
        if (typeof post === "function") post(retArea);
        return str;
      }

      const raw = wasmFn(...wasmArgs);
      if (fn.result === null) return undefined;
      if (fn.result === "bool") return raw !== 0;
      return raw;
    };
  }

  return proxy;
}
