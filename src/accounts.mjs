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

// Wempo Chat's own accounts: sign up, sign in, sign out, who am I. Plus the
// two optional doors: linking a Wempo's Forum account, and employees signing
// in through Wempo Accounts (which is what makes an admin here).
import { markAllRead } from "./chat.mjs";
import {
  HttpError, clientIp, createSession, currentAccount, destroySession, hashPassword,
  isStaff, isValidPassword, json, nowSeconds, randomToken, rateLimit, readJson, requireAccount,
  requireSameOrigin, sessionCookie, sha256Hex, verifyPassword,
} from "./core.mjs";

const USERNAME_RE = /^[a-zA-Z0-9_]{3,32}$/;
const LINK_STATE_TTL_SECONDS = 600;

export function accountShape(row) {
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role };
}

const forumLinkReady = (env) => Boolean(env.FORUM_ORIGIN && env.CHAT_LINK_TOKEN);
const ssoReady = (env) => Boolean(env.ACCOUNTS_ORIGIN && env.RELAY_TOKEN && typeof env.ACCOUNTS_WORKER?.fetch === "function");

async function whoAmI(request, env, url) {
  const account = await currentAccount(env, request);
  const link = account
    ? await env.CHAT_DB.prepare("SELECT forum_username FROM forum_links WHERE account_id = ?").bind(account.id).first()
    : null;
  return json({
    account: account ? accountShape(account) : null,
    forumLink: link ? { username: link.forum_username } : null,
    // What this deployment has switched on, so the UI only shows doors that open.
    features: {
      forumLink: forumLinkReady(env) ? env.FORUM_ORIGIN : null,
      sso: ssoReady(env) ? `${env.ACCOUNTS_ORIGIN}/?return=${encodeURIComponent(url.origin)}` : null,
    },
  });
}

async function signUp(request, env) {
  await rateLimit(env, "AUTH_RATE_LIMITER", clientIp(request));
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
  await rateLimit(env, "AUTH_RATE_LIMITER", clientIp(request));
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

async function rename(request, env) {
  const account = await requireAccount(env, request);
  const { displayName } = await readJson(request);
  const name = typeof displayName === "string" ? displayName.trim() : "";
  if (name.length < 1 || name.length > 64) throw new HttpError(400, "bad_name", "display names are 1-64 characters");
  await env.CHAT_DB.prepare("UPDATE accounts SET display_name = ? WHERE id = ?").bind(name, account.id).run();
  return json({ account: { ...accountShape(account), displayName: name } });
}

// ---- linking a Wempo's Forum account (optional, one to one, undoable) ----
// 1. POST /api/link/forum makes a one-time state and answers the forum URL
//    to visit. 2. The forum checks who's signed in there, then sends the
//    browser back to the callback with a one-time code. 3. The callback
//    trades state + code with the forum, server to server, for the forum
//    user id. Linking is what claims imported history; no row is rewritten.

async function startForumLink(request, env) {
  const account = await requireAccount(env, request);
  if (!forumLinkReady(env)) throw new HttpError(503, "link_off", "forum linking isn't set up here yet");
  await rateLimit(env, "AUTH_RATE_LIMITER", clientIp(request));
  if (await env.CHAT_DB.prepare("SELECT 1 FROM forum_links WHERE account_id = ?").bind(account.id).first()) {
    throw new HttpError(409, "already_linked", "you've already linked a forum account. unlink it first");
  }
  const state = randomToken(24);
  const now = nowSeconds();
  await env.CHAT_DB.batch([
    env.CHAT_DB.prepare("DELETE FROM link_states WHERE expires_at <= ? OR account_id = ?").bind(now, account.id),
    env.CHAT_DB.prepare("INSERT INTO link_states (state_hash, account_id, expires_at) VALUES (?, ?, ?)")
      .bind(await sha256Hex(state), account.id, now + LINK_STATE_TTL_SECONDS),
  ]);
  return json({ url: `${env.FORUM_ORIGIN}/api/chat-link/start?state=${state}` });
}

// The server-to-server leg. A service binding (FORUM) is used when there is
// one; otherwise it's a plain HTTPS call to the forum. Any failure is null.
async function redeemForumCode(env, code, state) {
  const request = new Request(`${env.FORUM_ORIGIN}/api/chat-link/redeem`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-chat-link-token": env.CHAT_LINK_TOKEN },
    body: JSON.stringify({ code, state }),
  });
  try {
    const response = await (typeof env.FORUM?.fetch === "function" ? env.FORUM.fetch(request) : fetch(request));
    if (!response.ok) return null;
    const body = await response.json();
    if (!Number.isSafeInteger(body?.forumUserId) || body.forumUserId < 1 || typeof body.username !== "string") return null;
    return { forumUserId: body.forumUserId, username: body.username.slice(0, 64) };
  } catch {
    return null;
  }
}

// A browser navigation (the forum redirects here), so it answers with a
// redirect back into the app; ?link=<result> tells the UI what happened.
async function finishForumLink(request, env, url) {
  const done = (result) => new Response(null, { status: 302, headers: { location: `/?link=${result}`, "cache-control": "no-store" } });
  const account = await currentAccount(env, request);
  if (!account) return done("signed_out");
  if (!forumLinkReady(env)) return done("off");
  const code = url.searchParams.get("code") ?? "";
  const state = url.searchParams.get("state") ?? "";
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(code) || !/^[A-Za-z0-9_-]{16,128}$/.test(state)) return done("failed");
  // The state is single use and only works for the account that asked.
  const used = await env.CHAT_DB.prepare(
    "DELETE FROM link_states WHERE state_hash = ? AND account_id = ? AND expires_at > ?",
  ).bind(await sha256Hex(state), account.id, nowSeconds()).run();
  if (used.meta.changes !== 1) return done("expired");
  const forum = await redeemForumCode(env, code, state);
  if (!forum) return done("failed");
  const result = await env.CHAT_DB.prepare(
    "INSERT OR IGNORE INTO forum_links (account_id, forum_user_id, forum_username, linked_at) VALUES (?, ?, ?, ?)",
  ).bind(account.id, forum.forumUserId, forum.username, nowSeconds()).run();
  if (result.meta.changes !== 1) return done("taken");
  await markAllRead(env, account.id);
  return done("ok");
}

async function unlinkForum(request, env) {
  const account = await requireAccount(env, request);
  await env.CHAT_DB.prepare("DELETE FROM forum_links WHERE account_id = ?").bind(account.id).run();
  return json({ ok: true });
}

// ---- employees: sign in with Wempo Accounts ----
// Wempo Accounts sends the browser back with ?wt=<one-time code>; the page
// posts it here and this trades it, over the ACCOUNTS_WORKER binding, for
// { userId, username, role }. Wempo Accounts answers with the PUBLIC role
// names (its api/core/roles.mjs publicRole): 'owner', 'admin' or 'user', not
// the forum's stored ones. Only these two exact names count; anyone else isn't an
// employee, so they don't get in this way (and an account that used to be
// one drops back to member).

const SSO_ROLES = Object.freeze({ owner: "owner", admin: "admin" });
const SSO_REFUSED = new HttpError(401, "sso_refused", "that sign-in link has expired. sign in again?");

async function redeemSsoCode(env, code) {
  try {
    const response = await env.ACCOUNTS_WORKER.fetch(new Request("https://sso.internal/api/sso/redeem", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-relay-token": env.RELAY_TOKEN,
        "x-relay-worker": env.RELAY_WORKER_NAME || "wempos-chat",
      },
      body: JSON.stringify({ code }),
    }));
    if (!response.ok) return null;
    const body = await response.json();
    if (!Number.isSafeInteger(body?.userId) || body.userId < 1) return null;
    if (typeof body.username !== "string" || typeof body.role !== "string") return null;
    return body;
  } catch {
    return null;
  }
}

async function freeUsername(env, wanted) {
  const base = wanted.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 26).padEnd(3, "_");
  for (const candidate of [base, `${base}_wa`, ...Array.from({ length: 20 }, (_, i) => `${base}_${i + 2}`)]) {
    if (!await env.CHAT_DB.prepare("SELECT 1 FROM accounts WHERE username = ?").bind(candidate).first()) return candidate;
  }
  return `staff_${randomToken(6).replace(/-/g, "_")}`;
}

async function ssoSignIn(request, env) {
  if (!ssoReady(env)) throw new HttpError(503, "sso_off", "Wempo Accounts sign-in isn't set up here yet");
  await rateLimit(env, "AUTH_RATE_LIMITER", clientIp(request));
  const { wt } = await readJson(request);
  if (typeof wt !== "string" || !/^[0-9a-f]{64}$/i.test(wt)) throw SSO_REFUSED;
  const employee = await redeemSsoCode(env, wt.toLowerCase());
  if (!employee) throw SSO_REFUSED;
  const role = Object.hasOwn(SSO_ROLES, employee.role) ? SSO_ROLES[employee.role] : "member";
  const subject = `wempo-accounts:${employee.userId}`;
  const db = env.CHAT_DB;
  let row = await db.prepare("SELECT * FROM accounts WHERE sso_subject = ?").bind(subject).first();
  if (!row && role === "member") {
    throw new HttpError(403, "not_employee", "Wempo Accounts sign-in is for employees. make a normal Wempo Chat account instead!");
  }
  if (row?.disabled_at) throw new HttpError(403, "disabled", "this account is switched off");
  if (!row) {
    const username = await freeUsername(env, employee.username);
    await db.prepare(
      "INSERT INTO accounts (username, display_name, role, sso_subject, created_at) VALUES (?, ?, ?, ?, ?)",
    ).bind(username, employee.username.slice(0, 64) || username, role, subject, nowSeconds()).run();
    row = await db.prepare("SELECT * FROM accounts WHERE sso_subject = ?").bind(subject).first();
  } else if (row.role !== role) {
    // Wempo Accounts is the truth for employee status, both ways.
    await db.prepare("UPDATE accounts SET role = ? WHERE id = ?").bind(role, row.id).run();
    row = { ...row, role };
  }
  const token = await createSession(env, row.id);
  return json({ account: accountShape(row) }, 200, { "set-cookie": sessionCookie(token) });
}

// ---- admin: switch an account off/on, and (owner only) hand out admin ----
// Admins act on members; the owner acts on members and admins. Nobody acts
// on the owner or on themselves. Switching an account off signs it out and
// hides what it wrote (read-time), without deleting anything.

async function adminAccount(request, env) {
  const actor = await requireAccount(env, request);
  if (!isStaff(actor)) throw new HttpError(403, "forbidden", "that's admins only");
  const body = await readJson(request);
  const target = typeof body.username === "string" && body.username.length <= 32
    ? await env.CHAT_DB.prepare("SELECT id, username, role, disabled_at FROM accounts WHERE username = ?").bind(body.username).first()
    : null;
  if (!target) throw new HttpError(404, "no_such_user", "couldn't find that person");
  const outranks = actor.role === "owner" ? target.role !== "owner" : target.role === "member";
  if (target.id === actor.id || !outranks) throw new HttpError(403, "forbidden", "you can't change that account");
  const db = env.CHAT_DB;
  if (typeof body.disabled === "boolean") {
    await db.batch([
      db.prepare("UPDATE accounts SET disabled_at = ? WHERE id = ?").bind(body.disabled ? nowSeconds() : null, target.id),
      db.prepare("DELETE FROM sessions WHERE account_id = ? AND ? = 1").bind(target.id, Number(body.disabled)),
    ]);
  }
  if (body.role !== undefined) {
    if (actor.role !== "owner" || !["member", "admin"].includes(body.role)) {
      throw new HttpError(403, "forbidden", "only the owner hands out admin");
    }
    await db.prepare("UPDATE accounts SET role = ? WHERE id = ?").bind(body.role, target.id).run();
  }
  const row = await db.prepare("SELECT username, role, disabled_at FROM accounts WHERE id = ?").bind(target.id).first();
  return json({ account: { username: row.username, role: row.role, disabled: row.disabled_at !== null } });
}

export async function handleAccountRoutes(request, env, url, path, method) {
  if (path === "/api/me" && method === "GET") return whoAmI(request, env, url);
  if (path === "/api/link/forum/callback" && method === "GET") return finishForumLink(request, env, url);
  const routes = {
    "POST /api/signup": signUp,
    "POST /api/login": signIn,
    "PATCH /api/me": rename,
    "POST /api/link/forum": startForumLink,
    "DELETE /api/link/forum": unlinkForum,
    "POST /api/sso/redeem": ssoSignIn,
    "POST /api/admin/accounts": adminAccount,
  };
  const handler = routes[`${method} ${path}`];
  if (handler) {
    requireSameOrigin(request, url);
    return handler(request, env);
  }
  if (path === "/api/logout" && method === "POST") {
    requireSameOrigin(request, url);
    await destroySession(env, request);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
  }
  return null;
}
