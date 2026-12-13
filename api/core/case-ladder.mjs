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

// Moderation v4: severity points, the 90-day window and the *suggested*
// escalation ladder. Staff can always pick something else; nothing here
// ever applies an outcome on its own.

export const CASE_REASONS = Object.freeze([
  "spam", "advertising", "harassment", "hate", "nsfw",
  "personal_info", "ban_evasion", "impersonation", "other",
]);
export const SEVERITY_POINTS = Object.freeze({ light: 1, moderate: 3, severe: 6 });
export const POINTS_WINDOW_SECONDS = 90 * 86400;

// [minimum active points after this case, suggested outcome, ban hours]
export const LADDER = Object.freeze([
  [15, "permanent_ban", null],
  [10, "ban", 30 * 24],
  [7, "ban", 7 * 24],
  [5, "ban", 3 * 24],
  [3, "ban", 24],
  [1, "warning", null],
]);

export function suggestOutcome(points) {
  for (const [min, outcome, hours] of LADDER) {
    if (points >= min) return { outcome, hours };
  }
  return { outcome: "warning", hours: null };
}

// Points that count: infractions in ACTIVE cases created in the last 90
// days. Overturned cases count zero; a pending_review case counts zero until
// staff confirm it (then it counts from its original created_at).
export async function activePoints(db, userId, now) {
  const row = await db.prepare(
    "SELECT ifnull(sum(i.points), 0) AS points FROM mod_infractions i JOIN mod_cases c ON c.id = i.case_id " +
      "WHERE c.user_id = ? AND c.status = 'active' AND c.created_at > ?",
  ).bind(userId, now - POINTS_WINDOW_SECONDS).first();
  return Number(row?.points) || 0;
}
