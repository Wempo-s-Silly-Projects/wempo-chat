// Copyright 2026 ItsWempo
//
// This file is part of Wempo Chat.
//
// Wempo Chat is free software: you can redistribute it and/or modify it
// under the terms of the GNU Affero General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful, but
// WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU Affero General Public License for more details.
//
// You should have received a copy of the
// GNU Affero General Public License along with this program.  If not,
// see <https://www.gnu.org/licenses/>.
// SPDX-License-Identifier: AGPL-3.0-or-later
// SPDX-FileCopyrightText: 2026 ItsWempo

// Shared core: crypto primitives, HTTP helpers, password hashing, sessions.

const encoder = new TextEncoder();

// ---- crypto primitives (from Wempo's Forum api/core/crypto.mjs) ----

export function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

export function hex(bytes) {
  let result = "";
  for (const value of bytes) result += value.toString(16).padStart(2, "0");
  return result;
}

export function fromHex(value) {
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function base64Url(bytes) {
  let binary = "";
  for (const value of bytes) binary += String.fromCharCode(value);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

export function randomToken(size = 32) {
  return base64Url(crypto.getRandomValues(new Uint8Array(size)));
}

export async function sha256Hex(value) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}

// Both inputs are UTF-8 encoded and zero-padded to one shared length, so the
// comparison always walks the same number of bytes whether or not the
// lengths match; the length difference is folded into the result instead of
// returning early. Workers ship crypto.subtle.timingSafeEqual (equal-length
// buffers only); node --test falls back to the pure-JS XOR loop.
function padded(bytes, size) {
  const result = new Uint8Array(size);
  result.set(bytes);
  return result;
}

function bytesEqual(left, right) {
  const native = globalThis.crypto?.subtle?.timingSafeEqual;
  if (typeof native === "function") return native.call(globalThis.crypto.subtle, left, right);
  let mismatch = 0;
  for (let i = 0; i < left.length; i++) mismatch |= left[i] ^ right[i];
  return mismatch === 0;
}

export function equalConstantTime(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  const size = Math.max(left.length, right.length, 1);
  const same = bytesEqual(padded(left, size), padded(right, size));
  return same && left.length === right.length;
}

// HTTP helpers: JSON responses and the one error type every route throws.
// An HttpError's `code` is a stable machine-readable string the client maps
// to its own translated copy; `message` is the English fallback.
export class HttpError extends Error {
  constructor(status, code, message = code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const SECURITY_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...SECURITY_HEADERS, ...headers } });
}

export function errorResponse(error) {
  if (error instanceof HttpError) {
    return json({ error: error.code, message: error.message }, error.status);
  }
  console.error("unhandled", error);
  return json({ error: "internal", message: "something broke on our side, try again in a bit" }, 500);
}

const MAX_BODY_BYTES = 16 * 1024;

export async function readJson(request) {
  const type = request.headers.get("content-type") ?? "";
  if (!type.toLowerCase().startsWith("application/json")) {
    throw new HttpError(415, "json_required", "send JSON please");
  }
  const text = await request.text();
  if (text.length > MAX_BODY_BYTES) throw new HttpError(413, "body_too_large", "that's too much text");
  try {
    const value = JSON.parse(text);
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
    return value;
  } catch {
    throw new HttpError(400, "bad_json", "couldn't read that request");
  }
}

// Copied from Wempo's Forum api/core/passwords.mjs (same author, same
// licence): the HMAC-peppered PBKDF2 pipeline. Plaintext passwords are never
// stored; the pepper never leaves this derivation path. Kept byte-compatible
// with the forum on purpose so the two stay easy to audit side by side.

// The Workers Web Crypto PBKDF2 ceiling (same value the forum uses).
export const PBKDF2_ITERATIONS = 100000;

const SALT_HEX_LENGTH = 32;
const HASH_HEX_LENGTH = 64;
const HEX_RE = /^[0-9a-fA-F]+$/;

const isValidSaltHex = (v) => typeof v === "string" && v.length === SALT_HEX_LENGTH && HEX_RE.test(v);
const isValidHashHex = (v) => typeof v === "string" && v.length === HASH_HEX_LENGTH && HEX_RE.test(v);

export function isValidPassword(value) {
  return typeof value === "string" && value.length >= 12 && value.length <= 128;
}

export function isValidPasswordPepper(value) {
  return typeof value === "string" && value.length >= 32 && value.length <= 256;
}

async function derivePassword(password, saltHex, pepper) {
  if (!isValidPasswordPepper(pepper)) {
    throw new HttpError(503, "pepper_missing", "Password security is not configured. Set PASSWORD_PEPPER using Wrangler.");
  }
  const pepperKey = await crypto.subtle.importKey("raw", encoder.encode(pepper), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const peppered = await crypto.subtle.sign("HMAC", pepperKey, encoder.encode(password));
  const key = await crypto.subtle.importKey("raw", peppered, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: fromHex(saltHex), iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key,
    256,
  );
  return hex(new Uint8Array(bits));
}

export async function hashPassword(password, pepper) {
  const saltHex = hex(crypto.getRandomValues(new Uint8Array(16)));
  return { salt: saltHex, hash: await derivePassword(password, saltHex, pepper) };
}

export async function verifyPassword(password, salt, expectedHash, pepper) {
  // A malformed stored row is a failed login, never a server error.
  if (!isValidSaltHex(salt) || !isValidHashHex(expectedHash)) return false;
  return equalConstantTime(await derivePassword(password, salt, pepper), expectedHash);
}

// Sessions: a random token in an HttpOnly cookie, stored only as its SHA-256.
// State-changing requests must come from our own origin (Origin check), and
// the cookie is SameSite=Lax, so cross-site forms can't act as the user.

export const SESSION_COOKIE = "wc_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

function readCookie(request, name) {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

export function sessionCookie(token, maxAge = SESSION_TTL_SECONDS) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export async function createSession(env, accountId) {
  const token = randomToken(32);
  const now = nowSeconds();
  await env.CHAT_DB.prepare(
    "INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
  ).bind(await sha256Hex(token), accountId, now, now + SESSION_TTL_SECONDS).run();
  return token;
}

export async function destroySession(env, request) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return;
  await env.CHAT_DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
}

// Returns the signed-in account row or null. Disabled accounts and expired
// sessions read as signed out.
export async function currentAccount(env, request) {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token || token.length > 128) return null;
  return env.CHAT_DB.prepare(
    `SELECT a.id, a.username, a.display_name, a.role, a.sso_subject
       FROM sessions s JOIN accounts a ON a.id = s.account_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND a.disabled_at IS NULL`,
  ).bind(await sha256Hex(token), nowSeconds()).first();
}

export async function requireAccount(env, request) {
  const account = await currentAccount(env, request);
  if (!account) throw new HttpError(401, "signed_out", "you need to sign in first");
  return account;
}

export function requireSameOrigin(request, url) {
  const origin = request.headers.get("origin");
  if (origin !== url.origin) throw new HttpError(403, "bad_origin", "that request didn't come from Wempo Chat");
}

export function isStaff(account) {
  return account?.role === "admin" || account?.role === "owner";
}

// Rate limits ride Cloudflare's rate-limit bindings (wrangler.toml). A
// missing binding (local dev, tests) means no limit.
export async function rateLimit(env, name, key) {
  const limiter = env[name];
  if (!limiter || typeof limiter.limit !== "function") return;
  const { success } = await limiter.limit({ key: String(key) });
  if (!success) throw new HttpError(429, "slow_down", "whoa, slow down a sec and try again");
}

export function clientIp(request) {
  return request.headers.get("cf-connecting-ip") ?? "unknown";
}

// ---- images (copied from Wempo's Forum api/core/images.mjs: same author,
// same licence; the dependency-free half) ----

export function sniffImageMime(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e &&
    bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a &&
    bytes[6] === 0x1a && bytes[7] === 0x0a
  ) return "image/png";
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 &&
    bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 &&
    bytes[10] === 0x42 && bytes[11] === 0x50
  ) return "image/webp";
  if (
    bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 &&
    bytes[3] === 0x38 && (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) return "image/gif";
  return null;
}

// ---- Intake sanitization (polyglot / metadata payload defense) ----
//
// A magic-byte prefix says "this starts as an image", not "this is only an
// image". Classic smuggle vectors: a script payload appended AFTER the
// format's logical end (post-IEND/post-EOI bytes ride along because the
// header still sniffs clean), and payload text hidden in metadata segments
// (JPEG APPn/COM — EXIF, XMP, comments; PNG tEXt/zTXt/iTXt/eXIf; GIF
// comment extensions; WebP EXIF/XMP chunks). None of that executes inside a
// Worker (bytes are served, never interpreted) — but stored payloads are
// hygiene debt for anyone who later downloads or re-hosts the file, and they
// break content-addressed dedup (the same photo plus a hidden payload hashes
// differently). So intake now structurally PARSES each format: drop the
// metadata segments, truncate at the logical end, and REJECT anything that
// never reaches one (a truncated or malformed file fails even though its
// prefix sniffs fine). Kept bytes are copied verbatim — chunk CRCs, entropy
// data, animation extensions, and color profiles all survive untouched, so
// no re-encode (no WASM dependency) and no valid image is altered.
//
// Returns { bytes, mime } on success (bytes is the ORIGINAL object when
// nothing needed stripping) or null when the structure is invalid — callers
// translate that into their own 400.

// Rebuilds the byte set from the kept [start, end) slices. Returns the
// original object when nothing was dropped, so clean uploads cost no copy.
function assembleSanitized(bytes, keep) {
  let total = 0;
  for (const [start, end] of keep) total += end - start;
  if (total === bytes.length) return bytes;
  const output = new Uint8Array(total);
  let at = 0;
  for (const [start, end] of keep) {
    output.set(bytes.subarray(start, end), at);
    at += end - start;
  }
  return output;
}

// PNG: chunk walk. First chunk must be IHDR; text/EXIF-carrying ancillary
// chunks are dropped; everything else (IDAT, PLTE, tRNS, iCCP, gAMA, pHYs…)
// passes through with its CRC intact; the file must reach IEND, and any
// bytes after IEND (the classic append vector) are truncated away.
const PNG_DROP_CHUNKS = new Set(["tEXt", "zTXt", "iTXt", "eXIf", "tIME"]);

function sanitizePng(bytes) {
  const keep = [[0, 8]];
  let offset = 8;
  let seenIhdr = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes[offset] * 2 ** 24 + bytes[offset + 1] * 2 ** 16 +
      bytes[offset + 2] * 2 ** 8 + bytes[offset + 3];
    if (length > bytes.length - offset - 12) return null;
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    if (!/^[A-Za-z]{4}$/.test(type)) return null;
    if (type !== "IHDR" && !seenIhdr) return null;
    seenIhdr = true;
    const total = 12 + length;
    if (type === "IEND") {
      keep.push([offset, offset + total]);
      return assembleSanitized(bytes, keep);
    }
    if (!PNG_DROP_CHUNKS.has(type)) keep.push([offset, offset + total]);
    offset += total;
  }
  return null; // never reached IEND
}

// JPEG: marker walk. APPn (EXIF/XMP/...) and COM segments are dropped; SOF,
// DHT, DQT, DRI, SOS and entropy data pass through with byte stuffing (FF 00)
// and restart markers respected; the scan must reach EOI, and bytes after it
// are truncated. Handles progressive JPEGs (multiple SOS scans).
function jpegEntropyEnd(bytes, from) {
  let at = from;
  while (at + 1 < bytes.length) {
    if (bytes[at] === 0xff) {
      const next = bytes[at + 1];
      if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
        at += 2;
        continue;
      }
      return at; // index of the 0xFF starting the next real marker
    }
    at += 1;
  }
  return -1; // stream ends without a marker: no EOI anywhere
}

function sanitizeJpeg(bytes) {
  const keep = [[0, 2]]; // SOI
  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      offset += 1; // fill bytes before a marker are legal
      continue;
    }
    if (marker === 0xd9) {
      keep.push([offset, offset + 2]); // EOI: the logical end of the image
      return assembleSanitized(bytes, keep);
    }
    if (marker === 0xd8 || marker < 0xc0) return null; // second SOI / marker invalid at this position
    if (offset + 4 > bytes.length) return null;
    const segmentLength = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (segmentLength < 2 || offset + 2 + segmentLength > bytes.length) return null;
    if (marker === 0xda) {
      // SOS: keep the header segment, then the entropy-coded scan up to the
      // next real marker (EOI, or the next scan's DHT/SOS in progressive).
      keep.push([offset, offset + 2 + segmentLength]);
      const entropyStart = offset + 2 + segmentLength;
      const stop = jpegEntropyEnd(bytes, entropyStart);
      if (stop === -1) return null;
      keep.push([entropyStart, stop]);
      offset = stop;
      continue;
    }
    const drop = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe; // APPn + COM
    if (!drop) keep.push([offset, offset + 2 + segmentLength]);
    offset += 2 + segmentLength;
  }
  return null; // ran out of bytes before EOI
}

// GIF: block walk. Comment (0x21 0xFE) and plaintext (0x21 0x01) extensions
// are dropped; graphic control (0x21 0xF9) and application extensions
// (0x21 0xFF — the animation loop) survive, as do image descriptors with
// their color tables and LZW data; the file must reach its trailer (0x3B),
// and bytes after it are truncated.
function gifSubBlocksEnd(bytes, from) {
  let at = from;
  while (at < bytes.length) {
    const size = bytes[at];
    at += 1;
    if (size === 0) return at;
    at += size;
  }
  return -1; // sub-block chain never terminated
}

function sanitizeGif(bytes) {
  const packed = bytes[10];
  const colorTableBytes = (packed & 0x80) ? 3 * 2 ** ((packed & 0x07) + 1) : 0;
  let offset = 13 + colorTableBytes;
  const keep = [[0, offset]]; // header + logical screen descriptor (+ global color table)
  while (offset < bytes.length) {
    const block = bytes[offset];
    if (block === 0x3b) {
      keep.push([offset, offset + 1]); // trailer: the logical end
      return assembleSanitized(bytes, keep);
    }
    if (block === 0x21) {
      if (offset + 1 >= bytes.length) return null;
      const label = bytes[offset + 1];
      const end = gifSubBlocksEnd(bytes, offset + 2);
      if (end === -1) return null;
      if (label !== 0xfe && label !== 0x01) keep.push([offset, end]);
      offset = end;
      continue;
    }
    if (block === 0x2c) {
      if (offset + 10 > bytes.length) return null;
      const localTable = (bytes[offset + 9] & 0x80) ? 3 * 2 ** ((bytes[offset + 9] & 0x07) + 1) : 0;
      // Image data = LZW minimum-code-size byte, THEN the sub-block chain —
      // the +1 skips that bare code-size byte before the first size byte.
      const end = gifSubBlocksEnd(bytes, offset + 10 + localTable + 1);
      if (end === -1) return null;
      keep.push([offset, end]);
      offset = end;
      continue;
    }
    return null; // unknown block byte
  }
  return null; // never reached the trailer
}

// WebP: RIFF chunk walk bounded by the declared RIFF size. EXIF/XMP chunks
// are dropped; frame/animation chunks (VP8, VP8L, VP8X, ANIM/ANMF, ALPH)
// survive; at least one frame chunk must be present, and bytes past the RIFF
// end are truncated.
function sanitizeWebp(bytes) {
  const riffSize = bytes[4] + bytes[5] * 2 ** 8 + bytes[6] * 2 ** 16 + bytes[7] * 2 ** 24;
  const riffEnd = 8 + riffSize;
  if (riffSize < 4 || riffEnd > bytes.length) return null;
  const keep = [[0, 12]];
  let offset = 12;
  let sawFrame = false;
  while (offset + 8 <= riffEnd) {
    const tag = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    const size = bytes[offset + 4] + bytes[offset + 5] * 2 ** 8 +
      bytes[offset + 6] * 2 ** 16 + bytes[offset + 7] * 2 ** 24;
    const total = 8 + size + (size % 2); // RIFF chunks are padded to even sizes
    if (offset + total > riffEnd) return null;
    if (tag === "VP8 " || tag === "VP8L" || tag === "VP8X") sawFrame = true;
    if (tag !== "EXIF" && tag !== "XMP ") keep.push([offset, offset + total]);
    offset += total;
  }
  if (offset !== riffEnd || !sawFrame) return null;
  const output = assembleSanitized(bytes, keep);
  if (output === bytes) return output;
  // Bytes were dropped: rewrite the RIFF size field to match, or the
  // container would claim more data than it holds.
  const newSize = output.length - 8;
  output[4] = newSize & 255;
  output[5] = (newSize >>> 8) & 255;
  output[6] = (newSize >>> 16) & 255;
  output[7] = (newSize >>> 24) & 255;
  return output;
}

export function sanitizeImage(bytes) {
  const mime = sniffImageMime(bytes);
  if (!mime) return null;
  const sanitized = mime === "image/png" ? sanitizePng(bytes)
    : mime === "image/jpeg" ? sanitizeJpeg(bytes)
    : mime === "image/gif" ? sanitizeGif(bytes)
    : sanitizeWebp(bytes);
  if (!sanitized) return null;
  return { bytes: sanitized, mime };
}

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const IMAGE_CHUNK_BYTES = 1000000;

// Reads a raw image upload (the request body IS the image), caps it, and runs
// it through the sanitizer. The client's declared type is never trusted.
export async function readImageUpload(request) {
  if (Number(request.headers.get("content-length") || 0) > MAX_IMAGE_BYTES) {
    throw new HttpError(413, "image_too_big", "each image has to be 10 MiB or smaller");
  }
  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.length > MAX_IMAGE_BYTES) throw new HttpError(413, "image_too_big", "each image has to be 10 MiB or smaller");
  if (!sniffImageMime(raw)) throw new HttpError(400, "bad_image", "only JPEG, PNG, WebP and GIF images can be sent");
  const image = sanitizeImage(raw);
  if (!image) throw new HttpError(400, "bad_image", "couldn't read that image. try saving it again and re-sending?");
  const hash = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", image.bytes)));
  return { ...image, hash };
}

export function blobToBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Uint8Array.from(value);
  return new Uint8Array(0);
}

// Egress: the stored MIME is re-checked against the bytes at serve time; a
// mismatch reads as "not found". Private cache only, nosniff, inline.
export function imageResponse(bytes, claimedMime) {
  const sniffed = sniffImageMime(bytes);
  if (!sniffed || sniffed !== claimedMime) return null;
  return new Response(bytes, {
    status: 200,
    headers: {
      "content-type": sniffed,
      "content-length": String(bytes.length),
      "cache-control": "private, max-age=300",
      "x-content-type-options": "nosniff",
      "content-disposition": 'inline; filename="image"',
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
