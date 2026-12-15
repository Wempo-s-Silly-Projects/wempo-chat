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

// v5.35 client: the "New 👋" chip, the staff-pick control on showcase roots,
// the pick pinned atop the showcase gallery, the home "Newest members" list,
// the desk's staff-pick log, and every new string in all 74 locales. (The
// /week page that shipped with them was removed 2026-12-15; the tests below
// pin that it stays gone.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { routeForPath } from "../public/js/router.js";
import { createPostCard } from "../public/js/render.js";
import { createShowcaseGallery } from "../public/js/traditions.js";
import { createNewestMembers } from "../public/js/newest-members.js";
import { createStaffPickLog } from "../public/js/desk/staff-picks.js";
import { countByClass, makeFakeDocument } from "./helpers/fake-dom.mjs";

const source = (path) => readFileSync(new URL("../public/js/" + path, import.meta.url), "utf8");
const links = (node, out = []) => {
  if (node.tagName === "A") out.push(node.href);
  for (const child of node.childNodes || []) links(child, out);
  return out;
};

const NEW_KEYS = [
  "newestMembers.title", "staffPick.label", "staffPick.pick", "staffPick.unpick", "staffPick.picked",
  "staffPick.unpicked", "admin.section.staffPicks", "admin.lede.staffPicks", "admin.noStaffPicks",
  "admin.staffPickLogPick", "admin.staffPickLogUnpick",
];

test("/week is gone: no route, so the worker answers an honest 404", () => {
  assert.deepEqual(routeForPath("/week"), { name: "not-found" });
  assert.deepEqual(routeForPath("/week/extra"), { name: "not-found" });
});

test("New chip: a new author's card carries it, an older author's does not", () => {
  const card = (isNew) => createPostCard({
    id: 5, body: "hi", createdAt: "2026-11-21T00:00:00Z", visibility: "public",
    author: { id: 2, username: "ann", role: null, isNew },
  }, makeFakeDocument(), null);
  assert.equal(countByClass(card(true), "role-badge-new"), 1);
  assert.equal(countByClass(card(false), "role-badge-new"), 0);
  assert.equal(countByClass(card(undefined), "role-badge-new"), 0);
});

test("staff-pick control: staff on a public showcase root only, label follows staffPick", () => {
  const post = (extra) => ({ id: 9, body: "b", createdAt: "2026-11-21T00:00:00Z", visibility: "public",
    board: "showcase", parent: null, author: { id: 2, username: "ann", role: null }, ...extra });
  const actionsOf = (node, out = []) => {
    if (node.dataset?.action) out.push(node.dataset.action);
    for (const child of node.childNodes || []) actionsOf(child, out);
    return out;
  };
  const staff = { id: 1, username: "boss", role: "owner" };
  assert.ok(actionsOf(createPostCard(post({}), makeFakeDocument(), staff)).includes("staff-pick"));
  assert.ok(actionsOf(createPostCard(post({ staffPick: true }), makeFakeDocument(), staff)).includes("staff-unpick"));
  assert.ok(!actionsOf(createPostCard(post({}), makeFakeDocument(), { id: 3, username: "m", role: null })).some((a) => a.startsWith("staff-")));
  assert.ok(!actionsOf(createPostCard(post({ board: "general" }), makeFakeDocument(), staff)).some((a) => a.startsWith("staff-")));
  assert.ok(!actionsOf(createPostCard(post({ visibility: "hidden" }), makeFakeDocument(), staff)).some((a) => a.startsWith("staff-")));
});

test("the showcase gallery pins the staff pick on top with its label, and never twice", () => {
  const items = [{ id: 2, body: "two", authorName: "b", image: { id: "i2", version: "v1" } },
    { id: 1, body: "one", authorName: "a", image: { id: "i1", version: "v1" } }];
  const grid = createShowcaseGallery(makeFakeDocument(), items, { id: 1, excerpt: "one", authorName: "a", image: { id: "i1", version: "v1" } });
  assert.equal(countByClass(grid, "staff-pick-label"), 1);
  assert.equal(countByClass(grid, "gallery-tile"), 2, "the pick is not repeated below");
  assert.ok(grid.children[0].classList.contains("staff-pick-tile"));
  assert.equal(countByClass(createShowcaseGallery(makeFakeDocument(), items), "staff-pick-label"), 0);
  // A pick without an image still shows (as a text tile).
  const textOnly = createShowcaseGallery(makeFakeDocument(), [], { id: 7, excerpt: "words", authorName: "a", image: null });
  assert.equal(countByClass(textOnly, "staff-pick-tile"), 1);
});

test("newest members: profile links, nothing for an empty list", () => {
  const list = createNewestMembers(makeFakeDocument(), [{ username: "ann", avatarUrl: null }, { username: "b c", avatarUrl: null }]);
  assert.deepEqual(links(list), ["/users/ann", "/users/b%20c"]);
  assert.equal(createNewestMembers(makeFakeDocument(), []), null);
});

test("desk staff-pick log: one row per entry, empty state otherwise", () => {
  const log = createStaffPickLog([
    { id: 2, action: "unpick", postId: 9, actor: "boss", createdAt: "2026-11-21T00:00:00Z" },
    { id: 1, action: "pick", postId: 9, actor: null, createdAt: "2026-11-20T00:00:00Z" },
  ], makeFakeDocument());
  assert.equal(countByClass(log, "staff-pick-entry"), 2);
  assert.deepEqual(links(log), ["/posts/9", "/posts/9"]);
  assert.equal(countByClass(createStaffPickLog([], makeFakeDocument()), "empty-state"), 1);
});

test("wiring: nothing renders or links /week, home fetches newest members, desk acts on staff picks", () => {
  for (const path of ["app.js", "routes/pages.js", "routes/feed.js", "nav-items.js", "route-modules.js", "router.js"]) {
    assert.doesNotMatch(source(path), /renderWeekRoute|\/api\/week|"\/week"|createWeekLink|week\.js/, path);
  }
  const feed = source("routes/feed.js");
  assert.match(feed, /api\("\/api\/members\/newest"\)/);
  const admin = source("routes/admin.js");
  assert.match(admin, /"staff-pick": async/);
  assert.match(admin, /"staff-unpick": async/);
  assert.match(admin, /staff-pick", \{ method: "POST" \}/);
  assert.match(admin, /staff-pick", \{ method: "DELETE" \}/);
  assert.match(admin, /slug: "staff-picks"/);
  // Page-view-only builders: no storage, no network.
  assert.doesNotMatch(source("newest-members.js"), /localStorage|sessionStorage|api\(/);
});

test("every v5.35 string exists in all 74 locales, translated", () => {
  const dir = new URL("../public/locales/", import.meta.url);
  const files = readdirSync(dir).filter((name) => name.endsWith(".json"));
  assert.equal(files.length, 74);
  const en = JSON.parse(readFileSync(new URL("en.json", dir), "utf8"));
  for (const key of NEW_KEYS) assert.ok(en[key], "en " + key);
  for (const file of files.filter((name) => name !== "en.json")) {
    const table = JSON.parse(readFileSync(new URL(file, dir), "utf8"));
    let same = 0;
    for (const key of NEW_KEYS) {
      assert.ok(typeof table[key] === "string" && table[key].trim(), file + " " + key);
      if (table[key] === en[key]) same += 1;
    }
    assert.ok(same <= 2, file + ": " + same + " v5.35 strings left in English");
  }
});
