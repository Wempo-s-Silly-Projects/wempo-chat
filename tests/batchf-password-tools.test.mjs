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

// Batch F (account security), item 1: the zxcvbn-ts strength meter, 100%
// client-side. Pins the vendored bytes and their REUSE licensing, the lazy
// loader, and that the password never leaves the page. (Item 2, the
// "suggest a passphrase" button, was removed on 2026-12-15 by owner order.)
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";
import { BATCHF_VENDOR_PINS } from "./helpers/batchf-vendor-pins.mjs";
import { ZXCVBN_SCRIPTS, scorePassword } from "../public/js/password-strength.js";
import { VENDOR_PINS } from "../public/js/vendor-cdn.js";

const ROOT = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), "utf8");

test("every Batch F vendored file is byte-for-byte upstream", () => {
  const paths = Object.keys(BATCHF_VENDOR_PINS);
  assert.ok(paths.length >= 25);
  for (const path of paths) {
    const digest = createHash("sha256").update(readFileSync(new URL(path, ROOT))).digest("hex");
    assert.equal(digest, BATCHF_VENDOR_PINS[path], path);
  }
});

test("vendor-cdn.js pins each account-security library with its upstream licence", () => {
  for (const [folder, licence] of [
    ["qrcode-generator", "MIT"],
    ["simplewebauthn-browser", "MIT"],
    ["altcha-lib", "MIT"],
    ["zxcvbn-ts", "MIT"],
  ]) {
    const rows = VENDOR_PINS.filter(([path]) => path.startsWith(folder + "/"));
    assert.ok(rows.length > 0, folder);
    for (const [path, , , expression] of rows) {
      assert.ok(expression.split(/[\s()]+/).includes(licence), path + " licence " + licence + " in " + expression);
    }
  }
});

function loadBundles() {
  const context = vm.createContext({});
  for (const src of ZXCVBN_SCRIPTS) vm.runInContext(read("public" + src), context);
  return context.zxcvbnts;
}

test("the three zxcvbn-ts classic bundles load in order and expose the factory", () => {
  assert.deepEqual(ZXCVBN_SCRIPTS, [
    "/js/vendor/zxcvbn-ts/core.js", "/js/vendor/zxcvbn-ts/language-common.js", "/js/vendor/zxcvbn-ts/language-en.js",
  ]);
  const globals = loadBundles();
  assert.equal(typeof globals.core.ZxcvbnFactory, "function");
  assert.ok(globals["language-common"].dictionary);
  assert.ok(globals["language-en"].dictionary);
});

test("scorePassword: common passwords score low, a long diceware passphrase scores 4", () => {
  const globals = loadBundles();
  assert.ok(scorePassword(globals, "password") <= 1);
  assert.ok(scorePassword(globals, "qwerty123") <= 1);
  assert.equal(scorePassword(globals, "tremor-cosmic-ladle-orbit-sculpt-velvet"), 4);
  assert.equal(scorePassword(globals, ""), 0);
});

test("the meter never sends the password anywhere and loads lazily", () => {
  const source = read("public/js/password-strength.js");
  assert.doesNotMatch(source, /\bapi\(|fetch\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage/);
  assert.match(source, /createElement\("script"\)/, "bundles are injected on demand, not on page load");
  // The import map lists every pinned vendor file, but no tag loads zxcvbn up front.
  assert.doesNotMatch(read("public/index.html"), /<(?:script|link)\b[^>]*zxcvbn/);
});

test("the first-owner setup form wires the meter, and the passphrase suggester is gone", () => {
  const auth = read("public/js/routes/auth.js");
  assert.match(auth, /attachStrengthMeter\(/);
  assert.doesNotMatch(auth, /passphrase/i);
  assert.ok(!existsSync(new URL("public/js/passphrase.js", ROOT)));
  assert.ok(!VENDOR_PINS.some(([path]) => path.startsWith("eff-wordlist/")));
  const en = JSON.parse(read("public/locales/en.json"));
  assert.equal("security.suggestPassphrase" in en, false);
});
