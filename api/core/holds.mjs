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

// Moderation v4 holds: the ownership ledger for content restrictions. A
// hidden post or reply, or a cleared profile field, can be wanted by several
// owners at once (two cases, a staff hide, AutoMod, a legacy pre-v4 hide).
// Each owner keeps one live row; the restriction lifts only when the last
// live hold is released. Every path that hides content writes its hold in
// the same batch as the hide (INSERT OR IGNORE against idx_mod_holds_live,
// so a repeat by the same owner is a no-op).

export const HOLDER_KINDS = Object.freeze(["case", "staff", "automod", "wemposclaude", "legacy"]);

// A hold statement for a post or reply, decided by the row itself.
export function postHoldStatement(db, postId, holderKind, holderId, now) {
  return db.prepare(
    "INSERT OR IGNORE INTO mod_holds (target_kind, target_id, target_field, holder_kind, holder_id, created_at) " +
      "SELECT CASE WHEN parent_id IS NULL THEN 'post' ELSE 'reply' END, id, NULL, ?, ?, ? " +
      "FROM posts WHERE id = ? AND visibility = 'hidden' AND staged_at IS NULL",
  ).bind(holderKind, holderId, now, postId);
}

// Live holds on one post or reply, oldest first.
export async function liveHoldsForPost(db, postId) {
  const rows = (await db.prepare(
    "SELECT h.id, h.holder_kind, h.holder_id, h.created_at, u.username " +
      "FROM mod_holds h LEFT JOIN users u ON h.holder_kind = 'staff' AND u.id = h.holder_id " +
      "WHERE h.target_kind IN ('post', 'reply') AND h.target_id = ? AND h.released_at IS NULL ORDER BY h.id",
  ).bind(postId).all()).results || [];
  return rows.map((row) => ({
    id: Number(row.id),
    holderKind: row.holder_kind,
    holderId: row.holder_id === null || row.holder_id === undefined ? null : Number(row.holder_id),
    holderName: row.username || null,
    createdAt: new Date(Number(row.created_at) * 1000).toISOString(),
  }));
}

export function releaseHoldStatement(db, holdId, actorId, reason, now) {
  return db.prepare(
    "UPDATE mod_holds SET released_at = ?, released_by = ?, release_reason = ? WHERE id = ? AND released_at IS NULL",
  ).bind(now, actorId, reason, holdId);
}

// Make a post public again only when no live hold remains on it.
export function restoreIfUnheldStatement(db, postId) {
  return db.prepare(
    "UPDATE posts SET visibility = 'public' WHERE id = ? AND visibility = 'hidden' AND staged_at IS NULL " +
      "AND NOT EXISTS (SELECT 1 FROM mod_holds h WHERE h.target_kind IN ('post', 'reply') " +
      "AND h.target_id = posts.id AND h.released_at IS NULL)",
  ).bind(postId);
}
