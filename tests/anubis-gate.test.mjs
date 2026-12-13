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

// Owner order (Nov 22): CAPTCHA picks the human/bot gate. Pins the one
// mode resolver (default anubis), each mode's behaviour (anubis: per-form
// ALTCHA skipped, HTML navigations through the anubisGate seam; altcha:
// Batch F unchanged; off: nothing), and the gate's exempt-path table.
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.mjs";
import { makeEnv } from "./helpers/d1.mjs";
import { call, makeRequest } from "./helpers/seed.mjs";
import { DEFAULT_CAPTCHA_MODE, CAPTCHA_MODES, STATIC_HTML_PAGES } from "../constants.mjs";
import { captchaMode, requireCAPTCHA } from "../api/core/captcha.mjs";
import { anubisGate, anubisGateApplies, isAnubisExemptPath } from "../api/core/anubis-gate.mjs";

const KEY = "altcha-test-hmac-key-0123456789abcdef";
const post = () => new Request("https://wempos-forum.com/api/posts", { method: "POST" });
const nav = (path, init = {}) => new Request("https://wempos-forum.com" + path, {
  method: "GET", headers: { Accept: "text/html,application/xhtml+xml" }, ...init,
});
const shell = async (env) =>
  (await worker.fetch(makeRequest("/", { headers: { Accept: "text/html" } }), env, {})).text();

test("modes live in constants.mjs; the default is anubis", () => {
  assert.deepEqual({ ...CAPTCHA_MODES }, { ANUBIS: "anubis", ALTCHA: "altcha", OFF: "off" });
  assert.ok(Object.isFrozen(CAPTCHA_MODES));
  assert.equal(DEFAULT_CAPTCHA_MODE, "anubis");
});

test("captchaMode: unset, empty or unknown is anubis; values are trimmed and case-folded", () => {
  assert.equal(captchaMode({}), "anubis");
  assert.equal(captchaMode(undefined), "anubis");
  assert.equal(captchaMode({ CAPTCHA: "" }), "anubis");
  assert.equal(captchaMode({ CAPTCHA: "turnstile" }), "anubis");
  assert.equal(captchaMode({ CAPTCHA: 7 }), "anubis");
  assert.equal(captchaMode({ CAPTCHA: "anubis" }), "anubis");
  assert.equal(captchaMode({ CAPTCHA: " ALTCHA " }), "altcha");
  assert.equal(captchaMode({ CAPTCHA: "Off" }), "off");
});

test("anubis mode with no Anubis configured: the ALTCHA check stands in (security review: writes stay guarded)", async () => {
  for (const extra of [{}, { CAPTCHA: "anubis" }]) {
    const env = makeEnv({ ALTCHA_HMAC_KEY: KEY, ...extra });
    await assert.rejects(requireCAPTCHA(post(), env, {}), (error) => error.status === 403);
    assert.equal((await call(env, "/api/altcha/challenge")).status, 200);
    assert.match(await shell(env), /<meta name="captcha" content="altcha">/);
  }
  const keyless = makeEnv({});
  await requireCAPTCHA(post(), keyless, {});
  assert.doesNotMatch(await shell(keyless), /name="captcha"/);
});

test("anubis mode: HTML navigations still reach the shell while no Anubis is configured", async () => {
  const env = makeEnv({ ALTCHA_HMAC_KEY: KEY });
  const res = await worker.fetch(makeRequest("/", { headers: { Accept: "text/html" } }), env, {});
  assert.equal(res.status, 200);
  assert.match(await res.text(), /shell/);
});

test("altcha mode: today's Batch F behaviour, unchanged", async () => {
  const env = makeEnv({ ALTCHA_HMAC_KEY: KEY, CAPTCHA: "altcha" });
  await assert.rejects(requireCAPTCHA(post(), env, {}),
    (error) => error.status === 403 && /CAPTCHA is required/.test(error.message));
  assert.equal((await call(env, "/api/altcha/challenge")).status, 200);
  assert.match(await shell(env), /<meta name="captcha" content="altcha">/);
  const legacy = makeEnv({ TURNSTILE_SECRET: "legacy-owner-secret", CAPTCHA: "altcha" });
  await assert.rejects(requireCAPTCHA(post(), legacy, {}), (error) => error.status === 403);
  const keyless = makeEnv({ CAPTCHA: "altcha" });
  await requireCAPTCHA(post(), keyless, {});
  assert.doesNotMatch(await shell(keyless), /name="captcha"/);
});

test("off mode: no per-form proof, no challenge endpoint, no gate", async () => {
  let gateCalls = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async () => { gateCalls += 1; return new Response("", { status: 200 }); };
  const env = makeEnv({
    ALTCHA_HMAC_KEY: KEY, CAPTCHA: "off", ANUBIS_URL: "https://anubis.test", ANUBIS_PUBLIC_KEY_HEX: "ab".repeat(32),
    ANUBIS_ACCESS_CLIENT_ID: "id", ANUBIS_ACCESS_CLIENT_SECRET: "secret",
  });
  try {
  await requireCAPTCHA(post(), env, {});
  assert.equal((await call(env, "/api/altcha/challenge")).status, 404);
  const html = await shell(env);
  assert.doesNotMatch(html, /name="captcha"/);
  assert.match(html, /shell/);
  assert.equal(gateCalls, 0);
  } finally {
    globalThis.fetch = original;
  }
});

const EXEMPT = [
  "/api/posts", "/api/", "/api/altcha/challenge",
  "/feed.xml", "/c/general/feed.xml", "/llms.txt",
  "/.well-known/api-catalog", "/.well-known/mcp/server-card.json",
  "/robots.txt", "/sitemap.xml", "/openapi.json", "/auth.md",
  "/mcp",
  "/.within.website/x/cmd/anubis/api/pass-challenge", "/.within.website/x/cmd/anubis/static/js/main.mjs",
  ...STATIC_HTML_PAGES, ...STATIC_HTML_PAGES.map((page) => page.replace(/\.html$/, "")),
  "/js/app.js", "/js/vendor/altcha-lib/v1/index.js", "/locales/en.json", "/icons/icon-192.png",
  "/styles.css", "/responsive.css", "/fun.css", "/sw.js", "/og-image.png", "/og-image.svg",
  "/favicon.ico", "/manifest.webmanifest", "/fonts/x.woff2",
];
const GATED = [
  "/", "/c/general", "/posts/12", "/users/Ann", "/week", "/settings", "/search",
  "/api", "/apiary", "/mcp/x", "/feed", "/c/general/feed", "/js", "/locales",
  "/.within.websitex/", "/offline.htmlx", "/robots.txt/x",
  // Review L4: a route whose last segment merely ends like a file is a page.
  "/c/general/x.json", "/posts/1/a.txt", "/users/Ann/data.xml", "/u/a/b.css", "/search/q.png",
];

test("isAnubisExemptPath: the exempt table", () => {
  for (const path of EXEMPT) assert.equal(isAnubisExemptPath(path), true, path);
  for (const path of GATED) assert.equal(isAnubisExemptPath(path), false, path);
  for (const junk of [undefined, null, "", "relative", 42]) assert.equal(isAnubisExemptPath(junk), true, String(junk));
});

test("anubisGateApplies: only GET/HEAD HTML navigations to non-exempt paths", () => {
  assert.equal(anubisGateApplies(nav("/")), true);
  assert.equal(anubisGateApplies(nav("/posts/1", { method: "HEAD" })), true);
  assert.equal(anubisGateApplies(nav("/posts/1?x=1")), true);
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
    assert.equal(anubisGateApplies(nav("/", { method })), false, method);
  }
  assert.equal(anubisGateApplies(nav("/", { headers: { Accept: "application/json" } })), false);
  assert.equal(anubisGateApplies(nav("/", { headers: { Accept: "text/markdown" } })), false);
  assert.equal(anubisGateApplies(new Request("https://wempos-forum.com/")), false, "no Accept header");
  assert.equal(anubisGateApplies(nav("/api/posts")), false);
  assert.equal(anubisGateApplies(nav("/js/app.js")), false);
  assert.equal(anubisGateApplies(nav("/.within.website/x/cmd/anubis/api/pass-challenge")), false);
});

test("anubisGate: Anubis not configured passes through without a network call", async () => {
  const original = globalThis.fetch;
  let touched = 0;
  globalThis.fetch = async () => { touched += 1; return new Response("challenge", { status: 403 }); };
  try {
    assert.equal(await anubisGate(nav("/"), {}), null);
    assert.equal(await anubisGate(nav("/"), { ANUBIS_URL: "https://anubis.test" }), null, "no public key");
    assert.equal(await anubisGate(nav("/api/posts"), {}), null);
    assert.equal(touched, 0);
  } finally {
    globalThis.fetch = original;
  }
});

// The guard: production may say CAPTCHA = "anubis" only when the top
// [vars] table also carries a valid ANUBIS_URL (https origin) and a 64-hex
// ANUBIS_PUBLIC_KEY_HEX. Returns the violation text, or "" when fine.
function productionPinViolation(toml) {
  const topVars = (toml.split(/^\[vars\]$/m)[1] ?? "").split(/^\[/m)[0];
  const value = (name) => (topVars.match(new RegExp(`^${name}\\s*=\\s*"([^"]*)"`, "m")) ?? [])[1];
  const mode = value("CAPTCHA");
  if (mode === "altcha" || mode === "off") return "";
  const url = value("ANUBIS_URL") ?? "";
  const key = value("ANUBIS_PUBLIC_KEY_HEX") ?? "";
  if (mode === "anubis" && /^https:\/\/[a-z0-9.-]+\/?$/i.test(url) && /^[0-9a-f]{64}$/i.test(key)) return "";
  return `CAPTCHA=${mode ?? "(unset)"} needs ANUBIS_URL + ANUBIS_PUBLIC_KEY_HEX in [vars], else pin "altcha"`;
}

test("production pin guard is red-capable (fixtures)", () => {
  const vars = (body) => `name = "x"\n[vars]\n${body}\n[assets]\ndirectory = "./public"\n`;
  const okKey = `ANUBIS_PUBLIC_KEY_HEX = "${"ab".repeat(32)}"`;
  assert.equal(productionPinViolation(vars('CAPTCHA = "altcha"')), "");
  assert.equal(productionPinViolation(vars(`CAPTCHA = "anubis"\nANUBIS_URL = "https://a.example"\n${okKey}`)), "");
  assert.notEqual(productionPinViolation(vars('CAPTCHA = "anubis"')), "");
  assert.notEqual(productionPinViolation(vars(`CAPTCHA = "anubis"\n${okKey}`)), "");
  assert.notEqual(productionPinViolation(vars(`CAPTCHA = "anubis"\nANUBIS_URL = "http://a.example"\n${okKey}`)), "");
  assert.notEqual(productionPinViolation(vars('CAPTCHA = "anubis"\nANUBIS_URL = "https://a.example"\nANUBIS_PUBLIC_KEY_HEX = "abc"')), "");
  assert.notEqual(productionPinViolation(vars("")), "", "unset mode defaults to anubis");
  assert.notEqual(productionPinViolation(`[vars]\nCAPTCHA = "altcha"\n[env.preview.vars]\n`.replace("altcha", "anubis")), "");
});

test("production wrangler.toml: anubis only with ANUBIS_URL + ANUBIS_PUBLIC_KEY_HEX in [vars]", () => {
  const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.equal(productionPinViolation(toml), "");
});
