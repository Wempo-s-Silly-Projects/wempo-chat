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

// Session, credentials, and first-owner setup routes. (The avatar GET reader
// moved out with the avatar lifecycle in plan 3 — it registers on the
// profiles group from api/avatars.mjs.)
import { unreadCount } from "./notifications.mjs";
import { applyWordFilter, containsFilteredWord, normalizeUsernameForFilter } from "./filter.mjs";
import { filterWords } from "./filterstore.mjs";
import { createSession, assertNetworkNotBanned, readSession, requireCsrf, requireUser } from "./core/auth.mjs";
import { assertMaintenanceLoginAllowed } from "./core/maintenance-state.mjs";
import { sessionCookie } from "./core/cookies.mjs";
import { equalConstantTime, nowSeconds, sha256Hex } from "./core/crypto.mjs";
import { HttpError, json, rateLimit, readJson, securityHeaders } from "./core/http.mjs";
import { requireCAPTCHA } from "./core/captcha.mjs";
import { hashPassword, isValidPassword, isValidPasswordPepper, isValidSetupSecret, verifyPassword } from "./core/passwords.mjs";
import { ROLE_ADMIN_DB, ROLE_OWNER_DB } from "./core/roles.mjs";
import { isValidUsername, publicUser, SOCIAL_SELECT_COLUMNS, userByUsernameKey } from "./core/shapers.mjs";
import { issueTotpChallenge } from "./twofa.mjs";
import { invitedBy } from "./invites.mjs";
import { blockFilterSql } from "./core/blocks.mjs";
import { ACTIVE_BAN_SQL } from "./core/visibility.mjs";
import { accountsV2Status, readAccountVersion } from "./core/accounts-v2.mjs";

// Onboarding cards (v5.96.0 Part D): for an account's first 9 days (days
// 0..8) the session carries the few facts the home page's cards decide from:
// the member's own post count, whether their profile is still the default
// (no avatar, accent or flair), and the pinned Start-here thread in General
// (a public root by an unbanned author, never across a block pair, whose
// first line says "start here"). Nothing new is stored.
const ONBOARDING_WINDOW_SECONDS = 9 * 24 * 60 * 60;
const ONBOARDING_SQL =
  "SELECT u.avatar_mime, u.profile_accent, u.flair, " +
  "(SELECT COUNT(*) FROM posts mine WHERE mine.author_id = u.id) AS post_count, " +
  "(SELECT p.id FROM posts p WHERE p.parent_id IS NULL AND p.board = 'general' AND p.visibility = 'public' " +
  "AND p.pinned_at IS NOT NULL " +
  "AND lower(substr(p.body, 1, instr(p.body || char(10), char(10)))) LIKE '%start here%' " +
  "AND NOT " + ACTIVE_BAN_SQL("p.author_id") + blockFilterSql("p.author_id") +
  " ORDER BY p.pinned_at DESC, p.id DESC LIMIT 1) AS start_here_id " +
  "FROM users u WHERE u.id = ? LIMIT 1";

async function onboardingFacts(env, user) {
  const joined = Date.parse(user.joinedAt ?? "");
  if (!Number.isFinite(joined) || nowSeconds() - joined / 1000 >= ONBOARDING_WINDOW_SECONDS) return undefined;
  const row = await env.FORUM_DB.prepare(ONBOARDING_SQL).bind(user.id, user.id, user.id).first();
  if (!row) return undefined;
  return {
    postCount: Number(row.post_count) || 0,
    profileDefault: !row.avatar_mime && !row.profile_accent && !row.flair,
    startHereId: row.start_here_id === null || row.start_here_id === undefined ? null : Number(row.start_here_id),
  };
}

const DUMMY_SALT = "00000000000000000000000000000000";
const DUMMY_HASH = "0000000000000000000000000000000000000000000000000000000000000000";

async function setupRequired(env) {
  // Stored vocabulary (v3.1): ROLE_OWNER_DB is the pre-rename 'admin'.
  const row = await env.FORUM_DB.prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1").first();
  return !row;
}

// Accounts v2: every account created from here on (first owner and new
// sign-ups) is born v2; only rows that predate migration 0101 are legacy.
async function storeUser(env, credentials, role = "member") {
  // role arrives in the PUBLIC vocabulary; users.role stores the frozen
  // pre-rename values, so translate on the way in (v3.1 rename).
  const storedRole = role === "owner" ? ROLE_OWNER_DB : role === "admin" ? ROLE_ADMIN_DB : role;
  const password = await hashPassword(credentials.password, env.PASSWORD_PEPPER);
  const now = nowSeconds();
  try {
    // First-owner setup is a one-time privilege boundary. Keep the "no owner
    // exists" check inside the INSERT itself so two concurrent setup requests
    // cannot both pass setupRequired() and create separate owners. The SQL
    // literal is the STORED owner value ('admin'), not the public 'owner'.
    const insert = role === "owner"
      ? env.FORUM_DB.prepare(
        "INSERT INTO users (username, username_key, password_salt, password_hash, role, bio, created_at, " +
          "account_version, accounts_v2_at) " +
          "SELECT ?, ?, ?, ?, ?, '', ?, 2, ? WHERE NOT EXISTS " +
          "(SELECT 1 FROM users WHERE role = 'admin')",
      ).bind(credentials.username, credentials.usernameKey, password.salt, password.hash, storedRole, now, now)
      : env.FORUM_DB.prepare(
        "INSERT INTO users (username, username_key, password_salt, password_hash, role, bio, created_at, " +
          "account_version, accounts_v2_at) VALUES (?, ?, ?, ?, ?, '', ?, 2, ?)",
      ).bind(credentials.username, credentials.usernameKey, password.salt, password.hash, storedRole, now, now);
    const result = await insert.run();
    if (role === "owner" && Number(result.meta?.changes) !== 1) {
      throw new HttpError(409, "First-time setup has already been completed.");
    }
    return await env.FORUM_DB.prepare(
      "SELECT id, username, username_key, password_salt, password_hash, role, bio, " +
        SOCIAL_SELECT_COLUMNS +
        "avatar_status, avatar_mime, avatar_updated_at, avatar_version " +
        "FROM users WHERE id = ? LIMIT 1",
    ).bind(Number(result.meta.last_row_id)).first();
  } catch (error) {
    const existing = await userByUsernameKey(env, credentials.usernameKey);
    if (existing) throw new HttpError(409, "That username is already taken.");
    throw error;
  }
}

function validateNewCredentials(body) {
  const username = typeof body.username === "string" ? body.username.trim() : "";
  if (!isValidUsername(username)) {
    throw new HttpError(400, "Username must be 3–24 characters and use only letters, numbers, and underscores.");
  }
  if (!isValidPassword(body.password)) {
    throw new HttpError(400, "Password must be 12–128 characters long.");
  }
  return { username, usernameKey: username.toLowerCase(), password: body.password };
}

// __Host- wave: the clear rides the prefixed name; Secure is unconditional
// with it.
function expiredCookie() {
  return sessionCookie("__Host-wempo_session", "", 0);
}

async function handleSessionRoute(request, env, url, path, method) {
  if (path === "/api/session" && method === "GET") {
    const existing = await readSession(request, env);
    if (existing) {
      // __Host- wave: a legacy-named cookie self-migrates on the boot GET —
      // the same token re-issued under the prefixed name plus the legacy
      // clear, both riding this one response (Headers.append for the pair).
      const migrateHeaders = () => {
        const headers = securityHeaders(new Headers());
        for (const cookie of existing.migrateCookies) headers.append("Set-Cookie", cookie);
        return headers;
      };
      // Guest-shaped sessions carry no user and must not report a count.
      if (!existing.user) {
        return json({ user: existing.user, csrfToken: existing.csrfToken }, 200,
          existing.migrateCookies ? migrateHeaders() : undefined);
      }
      // Invite links (v5.34): the welcome card's "Invited by @user" line —
      // null unless the inviter is still unbanned and not block-paired.
      return json({
        user: {
          ...existing.user,
          invitedBy: await invitedBy(env, existing.user.id),
          onboarding: await onboardingFacts(env, existing.user),
          // Accounts v2: version + deadline for the countdown banner.
          accountsV2: accountsV2Status(await readAccountVersion(env, existing.user.id)),
        },
        csrfToken: existing.csrfToken,
        unreadNotifications: await unreadCount(env, existing.user.id, existing.user.role),
      }, 200, existing.migrateCookies ? migrateHeaders() : undefined);
    }
    await rateLimit(request, env, "guest-session");
    const created = await createSession(request, env);
    return json({ user: null, csrfToken: created.csrfToken }, 200, { "Set-Cookie": created.setCookie });
  }
  return null;
}

async function handleSetupStatusRoute(request, env, url, path, method) {
  if (path === "/api/setup/status" && method === "GET") {
    return json({
      required: await setupRequired(env),
      secretConfigured: isValidSetupSecret(env.SETUP_SECRET),
      passwordSecurityConfigured: isValidPasswordPepper(env.PASSWORD_PEPPER),
    });
  }
  return null;
}

async function handleFirstAdminSetupRoute(request, env, url, path, method) {
  if (path === "/api/setup" && method === "POST") {
    const guest = await requireCsrf(request, env);
    await rateLimit(request, env, "setup");
    if (!(await setupRequired(env))) throw new HttpError(409, "First-time setup has already been completed.");
    if (!isValidSetupSecret(env.SETUP_SECRET)) {
      throw new HttpError(503, "First-time setup is locked. Configure SETUP_SECRET using Wrangler before creating the owner account.");
    }
    const body = await readJson(request);
    const credentials = validateNewCredentials(body);
    // The filter covers EVERYTHING — the first owner's username runs the same
    // identity check as registration (masked form intact + normalized form
    // clean), so the setup path can't mint a filtered-word owner name.
    if (applyWordFilter(credentials.username, filterWords(env)) !== credentials.username ||
        containsFilteredWord(normalizeUsernameForFilter(credentials.username), filterWords(env))) {
      throw new HttpError(400, "That username isn't allowed.");
    }
    const suppliedKey = typeof body.setupKey === "string" ? body.setupKey : "";
    const expectedKeyHash = await sha256Hex(env.SETUP_SECRET);
    const suppliedKeyHash = await sha256Hex(suppliedKey);
    if (!equalConstantTime(suppliedKeyHash, expectedKeyHash)) {
      throw new HttpError(403, "The setup secret is not correct.");
    }
    let user;
    try {
      user = await storeUser(env, credentials, "owner");
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (!(await setupRequired(env))) {
        throw new HttpError(409, "First-time setup has already been completed.");
      }
      throw error;
    }
    const session = await createSession(request, env, Number(user.id), guest.tokenHash);
    return json({ user: publicUser(user), csrfToken: session.csrfToken }, 201, { "Set-Cookie": session.setCookie });
  }
  return null;
}

async function handleRegistrationRoute(request, env, url, path, method) {
  if (path === "/api/auth/register" && method === "POST") {
    const guest = await requireCsrf(request, env);
    await rateLimit(request, env, "register");
    // IP bans (v3.1): no new accounts from a banned network — before any
    // credential work, so the response carries no oracle.
    await assertNetworkNotBanned(request, env);
    const body = await readJson(request);
    await requireCAPTCHA(request, env, body);
    const credentials = validateNewCredentials(body);
    // Usernames must survive the word filter untouched: unlike bios (and post
    // bodies), a username is never worth masking, so ANY alteration (masking,
    // removal, case-insensitive match) rejects registration with a generic
    // message that never hints at the private word list. An unset or empty
    // FILTERED_WORDS secret is a strict no-op here, exactly like the posts flow.
    // The whole-word check plus the collapsed/leet-normalized substring
    // check: "p_e_n_i_s" and "pen1s" don't survive either (v2.5 fix).
    if (applyWordFilter(credentials.username, filterWords(env)) !== credentials.username ||
        containsFilteredWord(normalizeUsernameForFilter(credentials.username), filterWords(env))) {
      throw new HttpError(400, "That username isn't allowed.");
    }
    const user = await storeUser(env, credentials, "member");
    const session = await createSession(request, env, Number(user.id), guest.tokenHash, true);
    if (!session) throw new HttpError(403, "This account is currently banned.");
    return json({ user: publicUser(user), csrfToken: session.csrfToken }, 201, { "Set-Cookie": session.setCookie });
  }
  return null;
}

async function handleLoginRoute(request, env, url, path, method) {
  // IP bans (v3.1): sign-in from a banned network is refused up front, before
  // any password work (no oracle, no PBKDF2 burn).
  if (path === "/api/auth/login" && method === "POST") {
    await assertNetworkNotBanned(request, env);
  }
  const db = env.FORUM_DB;
  if (path === "/api/auth/login" && method === "POST") {
    const guest = await requireCsrf(request, env);
    await rateLimit(request, env, "login");
    const body = await readJson(request);
    await requireCAPTCHA(request, env, body);
    const username = typeof body.username === "string" ? body.username.trim() : "";
    const password = typeof body.password === "string" ? body.password : "";
    if (!isValidUsername(username) || password.length < 1 || password.length > 128) {
      throw new HttpError(400, "Enter your username and password.");
    }
    await rateLimit(request, env, "login", "account:" + username.toLowerCase());
    const user = await userByUsernameKey(env, username.toLowerCase());
    const valid = await verifyPassword(
      password,
      user ? user.password_salt : DUMMY_SALT,
      user ? user.password_hash : DUMMY_HASH,
      env.PASSWORD_PEPPER,
    );
    if (!user || !valid) throw new HttpError(401, "The username or password is incorrect.");
    // The ban screen payload is only readable with verified credentials; the
    // generic 401 above already answered invalid ones without touching this row.
    // Bans surface BEFORE the 2FA branch — a banned 2FA member must see the
    // ban screen without any code work (requireUnbanned keeps re-checking on
    // the session step, so a ban landing after this point still blocks it).
    const bannedMessage = "This account is currently banned.";
    const activeBan = await db.prepare(
      "SELECT b.reason, b.expires_at, c.public_id AS case_public_id FROM bans b " +
        "LEFT JOIN mod_cases c ON c.id = b.case_id WHERE b.user_id = ? AND b.revoked_at IS NULL " +
        "AND (b.expires_at IS NULL OR b.expires_at > ?) LIMIT 1",
    ).bind(Number(user.id), nowSeconds()).first();
    if (activeBan) {
      throw new HttpError(403, bannedMessage, {}, {
        error: bannedMessage,
        banned: true,
        reason: activeBan.reason,
        expiresAt: activeBan.expires_at === null || activeBan.expires_at === undefined
          ? null
          : Number(activeBan.expires_at),
        // Moderation v4: the case behind the ban, so the ban screen can name it.
        caseId: activeBan.case_public_id || null,
      });
    }
    await assertMaintenanceLoginAllowed(env, Number(user.id));
    // Two-factor (v4.0.1) sits between the ban check and the session mint:
    // members with 2FA on get a short-lived single-use challenge
    // instead (the plaintext rides this response, only its SHA-256 is
    // stored) and no cookie is set — POST /api/auth/totp finishes sign-in.
    const hasTotp = await db.prepare(
      "SELECT totp_secret FROM users WHERE id = ? AND totp_enabled = 1 AND totp_secret IS NOT NULL LIMIT 1",
    ).bind(Number(user.id)).first();
    if (hasTotp) {
      const challenge = await issueTotpChallenge(db, Number(user.id));
      return json({ totpRequired: true, challenge }, 200);
    }
    const session = await createSession(request, env, Number(user.id), guest.tokenHash, true);
    if (!session) throw new HttpError(403, "This account is currently banned.");
    return json({ user: publicUser(user), csrfToken: session.csrfToken }, 200, { "Set-Cookie": session.setCookie });
  }
  return null;
}

async function handleLogoutRoute(request, env, url, path, method) {
  const db = env.FORUM_DB;
  if (path === "/api/auth/logout" && method === "POST") {
    const session = await requireUser(request, env);
    await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(session.tokenHash).run();
    return new Response(null, {
      status: 204,
      headers: securityHeaders(new Headers({ "Cache-Control": "no-store", "Set-Cookie": expiredCookie(request) })),
    });
  }
  return null;
}

// The footer version stamp. Both values come from the deployment itself
// (wrangler [vars] and the deploy script's --var), never from user input, so
// they are echoed back verbatim; unset vars fall back to empty strings and
// the frontend renders the corresponding part as nothing.
async function handleVersionRoute(request, env, url, path, method) {
  if (path === "/api/version" && method === "GET") {
    return json({
      version: typeof env.VERSION === "string" ? env.VERSION : "",
      commit: typeof env.COMMIT_SHA === "string" ? env.COMMIT_SHA : "",
    });
  }
  return null;
}

async function handleAuthRoutes(request, env, url, path, method) {
  const handlers = [handleSessionRoute, handleSetupStatusRoute, handleVersionRoute, handleFirstAdminSetupRoute, handleRegistrationRoute, handleLoginRoute, handleLogoutRoute];
  for (const handler of handlers) {
    const response = await handler(request, env, url, path, method);
    if (response) return response;
  }
  return null;
}

export { handleAuthRoutes };
