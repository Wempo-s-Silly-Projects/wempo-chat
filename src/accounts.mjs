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

// Wempo Chat's own accounts: sign up, sign in, sign out, who am I.
// Employee SSO through Wempo Accounts and forum-account linking are designed
// in docs/plan.md and land in later commits.
import { createSession, currentAccount, destroySession, requireSameOrigin, sessionCookie } from "./core/auth.mjs";
import { nowSeconds } from "./core/crypto.mjs";
import { HttpError, json, readJson } from "./core/http.mjs";
import { hashPassword, isValidPassword, verifyPassword } from "./core/passwords.mjs";

const USERNAME_RE = /^[a-zA-Z0-9_]{3,32}$/;

export function accountShape(row) {
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role };
}

async function signUp(request, env) {
  const body = await readJson(request);
  const username = typeof body.username === "string" ? body.username.trim() : "";
  if (!USERNAME_RE.test(username)) {
    throw new HttpError(400, "bad_username", "usernames are 3-32 letters, numbers or underscores");
  }
  if (!isValidPassword(body.password)) {
    throw new HttpError(400, "bad_password", "passwords need 12 to 128 characters");
  }
  const taken = await env.CHAT_DB.prepare("SELECT 1 FROM accounts WHERE username = ?").bind(username).first();
  if (taken) throw new HttpError(409, "username_taken", "someone already has that username");

  const { salt, hash } = await hashPassword(body.password, env.PASSWORD_PEPPER);
  const result = await env.CHAT_DB.prepare(
    `INSERT INTO accounts (username, display_name, password_salt, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, 'member', ?)`,
  ).bind(username, username, salt, hash, nowSeconds()).run();
  const id = result.meta.last_row_id;
  const token = await createSession(env, id);
  return json(
    { account: { id, username, displayName: username, role: "member" } },
    201,
    { "set-cookie": sessionCookie(token) },
  );
}

async function signIn(request, env) {
  const body = await readJson(request);
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const row = username && username.length <= 32
    ? await env.CHAT_DB.prepare(
      "SELECT * FROM accounts WHERE username = ? AND disabled_at IS NULL",
    ).bind(username).first()
    : null;
  // Same answer for "no such user" and "wrong password".
  const ok = row ? await verifyPassword(password, row.password_salt, row.password_hash, env.PASSWORD_PEPPER) : false;
  if (!ok) throw new HttpError(401, "bad_credentials", "that username and password don't match");
  const token = await createSession(env, row.id);
  return json({ account: accountShape(row) }, 200, { "set-cookie": sessionCookie(token) });
}

export async function handleAccountRoutes(request, env, url, path, method) {
  if (path === "/api/me" && method === "GET") {
    const account = await currentAccount(env, request);
    return json({ account: account ? accountShape(account) : null });
  }
  if (path === "/api/signup" && method === "POST") {
    requireSameOrigin(request, url);
    return signUp(request, env);
  }
  if (path === "/api/login" && method === "POST") {
    requireSameOrigin(request, url);
    return signIn(request, env);
  }
  if (path === "/api/logout" && method === "POST") {
    requireSameOrigin(request, url);
    await destroySession(env, request);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
  }
  return null;
}
