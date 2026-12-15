// Copyright 2026 ItsWempo
//
// This file is part of Wempo Chat.
//
// Wempo Chat is free software: you can redistribute it and/or modify it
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

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const SKIP = new Set(["node_modules", ".git", ".wrangler"]);

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else if (/\.(m?js|css)$/.test(name)) yield path;
  }
}

test("every .js/.mjs/.css file carries the AGPL notice and SPDX lines", () => {
  for (const file of walk(".")) {
    const text = readFileSync(file, "utf8");
    assert.match(text, /GNU Affero General Public License/, file);
    assert.match(text, /SPDX-License-Identifier: AGPL-3\.0-or-later/, file);
    assert.match(text, /SPDX-FileCopyrightText: 2026 ItsWempo/, file);
  }
});
