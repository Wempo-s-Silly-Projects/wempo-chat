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

// Vendor libraries on jsDelivr (owner decision 2026-12-13): every file is
// pinned to an exact version with a sha384 SRI hash, the import map in
// index.html is exactly the one vendor-cdn.js builds, the CSP admits that
// map by its hash and the CDN only by its /npm/ path, and every client
// reference to /js/vendor/ is either pinned or one of the self-hosted files.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as constants from "../constants.mjs";
import { forumDocumentSecurityHeaders } from "../api/core/http.mjs";
import {
  SELF_HOSTED_VENDOR, VENDOR_CDN_BASE, VENDOR_PINS, pinVendorElement, vendorImportMap, vendorPin, vendorUrl,
} from "../public/js/vendor-cdn.js";
import { api } from "../public/js/api.js";
import { IMPORT_MAP_PATTERN, importMapHash, importMapText } from "../scripts/vendor-importmap.mjs";
import { parseSpec } from "../scripts/vendor-fetch.mjs";

const ROOT = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), "utf8");
const sri = (bytes) => "sha384-" + createHash("sha384").update(bytes).digest("base64");

test("every pin names an exact package version, a file and a sha384 hash", () => {
  assert.ok(VENDOR_PINS.length > 150);
  const paths = new Set();
  for (const [path, spec, integrity] of VENDOR_PINS) {
    assert.ok(!paths.has(path), path + " is pinned once");
    paths.add(path);
    const { name, version, file } = parseSpec(spec);
    assert.match(version, /^\d+\.\d+\.\d+$/, spec + " is an exact release, never a range or tag");
    assert.ok(name && file, spec);
    assert.match(integrity, /^sha384-[A-Za-z0-9+/]{64}$/, path);
    assert.ok(!SELF_HOSTED_VENDOR.includes(path), path + " is not also self-hosted");
  }
});

test("the local cache (scripts/vendor-fetch.mjs) holds exactly the pinned bytes", () => {
  for (const [path, , integrity] of VENDOR_PINS) {
    const file = new URL("public/js/vendor/" + path, ROOT);
    assert.ok(existsSync(file), path + " is fetched (pnpm test runs vendor-fetch first)");
    assert.equal(sri(readFileSync(file)), integrity, path);
  }
});

test("the self-hosted vendor files are committed, shipped and kept out of the ignore rules", () => {
  assert.deepEqual([...SELF_HOSTED_VENDOR].sort(), ["core-js.js", "picmo.css", "plyr.svg", "prism.js"]);
  const gitignore = read(".gitignore");
  const assetsignore = read("public/.assetsignore");
  assert.match(gitignore, /^\/public\/js\/vendor\/\*$/m);
  assert.match(assetsignore, /^js\/vendor\/\*$/m);
  for (const file of SELF_HOSTED_VENDOR) {
    assert.ok(existsSync(new URL("public/js/vendor/" + file, ROOT)), file);
    assert.ok(gitignore.includes("!/public/js/vendor/" + file), file + " stays committed");
    assert.ok(assetsignore.includes("!js/vendor/" + file), file + " still deploys");
    assert.equal(vendorPin("/js/vendor/" + file), null);
  }
});

test("index.html carries exactly the generated import map, ahead of every module script", () => {
  const html = read("public/index.html");
  const match = IMPORT_MAP_PATTERN.exec(html);
  assert.ok(match, "an inline import map");
  assert.equal(match[2], importMapText(), "run pnpm vendor:importmap after changing a pin");
  assert.deepEqual(JSON.parse(match[2]), vendorImportMap());
  const firstModule = html.search(/<script type="module"|<link rel="modulepreload"/);
  assert.ok(match.index < firstModule);
  assert.equal((html.match(/<script type="importmap">/g) ?? []).length, 1);
});

test("the import map remaps each pinned module and lists its integrity", () => {
  const { imports, integrity } = vendorImportMap();
  const modules = VENDOR_PINS.filter(([path]) => /\.m?js$/.test(path));
  assert.equal(Object.keys(imports).length, modules.length);
  for (const [path, spec, hash] of modules) {
    assert.equal(imports["/js/vendor/" + path], VENDOR_CDN_BASE + spec);
    assert.equal(integrity[VENDOR_CDN_BASE + spec], hash);
  }
});

test("CSP: script-src admits the import map by its exact hash and jsDelivr only by its /npm/ path", () => {
  assert.equal(constants.VENDOR_IMPORT_MAP_HASH, importMapHash(importMapText()));
  assert.equal(constants.VENDOR_CDN_SOURCE, VENDOR_CDN_BASE);
  const csp = forumDocumentSecurityHeaders(new Headers()).get("Content-Security-Policy");
  const directive = (name) => (csp.match(new RegExp(`(?:^|; )${name} ([^;]+)`)) ?? [])[1]?.split(/\s+/) ?? [];
  assert.deepEqual(directive("script-src"), ["'self'", `'${constants.VENDOR_IMPORT_MAP_HASH}'`, VENDOR_CDN_BASE]);
  assert.ok(directive("style-src").includes(VENDOR_CDN_BASE));
  assert.deepEqual(directive("font-src"), ["'self'", VENDOR_CDN_BASE]);
  assert.ok(directive("connect-src").includes(VENDOR_CDN_BASE));
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https:\/\/cdn\.jsdelivr\.net[;\s]|\*/);
});

test("the modulepreload hint for a vendor module is the pinned URL with its SRI hash", () => {
  const html = read("public/index.html");
  const pin = vendorPin("/js/vendor/minidenticons.js");
  assert.ok(html.includes(`<link rel="modulepreload" href="${pin.url}" integrity="${pin.integrity}" crossorigin="anonymous">`));
  assert.doesNotMatch(html, /href="\/js\/vendor\//);
});

const clientFiles = (dir = new URL("public/js/", ROOT).pathname) => readdirSync(dir, { recursive: true })
  .filter((name) => /\.m?js$/.test(name) && !name.startsWith("vendor/") && !name.startsWith("vendor\\"))
  .map((name) => join(dir, name));

test("client code names jsDelivr only through vendor-cdn.js, and every /js/vendor/ file it names is pinned or self-hosted", () => {
  const named = new Set();
  for (const file of clientFiles()) {
    const source = readFileSync(file, "utf8");
    if (file.endsWith("vendor-cdn.js")) continue;
    assert.doesNotMatch(source, /cdn\.jsdelivr\.net/, file);
    for (const [, path] of source.matchAll(/["'`](?:\.\/|\.\.\/|\/js\/)vendor\/([\w@./-]+\.(?:m?js|css|svg|json))["'`]/g)) named.add(path);
  }
  assert.ok(named.size > 40, "the scan finds the vendor references");
  for (const path of named) {
    assert.ok(vendorPin("/js/vendor/" + path) || SELF_HOSTED_VENDOR.includes(path), path + " is pinned or self-hosted");
  }
});

test("pinVendorElement: pinned files get the CDN URL, SRI and an anonymous CORS fetch; self-hosted ones stay put", () => {
  const element = () => {
    const attributes = new Map();
    return { attributes, setAttribute: (name, value) => attributes.set(name, value) };
  };
  const script = pinVendorElement(element(), "src", "/js/vendor/nprogress.js");
  assert.equal(script.attributes.get("src"), vendorUrl("/js/vendor/nprogress.js"));
  assert.match(script.attributes.get("src"), /^https:\/\/cdn\.jsdelivr\.net\/npm\/nprogress@0\.2\.0\//);
  assert.equal(script.attributes.get("integrity"), vendorPin("./vendor/nprogress.js").integrity);
  assert.equal(script.attributes.get("crossorigin"), "anonymous");
  const prism = pinVendorElement(element(), "src", "/js/vendor/prism.js");
  assert.deepEqual([...prism.attributes], [["src", "/js/vendor/prism.js"]]);
});

test("api() fetches vendor JSON from its pinned copy with SRI and no credentials; forum calls are unchanged", async () => {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push([url, options]);
    return new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    await api("/js/vendor/eff-wordlist/wordlist.json");
    await api("/api/ping");
  } finally {
    globalThis.fetch = original;
  }
  const pin = vendorPin("/js/vendor/eff-wordlist/wordlist.json");
  assert.equal(calls[0][0], pin.url);
  assert.equal(calls[0][1].integrity, pin.integrity);
  assert.equal(calls[0][1].credentials, "omit");
  assert.equal(calls[1][0], "/api/ping");
  assert.equal(calls[1][1].credentials, "same-origin");
  assert.equal("integrity" in calls[1][1], false);
});

test("the three formerly unpinned CDN loads are pinned now", () => {
  assert.equal(vendorUrl("/js/vendor/zzfx.js"), "https://cdn.jsdelivr.net/npm/zzfx@1.4.0/ZzFX.js");
  assert.equal(vendorUrl("/js/vendor/web-vitals.iife.js"), "https://cdn.jsdelivr.net/npm/web-vitals@6.2.3/dist/web-vitals.iife.js");
  assert.equal(vendorUrl("/js/vendor/wavesurfer.esm.js"), "https://cdn.jsdelivr.net/npm/wavesurfer.js@8.1.0/dist/wavesurfer.esm.js");
});
