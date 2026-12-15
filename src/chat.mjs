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

// Chat: the lobby and 1:1 DMs.
import { HttpError, isStaff, json, nowSeconds, readJson, requireAccount, requireSameOrigin } from "./core.mjs";

// The lobby: one shared room, polled with an after=<id> cursor (same model
// as the forum's chat). Imported forum messages from members who haven't
// linked a chat account yet show their old forum name, marked as legacy.

export const LOBBY_MAX_CHARS = 500;
const PAGE_SIZE = 50;

const LOBBY_SELECT = `
  SELECT m.id, m.body, m.created_at,
         a.id AS account_id, a.username, a.display_name, a.role,
         m.legacy_forum_user_id, lu.forum_username AS legacy_forum_username
    FROM lobby_messages m
    LEFT JOIN accounts a ON a.id = COALESCE(m.account_id,
      (SELECT account_id FROM forum_links WHERE forum_user_id = m.legacy_forum_user_id))
    LEFT JOIN legacy_forum_users lu ON lu.forum_user_id = m.legacy_forum_user_id
   WHERE m.deleted_at IS NULL AND (a.id IS NULL OR a.disabled_at IS NULL)`;

function messageShape(row) {
  return {
    id: row.id,
    body: row.body,
    createdAt: new Date(row.created_at * 1000).toISOString(),
    author: row.account_id
      ? { id: row.account_id, username: row.username, displayName: row.display_name, role: row.role }
      : { legacy: true, forumUsername: row.legacy_forum_username ?? null },
  };
}

async function listLobby(env, url) {
  const after = Number.parseInt(url.searchParams.get("after") ?? "0", 10);
  const rows = Number.isSafeInteger(after) && after > 0
    ? await env.CHAT_DB.prepare(`${LOBBY_SELECT} AND m.id > ? ORDER BY m.id ASC LIMIT ?`).bind(after, PAGE_SIZE).all()
    : await env.CHAT_DB.prepare(`SELECT * FROM (${LOBBY_SELECT} ORDER BY m.id DESC LIMIT ?) ORDER BY id ASC`).bind(PAGE_SIZE).all();
  return json({ messages: rows.results.map(messageShape) });
}

async function postLobby(request, env) {
  const account = await requireAccount(env, request);
  const { body } = await readJson(request);
  const text = typeof body === "string" ? body.trim() : "";
  if (text.length < 1 || text.length > LOBBY_MAX_CHARS) {
    throw new HttpError(400, "bad_body", `messages are 1-${LOBBY_MAX_CHARS} characters`);
  }
  const result = await env.CHAT_DB.prepare(
    "INSERT INTO lobby_messages (account_id, body, created_at) VALUES (?, ?, ?)",
  ).bind(account.id, text, nowSeconds()).run();
  return json({ id: result.meta.last_row_id }, 201);
}

// Soft delete only: authors can remove their own message, admins anyone's.
async function deleteLobby(request, env, id) {
  const account = await requireAccount(env, request);
  const row = await env.CHAT_DB.prepare("SELECT account_id FROM lobby_messages WHERE id = ? AND deleted_at IS NULL").bind(id).first();
  if (!row) throw new HttpError(404, "not_found", "that message is gone");
  if (row.account_id !== account.id && !isStaff(account)) throw new HttpError(403, "forbidden", "you can't delete that one");
  await env.CHAT_DB.prepare("UPDATE lobby_messages SET deleted_at = ? WHERE id = ?").bind(nowSeconds(), id).run();
  return json({ ok: true });
}

export async function handleLobbyRoutes(request, env, url, path, method) {
  if (path === "/api/lobby" && method === "GET") return listLobby(env, url);
  if (path === "/api/lobby" && method === "POST") {
    requireSameOrigin(request, url);
    return postLobby(request, env);
  }
  const match = /^\/api\/lobby\/(\d{1,15})$/.exec(path);
  if (match && method === "DELETE") {
    requireSameOrigin(request, url);
    return deleteLobby(request, env, Number(match[1]));
  }
  return null;
}

// 1:1 DMs. A user can open a thread with any other active account unless
// either side has blocked the other. Only the two participants can read a
// thread; nobody else, admins included, outside the report flow (not built
// yet, so: nobody). Messages poll with an after=<id> cursor.
//
// v0 covers threads between chat accounts. Imported forum DMs (legacy_*
// columns) become readable once both sides have linked; that read path lands
// with the import script.

export const DM_MAX_CHARS = 1000;

const BLOCKED_SQL = `SELECT 1 FROM blocks
  WHERE (blocker_id = ?1 AND blocked_id = ?2) OR (blocker_id = ?2 AND blocked_id = ?1)`;

async function isBlocked(env, a, b) {
  return Boolean(await env.CHAT_DB.prepare(BLOCKED_SQL).bind(a, b).first());
}

async function threadFor(env, account, threadId) {
  const thread = await env.CHAT_DB.prepare(
    "SELECT * FROM dm_threads WHERE id = ? AND (account_a = ?2 OR account_b = ?2)",
  ).bind(threadId, account.id).first();
  if (!thread) throw new HttpError(404, "not_found", "that conversation isn't here");
  return thread;
}

async function openThread(request, env) {
  const account = await requireAccount(env, request);
  const { username } = await readJson(request);
  const other = typeof username === "string" && username.length <= 32
    ? await env.CHAT_DB.prepare("SELECT id FROM accounts WHERE username = ? AND disabled_at IS NULL").bind(username).first()
    : null;
  if (!other) throw new HttpError(404, "no_such_user", "couldn't find that person");
  if (other.id === account.id) throw new HttpError(400, "self_dm", "you can't DM yourself (yet :3)");
  if (await isBlocked(env, account.id, other.id)) throw new HttpError(403, "blocked", "you can't message this person");
  const [a, b] = account.id < other.id ? [account.id, other.id] : [other.id, account.id];
  await env.CHAT_DB.prepare(
    "INSERT OR IGNORE INTO dm_threads (account_a, account_b, created_at) VALUES (?, ?, ?)",
  ).bind(a, b, nowSeconds()).run();
  const thread = await env.CHAT_DB.prepare("SELECT id FROM dm_threads WHERE account_a = ? AND account_b = ?").bind(a, b).first();
  return json({ threadId: thread.id });
}

async function listThreads(request, env) {
  const account = await requireAccount(env, request);
  const rows = await env.CHAT_DB.prepare(
    `SELECT t.id, o.username, o.display_name,
            (SELECT MAX(id) FROM dm_messages m WHERE m.thread_id = t.id AND m.deleted_at IS NULL) AS last_id
       FROM dm_threads t
       JOIN accounts o ON o.id = CASE WHEN t.account_a = ?1 THEN t.account_b ELSE t.account_a END
      WHERE (t.account_a = ?1 OR t.account_b = ?1) AND o.disabled_at IS NULL
      ORDER BY last_id DESC NULLS LAST, t.id DESC`,
  ).bind(account.id).all();
  return json({
    threads: rows.results.map((r) => ({ id: r.id, with: { username: r.username, displayName: r.display_name } })),
  });
}

async function listMessages(request, env, url, threadId) {
  const account = await requireAccount(env, request);
  await threadFor(env, account, threadId);
  const after = Number.parseInt(url.searchParams.get("after") ?? "0", 10);
  const rows = await env.CHAT_DB.prepare(
    `SELECT m.id, m.body, m.created_at, a.username FROM dm_messages m
       LEFT JOIN accounts a ON a.id = m.account_id
      WHERE m.thread_id = ? AND m.id > ? AND m.deleted_at IS NULL
      ORDER BY m.id ASC LIMIT ?`,
  ).bind(threadId, Number.isSafeInteger(after) && after > 0 ? after : 0, PAGE_SIZE).all();
  return json({
    messages: rows.results.map((r) => ({
      id: r.id, body: r.body, author: r.username, createdAt: new Date(r.created_at * 1000).toISOString(),
    })),
  });
}

async function sendMessage(request, env, threadId) {
  const account = await requireAccount(env, request);
  const thread = await threadFor(env, account, threadId);
  const otherId = thread.account_a === account.id ? thread.account_b : thread.account_a;
  if (otherId === null || await isBlocked(env, account.id, otherId)) {
    throw new HttpError(403, "blocked", "you can't message this person");
  }
  const { body } = await readJson(request);
  const text = typeof body === "string" ? body.trim() : "";
  if (text.length < 1 || text.length > DM_MAX_CHARS) {
    throw new HttpError(400, "bad_body", `messages are 1-${DM_MAX_CHARS} characters`);
  }
  const result = await env.CHAT_DB.prepare(
    "INSERT INTO dm_messages (thread_id, account_id, body, created_at) VALUES (?, ?, ?, ?)",
  ).bind(threadId, account.id, text, nowSeconds()).run();
  return json({ id: result.meta.last_row_id }, 201);
}

async function setBlock(request, env, block) {
  const account = await requireAccount(env, request);
  const { username } = await readJson(request);
  const other = typeof username === "string" && username.length <= 32
    ? await env.CHAT_DB.prepare("SELECT id FROM accounts WHERE username = ?").bind(username).first()
    : null;
  if (!other || other.id === account.id) throw new HttpError(404, "no_such_user", "couldn't find that person");
  await env.CHAT_DB.prepare(
    block
      ? "INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)"
      : "DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ? AND ? IS NOT NULL",
  ).bind(account.id, other.id, nowSeconds()).run();
  return json({ ok: true });
}

export async function handleDmRoutes(request, env, url, path, method) {
  if (path === "/api/dms" && method === "GET") return listThreads(request, env);
  if (method !== "GET" && path.startsWith("/api/")) {
    if (path === "/api/dms" || path === "/api/blocks" || path.startsWith("/api/dms/")) requireSameOrigin(request, url);
  }
  if (path === "/api/dms" && method === "POST") return openThread(request, env);
  if (path === "/api/blocks" && method === "POST") return setBlock(request, env, true);
  if (path === "/api/blocks" && method === "DELETE") return setBlock(request, env, false);
  const match = /^\/api\/dms\/(\d{1,15})\/messages$/.exec(path);
  if (match && method === "GET") return listMessages(request, env, url, Number(match[1]));
  if (match && method === "POST") return sendMessage(request, env, Number(match[1]));
  return null;
}
