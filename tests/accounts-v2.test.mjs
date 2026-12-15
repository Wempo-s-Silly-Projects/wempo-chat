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

// Accounts v2 (2026-12-15): the version marker, the Feb 1 2027 deadline, the
// upgrade route, the v2-only gate, and the client banner/panel.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { makeEnv } from "./helpers/d1.mjs";
import { call, forgeSession, now, seedUser, sha256 } from "./helpers/seed.mjs";
import { makeFakeDocument, findByClass } from "./helpers/fake-dom.mjs";
import {
  ACCOUNTS_V2_DEADLINE,
  accountsV2Status,
  requireAccountsV2,
} from "../api/core/accounts-v2.mjs";
import {
  bannerText,
  createAccountsV2Banner,
  createAccountsV2Panel,
  daysLeft,
  isLegacyAccount,
} from "../public/js/accounts-v2.js";

const OLD_PASSWORD = "old-password-1234";
const NEW_PASSWORD = "brand-new-password-5678";
const fakeDocument = makeFakeDocument();

let env, db, alice, sA;

const version = (id) => db.prepare("SELECT account_version, accounts_v2_at FROM users WHERE id = ?").get(id);
const upgrade = (session, body) => call(env, "/api/me/accounts-v2/upgrade", { method: "POST", body, session });

beforeEach(async () => {
  env = makeEnv();
  db = env.__sqlite;
  alice = await seedUser(db, { username: "Alice", password: OLD_PASSWORD });
  sA = forgeSession(db, alice);
});

// --- server ------------------------------------------------------------------

test("deadline is midnight Feb 1 2027 US Eastern (05:00 UTC)", () => {
  assert.equal(new Date(ACCOUNTS_V2_DEADLINE * 1000).toISOString(), "2027-02-01T05:00:00.000Z");
});

test("existing accounts start as legacy v1; nothing else about them changes", () => {
  assert.deepEqual({ ...version(alice) }, { account_version: 1, accounts_v2_at: null });
});

test("status: v1 before the deadline is not limited; v1 after it is; v2 never is", () => {
  const before = ACCOUNTS_V2_DEADLINE - 1;
  const after = ACCOUNTS_V2_DEADLINE;
  assert.equal(accountsV2Status(1, before).limited, false);
  assert.equal(accountsV2Status(1, after).limited, true);
  assert.equal(accountsV2Status(1, after).deadlinePassed, true);
  assert.equal(accountsV2Status(2, after).limited, false);
  assert.equal(accountsV2Status(null, before).version, 1);
});

test("GET /api/me/accounts-v2 needs a session and answers the status", async () => {
  assert.equal((await call(env, "/api/me/accounts-v2")).status, 401);
  const res = await call(env, "/api/me/accounts-v2", { session: sA });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.version, 1);
  assert.equal(body.deadline, ACCOUNTS_V2_DEADLINE);
});

test("/api/session carries user.accountsV2 for the banner", async () => {
  const body = await (await call(env, "/api/session", { session: sA })).json();
  assert.equal(body.user.accountsV2.version, 1);
  assert.equal(body.user.accountsV2.deadline, ACCOUNTS_V2_DEADLINE);
});

test("upgrade refuses a wrong current password and changes nothing", async () => {
  const res = await upgrade(sA, { currentPassword: "nope-nope-nope", newPassword: NEW_PASSWORD });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).code, "password_incorrect");
  assert.equal(version(alice).account_version, 1);
});

test("upgrade refuses reusing the current password", async () => {
  const res = await upgrade(sA, { currentPassword: OLD_PASSWORD, newPassword: OLD_PASSWORD });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, "accounts_v2_same_password");
  assert.equal(version(alice).account_version, 1);
});

test("upgrade refuses a too-short new password", async () => {
  const res = await upgrade(sA, { currentPassword: OLD_PASSWORD, newPassword: "short" });
  assert.equal(res.status, 400);
});

test("upgrade flips to v2, keeps posts, keeps this device, signs out the others", async () => {
  const other = forgeSession(db, alice);
  db.prepare("INSERT INTO posts (author_id, body, visibility, created_at) VALUES (?, 'hi', 'public', ?)").run(alice, now());
  const res = await upgrade(sA, { currentPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal((await res.json()).version, 2);
  const row = version(alice);
  assert.equal(row.account_version, 2);
  assert.ok(row.accounts_v2_at > 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM posts WHERE author_id = ?").get(alice).n, 1);
  assert.equal((await call(env, "/api/me/accounts-v2", { session: sA })).status, 200);
  assert.equal((await call(env, "/api/me/accounts-v2", { session: other })).status, 401);
  // The new password is the one that works now.
  const again = await upgrade(sA, { currentPassword: NEW_PASSWORD, newPassword: OLD_PASSWORD + "x" });
  assert.equal((await again.json()).version, 2, "already upgraded settles quietly");
});

test("upgrade is refused for a banned account", async () => {
  db.prepare("INSERT INTO bans (user_id, reason, created_at) VALUES (?, 'x', ?)").run(alice, now());
  const res = await upgrade(sA, { currentPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD });
  assert.equal(res.status, 403);
  assert.equal(version(alice).account_version, 1);
});

test("new sign-ups are born v2", async () => {
  const token = randomBytes(33).toString("base64url");
  const csrf = randomBytes(24).toString("base64url");
  db.prepare("INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, expires_at) VALUES (?, NULL, ?, ?, ?)")
    .run(sha256(token), csrf, now(), now() + 3600);
  const res = await call(env, "/api/auth/register", {
    method: "POST", body: { username: "newbie", password: "correct-horse-battery" },
    session: { cookie: "__Host-wempo_session=" + token, csrf },
  });
  assert.equal(res.status, 201, await res.clone().text());
  const row = db.prepare("SELECT account_version, accounts_v2_at FROM users WHERE username_key = 'newbie'").get();
  assert.equal(row.account_version, 2);
  assert.ok(row.accounts_v2_at > 0);
});

test("requireAccountsV2: everyone passes before the deadline; after it only v2 does", async () => {
  const session = { user: { id: alice } };
  await requireAccountsV2(env, session, ACCOUNTS_V2_DEADLINE - 1);
  await assert.rejects(() => requireAccountsV2(env, session, ACCOUNTS_V2_DEADLINE),
    (error) => error.status === 403 && /Accounts v2/.test(error.message));
  db.prepare("UPDATE users SET account_version = 2 WHERE id = ?").run(alice);
  await requireAccountsV2(env, session, ACCOUNTS_V2_DEADLINE + 86400);
  await requireAccountsV2(env, null, ACCOUNTS_V2_DEADLINE);
});

// --- client ------------------------------------------------------------------

const legacy = { version: 1, deadline: ACCOUNTS_V2_DEADLINE, deadlinePassed: false, limited: false };

test("daysLeft rounds up and never goes below zero", () => {
  const ms = ACCOUNTS_V2_DEADLINE * 1000;
  assert.equal(daysLeft(ACCOUNTS_V2_DEADLINE, ms - 1), 1);
  assert.equal(daysLeft(ACCOUNTS_V2_DEADLINE, ms - 86_400_000 * 10), 10);
  assert.equal(daysLeft(ACCOUNTS_V2_DEADLINE, ms + 5), 0);
});

test("banner: legacy accounts get a countdown, then the limited line; v2 gets none", () => {
  const ms = ACCOUNTS_V2_DEADLINE * 1000;
  assert.equal(isLegacyAccount(legacy), true);
  // Tests run without a locale table, so t() answers the key itself.
  assert.equal(bannerText(legacy, ms - 86_400_000 * 3), "accountsV2.bannerCountdown");
  assert.equal(bannerText({ ...legacy, deadlinePassed: true, limited: true }, ms + 1), "accountsV2.bannerLimited");
  assert.equal(bannerText(legacy, ms + 1), "accountsV2.bannerLimited");
  assert.equal(bannerText({ ...legacy, version: 2 }, ms - 1), "");
  assert.equal(bannerText(undefined), "");
  assert.equal(createAccountsV2Banner(fakeDocument, { ...legacy, version: 2 }), null);
  const bar = createAccountsV2Banner(fakeDocument, legacy, ms - 86_400_000);
  assert.ok(bar);
  assert.equal(bar.className, "accounts-v2-banner");
});

test("settings panel: upgrade form for legacy, done note for v2", () => {
  const form = createAccountsV2Panel(fakeDocument, legacy, ACCOUNTS_V2_DEADLINE * 1000 - 86_400_000);
  assert.ok(form.textContent.includes("accountsV2.panelNote"));
  const forms = [];
  const walk = (node) => { if (node.dataset?.form) forms.push(node.dataset.form); for (const c of node.children ?? []) walk(c); };
  walk(form);
  assert.deepEqual(forms, ["accounts-v2-upgrade"]);
  const done = createAccountsV2Panel(fakeDocument, { ...legacy, version: 2 });
  assert.match(done.textContent, /accountsV2\.panelDone/);
  assert.equal(findByClass(done, "button"), null);
});
