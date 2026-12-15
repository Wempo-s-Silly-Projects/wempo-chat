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

// Community traditions (wave 2026-11-21-14), a read-only route over data the
// forum already holds — nothing new is stored or tracked. (The Question of
// the Day route, GET /api/traditions/qotd, was removed on Wempo's call; posts
// that open with "QOTD" are just ordinary threads now.)
//   GET /api/traditions/showcase — the showcase gallery: the newest showcase
//     roots carrying an approved, unrevoked image, each with its first image
//     as the cover, plus `staffPick` (v5.35): the current staff pick of the
//     week, pinned on top by the client — null when there is none or the
//     viewer may not see it.
// Visibility law, enforced in SQL: public roots only (hidden stays
// off even for staff and the author — these are public surfaces), no author
// with an active ban (read-time), and block pairs dropped both ways for
// signed-in members (staff bypass, like every feed list).
import { attachmentRowsForView } from "./attachments.mjs";
import { readSession } from "./core/auth.mjs";
import { viewerBlockFilterSql } from "./core/blocks.mjs";
import { HttpError, json } from "./core/http.mjs";
import { banFilterSql } from "./posts-feed.mjs";
import { maskedExcerpt } from "./core/spoilers.mjs";

export const SHOWCASE_GALLERY_LIMIT = 24;
export const SHOWCASE_BOARD = "showcase";
// Server-side previews (v5.35: the staff pick, tag listings): spoilers are
// masked BEFORE the cut, whitespace flattened.
export const PREVIEW_EXCERPT_MAX = 200;
const ROUTES = new Set(["/api/traditions/showcase"]);

const isoFromSeconds = (seconds) => new Date(Number(seconds) * 1000).toISOString();
export const previewExcerpt = (body) => maskedExcerpt(String(body ?? ""), PREVIEW_EXCERPT_MAX).replace(/\s+/g, " ").trim();

export async function readViewer(request, env) {
  const session = await readSession(request, env);
  return session && session.user ? session.user : null;
}

// The shared root filter: public, author not actively banned, no block pair.
export function visibleRootSql(viewer) {
  const blockClause = viewerBlockFilterSql(viewer, "p.author_id");
  return {
    sql: "p.parent_id IS NULL AND p.visibility = 'public' AND " + banFilterSql("p") + blockClause + " ",
    values: blockClause ? [viewer.id, viewer.id] : [],
  };
}

export async function showcaseGallery(env, viewer) {
  const visible = visibleRootSql(viewer);
  const rows = (await env.FORUM_DB.prepare(
    "SELECT p.id, p.body, p.created_at, u.username FROM posts p JOIN users u ON u.id = p.author_id WHERE " +
    visible.sql + "AND p.board = ? AND EXISTS (SELECT 1 FROM attachments a WHERE a.post_id = p.id " +
    "AND a.status = 'approved' AND NOT EXISTS (SELECT 1 FROM revoked_attachment_hashes rh WHERE rh.hash = a.hash)) " +
    "ORDER BY p.id DESC LIMIT " + SHOWCASE_GALLERY_LIMIT,
  ).bind(...visible.values, SHOWCASE_BOARD).all()).results || [];
  if (!rows.length) return [];
  // Anonymous view: approved rows only, with the shared revocation and
  // byte-existence filters — a tile never points at an image that 404s.
  const images = await attachmentRowsForView(env.FORUM_DB, rows.map((row) => Number(row.id)), null);
  return rows.flatMap((row) => {
    const cover = (images.get(Number(row.id)) || []).find((image) => image.status === "approved");
    if (!cover) return [];
    return [{
      id: Number(row.id),
      body: String(row.body ?? ""),
      authorName: String(row.username ?? ""),
      createdAt: isoFromSeconds(row.created_at),
      image: { id: String(cover.id), version: String(cover.version), mime: String(cover.mime ?? "") },
    }];
  });
}

// Staff pick of the week (v5.35, migration 0065): the NEWEST featured_posts
// row, shown only while its post still passes the public-root filter for
// THIS viewer (public, showcase, author not actively banned, no block pair —
// hidden stays off even for staff: this is the public face). A pick that
// fails simply doesn't show; an older pick never stands in for it.
export async function currentStaffPick(env, viewer) {
  const newest = await env.FORUM_DB.prepare(
    "SELECT f.post_id FROM featured_posts f ORDER BY f.picked_at DESC, f.id DESC LIMIT 1",
  ).first();
  if (!newest) return null;
  const visible = visibleRootSql(viewer);
  const row = await env.FORUM_DB.prepare(
    "SELECT p.id, p.body, p.created_at, u.username FROM posts p JOIN users u ON u.id = p.author_id WHERE " +
    visible.sql + "AND p.id = ? AND p.board = ? LIMIT 1",
  ).bind(...visible.values, Number(newest.post_id), SHOWCASE_BOARD).first();
  if (!row) return null;
  const images = await attachmentRowsForView(env.FORUM_DB, [Number(row.id)], null);
  const cover = (images.get(Number(row.id)) || []).find((image) => image.status === "approved");
  return {
    id: Number(row.id),
    excerpt: previewExcerpt(row.body),
    authorName: String(row.username ?? ""),
    createdAt: isoFromSeconds(row.created_at),
    image: cover ? { id: String(cover.id), version: String(cover.version), mime: String(cover.mime ?? "") } : null,
  };
}

export async function handleTraditionRoutes(request, env, url, path, method) {
  if (!ROUTES.has(path)) return null;
  if (method !== "GET") throw new HttpError(405, "That method is not supported.");
  const viewer = await readViewer(request, env);
  return json({ items: await showcaseGallery(env, viewer), staffPick: await currentStaffPick(env, viewer) });
}
