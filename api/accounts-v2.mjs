// Copyright 2026 ItsWempo
//
// This file is part of Wempo's Forum.
//
// Wempo's Forum is free software: you can redistribute it and/or modify it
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

// Accounts v2 routes (2026-12-15).
//   GET  /api/me/accounts-v2          -> { version, deadline, deadlinePassed, limited }
//   POST /api/me/accounts-v2/upgrade  -> { currentPassword, newPassword } -> status
//
// The upgrade is the password-change route plus the version flip, in one
// batch: it proves the member knows their current password, stores a fresh
// one, marks the account v2, and signs out every other device (same as a
// normal password change). It never touches posts, profile or anything else.
// Upgrading is open before AND after the deadline: missing Feb 1 only means
// v2-only features stay off until the member upgrades.
import { assertNotBanned, requireSignedInRead, requireUser } from "./core/auth.mjs";
import { nowSeconds } from "./core/crypto.mjs";
import { HttpError, json, rateLimit, readJson, requireMutationApplied } from "./core/http.mjs";
import { hashPassword, isValidPassword, verifyPassword } from "./core/passwords.mjs";
import { userByUsernameKey } from "./core/shapers.mjs";
import {
  ACCOUNT_VERSION_V2,
  ACCOUNTS_V2_SAME_PASSWORD_MESSAGE,
  accountsV2Status,
  readAccountVersion,
} from "./core/accounts-v2.mjs";

const UPGRADE_FIELDS_MESSAGE = "Enter your current password and a new password of 12–128 characters.";

export async function handleAccountsV2Routes(request, env, url, path, method) {
  if (path === "/api/me/accounts-v2" && method === "GET") {
    const session = await requireSignedInRead(request, env);
    await rateLimit(request, env, "read", String(session.user.id));
    return json(accountsV2Status(await readAccountVersion(env, session.user.id)));
  }

  if (path === "/api/me/accounts-v2/upgrade" && method === "POST") {
    const session = await requireUser(request, env);
    await assertNotBanned(env, session.user.id);
    const body = await readJson(request);
    if (typeof body.currentPassword !== "string" || typeof body.newPassword !== "string" ||
      body.currentPassword.length > 128 || !isValidPassword(body.newPassword)) {
      throw new HttpError(400, UPGRADE_FIELDS_MESSAGE);
    }
    await rateLimit(request, env, "password-change", String(session.user.id));
    // Already upgraded: nothing to do, answer the status so a double-click
    // or a second tab settles quietly.
    if ((await readAccountVersion(env, session.user.id)) === ACCOUNT_VERSION_V2) {
      return json(accountsV2Status(ACCOUNT_VERSION_V2));
    }
    const row = await userByUsernameKey(env, session.user.username.toLowerCase());
    if (!row || !(await verifyPassword(body.currentPassword, row.password_salt, row.password_hash, env.PASSWORD_PEPPER))) {
      throw new HttpError(401, "Your current password is incorrect.");
    }
    if (body.newPassword === body.currentPassword) {
      throw new HttpError(400, ACCOUNTS_V2_SAME_PASSWORD_MESSAGE);
    }
    const password = await hashPassword(body.newPassword, env.PASSWORD_PEPPER);
    const now = nowSeconds();
    const db = env.FORUM_DB;
    const results = await db.batch([
      db.prepare(
        "UPDATE users SET password_salt = ?, password_hash = ?, account_version = 2, accounts_v2_at = ? " +
          "WHERE id = ? AND NOT EXISTS (" +
          "SELECT 1 FROM bans WHERE user_id = ? AND revoked_at IS NULL " +
          "AND (expires_at IS NULL OR expires_at > ?))",
      ).bind(password.salt, password.hash, now, session.user.id, session.user.id, now),
      db.prepare(
        "DELETE FROM sessions WHERE user_id = ? AND token_hash != ? AND EXISTS (" +
          "SELECT 1 FROM users WHERE id = ? AND password_salt = ? AND password_hash = ?)",
      ).bind(session.user.id, session.tokenHash, session.user.id, password.salt, password.hash),
    ]);
    requireMutationApplied(results[0]);
    return json(accountsV2Status(ACCOUNT_VERSION_V2, now));
  }
  return null;
}
