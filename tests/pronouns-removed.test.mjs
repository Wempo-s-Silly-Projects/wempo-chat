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

// Pronouns were removed from profiles. The write route, the profile field and
// the editor input are gone; rows saved before the removal stay in
// profile_pronouns (no data was dropped) and only reach their owner through
// Download my data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { makeEnv } from "./helpers/d1.mjs";
import { call, forgeSession, now, seedUser } from "./helpers/seed.mjs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("pronouns: the write route is gone and writes nothing", async () => {
  const env = makeEnv();
  const id = await seedUser(env.__sqlite, { username: "alice" });
  const session = forgeSession(env.__sqlite, id);
  const res = await call(env, "/api/me/pronouns", { method: "PUT", body: { pronouns: "she/her" }, session });
  assert.notEqual(res.status, 200);
  assert.equal(env.__sqlite.prepare("SELECT count(*) AS n FROM profile_pronouns").get().n, 0);
});

test("pronouns: a stored row never shows on the profile but stays in the member's export", async () => {
  const env = makeEnv();
  const id = await seedUser(env.__sqlite, { username: "alice" });
  env.__sqlite.prepare("INSERT INTO profile_pronouns (user_id, pronouns, updated_at) VALUES (?, 'she/her', ?)")
    .run(id, now());
  const profile = await (await call(env, "/api/users/alice")).json();
  assert.equal(profile.username, "alice");
  assert.ok(!("pronouns" in profile));
  const session = forgeSession(env.__sqlite, id);
  const exported = await (await call(env, "/api/me/export", { session })).json();
  assert.equal(exported.profile.pronouns, "she/her");
});

test("pronouns: no client or server code paints, edits or routes them", () => {
  assert.equal(existsSync(new URL("../api/pronouns.mjs", import.meta.url)), false);
  for (const file of ["public/js/profile-editor.js", "public/js/profile-extras.js", "public/js/routes/profile.js",
    "api/profiles.mjs", "public/styles.css"]) {
    assert.doesNotMatch(read(file), /pronoun/i, file);
  }
  const en = JSON.parse(read("public/locales/en.json"));
  assert.deepEqual(Object.keys(en).filter((key) => /pronoun/i.test(key)), []);
});
