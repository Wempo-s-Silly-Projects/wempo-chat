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

// Chat: the lobby, Who's Online, 1:1 DMs, group DMs, pictures, reactions,
// reports and blocks.
//
// Everything reads through the v_* views (migration 0003), which resolve an
// imported forum row's owner through forum_links at read time. That is how
// linking a forum account "claims" old history without rewriting a row.
import {
  HttpError, IMAGE_CHUNK_BYTES, blobToBytes, currentAccount, equalConstantTime, imageResponse, isStaff, json,
  nowSeconds, rateLimit, readImageUpload, readJson, requireAccount, requireSameOrigin,
} from "./core.mjs";

export const LOBBY_MAX_CHARS = 500;
export const DM_MAX_CHARS = 1000;
export const GROUP_MAX_MEMBERS = 10;
export const GROUP_NAME_MAX = 60;
export const REPORT_REASON_MAX = 500;
export const PRESENCE_WINDOW_SECONDS = 180;
const PAGE_SIZE = 50;
const ROSTER_LIMIT = 60;
const LIST_LIMIT = 200;
const IMAGE_TOKEN = /^\[img:([0-9a-f-]{36})\]$/;
const REACTIONS = ["like", "dislike"];

// ---- shared SQL ----
// In every query here ?1 is the viewer's account id (NULL for a guest).

const blockedSql = (other) => `EXISTS (SELECT 1 FROM v_blocks k WHERE
  (k.blocker_id = ?1 AND k.blocked_id = ${other}) OR (k.blocker_id = ${other} AND k.blocked_id = ?1))`;

// The visibility rule for a message row `m` joined to its author `a`: not
// deleted, not hidden by the forum at import time, author not disabled, and
// no block either way between the viewer and the author.
const VISIBLE = `m.deleted_at IS NULL AND m.legacy_hidden = 0
  AND (a.id IS NULL OR a.disabled_at IS NULL) AND NOT ${blockedSql("m.author_id")}`;

const messageSelect = (view) => `
  SELECT m.id, m.body, m.created_at, m.author_id, m.legacy_name, a.username, a.display_name, a.role
    FROM ${view} m LEFT JOIN accounts a ON a.id = m.author_id
   WHERE m.conversation_id = ?2 AND ${VISIBLE}`;

// Messages from other people newer than my read mark, as a subquery.
const unreadSql = (kind, view, conversation) => `(
  SELECT COUNT(*) FROM ${view} m LEFT JOIN accounts a ON a.id = m.author_id
   WHERE m.conversation_id = ${conversation} AND m.author_id IS NOT ?1 AND ${VISIBLE}
     AND m.id > COALESCE((SELECT last_read_id FROM read_marks
       WHERE account_id = ?1 AND kind = '${kind}' AND conversation_id = ${conversation}), 0))`;

const iso = (seconds) => new Date(seconds * 1000).toISOString();

export function personShape(row, legacyName = row.legacy_name) {
  return row.username
    ? { id: row.account_id ?? row.author_id ?? row.id, username: row.username, displayName: row.display_name, role: row.role }
    : { legacy: true, forumUsername: legacyName ?? null };
}

function messageShape(row, viewerId) {
  const image = IMAGE_TOKEN.exec(row.body);
  return {
    id: row.id,
    body: row.body,
    ...(image ? { image: `/api/images/${image[1]}` } : {}),
    createdAt: iso(row.created_at),
    mine: viewerId !== null && row.author_id === viewerId,
    author: personShape(row),
  };
}

function cursor(url, name) {
  const value = Number.parseInt(url.searchParams.get(name) ?? "0", 10);
  return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

// One page of a conversation: ?after=<id> polls for newer messages,
// ?before=<id> pages back, neither gives the newest page. Oldest first.
async function messagePage(env, view, viewerId, conversationId, url) {
  const after = cursor(url, "after");
  const base = messageSelect(view);
  const rows = after
    ? await env.CHAT_DB.prepare(`${base} AND m.id > ?3 ORDER BY m.id ASC LIMIT ?4`)
      .bind(viewerId, conversationId, after, PAGE_SIZE).all()
    : await env.CHAT_DB.prepare(`SELECT * FROM (${base} AND (?3 = 0 OR m.id < ?3) ORDER BY m.id DESC LIMIT ?4) ORDER BY id ASC`)
      .bind(viewerId, conversationId, cursor(url, "before"), PAGE_SIZE).all();
  return rows.results;
}

function readText(value, max) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length < 1 || text.length > max) throw new HttpError(400, "bad_body", `messages are 1-${max} characters`);
  return text;
}

async function findAccount(env, username, { includeDisabled = false } = {}) {
  if (typeof username !== "string" || username.length < 3 || username.length > 32) return null;
  return env.CHAT_DB.prepare(
    `SELECT id, username, display_name, role, disabled_at FROM accounts WHERE username = ?
       ${includeDisabled ? "" : "AND disabled_at IS NULL"}`,
  ).bind(username).first();
}

async function isBlocked(env, a, b) {
  return Boolean(await env.CHAT_DB.prepare(`SELECT 1 WHERE ${blockedSql("?2")}`).bind(a, b).first());
}

// ---- the lobby: one shared room, polled with an after=<id> cursor ----

async function listLobby(request, env, url) {
  const viewer = await currentAccount(env, request);
  const viewerId = viewer?.id ?? null;
  const rows = await messagePage(env, "v_lobby", viewerId, 0, url);
  return json({ messages: rows.map((row) => messageShape(row, viewerId)) });
}

async function postLobby(request, env) {
  const account = await requireAccount(env, request);
  await rateLimit(env, "SEND_RATE_LIMITER", account.id);
  const text = readText((await readJson(request)).body, LOBBY_MAX_CHARS);
  const result = await env.CHAT_DB.prepare(
    "INSERT INTO lobby_messages (account_id, body, created_at) VALUES (?, ?, ?)",
  ).bind(account.id, text, nowSeconds()).run();
  return json({ id: result.meta.last_row_id }, 201);
}

// Soft delete only: authors can remove their own message, admins anyone's.
async function deleteLobby(request, env, id) {
  const account = await requireAccount(env, request);
  const row = await env.CHAT_DB.prepare("SELECT author_id FROM v_lobby WHERE id = ? AND deleted_at IS NULL").bind(id).first();
  if (!row) throw new HttpError(404, "not_found", "that message is gone");
  if (row.author_id !== account.id && !isStaff(account)) throw new HttpError(403, "forbidden", "you can't delete that one");
  await env.CHAT_DB.prepare("UPDATE lobby_messages SET deleted_at = ? WHERE id = ?").bind(nowSeconds(), id).run();
  return json({ ok: true });
}

// ---- Who's Online: a heartbeat row per account, fresh for three minutes ----

async function roster(env, viewerId) {
  const rows = await env.CHAT_DB.prepare(
    `SELECT a.id, a.username, a.display_name, a.role FROM presence p JOIN accounts a ON a.id = p.account_id
      WHERE p.last_seen > ?2 AND p.invisible = 0 AND a.disabled_at IS NULL AND NOT ${blockedSql("a.id")}
      ORDER BY a.username LIMIT ?3`,
  ).bind(viewerId, nowSeconds() - PRESENCE_WINDOW_SECONDS, ROSTER_LIMIT).all();
  return rows.results.map((row) => personShape(row));
}

async function unreadTotals(env, viewerId) {
  return env.CHAT_DB.prepare(
    `SELECT
       (SELECT COALESCE(SUM(${unreadSql("dm", "v_dm_messages", "t.id")}), 0) FROM v_dm_threads t
         WHERE t.a = ?1 OR t.b = ?1) AS dms,
       (SELECT COALESCE(SUM(${unreadSql("group", "v_group_messages", "gm.group_id")}), 0) FROM v_group_members gm
         WHERE gm.account_id = ?1) AS groups`,
  ).bind(viewerId).first();
}

// POST: "I'm here" (and optionally { invisible }), answers who else is plus
// my unread totals, so one poll keeps the whole sidebar fresh.
async function heartbeat(request, env) {
  const account = await requireAccount(env, request);
  const { invisible } = await readJson(request);
  const flag = typeof invisible === "boolean" ? Number(invisible) : null;
  await env.CHAT_DB.prepare(
    `INSERT INTO presence (account_id, last_seen, invisible) VALUES (?1, ?2, COALESCE(?3, 0))
     ON CONFLICT(account_id) DO UPDATE SET last_seen = ?2, invisible = COALESCE(?3, invisible)`,
  ).bind(account.id, nowSeconds(), flag).run();
  const mine = await env.CHAT_DB.prepare("SELECT invisible FROM presence WHERE account_id = ?").bind(account.id).first();
  return json({
    online: await roster(env, account.id),
    unread: await unreadTotals(env, account.id),
    invisible: Boolean(mine?.invisible),
  });
}

// ---- conversations: the parts 1:1 DMs and groups share ----

const DM = { kind: "dm", view: "v_dm_messages", table: "dm_messages", column: "thread_id" };
const GROUP = { kind: "group", view: "v_group_messages", table: "dm_group_messages", column: "group_id" };

async function threadFor(env, account, threadId) {
  const thread = await env.CHAT_DB.prepare(
    "SELECT * FROM v_dm_threads WHERE id = ?1 AND (a = ?2 OR b = ?2)",
  ).bind(threadId, account.id).first();
  if (!thread) throw new HttpError(404, "not_found", "that conversation isn't here");
  return { ...thread, otherId: thread.a === account.id ? thread.b : thread.a };
}

async function groupFor(env, account, groupId) {
  const group = await env.CHAT_DB.prepare(
    `SELECT g.id, g.name, g.created_at,
            COALESCE(g.creator_id, (SELECT account_id FROM forum_links WHERE forum_user_id = g.legacy_forum_creator_id)) AS creator_id
       FROM dm_groups g
      WHERE g.id = ?1 AND EXISTS (SELECT 1 FROM v_group_members WHERE group_id = g.id AND account_id = ?2)`,
  ).bind(groupId, account.id).first();
  if (!group) throw new HttpError(404, "not_found", "that conversation isn't here");
  return group;
}

// The gate every write into a conversation passes: you're in it, and (1:1)
// the other side is here, enabled and not blocked either way.
async function writable(env, conversation, account, id) {
  if (conversation === GROUP) return groupFor(env, account, id);
  const thread = await threadFor(env, account, id);
  if (thread.otherId === null) {
    throw new HttpError(403, "not_here_yet", "this person hasn't moved to Wempo Chat yet");
  }
  const other = await env.CHAT_DB.prepare("SELECT disabled_at FROM accounts WHERE id = ?").bind(thread.otherId).first();
  if (!other || other.disabled_at !== null || await isBlocked(env, account.id, thread.otherId)) {
    throw new HttpError(403, "blocked", "you can't message this person");
  }
  return thread;
}

async function listMessages(request, env, url, conversation, id) {
  const account = await requireAccount(env, request);
  if (conversation === GROUP) await groupFor(env, account, id);
  else await threadFor(env, account, id);
  const rows = await messagePage(env, conversation.view, account.id, id, url);
  const messages = rows.map((row) => messageShape(row, account.id));
  if (conversation === DM && rows.length) {
    const reactions = await env.CHAT_DB.prepare(
      `SELECT r.message_id, r.emoji, COUNT(*) AS n, MAX(r.account_id IS ?1) AS mine
         FROM v_dm_reactions r LEFT JOIN accounts a ON a.id = r.account_id
        WHERE r.message_id BETWEEN ?2 AND ?3 AND (a.id IS NULL OR a.disabled_at IS NULL)
          AND NOT ${blockedSql("r.account_id")}
        GROUP BY r.message_id, r.emoji`,
    ).bind(account.id, rows[0].id, rows.at(-1).id).all();
    const byId = new Map(messages.map((m) => [m.id, m]));
    for (const m of messages) m.reactions = { like: 0, dislike: 0, mine: null };
    for (const row of reactions.results) {
      const message = byId.get(row.message_id);
      if (!message || !REACTIONS.includes(row.emoji)) continue;
      message.reactions[row.emoji] = row.n;
      if (row.mine) message.reactions.mine = row.emoji;
    }
  }
  return json({ messages });
}

async function sendMessage(request, env, conversation, id) {
  const account = await requireAccount(env, request);
  await writable(env, conversation, account, id);
  await rateLimit(env, "SEND_RATE_LIMITER", account.id);
  const text = readText((await readJson(request)).body, DM_MAX_CHARS);
  const result = await env.CHAT_DB.prepare(
    `INSERT INTO ${conversation.table} (${conversation.column}, account_id, body, created_at) VALUES (?, ?, ?, ?)`,
  ).bind(id, account.id, text, nowSeconds()).run();
  return json({ id: result.meta.last_row_id }, 201);
}

// A picture is stored and posted in one batch: the image row, its chunks,
// and the message whose body is the [img:<id>] token.
async function sendImage(request, env, conversation, id) {
  const account = await requireAccount(env, request);
  await writable(env, conversation, account, id);
  await rateLimit(env, "UPLOAD_RATE_LIMITER", account.id);
  const image = await readImageUpload(request);
  const db = env.CHAT_DB;
  const imageId = crypto.randomUUID();
  const now = nowSeconds();
  const statements = [db.prepare(
    "INSERT INTO dm_images (id, uploader_id, thread_id, group_id, mime, hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(imageId, account.id, conversation === DM ? id : null, conversation === GROUP ? id : null, image.mime, image.hash, now)];
  for (let seq = 0, offset = 0; offset < image.bytes.length; seq += 1, offset += IMAGE_CHUNK_BYTES) {
    statements.push(db.prepare("INSERT INTO dm_image_chunks (image_id, seq, data) VALUES (?, ?, ?)")
      .bind(imageId, seq, image.bytes.subarray(offset, offset + IMAGE_CHUNK_BYTES)));
  }
  statements.push(db.prepare(
    `INSERT INTO ${conversation.table} (${conversation.column}, account_id, body, created_at) VALUES (?, ?, ?, ?)`,
  ).bind(id, account.id, `[img:${imageId}]`, now));
  const results = await db.batch(statements);
  return json({ id: results.at(-1).meta.last_row_id, image: `/api/images/${imageId}` }, 201);
}

async function markRead(request, env, conversation, id) {
  const account = await requireAccount(env, request);
  if (conversation === GROUP) await groupFor(env, account, id);
  else await threadFor(env, account, id);
  const { lastId } = await readJson(request);
  if (!Number.isSafeInteger(lastId) || lastId < 1) throw new HttpError(400, "bad_cursor", "couldn't read that request");
  await env.CHAT_DB.prepare(
    `INSERT INTO read_marks (account_id, kind, conversation_id, last_read_id) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(account_id, kind, conversation_id) DO UPDATE SET last_read_id = MAX(last_read_id, ?4)`,
  ).bind(account.id, conversation.kind, id, lastId).run();
  return json({ ok: true });
}

// Only signed-in members of the picture's own conversation get the bytes
// (plus admins while that 1:1 thread has an open report). Everything else,
// hidden uploader and block pairs included, is the same 404.
async function serveImage(request, env, imageId) {
  const account = await requireAccount(env, request);
  const row = await env.CHAT_DB.prepare(
    `SELECT i.id, i.mime FROM v_dm_images i LEFT JOIN accounts a ON a.id = i.uploader_id
      WHERE i.id = ?2 AND i.legacy_hidden = 0 AND (a.id IS NULL OR a.disabled_at IS NULL)
        AND ((i.thread_id IS NOT NULL AND EXISTS (
               SELECT 1 FROM v_dm_threads t WHERE t.id = i.thread_id AND (t.a = ?1 OR t.b = ?1))
              AND NOT ${blockedSql("i.uploader_id")})
          OR (i.group_id IS NOT NULL AND EXISTS (
               SELECT 1 FROM v_group_members gm WHERE gm.group_id = i.group_id AND gm.account_id = ?1)
              AND NOT ${blockedSql("i.uploader_id")})
          OR (?3 = 1 AND i.thread_id IN (SELECT thread_id FROM dm_reports WHERE status = 'open')))`,
  ).bind(account.id, imageId, Number(isStaff(account))).first();
  const notFound = new HttpError(404, "not_found", "that picture isn't here");
  if (!row) throw notFound;
  const chunks = (await env.CHAT_DB.prepare("SELECT data FROM dm_image_chunks WHERE image_id = ? ORDER BY seq")
    .bind(row.id).all()).results.map((chunk) => blobToBytes(chunk.data));
  const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  const response = imageResponse(bytes, row.mime);
  if (!response) throw notFound;
  return response;
}

// ---- 1:1 DMs ----
// Anyone can open a thread with any other active account unless either side
// has blocked the other. Only the two participants can read it; admins only
// through an open report.

async function openThread(request, env) {
  const account = await requireAccount(env, request);
  const other = await findAccount(env, (await readJson(request)).username);
  if (!other) throw new HttpError(404, "no_such_user", "couldn't find that person");
  if (other.id === account.id) throw new HttpError(400, "self_dm", "you can't DM yourself (yet :3)");
  if (await isBlocked(env, account.id, other.id)) throw new HttpError(403, "blocked", "you can't message this person");
  const find = () => env.CHAT_DB.prepare(
    "SELECT id FROM v_dm_threads WHERE (a = ?1 AND b = ?2) OR (a = ?2 AND b = ?1) ORDER BY id LIMIT 1",
  ).bind(account.id, other.id).first();
  let thread = await find();
  if (!thread) {
    const [a, b] = account.id < other.id ? [account.id, other.id] : [other.id, account.id];
    await env.CHAT_DB.prepare(
      "INSERT OR IGNORE INTO dm_threads (account_a, account_b, created_at) VALUES (?, ?, ?)",
    ).bind(a, b, nowSeconds()).run();
    thread = await find();
  }
  return json({ threadId: thread.id });
}

async function listThreads(request, env) {
  const account = await requireAccount(env, request);
  const rows = await env.CHAT_DB.prepare(
    `SELECT t.id, o.id AS account_id, o.username, o.display_name, o.role,
            CASE WHEN t.a IS ?1 THEN t.legacy_name_b ELSE t.legacy_name_a END AS legacy_name,
            (SELECT MAX(id) FROM dm_messages WHERE thread_id = t.id AND deleted_at IS NULL) AS last_id,
            ${unreadSql("dm", "v_dm_messages", "t.id")} AS unread
       FROM v_dm_threads t
       LEFT JOIN accounts o ON o.id = CASE WHEN t.a IS ?1 THEN t.b ELSE t.a END
      WHERE (t.a = ?1 OR t.b = ?1) AND (o.id IS NULL OR o.disabled_at IS NULL)
      ORDER BY last_id DESC NULLS LAST, t.id DESC LIMIT ?2`,
  ).bind(account.id, LIST_LIMIT).all();
  return json({ threads: rows.results.map((row) => ({ id: row.id, with: personShape(row), unread: row.unread })) });
}

// One reaction per person per message. Taking it back stores 'none' (see
// migration 0003) so an imported reaction of the same person stays put.
async function setReaction(request, env, messageId, method) {
  const account = await requireAccount(env, request);
  await rateLimit(env, "SEND_RATE_LIMITER", account.id);
  const message = await env.CHAT_DB.prepare(
    `SELECT m.conversation_id FROM v_dm_messages m LEFT JOIN accounts a ON a.id = m.author_id
      WHERE m.id = ?2 AND ${VISIBLE}`,
  ).bind(account.id, messageId).first();
  if (!message) throw new HttpError(404, "not_found", "couldn't find that message");
  await threadFor(env, account, message.conversation_id);
  const value = method === "DELETE" ? "none" : (await readJson(request)).value;
  if (value !== "none" && !REACTIONS.includes(value)) throw new HttpError(400, "bad_reaction", "pick like or dislike");
  await env.CHAT_DB.prepare(
    `INSERT INTO dm_message_reactions (message_id, account_id, emoji, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(message_id, account_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at`,
  ).bind(messageId, account.id, value, nowSeconds()).run();
  return json({ ok: true, mine: value === "none" ? null : value });
}

// ---- reports: the one way a 1:1 conversation reaches the admins ----

async function reportThread(request, env, threadId) {
  const account = await requireAccount(env, request);
  await threadFor(env, account, threadId);
  await rateLimit(env, "UPLOAD_RATE_LIMITER", account.id);
  const { reason } = await readJson(request);
  const text = typeof reason === "string" ? reason.trim() : "";
  if (text.length < 1 || text.length > REPORT_REASON_MAX) {
    throw new HttpError(400, "bad_reason", `say what's wrong in 1-${REPORT_REASON_MAX} characters`);
  }
  const result = await env.CHAT_DB.prepare(
    "INSERT OR IGNORE INTO dm_reports (thread_id, reporter_id, reason, status, created_at) VALUES (?, ?, ?, 'open', ?)",
  ).bind(threadId, account.id, text, nowSeconds()).run();
  if (result.meta.changes !== 1) throw new HttpError(409, "already_reported", "you already have an open report on this conversation");
  return json({ ok: true }, 201);
}

async function requireStaff(env, request) {
  const account = await requireAccount(env, request);
  if (!isStaff(account)) throw new HttpError(403, "forbidden", "that's admins only");
  return account;
}

async function listReports(request, env) {
  await requireStaff(env, request);
  return json({ reports: await openReports(env) });
}

async function openReports(env) {
  const rows = await env.CHAT_DB.prepare(
    `SELECT r.id, r.thread_id, r.reason, r.created_at, rep.username AS reporter,
            pa.username AS name_a, pb.username AS name_b, t.legacy_name_a, t.legacy_name_b
       FROM dm_reports r
       LEFT JOIN accounts rep ON rep.id = COALESCE(r.reporter_id,
         (SELECT account_id FROM forum_links WHERE forum_user_id = r.legacy_forum_user_id))
       JOIN v_dm_threads t ON t.id = r.thread_id
       LEFT JOIN accounts pa ON pa.id = t.a LEFT JOIN accounts pb ON pb.id = t.b
      WHERE r.status = 'open' ORDER BY r.created_at ASC, r.id ASC LIMIT ?`,
  ).bind(LIST_LIMIT).all();
  return rows.results.map((row) => ({
    id: row.id,
    threadId: row.thread_id,
    reporter: row.reporter ?? null,
    between: [row.name_a ?? row.legacy_name_a ?? null, row.name_b ?? row.legacy_name_b ?? null],
    reason: row.reason,
    createdAt: iso(row.created_at),
  }));
}

async function openReport(env, reportId) {
  const report = await env.CHAT_DB.prepare("SELECT id, thread_id FROM dm_reports WHERE id = ? AND status = 'open'").bind(reportId).first();
  if (!report) throw new HttpError(404, "not_found", "couldn't find that open report");
  return report;
}

// Admins read a reported thread as nobody in particular (no block filter),
// newest page first, and only while the report is open.
async function readReport(request, env, url, reportId) {
  await requireStaff(env, request);
  const report = await openReport(env, reportId);
  const rows = await messagePage(env, "v_dm_messages", null, report.thread_id, url);
  return json({ messages: rows.map((row) => messageShape(row, null)) });
}

async function resolveReport(request, env, reportId) {
  const account = await requireStaff(env, request);
  return markResolved(env, reportId, account.id);
}

// resolvedBy is NULL when a forum admin resolves it from the admin panel;
// the forum's own mod log records who did it.
async function markResolved(env, reportId, resolvedBy) {
  await openReport(env, reportId);
  await env.CHAT_DB.prepare(
    "UPDATE dm_reports SET status = 'resolved', resolved_at = ?, resolved_by = ? WHERE id = ? AND status = 'open'",
  ).bind(nowSeconds(), resolvedBy, reportId).run();
  return json({ ok: true });
}

// ---- group DMs: up to ten people, a name of up to sixty characters ----
// The creator manages the group (rename, add, remove). If the creator has
// left, the longest-standing member does. A group with nobody left in it
// stays in the database; nothing is deleted.

async function groupMembers(env, groupId) {
  const rows = await env.CHAT_DB.prepare(
    `SELECT vm.account_id, vm.legacy_name, a.username, a.display_name, a.role
       FROM v_group_members vm LEFT JOIN accounts a ON a.id = vm.account_id
      WHERE vm.group_id = ? AND vm.legacy_hidden = 0 AND (a.id IS NULL OR a.disabled_at IS NULL)
      ORDER BY vm.joined_at, vm.account_id IS NULL, vm.account_id`,
  ).bind(groupId).all();
  return rows.results;
}

function managerId(group, members) {
  const ids = members.map((m) => m.account_id).filter((id) => id !== null);
  return ids.includes(group.creator_id) ? group.creator_id : (ids[0] ?? null);
}

function readGroupName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  if (name.length > GROUP_NAME_MAX) throw new HttpError(400, "bad_name", `group names are up to ${GROUP_NAME_MAX} characters`);
  return name;
}

// Someone you can put in a group: exists, isn't you, no block either way.
async function invitee(env, account, username) {
  const other = await findAccount(env, username);
  if (!other || other.id === account.id) throw new HttpError(404, "no_such_user", `couldn't find ${String(username).slice(0, 32)}`);
  if (await isBlocked(env, account.id, other.id)) throw new HttpError(403, "blocked", "you can't add this person");
  return other;
}

async function createGroup(request, env) {
  const account = await requireAccount(env, request);
  await rateLimit(env, "SEND_RATE_LIMITER", account.id);
  const body = await readJson(request);
  const name = readGroupName(body.name);
  const usernames = Array.isArray(body.usernames) ? body.usernames : [];
  if (usernames.length < 1 || usernames.length > GROUP_MAX_MEMBERS - 1) {
    throw new HttpError(400, "bad_members", `groups are you plus 1 to ${GROUP_MAX_MEMBERS - 1} other people`);
  }
  const others = new Map();
  for (const username of usernames) {
    const other = await invitee(env, account, username);
    others.set(other.id, other);
  }
  const now = nowSeconds();
  const created = await env.CHAT_DB.prepare("INSERT INTO dm_groups (creator_id, name, created_at) VALUES (?, ?, ?)")
    .bind(account.id, name, now).run();
  const groupId = created.meta.last_row_id;
  await env.CHAT_DB.batch([account.id, ...others.keys()].map((id) => env.CHAT_DB.prepare(
    "INSERT INTO dm_group_members (group_id, account_id, joined_at) VALUES (?, ?, ?)",
  ).bind(groupId, id, now)));
  return json({ groupId }, 201);
}

async function listGroups(request, env) {
  const account = await requireAccount(env, request);
  const rows = await env.CHAT_DB.prepare(
    `SELECT g.id, g.name,
            (SELECT COUNT(*) FROM v_group_members x WHERE x.group_id = g.id) AS members,
            (SELECT MAX(id) FROM dm_group_messages WHERE group_id = g.id AND deleted_at IS NULL) AS last_id,
            ${unreadSql("group", "v_group_messages", "g.id")} AS unread
       FROM dm_groups g JOIN v_group_members gm ON gm.group_id = g.id AND gm.account_id = ?1
      ORDER BY last_id DESC NULLS LAST, g.id DESC LIMIT ?2`,
  ).bind(account.id, LIST_LIMIT).all();
  return json({ groups: rows.results.map((row) => ({ id: row.id, name: row.name, members: row.members, unread: row.unread })) });
}

async function showGroup(request, env, groupId) {
  const account = await requireAccount(env, request);
  const group = await groupFor(env, account, groupId);
  const members = await groupMembers(env, groupId);
  return json({
    group: {
      id: group.id,
      name: group.name,
      canManage: managerId(group, members) === account.id,
      members: members.map((row) => personShape(row)),
    },
  });
}

async function managedGroup(env, account, groupId) {
  const group = await groupFor(env, account, groupId);
  if (managerId(group, await groupMembers(env, groupId)) !== account.id) {
    throw new HttpError(403, "forbidden", "only the person running the group can change it");
  }
  return group;
}

async function renameGroup(request, env, groupId) {
  const account = await requireAccount(env, request);
  await managedGroup(env, account, groupId);
  const name = readGroupName((await readJson(request)).name);
  await env.CHAT_DB.prepare("UPDATE dm_groups SET name = ? WHERE id = ?").bind(name, groupId).run();
  return json({ ok: true, name });
}

async function addMember(request, env, groupId) {
  const account = await requireAccount(env, request);
  await managedGroup(env, account, groupId);
  const other = await invitee(env, account, (await readJson(request)).username);
  const db = env.CHAT_DB;
  if (await db.prepare("SELECT 1 FROM v_group_members WHERE group_id = ? AND account_id = ?").bind(groupId, other.id).first()) {
    throw new HttpError(409, "already_member", "they're already in here");
  }
  const count = await db.prepare("SELECT COUNT(*) AS n FROM dm_group_members WHERE group_id = ? AND left_at IS NULL").bind(groupId).first();
  if (count.n >= GROUP_MAX_MEMBERS) throw new HttpError(400, "group_full", `groups hold up to ${GROUP_MAX_MEMBERS} people`);
  // Coming back after leaving re-opens the old row (native or imported).
  const back = await db.prepare(`UPDATE dm_group_members SET left_at = NULL, joined_at = ?3 WHERE group_id = ?1 AND ${MY_MEMBERSHIP}`)
    .bind(groupId, other.id, nowSeconds()).run();
  if (back.meta.changes === 0) {
    await db.prepare("INSERT INTO dm_group_members (group_id, account_id, joined_at) VALUES (?, ?, ?)")
      .bind(groupId, other.id, nowSeconds()).run();
  }
  return json({ ok: true }, 201);
}

// A person's membership row: their own, or the imported one they claimed.
const MY_MEMBERSHIP = `(account_id = ?2 OR legacy_forum_user_id =
  (SELECT forum_user_id FROM forum_links WHERE account_id = ?2))`;

async function removeMember(request, env, groupId, username) {
  const account = await requireAccount(env, request);
  await managedGroup(env, account, groupId);
  const other = await findAccount(env, username, { includeDisabled: true });
  if (!other || other.id === account.id) throw new HttpError(404, "no_such_user", "couldn't find that person in here");
  const result = await env.CHAT_DB.prepare(
    `UPDATE dm_group_members SET left_at = ?3 WHERE group_id = ?1 AND left_at IS NULL AND ${MY_MEMBERSHIP}`,
  ).bind(groupId, other.id, nowSeconds()).run();
  if (result.meta.changes === 0) throw new HttpError(404, "no_such_user", "couldn't find that person in here");
  return json({ ok: true });
}

async function leaveGroup(request, env, groupId) {
  const account = await requireAccount(env, request);
  await groupFor(env, account, groupId);
  await env.CHAT_DB.prepare(
    `UPDATE dm_group_members SET left_at = ?3 WHERE group_id = ?1 AND left_at IS NULL AND ${MY_MEMBERSHIP}`,
  ).bind(groupId, account.id, nowSeconds()).run();
  return json({ ok: true });
}

// ---- blocks ----

async function setBlock(request, env, block) {
  const account = await requireAccount(env, request);
  const other = await findAccount(env, (await readJson(request)).username, { includeDisabled: true });
  if (!other || other.id === account.id) throw new HttpError(404, "no_such_user", "couldn't find that person");
  const db = env.CHAT_DB;
  if (block) {
    await db.prepare("INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)")
      .bind(account.id, other.id, nowSeconds()).run();
  } else {
    // An imported forum block is switched off, never deleted.
    await db.batch([
      db.prepare("DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?").bind(account.id, other.id),
      db.prepare(
        `UPDATE legacy_blocks SET removed_at = ?3 WHERE removed_at IS NULL
            AND blocker_forum_id = (SELECT forum_user_id FROM forum_links WHERE account_id = ?1)
            AND blocked_forum_id = (SELECT forum_user_id FROM forum_links WHERE account_id = ?2)`,
      ).bind(account.id, other.id, nowSeconds()),
    ]);
  }
  return json({ ok: true });
}

async function listBlocks(request, env) {
  const account = await requireAccount(env, request);
  const rows = await env.CHAT_DB.prepare(
    "SELECT a.username FROM v_blocks k JOIN accounts a ON a.id = k.blocked_id WHERE k.blocker_id = ? ORDER BY a.username",
  ).bind(account.id).all();
  return json({ blocked: rows.results.map((row) => row.username) });
}

// ---- routes ----

const ID = "(\\d{1,15})";
const ROUTES = [
  ["GET", /^\/api\/lobby$/, (c) => listLobby(c.request, c.env, c.url)],
  ["POST", /^\/api\/lobby$/, (c) => postLobby(c.request, c.env)],
  ["DELETE", new RegExp(`^/api/lobby/${ID}$`), (c, id) => deleteLobby(c.request, c.env, id)],
  ["POST", /^\/api\/presence$/, (c) => heartbeat(c.request, c.env)],
  ["GET", /^\/api\/presence$/, async (c) => json({ online: await roster(c.env, (await currentAccount(c.env, c.request))?.id ?? null) })],
  ["GET", /^\/api\/dms$/, (c) => listThreads(c.request, c.env)],
  ["POST", /^\/api\/dms$/, (c) => openThread(c.request, c.env)],
  ["GET", new RegExp(`^/api/dms/${ID}/messages$`), (c, id) => listMessages(c.request, c.env, c.url, DM, id)],
  ["POST", new RegExp(`^/api/dms/${ID}/messages$`), (c, id) => sendMessage(c.request, c.env, DM, id)],
  ["POST", new RegExp(`^/api/dms/${ID}/images$`), (c, id) => sendImage(c.request, c.env, DM, id)],
  ["POST", new RegExp(`^/api/dms/${ID}/read$`), (c, id) => markRead(c.request, c.env, DM, id)],
  ["POST", new RegExp(`^/api/dms/${ID}/report$`), (c, id) => reportThread(c.request, c.env, id)],
  ["PUT", new RegExp(`^/api/dms/messages/${ID}/reaction$`), (c, id) => setReaction(c.request, c.env, id, "PUT")],
  ["DELETE", new RegExp(`^/api/dms/messages/${ID}/reaction$`), (c, id) => setReaction(c.request, c.env, id, "DELETE")],
  ["GET", /^\/api\/groups$/, (c) => listGroups(c.request, c.env)],
  ["POST", /^\/api\/groups$/, (c) => createGroup(c.request, c.env)],
  ["GET", new RegExp(`^/api/groups/${ID}$`), (c, id) => showGroup(c.request, c.env, id)],
  ["PATCH", new RegExp(`^/api/groups/${ID}$`), (c, id) => renameGroup(c.request, c.env, id)],
  ["GET", new RegExp(`^/api/groups/${ID}/messages$`), (c, id) => listMessages(c.request, c.env, c.url, GROUP, id)],
  ["POST", new RegExp(`^/api/groups/${ID}/messages$`), (c, id) => sendMessage(c.request, c.env, GROUP, id)],
  ["POST", new RegExp(`^/api/groups/${ID}/images$`), (c, id) => sendImage(c.request, c.env, GROUP, id)],
  ["POST", new RegExp(`^/api/groups/${ID}/read$`), (c, id) => markRead(c.request, c.env, GROUP, id)],
  ["POST", new RegExp(`^/api/groups/${ID}/members$`), (c, id) => addMember(c.request, c.env, id)],
  ["DELETE", new RegExp(`^/api/groups/${ID}/members/([a-zA-Z0-9_]{3,32})$`), (c, id, name) => removeMember(c.request, c.env, id, name)],
  ["POST", new RegExp(`^/api/groups/${ID}/leave$`), (c, id) => leaveGroup(c.request, c.env, id)],
  ["GET", /^\/api\/images\/([0-9a-f-]{36})$/, (c, id) => serveImage(c.request, c.env, id)],
  ["GET", /^\/api\/blocks$/, (c) => listBlocks(c.request, c.env)],
  ["POST", /^\/api\/blocks$/, (c) => setBlock(c.request, c.env, true)],
  ["DELETE", /^\/api\/blocks$/, (c) => setBlock(c.request, c.env, false)],
  ["GET", /^\/api\/admin\/reports$/, (c) => listReports(c.request, c.env)],
  ["GET", new RegExp(`^/api/admin/reports/${ID}/messages$`), (c, id) => readReport(c.request, c.env, c.url, id)],
  ["POST", new RegExp(`^/api/admin/reports/${ID}/resolve$`), (c, id) => resolveReport(c.request, c.env, id)],
];

// ---- the forum's admin panel (admin.wempos-forum.com) ----
// Chat is moderated from the forum's admin panel. The forum Worker calls
// these routes over its service binding and proves itself with the
// CHAT_LINK_TOKEN both Workers already share, plus the forum role of the
// admin acting. A wrong or missing token reads as "nothing here", so the door
// stays invisible to everyone else. No same-origin check: service-binding
// calls carry no Origin, and the token is the proof instead.

const FORUM_MOD_PREFIX = "/api/forum-mod/";
const FORUM_ROLES = new Set(["admin", "owner"]);

function forumModRole(request, env) {
  const token = request.headers.get("x-chat-mod-token") ?? "";
  if (!env.CHAT_LINK_TOKEN || !equalConstantTime(token, env.CHAT_LINK_TOKEN)) {
    throw new HttpError(404, "not_found", "nothing here");
  }
  const role = request.headers.get("x-forum-role");
  if (!FORUM_ROLES.has(role)) throw new HttpError(403, "forbidden", "that's admins only");
  return role;
}

// The newest lobby page as an admin sees it: no block filter, removed
// messages left out.
async function modLobby(env, url) {
  const rows = await messagePage(env, "v_lobby", null, 0, url);
  return json({ messages: rows.map((row) => messageShape(row, null)) });
}

async function modDeleteLobby(env, id) {
  const result = await env.CHAT_DB.prepare(
    "UPDATE lobby_messages SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL",
  ).bind(nowSeconds(), id).run();
  if (result.meta.changes !== 1) throw new HttpError(404, "not_found", "that message is gone");
  return json({ ok: true });
}

const modAccountShape = (row) => ({
  username: row.username,
  displayName: row.display_name,
  role: row.role,
  disabled: row.disabled_at !== null,
  createdAt: iso(row.created_at),
  forumUsername: row.forum_username ?? null,
});

// ?q= matches the start of a chat username or a linked forum username.
async function modAccounts(env, url) {
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 32).replace(/[%_\\]/g, "\\$&");
  const rows = await env.CHAT_DB.prepare(
    `SELECT a.username, a.display_name, a.role, a.disabled_at, a.created_at, fl.forum_username
       FROM accounts a LEFT JOIN forum_links fl ON fl.account_id = a.id
      WHERE ?1 = '' OR a.username LIKE ?1 || '%' ESCAPE '\\' OR fl.forum_username LIKE ?1 || '%' ESCAPE '\\'
      ORDER BY a.created_at DESC, a.id DESC LIMIT ?2`,
  ).bind(q, PAGE_SIZE).all();
  return json({ accounts: rows.results.map(modAccountShape) });
}

// Same rank rule as chat's own admins: a forum admin acts on members, the
// forum owner on members and chat admins. Nobody acts on the owner.
async function modSetDisabled(request, env, role) {
  const body = await readJson(request);
  if (typeof body.disabled !== "boolean") throw new HttpError(400, "bad_body", "say disabled: true or false");
  const target = await findAccount(env, body.username, { includeDisabled: true });
  if (!target) throw new HttpError(404, "no_such_user", "couldn't find that person");
  const outranks = role === "owner" ? target.role !== "owner" : target.role === "member";
  if (!outranks) throw new HttpError(403, "forbidden", "you can't change that account");
  const db = env.CHAT_DB;
  await db.batch([
    db.prepare("UPDATE accounts SET disabled_at = ? WHERE id = ?").bind(body.disabled ? nowSeconds() : null, target.id),
    db.prepare("DELETE FROM sessions WHERE account_id = ? AND ? = 1").bind(target.id, Number(body.disabled)),
  ]);
  const row = await db.prepare(
    `SELECT a.username, a.display_name, a.role, a.disabled_at, a.created_at, fl.forum_username
       FROM accounts a LEFT JOIN forum_links fl ON fl.account_id = a.id WHERE a.id = ?`,
  ).bind(target.id).first();
  return json({ account: modAccountShape(row) });
}

const FORUM_MOD_ROUTES = [
  ["GET", /^\/api\/forum-mod\/reports$/, async (c) => json({ reports: await openReports(c.env) })],
  ["GET", new RegExp(`^/api/forum-mod/reports/${ID}/messages$`), async (c, id) => {
    const report = await openReport(c.env, id);
    const rows = await messagePage(c.env, "v_dm_messages", null, report.thread_id, c.url);
    return json({ messages: rows.map((row) => messageShape(row, null)) });
  }],
  ["POST", new RegExp(`^/api/forum-mod/reports/${ID}/resolve$`), (c, id) => markResolved(c.env, id, null)],
  ["GET", /^\/api\/forum-mod\/lobby$/, (c) => modLobby(c.env, c.url)],
  ["DELETE", new RegExp(`^/api/forum-mod/lobby/${ID}$`), (c, id) => modDeleteLobby(c.env, id)],
  ["GET", /^\/api\/forum-mod\/accounts$/, (c) => modAccounts(c.env, c.url)],
  ["POST", /^\/api\/forum-mod\/accounts$/, (c) => modSetDisabled(c.request, c.env, c.role)],
];

async function handleForumMod(request, env, url, path, method) {
  const role = forumModRole(request, env);
  for (const [verb, pattern, handler] of FORUM_MOD_ROUTES) {
    if (verb !== method) continue;
    const match = pattern.exec(path);
    if (!match) continue;
    return handler({ request, env, url, role }, ...match.slice(1).map(Number));
  }
  throw new HttpError(404, "not_found", "nothing here");
}

export async function handleChatRoutes(request, env, url, path, method) {
  if (path.startsWith(FORUM_MOD_PREFIX)) return handleForumMod(request, env, url, path, method);
  for (const [verb, pattern, handler] of ROUTES) {
    if (verb !== method) continue;
    const match = pattern.exec(path);
    if (!match) continue;
    if (method !== "GET") requireSameOrigin(request, url);
    const args = match.slice(1).map((value) => (/^\d+$/.test(value) ? Number(value) : value));
    return handler({ request, env, url }, ...args);
  }
  return null;
}

// Marks everything in my conversations as read up to now. Used right after
// linking a forum account, so claimed history doesn't land as a wall of
// unread messages.
export async function markAllRead(env, accountId) {
  const db = env.CHAT_DB;
  const upsert = (kind, sql) => db.prepare(
    `INSERT INTO read_marks (account_id, kind, conversation_id, last_read_id)
     ${sql}
     ON CONFLICT(account_id, kind, conversation_id) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)`,
  ).bind(accountId, kind);
  await db.batch([
    upsert("dm", `SELECT ?1, ?2, t.id, (SELECT MAX(id) FROM dm_messages WHERE thread_id = t.id)
       FROM v_dm_threads t WHERE (t.a = ?1 OR t.b = ?1) AND EXISTS (SELECT 1 FROM dm_messages WHERE thread_id = t.id)`),
    upsert("group", `SELECT ?1, ?2, gm.group_id, (SELECT MAX(id) FROM dm_group_messages WHERE group_id = gm.group_id)
       FROM v_group_members gm WHERE gm.account_id = ?1 AND EXISTS (SELECT 1 FROM dm_group_messages WHERE group_id = gm.group_id)`),
  ]);
}

