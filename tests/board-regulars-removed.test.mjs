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

// "Regulars on this page" was removed on 2026-12-15 (Wempo's call). These
// pins keep it from creeping back in through the feed, the page shell or the
// translation tables.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const url = (path) => new URL("../" + path, import.meta.url);
const read = (path) => readFileSync(url(path), "utf8");

test("board regulars module and its hooks are gone", () => {
  assert.equal(existsSync(url("public/js/board-regulars.js")), false);
  assert.doesNotMatch(read("public/js/routes/feed.js"), /board-regulars|createBoardRegulars/);
  assert.doesNotMatch(read("public/index.html"), /board-regulars/);
  assert.doesNotMatch(read("public/styles.css"), /\.board-regulars?\b/);
});

test("no locale still carries feed.regularsHere", () => {
  for (const name of readdirSync(url("public/locales/"))) {
    if (!name.endsWith(".json")) continue;
    const messages = JSON.parse(read("public/locales/" + name));
    assert.equal("feed.regularsHere" in messages, false, name);
  }
});
