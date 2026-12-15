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
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { handleApi } from "../src/worker.mjs";

// ---- D1 fake (adapted from Wempo's Forum tests/helpers/d1.mjs) ----
// Test harness: a tiny D1-compatible adapter over node:sqlite, adapted from
// Wempo's Forum tests/helpers/d1.mjs (same author, same licence).

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const MIGRATIONS_DIR = join(ROOT, "migrations");
export const TEST_PEPPER = "test-pepper-0123456789abcdef0123456789abcdef";

// D1 binds: undefined is a D1_TYPE_ERROR; booleans bind as 1/0.
function normalizeBind(value) {
  if (value === undefined) throw new TypeError("D1_TYPE_ERROR: Type 'undefined' not supported for value 'undefined'");
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

class D1Statement {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }

  bind(...values) {
    return new D1Statement(this.db, this.sql, values.map(normalizeBind));
  }

  // Executes synchronously; returns a D1-shaped result.
  execute() {
    const statement = this.db.prepare(this.sql);
    if (statement.columns().length > 0) {
      const results = statement.all(...this.params).map((row) => ({ ...row }));
      return { success: true, results, meta: { changes: 0, last_row_id: 0, rows_read: results.length } };
    }
    const info = statement.run(...this.params);
    return {
      success: true,
      results: [],
      meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid), rows_read: 0 },
    };
  }

  async first(column) {
    const { results } = this.execute();
    const row = results[0] ?? null;
    if (row === null) return null;
    return column === undefined ? row : (row[column] ?? null);
  }

  async all() {
    return this.execute();
  }

  async run() {
    return this.execute();
  }

  async raw() {
    return this.execute().results.map((row) => Object.values(row));
  }
}

export class D1Database {
  constructor(sqlite) {
    this.sqlite = sqlite;
  }

  prepare(sql) {
    return new D1Statement(this.sqlite, sql);
  }

  // D1 batches are one implicit transaction: any failure rolls all back.
  async batch(statements) {
    this.sqlite.exec("BEGIN");
    try {
      const results = statements.map((statement) => statement.execute());
      this.sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      this.sqlite.exec("ROLLBACK");
      throw error;
    }
  }

  async exec(sql) {
    this.sqlite.exec(sql);
    return { count: 1, duration: 0 };
  }
}

// Splits a migration file into statements: respects quotes, comments, and
// CREATE TRIGGER ... BEGIN ... END bodies.
export function splitSql(text) {
  const statements = [];
  let buffer = "";
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (char === "-" && next === "-") {
      const end = text.indexOf("\n", index);
      index = end < 0 ? text.length : end + 1;
      buffer += "\n";
      continue;
    }
    if (char === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2);
      index = end < 0 ? text.length : end + 2;
      buffer += " ";
      continue;
    }
    if (char === "'" || char === '"' || char === "`") {
      let end = index + 1;
      while (end < text.length) {
        if (text[end] === char && text[end + 1] === char) { end += 2; continue; }
        if (text[end] === char) break;
        end += 1;
      }
      buffer += text.slice(index, end + 1);
      index = end + 1;
      continue;
    }
    if (char === ";") {
      const inTrigger = /^\s*CREATE\s+(TEMP(ORARY)?\s+)?TRIGGER\b/i.test(buffer);
      if (inTrigger && !/\bEND\s*$/i.test(buffer)) {
        buffer += char;
        index += 1;
        continue;
      }
      if (buffer.trim()) statements.push(buffer.trim());
      buffer = "";
      index += 1;
      continue;
    }
    buffer += char;
    index += 1;
  }
  if (buffer.trim()) statements.push(buffer.trim());
  return statements;
}

// Applies migrations/*.sql in order to a fresh in-memory DB. Each file runs
// in one transaction (so PRAGMA defer_foreign_keys behaves like D1); a
// statement node:sqlite refuses is skipped and recorded in `skipped`.
export function makeEnv() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
    for (const statement of splitSql(readFileSync(join(MIGRATIONS_DIR, file), "utf8"))) sqlite.exec(statement);
  }
  return { CHAT_DB: new D1Database(sqlite), PASSWORD_PEPPER: TEST_PEPPER, COMMIT_SHA: "test" };
}

// ---- license headers ----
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

// ---- API ----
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

test("dms: open a thread, send, read, and outsiders can't peek", async () => {
  const env = makeEnv();
  const alice = await signUp(env, "alice");
  const bob = await signUp(env, "bob_b");
  const carol = await signUp(env, "carol");
  const open = await call(env, "/api/dms", { method: "POST", cookie: alice.cookie, body: { username: "bob_b" } });
  assert.equal(open.status, 200);
  const again = await call(env, "/api/dms", { method: "POST", cookie: bob.cookie, body: { username: "alice" } });
  assert.equal(again.body.threadId, open.body.threadId, "one thread per pair");
  const path = `/api/dms/${open.body.threadId}/messages`;
  await call(env, path, { method: "POST", cookie: alice.cookie, body: { body: "hey bob" } });
  const read = await call(env, path, { cookie: bob.cookie });
  assert.deepEqual(read.body.messages.map((m) => [m.author, m.body]), [["alice", "hey bob"]]);
  const peek = await call(env, path, { cookie: carol.cookie });
  assert.equal(peek.status, 404);
  const list = await call(env, "/api/dms", { cookie: bob.cookie });
  assert.equal(list.body.threads[0].with.username, "alice");
});

test("dms: blocks stop new threads and new messages both ways", async () => {
  const env = makeEnv();
  const alice = await signUp(env, "alice");
  const bob = await signUp(env, "bob_b");
  const open = await call(env, "/api/dms", { method: "POST", cookie: alice.cookie, body: { username: "bob_b" } });
  await call(env, "/api/blocks", { method: "POST", cookie: bob.cookie, body: { username: "alice" } });
  const send = await call(env, `/api/dms/${open.body.threadId}/messages`, { method: "POST", cookie: alice.cookie, body: { body: "hi?" } });
  assert.equal(send.body.error, "blocked");
  const reopen = await call(env, "/api/dms", { method: "POST", cookie: bob.cookie, body: { username: "alice" } });
  assert.equal(reopen.body.error, "blocked");
  await call(env, "/api/blocks", { method: "DELETE", cookie: bob.cookie, body: { username: "alice" } });
  const ok = await call(env, `/api/dms/${open.body.threadId}/messages`, { method: "POST", cookie: alice.cookie, body: { body: "hi!" } });
  assert.equal(ok.status, 201);
});

test("dms: can't DM yourself or someone who doesn't exist", async () => {
  const env = makeEnv();
  const alice = await signUp(env, "alice");
  assert.equal((await call(env, "/api/dms", { method: "POST", cookie: alice.cookie, body: { username: "alice" } })).body.error, "self_dm");
  assert.equal((await call(env, "/api/dms", { method: "POST", cookie: alice.cookie, body: { username: "nobody" } })).body.error, "no_such_user");
});
