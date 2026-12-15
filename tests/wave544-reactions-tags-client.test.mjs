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

// v5.44.0 client: the DM bubble's reaction pair. DOM-pure builders over
// fake-dom; nothing touches device storage. Thread tags were removed on
// 2026-12-15 (owner: "Nuke tags"); the last test pins that they stay gone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { makeFakeDocument, findByClass } from "./helpers/fake-dom.mjs";
import { routeForPath, ROUTE_NAMES } from "../public/js/router.js";
import { buildDmReactions } from "../public/js/dm-reactions.js";
import { t } from "../public/js/i18n.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const doc = makeFakeDocument();

test("DM reaction pair: like/dislike with counts, aria-pressed on the viewer's own", () => {
  const calls = [];
  const pair = buildDmReactions(doc, { id: 9, reactions: { like: 2, dislike: 0, mine: "like" } }, (id, value) => calls.push([id, value]));
  assert.equal(pair.getAttribute("aria-label"), t("dm.reactionsLabel"));
  const [like, dislike] = [...pair.querySelectorAll("button")];
  assert.equal(like.getAttribute("aria-pressed"), "true");
  assert.equal(dislike.getAttribute("aria-pressed"), "false");
  assert.equal(like.getAttribute("aria-label"), t("render.like"));
  assert.equal(dislike.getAttribute("aria-label"), t("render.dislike"));
  assert.equal(findByClass(like, "dm-reaction-count").textContent, "2");
  assert.equal(findByClass(dislike, "dm-reaction-count"), null, "zero counts stay quiet");
  like.dispatch("click", { preventDefault() {} });
  dislike.dispatch("click", { preventDefault() {} });
  // Pressing your own reaction removes it (null); the other one sets it.
  assert.deepEqual(calls, [[9, null], [9, "dislike"]]);
  const bare = buildDmReactions(doc, { id: 3 }, () => {});
  assert.equal(bare.querySelectorAll("button").length, 2);
});

test("wiring: DM bubbles use the reaction pair", () => {
  const composer = read("public/js/chat-widget-composer.js");
  assert.match(composer, /buildDmReactions\(document, message, /);
});

test("dm-reactions.js: no HTML sinks, no device storage", () => {
  const source = read("public/js/dm-reactions.js");
  assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB/);
});

test("thread tags are gone: no module, no route, no nav entry, no strings, tables dropped", () => {
  assert.equal(existsSync(new URL("../public/js/tags.js", import.meta.url)), false);
  assert.equal(existsSync(new URL("../api/tags.mjs", import.meta.url)), false);
  assert.ok(!ROUTE_NAMES.includes("tags") && !ROUTE_NAMES.includes("tag"));
  assert.deepEqual(routeForPath("/tags", ""), { name: "not-found" });
  assert.deepEqual(routeForPath("/tag/news", ""), { name: "not-found" });
  assert.doesNotMatch(read("public/js/nav-items.js"), /href: "\/tags"/);
  assert.doesNotMatch(read("worker.mjs"), /handleTagRoutes/);
  assert.doesNotMatch(read("public/index.html"), /\/js\/tags\.js/);
  for (const name of readdirSync(new URL("../public/locales/", import.meta.url))) {
    const keys = Object.keys(JSON.parse(read("public/locales/" + name)));
    assert.deepEqual(keys.filter((key) => key.startsWith("tags.") || key === "nav.tags" || key === "threadActions.editTags"), [], name);
  }
  const drop = read("migrations/0101_drop_thread_tags.sql");
  assert.match(drop, /DROP TABLE IF EXISTS thread_tags;[\s\S]*DROP TABLE IF EXISTS forum_tags;/);
});
