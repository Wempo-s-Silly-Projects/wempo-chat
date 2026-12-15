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
