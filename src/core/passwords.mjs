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

// Copied from Wempo's Forum api/core/passwords.mjs (same author, same
// licence): the HMAC-peppered PBKDF2 pipeline. Plaintext passwords are never
// stored; the pepper never leaves this derivation path. Kept byte-compatible
// with the forum on purpose so the two stay easy to audit side by side.
import { equalConstantTime, fromHex, hex } from "./crypto.mjs";
import { HttpError } from "./http.mjs";

// The Workers Web Crypto PBKDF2 ceiling (same value the forum uses).
export const PBKDF2_ITERATIONS = 100000;

const encoder = new TextEncoder();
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
