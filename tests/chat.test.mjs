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
import { test } from "node:test";
import { handleApi } from "../src/worker.mjs";
import { makeEnv } from "./helpers/d1.mjs";

const ORIGIN = "https://chat.example";

function req(path, { method = "GET", body, cookie, origin = ORIGIN } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (origin && method !== "GET") headers.origin = origin;
  return new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

async function call(env, path, options) {
  const response = await handleApi(req(path, options), env);
  const setCookie = response.headers.get("set-cookie");
  return { status: response.status, body: await response.json(), cookie: setCookie?.split(";")[0] };
}

async function signUp(env, username = "wempo_fan") {
  return call(env, "/api/signup", { method: "POST", body: { username, password: "correct horse battery" } });
}

test("health answers with the product name", async () => {
  const res = await call(makeEnv(), "/api/health");
  assert.equal(res.status, 200);
  assert.equal(res.body.product, "wempo-chat");
});

test("sign up creates a member and a session", async () => {
  const env = makeEnv();
  const res = await signUp(env);
  assert.equal(res.status, 201);
  assert.equal(res.body.account.role, "member");
  const me = await call(env, "/api/me", { cookie: res.cookie });
  assert.equal(me.body.account.username, "wempo_fan");
});

test("usernames are unique regardless of case", async () => {
  const env = makeEnv();
  await signUp(env, "Desen");
  const res = await signUp(env, "desen");
  assert.equal(res.status, 409);
  assert.equal(res.body.error, "username_taken");
});

test("short passwords and bad usernames are refused", async () => {
  const env = makeEnv();
  let res = await call(env, "/api/signup", { method: "POST", body: { username: "ok_name", password: "short" } });
  assert.equal(res.body.error, "bad_password");
  res = await call(env, "/api/signup", { method: "POST", body: { username: "no spaces!", password: "long enough password" } });
  assert.equal(res.body.error, "bad_username");
});

test("login gives the same error for unknown user and wrong password", async () => {
  const env = makeEnv();
  await signUp(env);
  const wrong = await call(env, "/api/login", { method: "POST", body: { username: "wempo_fan", password: "nope nope nope" } });
  const unknown = await call(env, "/api/login", { method: "POST", body: { username: "ghost_user", password: "nope nope nope" } });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.body, unknown.body);
  const ok = await call(env, "/api/login", { method: "POST", body: { username: "WEMPO_FAN", password: "correct horse battery" } });
  assert.equal(ok.status, 200);
});

test("logout ends the session", async () => {
  const env = makeEnv();
  const { cookie } = await signUp(env);
  await call(env, "/api/logout", { method: "POST", cookie });
  const me = await call(env, "/api/me", { cookie });
  assert.equal(me.body.account, null);
});

test("state-changing requests from another origin are refused", async () => {
  const env = makeEnv();
  const res = await call(env, "/api/signup", { method: "POST", origin: "https://evil.example", body: { username: "x_x_x", password: "long enough password" } });
  assert.equal(res.status, 403);
  assert.equal(res.body.error, "bad_origin");
});

test("lobby: signed-out users can read but not post", async () => {
  const env = makeEnv();
  const res = await call(env, "/api/lobby", { method: "POST", body: { body: "hi" } });
  assert.equal(res.status, 401);
  const list = await call(env, "/api/lobby");
  assert.deepEqual(list.body.messages, []);
});

test("lobby: post, poll with after=, and length limits", async () => {
  const env = makeEnv();
  const { cookie } = await signUp(env);
  const first = await call(env, "/api/lobby", { method: "POST", cookie, body: { body: "hello lobby :3" } });
  assert.equal(first.status, 201);
  await call(env, "/api/lobby", { method: "POST", cookie, body: { body: "second" } });
  const all = await call(env, "/api/lobby");
  assert.deepEqual(all.body.messages.map((m) => m.body), ["hello lobby :3", "second"]);
  const newer = await call(env, `/api/lobby?after=${first.body.id}`);
  assert.deepEqual(newer.body.messages.map((m) => m.body), ["second"]);
  const tooLong = await call(env, "/api/lobby", { method: "POST", cookie, body: { body: "x".repeat(501) } });
  assert.equal(tooLong.body.error, "bad_body");
});

test("lobby: only the author or an admin can delete", async () => {
  const env = makeEnv();
  const alice = await signUp(env, "alice");
  const bob = await signUp(env, "bob_b");
  const { body } = await call(env, "/api/lobby", { method: "POST", cookie: alice.cookie, body: { body: "mine" } });
  const denied = await call(env, `/api/lobby/${body.id}`, { method: "DELETE", cookie: bob.cookie });
  assert.equal(denied.status, 403);
  await env.CHAT_DB.prepare("UPDATE accounts SET role = 'admin' WHERE username = 'bob_b'").run();
  const allowed = await call(env, `/api/lobby/${body.id}`, { method: "DELETE", cookie: bob.cookie });
  assert.equal(allowed.status, 200);
  const list = await call(env, "/api/lobby");
  assert.equal(list.body.messages.length, 0);
});

test("imported forum messages show the forum name until linked, then the chat account", async () => {
  const env = makeEnv();
  await env.CHAT_DB.prepare("INSERT INTO legacy_forum_users (forum_user_id, forum_username) VALUES (42, 'oldtimer')").run();
  await env.CHAT_DB.prepare(
    "INSERT INTO lobby_messages (legacy_forum_user_id, legacy_forum_message_id, body, created_at) VALUES (42, 7, 'from the forum', 1700000000)",
  ).run();
  let list = await call(env, "/api/lobby");
  assert.deepEqual(list.body.messages[0].author, { legacy: true, forumUsername: "oldtimer" });

  const { body } = await signUp(env, "oldtimer_chat");
  await env.CHAT_DB.prepare(
    "INSERT INTO forum_links (account_id, forum_user_id, forum_username, linked_at) VALUES (?, 42, 'oldtimer', 1)",
  ).bind(body.account.id).run();
  list = await call(env, "/api/lobby");
  assert.equal(list.body.messages[0].author.username, "oldtimer_chat");
});

test("disabled accounts are signed out", async () => {
  const env = makeEnv();
  const { cookie } = await signUp(env);
  await env.CHAT_DB.prepare("UPDATE accounts SET disabled_at = 1").run();
  const me = await call(env, "/api/me", { cookie });
  assert.equal(me.body.account, null);
});
