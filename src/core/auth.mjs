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

// Sessions: a random token in an HttpOnly cookie, stored only as its SHA-256.
// State-changing requests must come from our own origin (Origin check), and
// the cookie is SameSite=Lax, so cross-site forms can't act as the user.
import { nowSeconds, randomToken, sha256Hex } from "./crypto.mjs";
import { HttpError } from "./http.mjs";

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
