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
  const response = await handleApi(options?.request ?? req(path, options), env);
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
  assert.deepEqual(read.body.messages.map((m) => [m.author.username, m.body, m.mine]), [["alice", "hey bob", false]]);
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

// ---- helpers for the bigger features ----

async function people(env, ...names) {
  const out = {};
  for (const name of names) out[name] = (await signUp(env, name)).cookie;
  return out;
}

const post = (env, path, cookie, body = {}) => call(env, path, { method: "POST", cookie, body });
const idOf = async (env, username) => (await env.CHAT_DB.prepare("SELECT id FROM accounts WHERE username = ?").bind(username).first()).id;

async function link(env, username, forumUserId, forumUsername = `forum_${forumUserId}`) {
  await env.CHAT_DB.prepare("INSERT INTO forum_links (account_id, forum_user_id, forum_username, linked_at) VALUES (?, ?, ?, 1)")
    .bind(await idOf(env, username), forumUserId, forumUsername).run();
}

// A real (tiny) PNG: signature, IHDR, a tEXt chunk the sanitizer must drop,
// IDAT, IEND, then junk appended after the end that must be cut off.
function pngChunk(type, data = []) {
  const length = data.length;
  return [length >>> 24, (length >>> 16) & 255, (length >>> 8) & 255, length & 255, ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
}
const PNG_CLEAN = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ...pngChunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]),
  ...pngChunk("IDAT", [1, 2, 3]),
  ...pngChunk("IEND"),
];
const PNG_DIRTY = new Uint8Array([
  ...PNG_CLEAN.slice(0, 8 + 25),
  ...pngChunk("tEXt", [...'secret"<script>'].map((c) => c.charCodeAt(0))),
  ...PNG_CLEAN.slice(8 + 25),
  ...[..."<script>alert(1)</script>"].map((c) => c.charCodeAt(0)),
]);

function upload(path, cookie, bytes, type = "image/png") {
  return new Request(`${ORIGIN}${path}`, { method: "POST", headers: { cookie, origin: ORIGIN, "content-type": type }, body: bytes });
}

// ---- Who's Online ----

test("presence: a heartbeat puts you on the roster, invisible takes you off", async () => {
  const env = makeEnv();
  const c = await people(env, "alice", "bob_b");
  assert.equal((await post(env, "/api/presence", undefined)).status, 401);
  await post(env, "/api/presence", c.alice);
  let beat = await post(env, "/api/presence", c.bob_b);
  assert.deepEqual(beat.body.online.map((p) => p.username), ["alice", "bob_b"]);
  assert.deepEqual(beat.body.unread, { dms: 0, groups: 0 });
  beat = await post(env, "/api/presence", c.alice, { invisible: true });
  assert.equal(beat.body.invisible, true);
  assert.deepEqual(beat.body.online.map((p) => p.username), ["bob_b"]);
  // The flag sticks until it is changed.
  beat = await post(env, "/api/presence", c.alice);
  assert.equal(beat.body.invisible, true);
  // Guests can look; stale heartbeats drop off.
  await env.CHAT_DB.prepare("UPDATE presence SET last_seen = last_seen - 1000").run();
  assert.deepEqual((await call(env, "/api/presence")).body.online, []);
});

test("presence: blocked pairs don't see each other online", async () => {
  const env = makeEnv();
  const c = await people(env, "alice", "bob_b");
  await post(env, "/api/presence", c.alice);
  await post(env, "/api/blocks", c.bob_b, { username: "alice" });
  const beat = await post(env, "/api/presence", c.bob_b);
  assert.deepEqual(beat.body.online.map((p) => p.username), ["bob_b"]);
  assert.deepEqual((await call(env, "/api/blocks", { cookie: c.bob_b })).body.blocked, ["alice"]);
});

// ---- unread ----

test("dms: unread counts follow the read mark", async () => {
  const env = makeEnv();
  const c = await people(env, "alice", "bob_b");
  const { threadId } = (await post(env, "/api/dms", c.alice, { username: "bob_b" })).body;
  await post(env, `/api/dms/${threadId}/messages`, c.alice, { body: "one" });
  const second = await post(env, `/api/dms/${threadId}/messages`, c.alice, { body: "two" });
  assert.equal((await call(env, "/api/dms", { cookie: c.bob_b })).body.threads[0].unread, 2);
  assert.equal((await call(env, "/api/dms", { cookie: c.alice })).body.threads[0].unread, 0, "my own messages aren't unread");
  assert.equal((await post(env, "/api/presence", c.bob_b)).body.unread.dms, 2);
  await post(env, `/api/dms/${threadId}/read`, c.bob_b, { lastId: second.body.id });
  assert.equal((await call(env, "/api/dms", { cookie: c.bob_b })).body.threads[0].unread, 0);
  // A read mark never moves backwards.
  await post(env, `/api/dms/${threadId}/read`, c.bob_b, { lastId: 1 });
  assert.equal((await call(env, "/api/dms", { cookie: c.bob_b })).body.threads[0].unread, 0);
});

test("dms: paging back with before=", async () => {
  const env = makeEnv();
  const c = await people(env, "alice", "bob_b");
  const { threadId } = (await post(env, "/api/dms", c.alice, { username: "bob_b" })).body;
  for (let i = 1; i <= 55; i += 1) {
    await env.CHAT_DB.prepare("INSERT INTO dm_messages (thread_id, account_id, body, created_at) VALUES (?, 1, ?, ?)").bind(threadId, `m${i}`, i).run();
  }
  const newest = await call(env, `/api/dms/${threadId}/messages`, { cookie: c.bob_b });
  assert.equal(newest.body.messages.length, 50);
  assert.equal(newest.body.messages[0].body, "m6");
  const older = await call(env, `/api/dms/${threadId}/messages?before=${newest.body.messages[0].id}`, { cookie: c.bob_b });
  assert.deepEqual(older.body.messages.map((m) => m.body), ["m1", "m2", "m3", "m4", "m5"]);
});

// ---- reactions ----

test("reactions: set, switch, take back; outsiders get a 404", async () => {
  const env = makeEnv();
  const c = await people(env, "alice", "bob_b", "carol");
  const { threadId } = (await post(env, "/api/dms", c.alice, { username: "bob_b" })).body;
  const { id } = (await post(env, `/api/dms/${threadId}/messages`, c.alice, { body: "react to me" })).body;
  const path = `/api/dms/messages/${id}/reaction`;
  assert.equal((await call(env, path, { method: "PUT", cookie: c.carol, body: { value: "like" } })).status, 404);
  assert.equal((await call(env, path, { method: "PUT", cookie: c.bob_b, body: { value: "love" } })).body.error, "bad_reaction");
  await call(env, path, { method: "PUT", cookie: c.bob_b, body: { value: "like" } });
  await call(env, path, { method: "PUT", cookie: c.alice, body: { value: "like" } });
  let read = await call(env, `/api/dms/${threadId}/messages`, { cookie: c.bob_b });
  assert.deepEqual(read.body.messages[0].reactions, { like: 2, dislike: 0, mine: "like" });
  await call(env, path, { method: "PUT", cookie: c.bob_b, body: { value: "dislike" } });
  await call(env, path, { method: "DELETE", cookie: c.alice });
  read = await call(env, `/api/dms/${threadId}/messages`, { cookie: c.alice });
  assert.deepEqual(read.body.messages[0].reactions, { like: 0, dislike: 1, mine: null });
});

// ---- pictures ----

test("images: metadata and appended junk are stripped; only the conversation can fetch", async () => {
  const env = makeEnv();
  const c = await people(env, "alice", "bob_b", "carol");
  const { threadId } = (await post(env, "/api/dms", c.alice, { username: "bob_b" })).body;
  const sent = await call(env, "", { request: upload(`/api/dms/${threadId}/images`, c.alice, PNG_DIRTY) });
  assert.equal(sent.status, 201);
  const read = await call(env, `/api/dms/${threadId}/messages`, { cookie: c.bob_b });
  assert.equal(read.body.messages[0].image, sent.body.image);
  assert.match(read.body.messages[0].body, /^\[img:[0-9a-f-]{36}\]$/);

  const got = await handleApi(req(sent.body.image, { cookie: c.bob_b }), env);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("content-type"), "image/png");
  assert.equal(got.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual([...new Uint8Array(await got.arrayBuffer())], PNG_CLEAN);

  assert.equal((await handleApi(req(sent.body.image, { cookie: c.carol }), env)).status, 404);
  assert.equal((await handleApi(req(sent.body.image), env)).status, 401);
  // Blocked pairs lose each other's pictures too.
  await post(env, "/api/blocks", c.bob_b, { username: "alice" });
  assert.equal((await handleApi(req(sent.body.image, { cookie: c.bob_b }), env)).status, 404);
});

test("images: things that aren't images are refused", async () => {
  const env = makeEnv();
  const c = await people(env, "alice", "bob_b", "carol");
  const { threadId } = (await post(env, "/api/dms", c.alice, { username: "bob_b" })).body;
  const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
  assert.equal((await call(env, "", { request: upload(`/api/dms/${threadId}/images`, c.alice, html) })).body.error, "bad_image");
  // Starts like a PNG but never reaches IEND.
  const cut = PNG_DIRTY.slice(0, 40);
  assert.equal((await call(env, "", { request: upload(`/api/dms/${threadId}/images`, c.alice, cut) })).body.error, "bad_image");
  assert.equal((await call(env, "", { request: upload(`/api/dms/${threadId}/images`, c.carol, PNG_DIRTY) })).status, 404);
  assert.equal((await env.CHAT_DB.prepare("SELECT COUNT(*) AS n FROM dm_images").first()).n, 0);
});

// ---- reports ----

test("reports: a participant reports, admins read only while it's open", async () => {
  const env = makeEnv();
  const c = await people(env, "alice", "bob_b", "carol", "mod_m");
  await env.CHAT_DB.prepare("UPDATE accounts SET role = 'admin' WHERE username = 'mod_m'").run();
  const { threadId } = (await post(env, "/api/dms", c.alice, { username: "bob_b" })).body;
  await post(env, `/api/dms/${threadId}/messages`, c.bob_b, { body: "something rude" });
  assert.equal((await post(env, `/api/dms/${threadId}/report`, c.carol, { reason: "nosy" })).status, 404);
  assert.equal((await post(env, `/api/dms/${threadId}/report`, c.alice, { reason: " " })).body.error, "bad_reason");
  assert.equal((await post(env, `/api/dms/${threadId}/report`, c.alice, { reason: "he was rude" })).status, 201);
  assert.equal((await post(env, `/api/dms/${threadId}/report`, c.alice, { reason: "again" })).status, 409);

  assert.equal((await call(env, "/api/admin/reports", { cookie: c.alice })).status, 403);
  const desk = await call(env, "/api/admin/reports", { cookie: c.mod_m });
  assert.equal(desk.body.reports.length, 1);
  assert.equal(desk.body.reports[0].reporter, "alice");
  assert.deepEqual(desk.body.reports[0].between.sort(), ["alice", "bob_b"]);
  const reportId = desk.body.reports[0].id;
  // Not a participant, so the normal door stays shut even for an admin.
  assert.equal((await call(env, `/api/dms/${threadId}/messages`, { cookie: c.mod_m })).status, 404);
  const seen = await call(env, `/api/admin/reports/${reportId}/messages`, { cookie: c.mod_m });
  assert.deepEqual(seen.body.messages.map((m) => [m.author.username, m.body]), [["bob_b", "something rude"]]);
  assert.equal((await post(env, `/api/admin/reports/${reportId}/resolve`, c.alice)).status, 403);
  assert.equal((await post(env, `/api/admin/reports/${reportId}/resolve`, c.mod_m)).status, 200);
  assert.equal((await call(env, `/api/admin/reports/${reportId}/messages`, { cookie: c.mod_m })).status, 404);
  assert.equal((await call(env, "/api/admin/reports", { cookie: c.mod_m })).body.reports.length, 0);
});

// ---- groups ----

test("groups: create, talk, and people outside can't see in", async () => {
  const env = makeEnv();
  const c = await people(env, "alice", "bob_b", "carol", "dave_d");
  assert.equal((await post(env, "/api/groups", c.alice, { name: "x", usernames: [] })).body.error, "bad_members");
  assert.equal((await post(env, "/api/groups", c.alice, { name: "x".repeat(61), usernames: ["bob_b"] })).body.error, "bad_name");
  assert.equal((await post(env, "/api/groups", c.alice, { name: "x", usernames: ["ghost_g"] })).body.error, "no_such_user");
  const made = await post(env, "/api/groups", c.alice, { name: "the gang", usernames: ["bob_b", "carol", "bob_b"] });
  assert.equal(made.status, 201);
  const g = made.body.groupId;
  await post(env, `/api/groups/${g}/messages`, c.bob_b, { body: "hi gang" });
  const read = await call(env, `/api/groups/${g}/messages`, { cookie: c.carol });
  assert.deepEqual(read.body.messages.map((m) => [m.author.username, m.body]), [["bob_b", "hi gang"]]);
  assert.equal((await call(env, `/api/groups/${g}/messages`, { cookie: c.dave_d })).status, 404);
  assert.equal((await post(env, `/api/groups/${g}/messages`, c.dave_d, { body: "let me in" })).status, 404);
  const list = await call(env, "/api/groups", { cookie: c.carol });
  assert.deepEqual(list.body.groups, [{ id: g, name: "the gang", members: 3, unread: 1 }]);
  await post(env, `/api/groups/${g}/read`, c.carol, { lastId: read.body.messages[0].id });
  assert.equal((await call(env, "/api/groups", { cookie: c.carol })).body.groups[0].unread, 0);
  const shown = await call(env, `/api/groups/${g}`, { cookie: c.alice });
  assert.equal(shown.body.group.canManage, true);
  assert.deepEqual(shown.body.group.members.map((m) => m.username).sort(), ["alice", "bob_b", "carol"]);
  // Pictures work in groups too.
  const sent = await call(env, "", { request: upload(`/api/groups/${g}/images`, c.carol, PNG_DIRTY) });
  assert.equal(sent.status, 201);
  assert.equal((await handleApi(req(sent.body.image, { cookie: c.alice }), env)).status, 200);
  assert.equal((await handleApi(req(sent.body.image, { cookie: c.dave_d }), env)).status, 404);
});

test("groups: only the person running it manages; ten people max; nothing is deleted", async () => {
  const env = makeEnv();
  const names = ["alice", "bob_b", "carol", "dave_d", "user_5", "user_6", "user_7", "user_8", "user_9", "user_10", "user_11"];
  const c = await people(env, ...names);
  const g = (await post(env, "/api/groups", c.alice, { name: "", usernames: names.slice(1, 9) })).body.groupId;
  assert.equal((await post(env, `/api/groups/${g}/members`, c.bob_b, { username: "user_10" })).status, 403);
  assert.equal((await post(env, `/api/groups/${g}/members`, c.alice, { username: "bob_b" })).body.error, "already_member");
  assert.equal((await post(env, `/api/groups/${g}/members`, c.alice, { username: "user_10" })).status, 201);
  assert.equal((await post(env, `/api/groups/${g}/members`, c.alice, { username: "user_11" })).body.error, "group_full");
  assert.equal((await call(env, `/api/groups/${g}`, { method: "PATCH", cookie: c.bob_b, body: { name: "mine now" } })).status, 403);
  assert.equal((await call(env, `/api/groups/${g}`, { method: "PATCH", cookie: c.alice, body: { name: "renamed" } })).body.name, "renamed");

  assert.equal((await call(env, `/api/groups/${g}/members/bob_b`, { method: "DELETE", cookie: c.alice })).status, 200);
  assert.equal((await call(env, `/api/groups/${g}/messages`, { cookie: c.bob_b })).status, 404);
  // Coming back re-opens the old row.
  assert.equal((await post(env, `/api/groups/${g}/members`, c.alice, { username: "bob_b" })).status, 201);
  assert.equal((await call(env, `/api/groups/${g}/messages`, { cookie: c.bob_b })).status, 200);

  // The creator leaves: the longest-standing member takes over.
  await env.CHAT_DB.exec("UPDATE dm_group_members SET joined_at = joined_at + 100 WHERE account_id = 2");
  await post(env, `/api/groups/${g}/messages`, c.alice, { body: "bye" });
  await post(env, `/api/groups/${g}/leave`, c.alice);
  assert.equal((await call(env, `/api/groups/${g}`, { cookie: c.alice })).status, 404);
  assert.equal((await call(env, `/api/groups/${g}`, { cookie: c.carol })).body.group.canManage, true);
  for (const name of names.slice(1, 10)) await post(env, `/api/groups/${g}/leave`, c[name]);
  const kept = await env.CHAT_DB.prepare(
    "SELECT (SELECT COUNT(*) FROM dm_groups) AS g, (SELECT COUNT(*) FROM dm_group_members) AS m, (SELECT COUNT(*) FROM dm_group_messages) AS msgs",
  ).first();
  assert.deepEqual(kept, { g: 1, m: 10, msgs: 1 });
});

test("groups: blocked people can't be added and their messages are hidden from each other", async () => {
  const env = makeEnv();
  const c = await people(env, "alice", "bob_b", "carol");
  await post(env, "/api/blocks", c.carol, { username: "alice" });
  assert.equal((await post(env, "/api/groups", c.alice, { name: "", usernames: ["carol"] })).body.error, "blocked");
  const g = (await post(env, "/api/groups", c.bob_b, { name: "", usernames: ["alice", "carol"] })).body.groupId;
  await post(env, `/api/groups/${g}/messages`, c.alice, { body: "from alice" });
  await post(env, `/api/groups/${g}/messages`, c.bob_b, { body: "from bob" });
  const read = await call(env, `/api/groups/${g}/messages`, { cookie: c.carol });
  assert.deepEqual(read.body.messages.map((m) => m.body), ["from bob"]);
});

// ---- imported forum history, claimed by linking ----

async function seedLegacy(env) {
  const db = env.CHAT_DB;
  await db.exec("INSERT INTO legacy_forum_users (forum_user_id, forum_username, hidden) VALUES (10, 'old_alice', 0), (11, 'old_bob', 0), (12, 'old_banned', 1)");
  await db.exec("INSERT INTO dm_threads (legacy_forum_thread_id, legacy_forum_user_a, legacy_forum_user_b, created_at) VALUES (500, 10, 11, 1)");
  await db.exec("INSERT INTO dm_messages (thread_id, legacy_forum_user_id, legacy_forum_message_id, body, created_at) VALUES (1, 10, 900, 'old hello', 2), (1, 11, 901, 'old reply', 3)");
  await db.exec("INSERT INTO dm_message_reactions (message_id, legacy_forum_user_id, emoji, created_at) VALUES (1, 11, 'like', 4)");
  await db.exec("INSERT INTO dm_groups (legacy_forum_group_id, legacy_forum_creator_id, name, created_at) VALUES (700, 10, 'old group', 1)");
  await db.exec("INSERT INTO dm_group_members (group_id, legacy_forum_user_id, joined_at) VALUES (1, 10, 1), (1, 11, 1), (1, 12, 1)");
  await db.exec("INSERT INTO dm_group_messages (group_id, legacy_forum_user_id, legacy_forum_message_id, body, created_at) VALUES (1, 11, 950, 'old group msg', 2), (1, 12, 951, 'from a banned member', 3)");
}

test("legacy: linking claims imported DMs, groups and reactions without rewriting a row", async () => {
  const env = makeEnv();
  await seedLegacy(env);
  const before = JSON.stringify((await env.CHAT_DB.prepare("SELECT * FROM dm_messages").all()).results);
  const c = await people(env, "alice", "bob_b");
  assert.deepEqual((await call(env, "/api/dms", { cookie: c.alice })).body.threads, []);
  await link(env, "alice", 10);

  // One side linked: the thread shows, the other side by forum name, read-only.
  let threads = (await call(env, "/api/dms", { cookie: c.alice })).body.threads;
  assert.deepEqual(threads[0].with, { legacy: true, forumUsername: "old_bob" });
  const tid = threads[0].id;
  let read = await call(env, `/api/dms/${tid}/messages`, { cookie: c.alice });
  assert.deepEqual(read.body.messages.map((m) => [m.body, m.mine, m.author.username ?? m.author.forumUsername]),
    [["old hello", true, "alice"], ["old reply", false, "old_bob"]]);
  assert.deepEqual(read.body.messages[0].reactions, { like: 1, dislike: 0, mine: null });
  assert.equal((await post(env, `/api/dms/${tid}/messages`, c.alice, { body: "you there?" })).body.error, "not_here_yet");
  assert.equal((await call(env, `/api/dms/${tid}/messages`, { cookie: c.bob_b })).status, 404);

  // Both linked: it is an ordinary conversation, and opening a DM reuses it.
  await link(env, "bob_b", 11);
  assert.equal((await post(env, "/api/dms", c.bob_b, { username: "alice" })).body.threadId, tid);
  assert.equal((await post(env, `/api/dms/${tid}/messages`, c.bob_b, { body: "we made it" })).status, 201);
  read = await call(env, `/api/dms/${tid}/messages`, { cookie: c.bob_b });
  assert.equal(read.body.messages[0].reactions.mine, "like");
  // Taking back an imported reaction leaves the imported row alone.
  await call(env, "/api/dms/messages/1/reaction", { method: "DELETE", cookie: c.bob_b });
  read = await call(env, `/api/dms/${tid}/messages`, { cookie: c.bob_b });
  assert.deepEqual(read.body.messages[0].reactions, { like: 0, dislike: 0, mine: null });
  assert.equal((await env.CHAT_DB.prepare("SELECT emoji FROM dm_message_reactions WHERE legacy_forum_user_id = 11").first()).emoji, "like");

  // Groups: members resolve, the forum-banned member's message stays hidden.
  const groups = (await call(env, "/api/groups", { cookie: c.alice })).body.groups;
  assert.equal(groups[0].name, "old group");
  const shown = (await call(env, `/api/groups/${groups[0].id}`, { cookie: c.alice })).body.group;
  assert.equal(shown.canManage, true);
  assert.deepEqual(shown.members.map((m) => m.username ?? m.forumUsername), ["alice", "bob_b"]);
  const gread = await call(env, `/api/groups/${groups[0].id}/messages`, { cookie: c.alice });
  assert.deepEqual(gread.body.messages.map((m) => m.body), ["old group msg"]);
  // Leaving an imported group keeps the imported membership row.
  await post(env, `/api/groups/${groups[0].id}/leave`, c.bob_b);
  assert.equal((await call(env, "/api/groups", { cookie: c.bob_b })).body.groups.length, 0);
  assert.equal((await env.CHAT_DB.prepare("SELECT COUNT(*) AS n FROM dm_group_members").first()).n, 3);

  const after = (await env.CHAT_DB.prepare("SELECT * FROM dm_messages WHERE legacy_forum_message_id IS NOT NULL").all()).results;
  assert.equal(JSON.stringify(after), before, "imported rows are untouched");

  // Unlinking un-claims it again.
  await env.CHAT_DB.prepare("DELETE FROM forum_links").run();
  assert.deepEqual((await call(env, "/api/dms", { cookie: c.alice })).body.threads, []);
});

test("legacy: forum blocks apply once both sides link, and unblocking sticks", async () => {
  const env = makeEnv();
  await env.CHAT_DB.exec("INSERT INTO legacy_blocks (blocker_forum_id, blocked_forum_id) VALUES (10, 11)");
  const c = await people(env, "alice", "bob_b");
  await link(env, "alice", 10);
  await link(env, "bob_b", 11);
  assert.equal((await post(env, "/api/dms", c.bob_b, { username: "alice" })).body.error, "blocked");
  assert.deepEqual((await call(env, "/api/blocks", { cookie: c.alice })).body.blocked, ["bob_b"]);
  await call(env, "/api/blocks", { method: "DELETE", cookie: c.alice, body: { username: "bob_b" } });
  assert.equal((await post(env, "/api/dms", c.bob_b, { username: "alice" })).status, 200);
  assert.equal((await env.CHAT_DB.prepare("SELECT COUNT(*) AS n FROM legacy_blocks WHERE removed_at IS NOT NULL").first()).n, 1);
});

// ---- linking a forum account ----

function forumStub(answers) {
  const calls = [];
  return {
    calls,
    async fetch(request) {
      const body = await request.json();
      calls.push({ url: request.url, token: request.headers.get("x-chat-link-token"), body });
      const answer = answers[body.code];
      return answer ? Response.json(answer) : Response.json({ error: "nope" }, { status: 401 });
    },
  };
}

const linkEnv = (answers) => ({ ...makeEnv(), FORUM_ORIGIN: "https://forum.example", CHAT_LINK_TOKEN: "t".repeat(40), FORUM: forumStub(answers) });
const GOOD_CODE = "c".repeat(43);

async function callback(env, cookie, code, state) {
  const response = await handleApi(req(`/api/link/forum/callback?code=${code}&state=${state}`, { cookie }), env);
  return response.headers.get("location");
}

test("forum link: start, come back with a code, and the link is made", async () => {
  const env = linkEnv({ [GOOD_CODE]: { forumUserId: 10, username: "old_alice" } });
  await seedLegacy(env);
  const c = await people(env, "alice", "bob_b");
  let me = await call(env, "/api/me", { cookie: c.alice });
  assert.equal(me.body.features.forumLink, "https://forum.example");
  assert.equal(me.body.forumLink, null);

  const start = await post(env, "/api/link/forum", c.alice);
  const state = new URL(start.body.url).searchParams.get("state");
  assert.match(start.body.url, /^https:\/\/forum\.example\/api\/chat-link\/start\?state=/);
  assert.equal((await env.CHAT_DB.prepare("SELECT COUNT(*) AS n FROM link_states WHERE state_hash = ?").bind(state).first()).n, 0, "only the hash is stored");

  // Someone else can't spend alice's state, and a bad code burns it.
  assert.equal(await callback(env, c.bob_b, GOOD_CODE, state), "/?link=expired");
  assert.equal(await callback(env, undefined, GOOD_CODE, state), "/?link=signed_out");
  assert.equal(await callback(env, c.alice, GOOD_CODE, state), "/?link=ok");
  assert.deepEqual(env.FORUM.calls[0], {
    url: "https://forum.example/api/chat-link/redeem", token: "t".repeat(40), body: { code: GOOD_CODE, state },
  });
  assert.equal(await callback(env, c.alice, GOOD_CODE, state), "/?link=expired", "single use");

  me = await call(env, "/api/me", { cookie: c.alice });
  assert.deepEqual(me.body.forumLink, { username: "old_alice" });
  // Claimed history doesn't arrive as a pile of unread messages.
  assert.equal((await post(env, "/api/presence", c.alice)).body.unread.dms, 0);
  assert.equal((await post(env, "/api/link/forum", c.alice)).body.error, "already_linked");

  // One forum account, one chat account.
  const state2 = new URL((await post(env, "/api/link/forum", c.bob_b)).body.url).searchParams.get("state");
  assert.equal(await callback(env, c.bob_b, GOOD_CODE, state2), "/?link=taken");

  await call(env, "/api/link/forum", { method: "DELETE", cookie: c.alice });
  assert.equal((await call(env, "/api/me", { cookie: c.alice })).body.forumLink, null);
});

test("forum link: a refused code links nothing, and it's off when not configured", async () => {
  const env = linkEnv({});
  const c = await people(env, "alice");
  const state = new URL((await post(env, "/api/link/forum", c.alice)).body.url).searchParams.get("state");
  assert.equal(await callback(env, c.alice, "x".repeat(43), state), "/?link=failed");
  assert.equal((await env.CHAT_DB.prepare("SELECT COUNT(*) AS n FROM forum_links").first()).n, 0);

  const plain = makeEnv();
  const { cookie } = await signUp(plain);
  assert.equal((await call(plain, "/api/me", { cookie })).body.features.forumLink, null);
  assert.equal((await post(plain, "/api/link/forum", cookie)).status, 503);
});

// ---- employees: Wempo Accounts ----

function ssoEnv(tickets) {
  const calls = [];
  return {
    ...makeEnv(),
    ACCOUNTS_ORIGIN: "https://accounts.example",
    RELAY_TOKEN: "r".repeat(40),
    RELAY_WORKER_NAME: "wempos-chat-beta",
    calls,
    ACCOUNTS_WORKER: {
      async fetch(request) {
        const { code } = await request.json();
        calls.push({ url: request.url, token: request.headers.get("x-relay-token"), worker: request.headers.get("x-relay-worker") });
        const ticket = tickets[code];
        return ticket ? Response.json(ticket) : Response.json({ error: "no" }, { status: 401 });
      },
    },
  };
}

const ticket = (letter) => letter.repeat(64);

test("sso: employees get an admin account, the owner gets owner, and it follows Wempo Accounts", async () => {
  const tickets = {
    [ticket("a")]: { userId: 1, username: "wempo", role: "owner" },
    [ticket("b")]: { userId: 2, username: "helper", role: "admin" },
    [ticket("c")]: { userId: 3, username: "rando", role: "user" },
    [ticket("d")]: { userId: 2, username: "helper", role: "user" },
  };
  const env = ssoEnv(tickets);
  await signUp(env, "helper"); // the name is already taken by a normal account
  const me = await call(env, "/api/me");
  assert.equal(me.body.features.sso, `https://accounts.example/?return=${encodeURIComponent(ORIGIN)}`);

  const owner = await post(env, "/api/sso/redeem", undefined, { wt: ticket("a") });
  assert.equal(owner.status, 200);
  assert.deepEqual([owner.body.account.username, owner.body.account.role], ["wempo", "owner"]);
  assert.deepEqual(env.calls[0], { url: "https://sso.internal/api/sso/redeem", token: "r".repeat(40), worker: "wempos-chat-beta" });
  assert.equal((await call(env, "/api/me", { cookie: owner.cookie })).body.account.role, "owner");

  const admin = await post(env, "/api/sso/redeem", undefined, { wt: ticket("b") });
  assert.deepEqual([admin.body.account.username, admin.body.account.role], ["helper_wa", "admin"]);
  // Same employee again: same account, no duplicate.
  await post(env, "/api/sso/redeem", undefined, { wt: ticket("b") });
  assert.equal((await env.CHAT_DB.prepare("SELECT COUNT(*) AS n FROM accounts WHERE sso_subject IS NOT NULL").first()).n, 2);

  assert.equal((await post(env, "/api/sso/redeem", undefined, { wt: ticket("c") })).body.error, "not_employee");
  assert.equal((await post(env, "/api/sso/redeem", undefined, { wt: ticket("e") })).body.error, "sso_refused");
  assert.equal((await post(env, "/api/sso/redeem", undefined, { wt: "short" })).body.error, "sso_refused");

  // No longer an employee: the role drops back to member.
  const dropped = await post(env, "/api/sso/redeem", undefined, { wt: ticket("d") });
  assert.deepEqual([dropped.body.account.username, dropped.body.account.role], ["helper_wa", "member"]);

  assert.equal((await post(makeEnv(), "/api/sso/redeem", undefined, { wt: ticket("a") })).status, 503);
});

// ---- admin ----

test("admin: switching accounts off, and only the owner hands out admin", async () => {
  const env = makeEnv();
  const c = await people(env, "owner_o", "mod_m", "mod_n", "alice");
  await env.CHAT_DB.exec("UPDATE accounts SET role = 'owner' WHERE username = 'owner_o'");
  await env.CHAT_DB.exec("UPDATE accounts SET role = 'admin' WHERE username IN ('mod_m', 'mod_n')");
  await post(env, "/api/lobby", c.alice, { body: "hello" });
  const admin = (cookie, body) => post(env, "/api/admin/accounts", cookie, body);
  assert.equal((await admin(c.alice, { username: "mod_m", disabled: true })).status, 403);
  assert.equal((await admin(c.mod_m, { username: "mod_n", disabled: true })).status, 403);
  assert.equal((await admin(c.mod_m, { username: "owner_o", disabled: true })).status, 403);
  assert.equal((await admin(c.mod_m, { username: "mod_m", disabled: true })).status, 403);
  assert.equal((await admin(c.mod_m, { username: "alice", role: "admin" })).status, 403);

  const off = await admin(c.mod_m, { username: "alice", disabled: true });
  assert.deepEqual(off.body.account, { username: "alice", role: "member", disabled: true });
  assert.equal((await call(env, "/api/me", { cookie: c.alice })).body.account, null);
  assert.equal((await call(env, "/api/lobby")).body.messages.length, 0, "a switched-off account's messages are hidden");
  await admin(c.mod_m, { username: "alice", disabled: false });
  assert.equal((await call(env, "/api/lobby")).body.messages.length, 1, "and come back with it");

  assert.equal((await admin(c.owner_o, { username: "alice", role: "admin" })).body.account.role, "admin");
  assert.equal((await admin(c.owner_o, { username: "alice", role: "owner" })).status, 403);
  assert.equal((await admin(c.owner_o, { username: "mod_n", disabled: true })).body.account.disabled, true);
});

test("rate limits answer 429 when the limiter says no", async () => {
  const env = { ...makeEnv(), AUTH_RATE_LIMITER: { limit: async () => ({ success: false }) } };
  const res = await signUp(env);
  assert.equal(res.status, 429);
  assert.equal(res.body.error, "slow_down");
});

test("display names can be changed", async () => {
  const env = makeEnv();
  const { cookie } = await signUp(env);
  const res = await call(env, "/api/me", { method: "PATCH", cookie, body: { displayName: "  Wempo's biggest fan  " } });
  assert.equal(res.body.account.displayName, "Wempo's biggest fan");
  assert.equal((await call(env, "/api/me", { method: "PATCH", cookie, body: { displayName: "" } })).body.error, "bad_name");
});

// ---- the forum import ----

// Just the forum tables the import reads, with the forum's own column names
// (wempos-forum migrations 0001, 0022, 0032, 0040, 0044, 0060, 0070).
const FORUM_SCHEMA = `
  CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL);
  CREATE TABLE bans (id INTEGER PRIMARY KEY, user_id INTEGER, expires_at INTEGER, revoked_at INTEGER);
  CREATE TABLE revoked_attachment_hashes (hash TEXT PRIMARY KEY);
  CREATE TABLE chat_messages (id INTEGER PRIMARY KEY, user_id INTEGER, body TEXT, created_at INTEGER);
  CREATE TABLE dm_threads (id INTEGER PRIMARY KEY, user_a INTEGER, user_b INTEGER, created_at INTEGER, unread_a INTEGER DEFAULT 0, unread_b INTEGER DEFAULT 0);
  CREATE TABLE dm_messages (id INTEGER PRIMARY KEY, thread_id INTEGER, user_id INTEGER, body TEXT, created_at INTEGER);
  CREATE TABLE dm_groups (id INTEGER PRIMARY KEY, creator_id INTEGER, name TEXT, created_at INTEGER);
  CREATE TABLE dm_group_members (group_id INTEGER, user_id INTEGER, joined_at INTEGER, unread INTEGER DEFAULT 0, PRIMARY KEY (group_id, user_id));
  CREATE TABLE dm_group_messages (id INTEGER PRIMARY KEY, group_id INTEGER, user_id INTEGER, body TEXT, created_at INTEGER);
  CREATE TABLE dm_images (id TEXT PRIMARY KEY, uploader_id INTEGER, thread_id INTEGER, group_id INTEGER, mime TEXT, hash TEXT, created_at INTEGER);
  CREATE TABLE dm_image_chunks (image_id TEXT, seq INTEGER, data BLOB, PRIMARY KEY (image_id, seq));
  CREATE TABLE dm_message_reactions (message_id INTEGER, user_id INTEGER, emoji TEXT, created_at INTEGER, PRIMARY KEY (message_id, user_id));
  CREATE TABLE dm_reports (id INTEGER PRIMARY KEY, thread_id INTEGER, reporter_id INTEGER, reason TEXT, status TEXT, created_at INTEGER, resolved_at INTEGER);
  CREATE TABLE blocks (blocker_id INTEGER, blocked_id INTEGER, created_at INTEGER, PRIMARY KEY (blocker_id, blocked_id));
`;
const IMG_OK = "11111111-1111-4111-8111-111111111111";
const IMG_REVOKED = "22222222-2222-4222-8222-222222222222";

function makeForum() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(FORUM_SCHEMA);
  sqlite.exec(`
    INSERT INTO users VALUES (10, 'old_alice'), (11, 'old_bob'), (12, 'old_banned'), (13, 'lurker');
    INSERT INTO bans VALUES (1, 12, NULL, NULL), (2, 11, 5, NULL), (3, 10, NULL, 7);
    INSERT INTO chat_messages VALUES (1, 10, 'lobby one', 100), (2, 12, 'lobby from banned', 101);
    INSERT INTO dm_threads (id, user_a, user_b, created_at) VALUES (5, 10, 11, 100);
    INSERT INTO dm_messages VALUES (7, 5, 10, 'dm hello', 102), (8, 5, 11, '[img:${IMG_OK}]', 103), (9, 5, 11, '[img:${IMG_REVOKED}]', 104);
    INSERT INTO dm_groups VALUES (3, 10, 'forum group', 100);
    INSERT INTO dm_group_members (group_id, user_id, joined_at) VALUES (3, 10, 100), (3, 11, 100), (3, 12, 100);
    INSERT INTO dm_group_messages VALUES (4, 3, 11, 'group hello', 105);
    INSERT INTO dm_images VALUES ('${IMG_OK}', 11, 5, NULL, 'image/png', 'hash-ok', 103), ('${IMG_REVOKED}', 11, 5, NULL, 'image/png', 'hash-bad', 104);
    INSERT INTO revoked_attachment_hashes VALUES ('hash-bad');
    INSERT INTO dm_message_reactions VALUES (7, 11, 'like', 106);
    INSERT INTO dm_reports VALUES (1, 5, 10, 'old report', 'resolved', 107, 108);
    INSERT INTO blocks VALUES (10, 12, 109);
  `);
  const insertChunk = sqlite.prepare("INSERT INTO dm_image_chunks VALUES (?, ?, ?)");
  insertChunk.run(IMG_OK, 0, new Uint8Array(PNG_CLEAN.slice(0, 20)));
  insertChunk.run(IMG_OK, 1, new Uint8Array(PNG_CLEAN.slice(20)));
  insertChunk.run(IMG_REVOKED, 0, new Uint8Array(PNG_CLEAN));
  return new D1Database(sqlite);
}

const tableCounts = async (env) => env.CHAT_DB.prepare(
  `SELECT (SELECT COUNT(*) FROM legacy_forum_users) AS users, (SELECT COUNT(*) FROM lobby_messages) AS lobby,
          (SELECT COUNT(*) FROM dm_threads) AS threads, (SELECT COUNT(*) FROM dm_messages) AS dms,
          (SELECT COUNT(*) FROM dm_groups) AS groups, (SELECT COUNT(*) FROM dm_group_members) AS members,
          (SELECT COUNT(*) FROM dm_group_messages) AS gmsgs, (SELECT COUNT(*) FROM dm_images) AS images,
          (SELECT COUNT(*) FROM dm_image_chunks) AS chunks, (SELECT COUNT(*) FROM dm_message_reactions) AS reactions,
          (SELECT COUNT(*) FROM dm_reports) AS reports, (SELECT COUNT(*) FROM legacy_blocks) AS blocks`,
).first();

test("import: forum chat lands as legacy rows, hides what the forum hides, and re-runs change nothing", async () => {
  const { importForumChat } = await import("../src/import.mjs");
  const forum = makeForum();
  const env = makeEnv();
  // A tiny budget forces the resume path: keep calling with `next`.
  let run = await importForumChat(forum, env.CHAT_DB, { budget: 2, now: 50 });
  let calls = 1;
  while (!run.done) {
    run = await importForumChat(forum, env.CHAT_DB, { budget: 2, now: 50, from: run.next });
    calls += 1;
  }
  assert.ok(calls > 3, "it really did stop and resume");
  const expected = { users: 3, lobby: 2, threads: 1, dms: 3, groups: 1, members: 3, gmsgs: 1, images: 1, chunks: 2, reactions: 1, reports: 1, blocks: 1 };
  assert.deepEqual(await tableCounts(env), expected);
  // Active bans only: 12 (permanent). 11's expired, 10's was revoked. 13 never chatted.
  assert.deepEqual((await env.CHAT_DB.prepare("SELECT forum_user_id, hidden FROM legacy_forum_users ORDER BY 1").all()).results,
    [{ forum_user_id: 10, hidden: 0 }, { forum_user_id: 11, hidden: 0 }, { forum_user_id: 12, hidden: 1 }]);

  const again = await importForumChat(forum, env.CHAT_DB, { budget: 1000, now: 50 });
  assert.equal(again.done, true);
  assert.deepEqual(Object.entries(again.counts).filter(([k, v]) => k !== "users" && v !== 0), [], "second run inserts nothing");
  assert.deepEqual(await tableCounts(env), expected);

  // Nobody linked: the lobby shows forum names, minus the banned member.
  const lobby = await call(env, "/api/lobby");
  assert.deepEqual(lobby.body.messages.map((m) => [m.author.forumUsername, m.body]), [["old_alice", "lobby one"]]);

  // Link both sides and the DM is theirs, picture included; the revoked one stays gone.
  const c = await people(env, "alice", "bob_b", "carol");
  await link(env, "alice", 10);
  await link(env, "bob_b", 11);
  const tid = (await call(env, "/api/dms", { cookie: c.alice })).body.threads[0].id;
  const read = await call(env, `/api/dms/${tid}/messages`, { cookie: c.alice });
  assert.deepEqual(read.body.messages.map((m) => m.author.username), ["alice", "bob_b", "bob_b"]);
  assert.deepEqual(read.body.messages[0].reactions, { like: 1, dislike: 0, mine: null });
  const picture = await handleApi(req(`/api/images/${IMG_OK}`, { cookie: c.alice }), env);
  assert.deepEqual([...new Uint8Array(await picture.arrayBuffer())], PNG_CLEAN);
  assert.equal((await handleApi(req(`/api/images/${IMG_REVOKED}`, { cookie: c.alice }), env)).status, 404);
  assert.equal((await handleApi(req(`/api/images/${IMG_OK}`, { cookie: c.carol }), env)).status, 404);
  assert.equal((await call(env, "/api/groups", { cookie: c.bob_b })).body.groups[0].name, "forum group");

  // New forum messages arrive on a later run without touching the old ones.
  await forum.exec("INSERT INTO chat_messages VALUES (3, 11, 'later', 200)");
  const later = await importForumChat(forum, env.CHAT_DB, { budget: 1000, now: 50 });
  assert.equal(later.counts.lobby, 1);
});

test("import runner: needs its token", async () => {
  const runner = (await import("../src/import.mjs")).default;
  const env = { ...makeEnv(), FORUM_DB: makeForum(), IMPORT_TOKEN: "i".repeat(40) };
  const run = (token) => runner.fetch(new Request("https://import.example/run", { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {} }), env);
  assert.equal((await run()).status, 403);
  assert.equal((await run("wrong")).status, 403);
  const ok = await run("i".repeat(40));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).done, true);
  assert.equal((await runner.fetch(new Request("https://import.example/run"), env)).status, 404);
});

// ---- client polling pace (public/app.js) ----
// app.js needs a DOM to import, so pull just the pure pace helpers out of
// the source and run them on their own.
function loadPace() {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../public/app.js"), "utf8");
  const start = src.indexOf("const POLL_PACE");
  const end = src.indexOf("let lastActivity");
  assert.ok(start > 0 && end > start, "pace block found in app.js");
  return new Function(`${src.slice(start, end)}; return { POLL_PACE, SIDE_MAX_MS, pollDelay, jitter, sideDue };`)();
}

test("polling is fast while chatting, eases off, then stops", () => {
  const { pollDelay } = loadPace();
  assert.equal(pollDelay(0), 4000);
  assert.equal(pollDelay(59_000), 4000);
  assert.equal(pollDelay(90_000), 10_000);
  assert.equal(pollDelay(150_000), 20_000);
  assert.equal(pollDelay(240_000), 40_000);
  assert.equal(pollDelay(500_000), 60_000);
  assert.equal(pollDelay(600_000), null);
});

test("jitter only nudges the slow steps, within 10%", () => {
  const { jitter } = loadPace();
  assert.equal(jitter(4000, () => 0), 4000);
  assert.equal(jitter(60_000, () => 0), 54_000);
  assert.equal(jitter(60_000, () => 1), 66_000);
});

test("the sidebar heartbeat keeps a quiet tab inside the 3-minute presence window", () => {
  const { pollDelay, sideDue } = loadPace();
  // Walk a tab that never gets touched and record when the sidebar refreshes.
  let now = 0;
  let lastSide = 0;
  let longestGap = 0;
  let requests = 0;
  for (;;) {
    const delay = pollDelay(now);
    if (delay === null) break;
    now += delay * 1.1; // worst-case jitter
    requests += 1;
    if (sideDue(now - lastSide, delay)) {
      longestGap = Math.max(longestGap, now - lastSide);
      lastSide = now;
      requests += 3;
    }
  }
  assert.ok(longestGap < 180_000, `longest heartbeat gap ${longestGap} ms`);
  // The old flat 4 s pace cost ~1,800 requests per open hour; a tab left
  // alone now spends a few hundred and then nothing.
  assert.ok(requests < 400, `quiet tab spent ${requests} requests`);
});

// ---- the forum's admin panel door (/api/forum-mod/*) ----
const MOD_TOKEN = "chat-link-token-0123456789abcdef0123456789abcdef";

function modReq(path, { method = "GET", body, token = MOD_TOKEN, role = "admin" } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token !== null) headers["x-chat-mod-token"] = token;
  if (role !== null) headers["x-forum-role"] = role;
  return { request: new Request(`${ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }) };
}

function modEnv() {
  return { ...makeEnv(), CHAT_LINK_TOKEN: MOD_TOKEN };
}

test("forum-mod: wrong, missing or unset token reads as nothing here", async () => {
  const env = modEnv();
  assert.equal((await call(env, "", modReq("/api/forum-mod/lobby", { token: "nope" }))).status, 404);
  assert.equal((await call(env, "", modReq("/api/forum-mod/lobby", { token: null }))).status, 404);
  assert.equal((await call(makeEnv(), "", modReq("/api/forum-mod/lobby", { token: "" }))).status, 404);
  assert.equal((await call(env, "", modReq("/api/forum-mod/lobby", { role: "member" }))).status, 403);
  assert.equal((await call(env, "", modReq("/api/forum-mod/lobby"))).status, 200);
});

test("forum-mod: admins read the lobby and remove a message without an Origin", async () => {
  const env = modEnv();
  const alice = await signUp(env, "alice");
  const { body } = await call(env, "/api/lobby", { method: "POST", cookie: alice.cookie, body: { body: "hello" } });
  const lobby = await call(env, "", modReq("/api/forum-mod/lobby"));
  assert.equal(lobby.body.messages[0].body, "hello");
  assert.equal((await call(env, "", modReq(`/api/forum-mod/lobby/${body.id}`, { method: "DELETE" }))).status, 200);
  assert.equal((await call(env, "", modReq(`/api/forum-mod/lobby/${body.id}`, { method: "DELETE" }))).status, 404);
  assert.equal((await call(env, "/api/lobby")).body.messages.length, 0);
});

test("forum-mod: reports list, read and resolve", async () => {
  const env = modEnv();
  const alice = await signUp(env, "alice");
  await signUp(env, "bob_b");
  const open = await call(env, "/api/dms", { method: "POST", cookie: alice.cookie, body: { username: "bob_b" } });
  const { threadId } = open.body;
  await call(env, `/api/dms/${threadId}/messages`, { method: "POST", cookie: alice.cookie, body: { body: "hi bob" } });
  assert.equal((await call(env, `/api/dms/${threadId}/report`, { method: "POST", cookie: alice.cookie, body: { reason: "rude" } })).status, 201);
  const list = await call(env, "", modReq("/api/forum-mod/reports"));
  assert.equal(list.body.reports.length, 1);
  const id = list.body.reports[0].id;
  const read = await call(env, "", modReq(`/api/forum-mod/reports/${id}/messages`));
  assert.equal(read.body.messages[0].body, "hi bob");
  assert.equal((await call(env, "", modReq(`/api/forum-mod/reports/${id}/resolve`, { method: "POST" }))).status, 200);
  assert.equal((await call(env, "", modReq("/api/forum-mod/reports"))).body.reports.length, 0);
  const row = await env.CHAT_DB.prepare("SELECT status, resolved_by FROM dm_reports WHERE id = ?").bind(id).first();
  assert.deepEqual({ ...row }, { status: "resolved", resolved_by: null });
});

test("forum-mod: account search and switch off/on follow the rank rule", async () => {
  const env = modEnv();
  const alice = await signUp(env, "alice");
  await signUp(env, "chatadmin");
  await env.CHAT_DB.prepare("UPDATE accounts SET role = 'admin' WHERE username = 'chatadmin'").run();
  const found = await call(env, "", modReq("/api/forum-mod/accounts?q=ali"));
  assert.deepEqual(found.body.accounts.map((a) => a.username), ["alice"]);
  assert.equal((await call(env, "", modReq("/api/forum-mod/accounts?q=%25"))).body.accounts.length, 0);

  const off = await call(env, "", modReq("/api/forum-mod/accounts", { method: "POST", body: { username: "alice", disabled: true } }));
  assert.equal(off.body.account.disabled, true);
  assert.equal((await call(env, "/api/me", { cookie: alice.cookie })).body.account, null);
  const on = await call(env, "", modReq("/api/forum-mod/accounts", { method: "POST", body: { username: "alice", disabled: false } }));
  assert.equal(on.body.account.disabled, false);

  const adminVsAdmin = await call(env, "", modReq("/api/forum-mod/accounts", { method: "POST", body: { username: "chatadmin", disabled: true } }));
  assert.equal(adminVsAdmin.status, 403);
  const ownerVsAdmin = await call(env, "", modReq("/api/forum-mod/accounts", { method: "POST", role: "owner", body: { username: "chatadmin", disabled: true } }));
  assert.equal(ownerVsAdmin.status, 200);
  assert.equal((await call(env, "", modReq("/api/forum-mod/accounts", { method: "POST", body: { username: "ghost", disabled: true } }))).status, 404);
});
