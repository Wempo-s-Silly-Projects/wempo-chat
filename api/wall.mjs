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

// Profile wall (v4.0, owner's ask): one flat wall per member profile. Anyone
// signed in can post; the profile OWNER may pin/unpin wall posts and can do
// NOTHING else to them (no edit, no delete, no replies — the owner's explicit
// scope). Guests read. The rules mirror the chat stream: 280-char bodies run
// through the word filter at intake, text auto-mod scores them in the
// background (a trip deletes the row; the action is appealable), and rows by
// actively banned authors vanish at read time — read-time only, so an unban
// restores the wall without any write.
import { assertCanPublish, readSession, requireUser } from "./core/auth.mjs";
import { blockPairExists } from "./core/blocks.mjs";
import { nowSeconds } from "./core/crypto.mjs";
import { HttpError, json, rateLimit, readJson } from "./core/http.mjs";
import { publicRole } from "./core/roles.mjs";
import { applyWordFilter } from "./filter.mjs";
import { filterWords } from "./filterstore.mjs";

const WALL_MAX_CHARS = 280;
const WALL_PAGE_LIMIT = 50;

// Read-time active-ban filter for wall rows: the same predicate as chat's,
// keyed on the AUTHOR (not the wall owner — a banned wall owner's wall stays
// readable; their outgoing wall posts vanish).
const WALL_BAN_FILTER_SQL =
  "NOT EXISTS (SELECT 1 FROM bans b WHERE b.user_id = w.author_id " +
  "AND b.revoked_at IS NULL AND (b.expires_at IS NULL OR b.expires_at > " +
  "CAST(strftime('%s','now') AS INTEGER)))";

const WALL_SELECT =
  "SELECT w.id, w.body, w.pinned_at, w.created_at, w.owner_id, w.author_id, " +
  "u.username AS author_username, u.role AS author_role " +
  "FROM wall_posts w JOIN users u ON u.id = w.author_id ";

function publicWallPost(row) {
  return {
    id: Number(row.id),
    body: row.body,
    pinnedAt: row.pinned_at ? new Date(Number(row.pinned_at) * 1000).toISOString() : null,
    createdAt: new Date(Number(row.created_at) * 1000).toISOString(),
    author: {
      id: Number(row.author_id),
      username: row.author_username,
      role: row.author_role ? publicRole(row.author_role) : null,
    },
  };
}

// GET /api/users/:id/wall — public. Pinned posts first (newest pin wins),
// then unpinned newest-first. Block pairs (v4.4) refuse the read both ways
// ("they can't see your profile" covers the wall), except staff.
async function handleWallReadRoute(request, env, url, path, method) {
  const match = path.match(/^\/api\/users\/([0-9]{1,15})\/wall$/);
  if (!match || method !== "GET") return null;
  const ownerId = Number(match[1]);
  const session = await readSession(request, env);
  const viewer = session && session.user ? session.user : null;
  const viewerIsStaff = Boolean(viewer && (viewer.role === "owner" || viewer.role === "admin"));
  if (viewer && !viewerIsStaff && viewer.id !== ownerId &&
    (await blockPairExists(env, viewer.id, ownerId))) {
    throw new HttpError(403, "That wall is not available.");
  }
  // Blocks (v4.4): the wall itself can be viewable while carrying rows by a
  // block-paired AUTHOR (the viewer blocked someone else entirely, or the
  // owner's wall holds rows from the pair) — those rows drop at read, both
  // directions, mirroring the ban filter. Staff bypass, like the pair gate.
  const authorBlockFilter = !viewer || viewerIsStaff ? "" :
    " AND NOT EXISTS (SELECT 1 FROM blocks bk WHERE " +
    "(bk.blocker_id = ? AND bk.blocked_id = w.author_id) " +
    "OR (bk.blocked_id = ? AND bk.blocker_id = w.author_id))";
  const rows = (await env.FORUM_DB.prepare(
    WALL_SELECT + "WHERE w.owner_id = ? AND " + WALL_BAN_FILTER_SQL +
    authorBlockFilter +
    " ORDER BY (w.pinned_at IS NOT NULL) DESC, w.pinned_at DESC, w.id DESC " +
    "LIMIT " + WALL_PAGE_LIMIT,
  ).bind(...(authorBlockFilter ? [ownerId, viewer.id, viewer.id] : [ownerId])).all()).results || [];
  return json({ wall: rows.map(publicWallPost) });
}

// POST /api/users/:id/wall — signed-in members only (the wall owner included;
// writing on your own wall is fine). Word filter, 280-char cap, then a
// background text auto-mod score that never blocks the response.
async function handleWallCreateRoute(request, env, url, path, method) {
  const match = path.match(/^\/api\/users\/([0-9]{1,15})\/wall$/);
  if (!match || method !== "POST") return null;
  const ownerId = Number(match[1]);
  const session = await requireUser(request, env);
  await assertCanPublish(env, session.user.id);
  await rateLimit(request, env, "write");
  const owner = await env.FORUM_DB.prepare(
    "SELECT id FROM users WHERE id = ? LIMIT 1",
  ).bind(ownerId).first();
  if (!owner) throw new HttpError(404, "That member does not exist.");
  // Blocks (v4.4): neither side of a pair writes on the other's wall (staff
  // included — their reads bypass, their writes don't).
  if (await blockPairExists(env, session.user.id, ownerId)) {
    throw new HttpError(403, "Wall posts are unavailable between you two.");
  }
  const body = await readJson(request);
  const message = applyWordFilter(
    String(body.body ?? "").trim().slice(0, WALL_MAX_CHARS),
    filterWords(env),
  );
  if (!message) throw new HttpError(400, "Write something first.");
  const result = await env.FORUM_DB.prepare(
    "INSERT INTO wall_posts (owner_id, author_id, body, created_at) VALUES (?, ?, ?, ?)",
  ).bind(ownerId, session.user.id, message, nowSeconds()).run();
  const wallPostId = Number(result.meta?.last_row_id);
  const row = await env.FORUM_DB.prepare(
    WALL_SELECT + "WHERE w.id = ? LIMIT 1",
  ).bind(wallPostId).first();
  return json({ wallPost: publicWallPost(row) }, 201);
}

// POST/DELETE /api/wall/:id/pin — the wall OWNER's only power over the posts
// on their wall. Pinning one post never unpins the others (pinned sort first
// by pin time); DELETE restores it to the normal newest-first flow.
async function handleWallPinRoute(request, env, url, path, method) {
  const match = path.match(/^\/api\/wall\/([0-9]{1,15})\/pin$/);
  if (!match) return null;
  if (method !== "POST" && method !== "DELETE") return null;
  const session = await requireUser(request, env);
  const wallPostId = Number(match[1]);
  const row = await env.FORUM_DB.prepare(
    "SELECT id, owner_id FROM wall_posts WHERE id = ? LIMIT 1",
  ).bind(wallPostId).first();
  if (!row) throw new HttpError(404, "That wall post does not exist.");
  if (Number(row.owner_id) !== Number(session.user.id)) {
    throw new HttpError(403, "Only the profile owner can pin wall posts.");
  }
  if (method === "POST") {
    await env.FORUM_DB.prepare(
      "UPDATE wall_posts SET pinned_at = ? WHERE id = ?",
    ).bind(nowSeconds(), wallPostId).run();
    return json({ pinned: true });
  }
  await env.FORUM_DB.prepare(
    "UPDATE wall_posts SET pinned_at = NULL WHERE id = ?",
  ).bind(wallPostId).run();
  return json({ pinned: false });
}

export async function handleWallRoutes(request, env, url, path, method, ctx) {
  const handlers = [handleWallReadRoute, handleWallCreateRoute, handleWallPinRoute];
  for (const handler of handlers) {
    const response = await handler(request, env, url, path, method, ctx);
    if (response) return response;
  }
  return null;
}

export { WALL_MAX_CHARS, WALL_PAGE_LIMIT };
