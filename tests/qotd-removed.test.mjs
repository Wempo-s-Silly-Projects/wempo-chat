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

// 2026-12-15, Wempo: "Remove qotd". The Question of the Day is gone: no
// GET /api/traditions/qotd, no "Today's question" on home, no QOTD chip on
// thread cards, no onboarding line for it. Nothing was stored for it (it was
// read from post bodies), so posts that open with "QOTD" stay as ordinary
// threads. These pins keep it from creeping back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { makeEnv } from "./helpers/d1.mjs";
import { call, forgeSession, seedPost, seedUser } from "./helpers/seed.mjs";
import * as traditions from "../public/js/traditions.js";
import { pendingCards } from "../public/js/newcomer.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("qotd removed: GET /api/traditions/qotd is not a route any more", async () => {
  const env = makeEnv();
  const db = env.__sqlite;
  const owner = await seedUser(db, { username: "boss", role: "admin" });
  seedPost(db, { authorId: owner, body: "QOTD: still just a thread" });
  for (const session of [undefined, forgeSession(db, owner)]) {
    const res = await call(env, "/api/traditions/qotd", session ? { session } : {});
    assert.notEqual(res.status, 200);
    const text = await res.text();
    assert.doesNotMatch(text, /"qotd"/);
  }
  assert.equal((await call(env, "/api/traditions/showcase")).status, 200, "the showcase gallery stays");
});

test("qotd removed: no client code builds or fetches it", () => {
  assert.equal(traditions.isQotdBody, undefined);
  assert.equal(traditions.createQotdBanner, undefined);
  for (const path of ["public/js/routes/feed.js", "public/js/render.js", "public/js/newcomer.js",
    "public/js/fun/highlight.js", "public/styles.css", "api/traditions.mjs"]) {
    assert.doesNotMatch(read(path).replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""), /qotd/i, path);
  }
});

test("qotd removed: its strings are gone from every locale", () => {
  const files = readdirSync(new URL("../public/locales/", import.meta.url)).filter((name) => name.endsWith(".json"));
  for (const file of files) {
    const keys = Object.keys(JSON.parse(read("public/locales/" + file)));
    assert.deepEqual(keys.filter((key) => /qotd/i.test(key)), [], file);
  }
});

test("qotd removed: the day-8 'things you might like' card skips itself when polls and chat are both off", () => {
  const day = 24 * 60 * 60 * 1000;
  const now = Date.parse("2026-12-15T12:00:00Z");
  const user = { id: 5, joinedAt: new Date(now - 8 * day - 60_000).toISOString(), onboarding: {} };
  assert.deepEqual(pendingCards(user, {}, now), ["onboard-things"]);
  assert.deepEqual(pendingCards(user, {}, now, new Set(["polls"])), ["onboard-things"]);
  assert.notDeepEqual(pendingCards(user, {}, now, new Set(["polls", "chat"])), ["onboard-things"]);
});
