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

// One-off, re-runnable import of the forum's chat data into Wempo Chat.
//
// It only READS the forum database and only INSERTs here: every statement is
// INSERT OR IGNORE keyed on the forum's own ids, so running it twice changes
// nothing, and nothing a person did here after the import (a link, an
// unblock, leaving a group, taking a reaction back) is undone by a re-run.
// The one thing a re-run refreshes is legacy_forum_users (names, and
// hidden = "has an active forum ban"), so read-time hiding stays current.
//
// Rows keep the forum's user id in legacy_* columns with no account; linking
// a forum account is what claims them (see migration 0003's views).
//
// importForumChat() is plain code over two D1 databases, so tests drive it
// directly. The default export wraps it as a tiny Worker for the real run
// (see wrangler.import.toml). It is not part of the chat Worker.
import { equalConstantTime, json, nowSeconds } from "./core.mjs";

const PAGE = 200;
const WRITE_BATCH = 50;
const thread = "(SELECT id FROM dm_threads WHERE legacy_forum_thread_id = ?)";
const group = "(SELECT id FROM dm_groups WHERE legacy_forum_group_id = ?)";
const dmMessage = "(SELECT id FROM dm_messages WHERE legacy_forum_message_id = ?)";

// Each step: where the forum rows come from (paged by a rising cursor), and
// the INSERT OR IGNORE that lands one row here. `resume` names the column
// here that holds the forum id, for append-only tables: a later run starts
// after the newest one already imported instead of from the beginning.
const STEPS = [
  {
    name: "lobby",
    read: "SELECT id, user_id, body, created_at FROM chat_messages WHERE id > ? ORDER BY id LIMIT ?",
    resume: ["lobby_messages", "legacy_forum_message_id"],
    write: "INSERT OR IGNORE INTO lobby_messages (legacy_forum_message_id, legacy_forum_user_id, body, created_at) VALUES (?, ?, ?, ?)",
    bind: (r) => [r.id, r.user_id, r.body, r.created_at],
  },
  {
    name: "threads",
    read: "SELECT id, user_a, user_b, created_at FROM dm_threads WHERE id > ? ORDER BY id LIMIT ?",
    write: "INSERT OR IGNORE INTO dm_threads (legacy_forum_thread_id, legacy_forum_user_a, legacy_forum_user_b, created_at) VALUES (?, ?, ?, ?)",
    bind: (r) => [r.id, r.user_a, r.user_b, r.created_at],
  },
  {
    name: "dmMessages",
    read: "SELECT id, thread_id, user_id, body, created_at FROM dm_messages WHERE id > ? ORDER BY id LIMIT ?",
    resume: ["dm_messages", "legacy_forum_message_id"],
    write: `INSERT OR IGNORE INTO dm_messages (legacy_forum_message_id, thread_id, legacy_forum_user_id, body, created_at) VALUES (?, ${thread}, ?, ?, ?)`,
    bind: (r) => [r.id, r.thread_id, r.user_id, r.body, r.created_at],
  },
  {
    name: "groups",
    read: "SELECT id, creator_id, name, created_at FROM dm_groups WHERE id > ? ORDER BY id LIMIT ?",
    write: "INSERT OR IGNORE INTO dm_groups (legacy_forum_group_id, legacy_forum_creator_id, name, created_at) VALUES (?, ?, ?, ?)",
    bind: (r) => [r.id, r.creator_id, r.name, r.created_at],
  },
  {
    name: "groupMembers",
    read: "SELECT rowid AS id, group_id, user_id, joined_at FROM dm_group_members WHERE rowid > ? ORDER BY rowid LIMIT ?",
    write: `INSERT OR IGNORE INTO dm_group_members (group_id, legacy_forum_user_id, joined_at) VALUES (${group}, ?, ?)`,
    bind: (r) => [r.group_id, r.user_id, r.joined_at],
  },
  {
    name: "groupMessages",
    read: "SELECT id, group_id, user_id, body, created_at FROM dm_group_messages WHERE id > ? ORDER BY id LIMIT ?",
    resume: ["dm_group_messages", "legacy_forum_message_id"],
    write: `INSERT OR IGNORE INTO dm_group_messages (legacy_forum_message_id, group_id, legacy_forum_user_id, body, created_at) VALUES (?, ${group}, ?, ?, ?)`,
    bind: (r) => [r.id, r.group_id, r.user_id, r.body, r.created_at],
  },
  {
    // Pictures the forum revoked are left behind: importing them would make
    // something visible here that the forum hides.
    name: "images",
    read: `SELECT rowid AS id, id AS image_id, uploader_id, thread_id, group_id, mime, hash, created_at FROM dm_images
            WHERE rowid > ? AND hash NOT IN (SELECT hash FROM revoked_attachment_hashes) ORDER BY rowid LIMIT ?`,
    write: `INSERT OR IGNORE INTO dm_images (id, legacy_forum_user_id, thread_id, group_id, mime, hash, created_at)
            VALUES (?1, ?2, CASE WHEN ?3 IS NULL THEN NULL ELSE (SELECT id FROM dm_threads WHERE legacy_forum_thread_id = ?3) END,
                    CASE WHEN ?4 IS NULL THEN NULL ELSE (SELECT id FROM dm_groups WHERE legacy_forum_group_id = ?4) END, ?5, ?6, ?7)`,
    bind: (r) => [r.image_id, r.uploader_id, r.thread_id, r.group_id, r.mime, r.hash, r.created_at],
  },
  {
    // One chunk per read: a chunk can be 2 MB, so they never travel in bulk.
    name: "imageChunks",
    page: 1,
    read: `SELECT c.rowid AS id, c.image_id, c.seq, c.data FROM dm_image_chunks c
            WHERE c.rowid > ? AND c.image_id IN (SELECT id FROM dm_images WHERE hash NOT IN (SELECT hash FROM revoked_attachment_hashes))
            ORDER BY c.rowid LIMIT ?`,
    write: "INSERT OR IGNORE INTO dm_image_chunks (image_id, seq, data) SELECT ?1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM dm_images WHERE id = ?1)",
    bind: (r) => [r.image_id, r.seq, r.data],
  },
  {
    name: "reactions",
    read: "SELECT rowid AS id, message_id, user_id, emoji, created_at FROM dm_message_reactions WHERE rowid > ? ORDER BY rowid LIMIT ?",
    write: `INSERT OR IGNORE INTO dm_message_reactions (message_id, legacy_forum_user_id, emoji, created_at) VALUES (${dmMessage}, ?, ?, ?)`,
    bind: (r) => [r.message_id, r.user_id, r.emoji, r.created_at],
  },
  {
    name: "reports",
    read: "SELECT id, thread_id, reporter_id, reason, status, created_at, resolved_at FROM dm_reports WHERE id > ? ORDER BY id LIMIT ?",
    write: `INSERT OR IGNORE INTO dm_reports (legacy_forum_report_id, thread_id, legacy_forum_user_id, reason, status, created_at, resolved_at) VALUES (?, ${thread}, ?, ?, ?, ?, ?)`,
    bind: (r) => [r.id, r.thread_id, r.reporter_id, r.reason, r.status, r.created_at, r.resolved_at],
  },
  {
    name: "blocks",
    read: "SELECT rowid AS id, blocker_id, blocked_id FROM blocks WHERE rowid > ? ORDER BY rowid LIMIT ?",
    write: "INSERT OR IGNORE INTO legacy_blocks (blocker_forum_id, blocked_forum_id) VALUES (?, ?)",
    bind: (r) => [r.blocker_id, r.blocked_id],
  },
];

// Everyone who shows up anywhere in the chat data. Names only, for display;
// never used for sign-in. hidden mirrors "has an active ban on the forum".
const PARTICIPANTS_SQL = `
  SELECT u.id, u.username,
         EXISTS (SELECT 1 FROM bans b WHERE b.user_id = u.id AND b.revoked_at IS NULL
                   AND (b.expires_at IS NULL OR b.expires_at > ?1)) AS hidden
    FROM users u
   WHERE u.id > ?2 AND u.id IN (
     SELECT user_id FROM chat_messages UNION SELECT user_a FROM dm_threads UNION SELECT user_b FROM dm_threads
     UNION SELECT user_id FROM dm_messages UNION SELECT creator_id FROM dm_groups
     UNION SELECT user_id FROM dm_group_members UNION SELECT user_id FROM dm_group_messages
     UNION SELECT uploader_id FROM dm_images UNION SELECT user_id FROM dm_message_reactions
     UNION SELECT reporter_id FROM dm_reports UNION SELECT blocker_id FROM blocks UNION SELECT blocked_id FROM blocks)
   ORDER BY u.id LIMIT ?3`;

async function writeAll(target, statements) {
  let changes = 0;
  for (let i = 0; i < statements.length; i += WRITE_BATCH) {
    for (const result of await target.batch(statements.slice(i, i + WRITE_BATCH))) changes += result.meta?.changes ?? 0;
  }
  return changes;
}

// Runs the import. `budget` caps how many source pages one call reads (a
// Worker invocation only gets so many subrequests); when it runs out the
// answer is { done: false, next } and the next call picks up from `next`.
export async function importForumChat(source, target, { budget = 40, from = null, now = nowSeconds() } = {}) {
  const counts = {};
  let left = budget;
  let stepIndex = from?.step ?? -1;
  let after = from?.after ?? 0;

  if (stepIndex === -1) {
    counts.users = 0;
    for (;;) {
      if (left === 0) return { done: false, next: { step: -1, after }, counts };
      const rows = (await source.prepare(PARTICIPANTS_SQL).bind(now, after, PAGE).all()).results;
      left -= 1;
      await writeAll(target, rows.map((r) => target.prepare(
        `INSERT INTO legacy_forum_users (forum_user_id, forum_username, hidden) VALUES (?, ?, ?)
         ON CONFLICT(forum_user_id) DO UPDATE SET forum_username = excluded.forum_username, hidden = excluded.hidden`,
      ).bind(r.id, r.username, Number(r.hidden))));
      counts.users += rows.length;
      if (rows.length < PAGE) break;
      after = rows.at(-1).id;
    }
    stepIndex = 0;
    after = 0;
  }

  for (; stepIndex < STEPS.length; stepIndex += 1, after = 0) {
    const step = STEPS[stepIndex];
    counts[step.name] ??= 0;
    if (after === 0 && step.resume) {
      const [table, column] = step.resume;
      after = (await target.prepare(`SELECT COALESCE(MAX(${column}), 0) AS id FROM ${table}`).first()).id;
    }
    const page = step.page ?? PAGE;
    for (;;) {
      if (left === 0) return { done: false, next: { step: stepIndex, after }, counts };
      const rows = (await source.prepare(step.read).bind(after, page).all()).results;
      left -= 1;
      counts[step.name] += await writeAll(target, rows.map((r) => target.prepare(step.write).bind(...step.bind(r))));
      if (rows.length < page) break;
      after = rows.at(-1).id;
    }
  }
  return { done: true, next: null, counts };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/run") return json({ error: "not_found" }, 404);
    const supplied = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    if (!env.IMPORT_TOKEN || env.IMPORT_TOKEN.length < 32 || !equalConstantTime(supplied, env.IMPORT_TOKEN)) {
      return json({ error: "forbidden" }, 403);
    }
    let from = null;
    try {
      from = (await request.json()).next ?? null;
    } catch { /* no body: start from the top */ }
    return json(await importForumChat(env.FORUM_DB, env.CHAT_DB, { from }));
  },
};
