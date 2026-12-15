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

// The lobby: one shared room, polled with an after=<id> cursor (same model
// as the forum's chat). Imported forum messages from members who haven't
// linked a chat account yet show their old forum name, marked as legacy.
import { isStaff, requireAccount, requireSameOrigin } from "./core/auth.mjs";
import { nowSeconds } from "./core/crypto.mjs";
import { HttpError, json, readJson } from "./core/http.mjs";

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
