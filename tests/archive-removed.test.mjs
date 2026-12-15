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

// The public "Deleted posts" archive page is gone (owner call, 2026-12-15):
// no /archive route, no nav entry, no GET /api/archive. The post_archive
// table and the rows a deletion writes into it stay — they back the
// idempotency guard (a retried create of a deleted post answers 410) and
// nothing about removing the page deletes stored data.

import { test } from "node:test";
import assert from "node:assert/strict";
import { makeEnv } from "./helpers/d1.mjs";
import { call, forgeSession, seedPost, seedUser } from "./helpers/seed.mjs";
import { routeForPath, ROUTE_NAMES } from "../public/js/router.js";
import { NAV_ITEMS } from "../public/js/nav-items.js";

test("the archive page and its API are gone", async () => {
  const env = makeEnv();
  assert.equal((await call(env, "/api/archive")).status, 404);
  assert.equal((await call(env, "/api/archive?before=5")).status, 404);
  assert.equal(routeForPath("/archive", "").name, "not-found");
  assert.ok(!ROUTE_NAMES.includes("archive"));
  assert.ok(!NAV_ITEMS.some((entry) => entry.id === "archive" || entry.href === "/archive"));
});

test("deleting a post still records it in post_archive", async () => {
  const env = makeEnv();
  const db = env.__sqlite;
  const alice = await seedUser(db, { username: "alice" });
  const postId = seedPost(db, { authorId: alice, body: "ARCHIVEKEEPTXT" });
  const res = await call(env, "/api/posts/" + postId, { method: "DELETE", session: forgeSession(db, alice) });
  assert.equal(res.status, 200);
  const row = db.prepare("SELECT body, deleted_because FROM post_archive WHERE original_post_id = ?").get(postId);
  assert.equal(row.body, "ARCHIVEKEEPTXT");
  assert.equal(row.deleted_because, "post-delete");
});
