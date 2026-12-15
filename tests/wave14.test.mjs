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

// Wave 2026-11-21-14: community traditions — an image-first gallery on the
// showcase board. (The Question of the Day half was removed; see
// tests/qotd-removed.test.mjs.) The route obeys the visibility law: hidden,
// banned and block-paired content never shows.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { makeEnv } from "./helpers/d1.mjs";
import { call, forgeSession, now, seedBan, seedPost, seedUser } from "./helpers/seed.mjs";
import { createShowcaseGallery } from "../public/js/traditions.js";
import { findByClass, countByClass, makeFakeDocument } from "./helpers/fake-dom.mjs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const fakeDocument = makeFakeDocument();

let env;
let db;
const u = {};
const s = {};

before(async () => {
  env = makeEnv();
  db = env.__sqlite;
  for (const name of ["author", "reader", "staff", "other"]) {
    // Stored role "moderator" = public admin (api/core/roles.mjs).
    u[name] = await seedUser(db, { username: name, role: name === "staff" ? "admin" : name === "reader" ? "member" : "moderator" });
    s[name] = forgeSession(db, u[name]);
  }
});

beforeEach(() => {
  db.prepare("DELETE FROM blocks").run();
  db.prepare("DELETE FROM bans").run();
  db.prepare("DELETE FROM revoked_attachment_hashes").run();
  db.prepare("DELETE FROM attachments").run();
  db.prepare("DELETE FROM posts").run();
});

const block = (blocker, blocked) =>
  db.prepare("INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)").run(u[blocker], u[blocked], now());
const gallery = async (who) => (await call(env, "/api/traditions/showcase", who ? { session: s[who] } : {})).json();

let attachmentSeq = 0;
const seedImage = (postId, { status = "approved", hash } = {}) => {
  attachmentSeq += 1;
  const id = "00000000-0000-4000-8000-" + String(attachmentSeq).padStart(12, "0");
  const imageHash = hash ?? "hash-" + attachmentSeq;
  db.prepare(
    "INSERT INTO attachments (id, post_id, created_by, created_at, mime, version, status, hash, source_kind) " +
    "VALUES (?, ?, (SELECT author_id FROM posts WHERE id = ?), ?, 'image/png', 'v1', ?, ?, 'upload')",
  ).run(id, postId, postId, now(), status, imageHash);
  const kind = status === "approved" ? "approved" : "pending";
  db.prepare("INSERT INTO attachment_chunks (attachment_id, kind, seq, data) VALUES (?, ?, 0, ?)")
    .run(id, kind, new Uint8Array([137, 80, 78, 71]));
  return id;
};

// --- F2: showcase gallery ----------------------------------------------------------

test("gallery: showcase roots with an approved image, newest first, first image as the cover", async () => {
  const a = seedPost(db, { authorId: u.author, body: "my drawing", board: "showcase" });
  const coverA = seedImage(a);
  seedImage(a);
  const b = seedPost(db, { authorId: u.other, body: "my build", board: "showcase" });
  const coverB = seedImage(b);
  seedPost(db, { authorId: u.author, body: "no image", board: "showcase" });
  const general = seedPost(db, { authorId: u.author, body: "wrong board", board: "general" });
  seedImage(general);
  const pending = seedPost(db, { authorId: u.author, body: "pending", board: "showcase" });
  seedImage(pending, { status: "pending" });
  const reply = seedPost(db, { authorId: u.author, body: "reply pic", parentId: a });
  seedImage(reply);
  const body = await gallery(null);
  assert.deepEqual(body.items.map((item) => item.id), [b, a]);
  assert.deepEqual(body.items[0].image, { id: coverB, version: "v1", mime: "image/png" });
  assert.equal(body.items[1].image.id, coverA);
  assert.equal(body.items[1].authorName, "author");
  assert.deepEqual(Object.keys(body.items[0]).sort(), ["authorName", "body", "createdAt", "id", "image"]);
  assert.doesNotMatch(JSON.stringify(body), /password|salt|email|ip_/i);
});

test("gallery: a revoked image hash drops the tile", async () => {
  const id = seedPost(db, { authorId: u.author, body: "revoked", board: "showcase" });
  seedImage(id, { hash: "bad-hash" });
  db.prepare("INSERT INTO revoked_attachment_hashes (hash, revoked_at) VALUES ('bad-hash', ?)").run(now());
  assert.deepEqual((await gallery(null)).items, []);
});

test("gallery: hidden roots never show — not to guests, members, staff or the author", async () => {
  const visible = seedPost(db, { authorId: u.author, body: "shown", board: "showcase" });
  seedImage(visible);
  const hidden = seedPost(db, { authorId: u.author, body: "hidden", board: "showcase", visibility: "hidden" });
  seedImage(hidden);
  for (const who of [null, "reader", "staff", "author"]) {
    assert.deepEqual((await gallery(who)).items.map((item) => item.id), [visible], String(who));
  }
});

test("gallery: an actively banned author's tiles vanish; an expired ban restores them", async () => {
  const id = seedPost(db, { authorId: u.author, body: "art", board: "showcase" });
  seedImage(id);
  seedBan(db, u.author, null);
  assert.deepEqual((await gallery(null)).items, []);
  assert.deepEqual((await gallery("reader")).items, []);
  db.prepare("DELETE FROM bans").run();
  seedBan(db, u.author, -60);
  assert.equal((await gallery(null)).items.length, 1);
});

test("gallery: a block pair hides tiles both ways; guests and others still see them", async () => {
  const id = seedPost(db, { authorId: u.author, body: "art", board: "showcase" });
  seedImage(id);
  block("author", "reader");
  assert.deepEqual((await gallery("reader")).items, []);
  db.prepare("DELETE FROM blocks").run();
  block("reader", "author");
  assert.deepEqual((await gallery("reader")).items, []);
  assert.equal((await gallery("other")).items.length, 1);
  assert.equal((await gallery(null)).items.length, 1);
});

test("gallery: at most 24 tiles", async () => {
  for (let i = 0; i < 26; i += 1) seedImage(seedPost(db, { authorId: u.author, body: "art " + i, board: "showcase" }));
  assert.equal((await gallery(null)).items.length, 24);
});

test("traditions routes: GET only", async () => {
  for (const path of ["/api/traditions/showcase"]) {
    const response = await call(env, path, { method: "POST", session: s.reader, body: {} });
    assert.notEqual(response.status, 200, path);
  }
});

// --- Client ------------------------------------------------------------------------

test("showcase gallery: one tile per item with a lazy versioned image; empty state otherwise", () => {
  const grid = createShowcaseGallery(fakeDocument, [
    { id: 3, body: "a drawing", authorName: "amy", createdAt: "2026-01-01T00:00:00.000Z", image: { id: "abc", version: "v 1" } },
  ]);
  assert.equal(countByClass(grid, "gallery-tile"), 1);
  const tile = findByClass(grid, "gallery-tile");
  assert.equal(tile.href ?? tile.attributes.href, "/posts/3");
  const image = findByClass(grid, "gallery-image");
  assert.equal(image.src, "/api/attachments/abc?v=v%201");
  assert.equal(image.loading, "lazy");
  assert.ok(image.alt, "every tile image has alt text");
  assert.equal(findByClass(grid, "gallery-caption").textContent, "a drawing");
  const empty = createShowcaseGallery(fakeDocument, []);
  assert.equal(countByClass(empty, "gallery-tile"), 0);
  assert.ok(findByClass(empty, "empty-state"));
});

test("wiring: gallery on the showcase board", () => {
  const feed = read("public/js/routes/feed.js");
  assert.match(feed, /\/api\/traditions\/showcase/);
  assert.match(feed, /board\.slug === "showcase"/);
  const worker = read("worker.mjs");
  assert.match(worker, /handleTraditionRoutes/);
});

// --- Strings ---------------------------------------------------------------------

test("strings: the new tradition keys exist in every locale, translated, placeholders intact", () => {
  const keys = ["traditions.galleryTitle", "traditions.galleryEmpty", "traditions.galleryLoadFailed", "traditions.galleryAlt"];
  const en = JSON.parse(read("public/locales/en.json"));
  const files = readdirSync(new URL("../public/locales/", import.meta.url)).filter((name) => name.endsWith(".json"));
  assert.equal(files.length, 74);
  for (const file of files) {
    const bundle = JSON.parse(read("public/locales/" + file));
    for (const key of keys) {
      assert.equal(typeof bundle[key], "string", file + " " + key);
      if (file !== "en.json") assert.notEqual(bundle[key], en[key], file + " " + key + " left in English");
    }
    assert.match(bundle["traditions.galleryAlt"], /\{title\}/, file);
  }
});
