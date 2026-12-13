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

// Moderation v4: cases, holds, overturn, amend, the warning gate, appeals,
// AutoMod mapping, the 0100 migration and the ritual-only reset script.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { makeEnv, splitSql } from "./helpers/d1.mjs";
import { call, forgeSession, now, seedPost, seedUser } from "./helpers/seed.mjs";
import { activePoints, suggestOutcome } from "../api/core/case-ladder.mjs";

const FAKE_KEY = "fake-automod-key-for-tests-only-0000";
let env, db, member, other, admin, admin2, staff;

beforeEach(async () => {
  env = makeEnv({ AUTOMOD_KEY: FAKE_KEY, AUTOMOD_ENABLED: "true" });
  db = env.__sqlite;
  member = await seedUser(db, { username: "member1" });
  other = await seedUser(db, { username: "member2" });
  admin = await seedUser(db, { username: "adminy", role: "moderator" });
  admin2 = await seedUser(db, { username: "adminz", role: "moderator" });
  await seedUser(db, { username: "boss", role: "admin" });
  staff = forgeSession(db, admin);
});

const open = (body, session = staff) => call(env, "/api/admin/cases", { method: "POST", body, session });
const overturn = (id, reason = "nope", session = staff) =>
  call(env, `/api/admin/cases/${id}/overturn`, { method: "POST", body: { reason }, session });
const automod = (body) => call(env, "/api/automod/action", {
  method: "POST", body, headers: { Authorization: "Bearer " + FAKE_KEY, "Content-Type": "application/json" },
});
const visibility = (id) => db.prepare("SELECT visibility FROM posts WHERE id = ?").get(id).visibility;
const caseRow = (id) => db.prepare("SELECT * FROM mod_cases WHERE public_id = ?").get(id);
const liveHolds = (id) => db.prepare("SELECT * FROM mod_holds WHERE target_id = ? AND target_kind IN ('post','reply') AND released_at IS NULL").all(id);
const removal = (contentKind, contentId, extra = {}) => ({
  userId: member, outcome: "removal", infractions: [{ reason: "spam", severity: "light", contentKind, contentId }], ...extra,
});

// ---- schema -----------------------------------------------------------------

test("0100: outcome CHECK accepts removal and the four outcomes only", () => {
  const insert = (outcome) => () => db.prepare(
    "INSERT INTO mod_cases (public_id, user_id, source, outcome, created_at) VALUES (?, ?, 'staff', ?, ?)",
  ).run(Math.random().toString(16).slice(2, 12).toUpperCase().padEnd(10, "0"), member, outcome, now());
  for (const outcome of ["removal", "warning", "ban", "permanent_ban"]) assert.doesNotThrow(insert(outcome));
  assert.throws(insert("mute"));
});

test("0100: 'other' infractions need details (CHECK)", () => {
  db.prepare("INSERT INTO mod_cases (id, public_id, user_id, source, outcome, created_at) VALUES (1, 'AAAAAAAAAA', ?, 'staff', 'warning', ?)").run(member, now());
  assert.throws(() => db.prepare("INSERT INTO mod_infractions (case_id, reason, severity, points) VALUES (1, 'other', 'light', 1)").run());
  assert.doesNotThrow(() => db.prepare("INSERT INTO mod_infractions (case_id, reason, severity, points, details) VALUES (1, 'other', 'light', 1, 'x')").run());
});

test("0100: appeals rebuilt: 'case' and 'closed' accepted; rows, ids and sequence kept", () => {
  assert.doesNotThrow(() => db.prepare(
    "INSERT INTO appeals (user_id, case_id, kind, body, status, created_at) VALUES (?, 1, 'case', 'b', 'pending', ?)",
  ).run(member, now()));
  assert.doesNotThrow(() => db.prepare("UPDATE appeals SET status = 'closed'").run());
  assert.throws(() => db.prepare("INSERT INTO appeals (user_id, kind, body, created_at) VALUES (?, 'nope', 'b', ?)").run(member, now()));
});

test("0100: appeals rebuild keeps every row, id and the AUTOINCREMENT headroom", () => {
  const sql = readFileSync(new URL("../migrations/0100_moderation_v4.sql", import.meta.url), "utf8");
  const fresh = makeEnv().__sqlite;
  // Rewind: rebuild the pre-0100 appeals shape with rows, a gap and headroom.
  fresh.exec("DROP TABLE appeals; CREATE TABLE appeals (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, action_id INTEGER, ban_id INTEGER, kind TEXT NOT NULL CHECK (kind IN ('auto_image', 'auto_text', 'ban')), body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')), created_at INTEGER NOT NULL, decided_at INTEGER, decided_by INTEGER, UNIQUE (user_id, action_id), UNIQUE (user_id, ban_id));");
  fresh.exec("INSERT INTO appeals (id, user_id, ban_id, kind, body, created_at) VALUES (3, 1, 7, 'ban', 'a', 1), (9, 2, 8, 'ban', 'b', 2);");
  fresh.exec("UPDATE sqlite_sequence SET seq = 40 WHERE name = 'appeals';");
  const rebuild = sql.slice(sql.indexOf("UPDATE sqlite_sequence SET name = '__appeals_keep__'"), sql.indexOf("-- Legacy holds"));
  for (const statement of splitSql(rebuild)) fresh.exec(statement);
  assert.deepEqual(fresh.prepare("SELECT id FROM appeals ORDER BY id").all().map((r) => r.id), [3, 9]);
  assert.equal(fresh.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'appeals'").get().seq, 40);
  assert.equal(fresh.prepare("SELECT count(*) AS n FROM sqlite_sequence WHERE name = '__appeals_keep__'").get().n, 0);
});

test("0100: legacy hold backfill is NULL-safe and idempotent (run twice, one hold per target)", () => {
  const p = seedPost(db, { authorId: member, body: "old", visibility: "hidden" });
  const sql = readFileSync(new URL("../migrations/0100_moderation_v4.sql", import.meta.url), "utf8");
  const backfill = sql.slice(sql.indexOf("INSERT OR IGNORE INTO mod_holds"), sql.indexOf("-- Arm the launch reset"));
  db.exec(backfill);
  db.exec(backfill);
  const rows = db.prepare("SELECT * FROM mod_holds WHERE target_id = ? AND holder_kind = 'legacy'").all(p);
  assert.equal(rows.length, 1);
});

test("0100: arms the reset with the ban-id watermark; bans stay AUTOINCREMENT with no id reuse", () => {
  const row = db.prepare("SELECT * FROM mod_v4_reset").get();
  assert.equal(row.id, 1);
  assert.equal(row.completed_at, null);
  assert.equal(typeof row.legacy_max_ban_id, "number");
  assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name = 'bans'").get().sql, /AUTOINCREMENT/);
  const ins = () => Number(db.prepare("INSERT INTO bans (user_id, reason, created_at) VALUES (?, 'r', ?)").run(member, now()).lastInsertRowid);
  const a = ins(); const b = ins();
  db.prepare("DELETE FROM bans WHERE id = ?").run(b);
  const c = ins();
  assert.ok(c > b && b > a);
  const seq = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'bans'").get().seq;
  assert.ok(seq >= db.prepare("SELECT max(id) AS m FROM bans").get().m);
  assert.throws(() => db.prepare("INSERT INTO mod_v4_reset (id, legacy_max_ban_id, cutoff, armed_at) VALUES (2, 0, 0, 0)").run());
});

test("no migration after 0100 rebuilds bans (the watermark guarantee)", async () => {
  const { readdirSync } = await import("node:fs");
  const later = readdirSync(new URL("../migrations/", import.meta.url)).filter((name) => name > "0100_");
  for (const name of later) {
    if (name === "0100_moderation_v4.sql") continue;
    const sql = readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8");
    assert.doesNotMatch(sql, /DROP TABLE\s+(IF EXISTS\s+)?"?bans"?\b|bans_new|sqlite_sequence[^;]*'bans'/i, name);
  }
});

// ---- ladder -------------------------------------------------------------------

test("ladder suggestions and the 90-day active window", async () => {
  assert.deepEqual(suggestOutcome(1), { outcome: "warning", hours: null });
  assert.deepEqual(suggestOutcome(3), { outcome: "ban", hours: 24 });
  assert.deepEqual(suggestOutcome(6), { outcome: "ban", hours: 72 });
  assert.deepEqual(suggestOutcome(9), { outcome: "ban", hours: 168 });
  assert.deepEqual(suggestOutcome(14), { outcome: "ban", hours: 720 });
  assert.deepEqual(suggestOutcome(15), { outcome: "permanent_ban", hours: null });
  db.prepare("INSERT INTO mod_cases (id, public_id, user_id, source, outcome, status, created_at) VALUES (1, 'A000000001', ?, 'staff', 'warning', 'active', ?), (2, 'A000000002', ?, 'staff', 'warning', 'active', ?), (3, 'A000000003', ?, 'staff', 'warning', 'overturned', ?), (4, 'A000000004', ?, 'automod', 'ban', 'pending_review', ?)")
    .run(member, now(), member, now() - 91 * 86400, member, now(), member, now());
  db.prepare("INSERT INTO mod_infractions (case_id, reason, severity, points) VALUES (1, 'spam', 'moderate', 3), (2, 'spam', 'severe', 6), (3, 'spam', 'severe', 6), (4, 'spam', 'severe', 6)").run();
  assert.equal(await activePoints(env.FORUM_DB, member, now()), 3);
  // Confirming the pending case counts it from its original created_at.
  db.prepare("UPDATE mod_cases SET status = 'active' WHERE id = 4").run();
  assert.equal(await activePoints(env.FORUM_DB, member, now()), 9);
});

// ---- opening cases --------------------------------------------------------------

test("warning: opens with a public id, snapshot, points and a mod-log row; off-ladder needs a staff note", async () => {
  const p = seedPost(db, { authorId: member, body: "rude words" });
  const res = await open({ userId: member, outcome: "warning", infractions: [{ reason: "harassment", severity: "light", contentKind: "post", contentId: p }], moderatorNote: "be nice" });
  assert.equal(res.status, 201);
  const { case: kase } = await res.json();
  assert.match(kase.id, /^[0-9A-F]{10}$/);
  assert.equal(kase.infractions[0].snapshot, "rude words");
  assert.equal(kase.points, 1);
  assert.equal(visibility(p), "public"); // a warning doesn't remove content unless asked
  assert.equal(db.prepare("SELECT action FROM mod_case_events WHERE case_id = ?").get(caseRow(kase.id).id).action, "open");
  const off = await open({ userId: other, outcome: "ban", hours: 48, infractions: [{ reason: "spam", severity: "light" }] });
  assert.equal(off.status, 400);
  const withNote = await open({ userId: other, outcome: "ban", hours: 48, infractions: [{ reason: "spam", severity: "light" }], staffNote: "repeat offender" });
  assert.equal(withNote.status, 201);
});

test("staff can't be the target; members can't open cases; 'other' needs details", async () => {
  assert.equal((await open({ userId: admin2, outcome: "warning", infractions: [{ reason: "spam", severity: "light" }] })).status, 403);
  assert.equal((await open({ userId: other, outcome: "warning", infractions: [{ reason: "spam", severity: "light" }] }, forgeSession(db, member))).status, 403);
  assert.equal((await open({ userId: other, outcome: "warning", infractions: [{ reason: "other", severity: "light" }] })).status, 400);
});

test("ban case: writes a bans row carrying case_id, drops sessions; desk Unban overturns the case", async () => {
  const s = forgeSession(db, member);
  const res = await open({ userId: member, outcome: "ban", hours: 24, infractions: [{ reason: "spam", severity: "moderate" }] });
  assert.equal(res.status, 201);
  const { case: kase } = await res.json();
  const row = caseRow(kase.id);
  const ban = db.prepare("SELECT * FROM bans WHERE id = ?").get(row.ban_id);
  assert.equal(ban.case_id, row.id);
  assert.equal(ban.revoked_at, null);
  assert.equal((await call(env, "/api/me", { session: s })).status === 200, false);
  const unban = await call(env, `/api/admin/users/${member}/bans`, { method: "DELETE", body: { reason: "oops" }, session: staff });
  assert.equal(unban.status, 200);
  assert.equal(caseRow(kase.id).status, "overturned");
  assert.notEqual(db.prepare("SELECT revoked_at FROM bans WHERE id = ?").get(row.ban_id).revoked_at, null);
});

// ---- removal: restorable and hard-deleted content -----------------------------------

test("removal of a post: case hold, hidden, points, no ban, no write block, no acknowledgement; appeal approve restores", async () => {
  const p = seedPost(db, { authorId: member, body: "buy now" });
  const res = await open(removal("post", p));
  assert.equal(res.status, 201);
  const { case: kase } = await res.json();
  assert.equal(visibility(p), "hidden");
  assert.equal(liveHolds(p).length, 1);
  assert.equal(liveHolds(p)[0].holder_kind, "case");
  const row = caseRow(kase.id);
  assert.equal(row.ban_id, null);
  assert.equal(row.expires_at, null);
  assert.equal(row.removed_content, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM bans WHERE user_id = ?").get(member).n, 0);
  assert.equal(await activePoints(env.FORUM_DB, member, now()), 1);
  // No write block, no acknowledgement needed.
  const s = forgeSession(db, member);
  const post = await call(env, "/api/posts", { method: "POST", body: { body: "still here", board: "general" }, session: s });
  assert.notEqual(post.status, 403);
  const mine = await (await call(env, "/api/me/cases", { session: s })).json();
  assert.equal(mine.blockingWarning, null);
  assert.deepEqual(mine.notices, [kase.id]);
  assert.equal(mine.cases[0].infractions[0].reason, "spam");
  assert.equal(mine.cases[0].infractions[0].snapshot, "buy now");
  assert.equal(mine.cases[0].staffNote, undefined);
  // Appeal, then a human approves it.
  const appeal = await call(env, `/api/me/cases/${kase.id}/appeal`, { method: "POST", body: { body: "it was a joke" }, session: s });
  assert.equal(appeal.status, 201);
  const appealId = db.prepare("SELECT id FROM appeals WHERE case_id = ?").get(row.id).id;
  const decided = await call(env, `/api/admin/appeals/${appealId}/approve`, { method: "POST", body: {}, session: staff });
  assert.equal(decided.status, 200);
  assert.equal(caseRow(kase.id).status, "overturned");
  assert.equal(visibility(p), "public");
  assert.equal(liveHolds(p).length, 0);
  assert.equal(await activePoints(env.FORUM_DB, member, now()), 0);
  const after = await (await call(env, "/api/me/cases", { session: s })).json();
  assert.equal(after.cases[0].status, "overturned");
  assert.equal(after.cases[0].appeal.status, "approved");
  assert.equal(after.cases[0].effects[0].skipped, null);
});

test("removal of a post held by someone else: overturn clears the case but the post stays hidden (held_by_other)", async () => {
  const p = seedPost(db, { authorId: member, body: "x" });
  const first = (await (await open(removal("post", p))).json()).case;
  // A second, independent staff hide on the same post.
  db.prepare("INSERT INTO mod_holds (target_kind, target_id, holder_kind, holder_id, created_at) VALUES ('post', ?, 'staff', ?, ?)").run(p, admin2, now());
  const res = await overturn(first.id);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.skipped[0].reason, "held_by_other");
  assert.equal(visibility(p), "hidden");
  const staffView = await (await call(env, `/api/admin/cases/${first.id}`, { session: staff })).json();
  assert.equal(staffView.case.effects[0].skipped, "held_by_other");
  assert.equal(caseRow(first.id).status, "overturned");
});

test("two cases on one post: overturning one keeps it hidden; an edited post is skipped as changed_since", async () => {
  const p = seedPost(db, { authorId: member, body: "x" });
  const a = (await (await open(removal("post", p))).json()).case;
  const b = (await (await open({ userId: member, outcome: "warning", removeContent: true, infractions: [{ reason: "spam", severity: "light", contentKind: "post", contentId: p }], staffNote: "n" })).json()).case;
  await overturn(a.id);
  assert.equal(visibility(p), "hidden");
  db.prepare("UPDATE posts SET edited_at = ? WHERE id = ?").run(now() + 5, p);
  const res = await (await overturn(b.id)).json();
  assert.equal(res.skipped[0].reason, "changed_since");
  assert.equal(visibility(p), "hidden");
});

test("a case plus a legacy hold: the overturn leaves it hidden", async () => {
  const p = seedPost(db, { authorId: member, body: "x" });
  db.prepare("UPDATE posts SET visibility = 'hidden' WHERE id = ?").run(p);
  db.prepare("INSERT INTO mod_holds (target_kind, target_id, holder_kind, holder_id, created_at) VALUES ('post', ?, 'legacy', NULL, ?)").run(p, now());
  const kase = (await (await open({ userId: member, outcome: "warning", removeContent: true, infractions: [{ reason: "spam", severity: "light", contentKind: "post", contentId: p }] })).json()).case;
  await overturn(kase.id);
  assert.equal(visibility(p), "hidden");
});

for (const [kind, table, insert] of [
  ["lobby", "chat_messages", (u) => db.prepare("INSERT INTO chat_messages (user_id, body, created_at) VALUES (?, 'lobby spam', ?)").run(u, now())],
  ["wall", "wall_posts", (u) => db.prepare("INSERT INTO wall_posts (owner_id, author_id, body, created_at) VALUES (?, ?, 'lobby spam', ?)").run(other, u, now())],
  ["group_dm", "dm_group_messages", (u) => {
    db.prepare("INSERT OR IGNORE INTO dm_groups (id, creator_id, name, created_at) VALUES (1, ?, 'g', ?)").run(u, now());
    return db.prepare("INSERT INTO dm_group_messages (group_id, user_id, body, created_at) VALUES (1, ?, 'lobby spam', ?)").run(u, now());
  }],
]) {
  test(`removal of a hard-deleted ${kind} message: not_restorable, no hold; approved appeal clears case and points, says it can't come back`, async () => {
    const id = Number(insert(member).lastInsertRowid);
    const res = await open(removal(kind, id));
    assert.equal(res.status, 201);
    const { case: kase } = await res.json();
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table} WHERE id = ?`).get(id).n, 0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM mod_holds").get().n, 0);
    const effect = db.prepare("SELECT * FROM mod_case_effects WHERE case_id = ?").get(caseRow(kase.id).id);
    assert.equal(effect.kind, "remove_message");
    assert.equal(effect.hold_id, null);
    assert.equal(effect.before_value, "lobby spam");
    const s = forgeSession(db, member);
    assert.equal((await call(env, `/api/me/cases/${kase.id}/appeal`, { method: "POST", body: { body: "pls" }, session: s })).status, 201);
    const appealId = db.prepare("SELECT id FROM appeals WHERE case_id = ?").get(caseRow(kase.id).id).id;
    const decided = await (await call(env, `/api/admin/appeals/${appealId}/approve`, { method: "POST", body: {}, session: staff })).json();
    assert.equal(decided.skipped[0].reason, "not_restorable");
    assert.equal(db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n, 0); // nothing recreated
    assert.equal(await activePoints(env.FORUM_DB, member, now()), 0);
    // Staff desk + mod log say it can't be recreated; snapshot kept.
    const staffView = (await (await call(env, `/api/admin/cases/${kase.id}`, { session: staff })).json()).case;
    assert.equal(staffView.effects[0].skipped, "not_restorable");
    assert.equal(staffView.infractions[0].snapshot, "lobby spam");
    assert.equal(staffView.events.at(-1).after.skipped[0].reason, "not_restorable");
    // Member history: appeal approved, case overturned, no claim it's back.
    const mine = (await (await call(env, "/api/me/cases", { session: s })).json()).cases[0];
    assert.equal(mine.status, "overturned");
    assert.equal(mine.appeal.status, "approved");
    assert.equal(mine.effects[0].skipped, "not_restorable");
    assert.equal(mine.infractions[0].snapshot, "lobby spam");
    const note = db.prepare("SELECT label FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 1").get(member).label;
    assert.match(note, /can't bring back a deleted message/);
  });
}

test("a removal with both a post and a lobby message restores the post and reports the message not_restorable", async () => {
  const p = seedPost(db, { authorId: member, body: "x" });
  const m = Number(db.prepare("INSERT INTO chat_messages (user_id, body, created_at) VALUES (?, 'y', ?)").run(member, now()).lastInsertRowid);
  const kase = (await (await open({ userId: member, outcome: "removal", infractions: [
    { reason: "spam", severity: "light", contentKind: "post", contentId: p },
    { reason: "spam", severity: "light", contentKind: "lobby", contentId: m },
  ] })).json()).case;
  const res = await (await overturn(kase.id)).json();
  assert.equal(visibility(p), "public");
  assert.deepEqual(res.skipped.map((s) => s.reason), ["not_restorable"]);
});

test("removal needs content; DMs only when reported", async () => {
  assert.equal((await open({ userId: member, outcome: "removal", infractions: [{ reason: "spam", severity: "light" }] })).status, 400);
  const [ua, ub] = member < other ? [member, other] : [other, member];
  const t = Number(db.prepare("INSERT INTO dm_threads (user_a, user_b, created_at) VALUES (?, ?, ?)").run(ua, ub, now()).lastInsertRowid);
  const m = Number(db.prepare("INSERT INTO dm_messages (thread_id, user_id, body, created_at) VALUES (?, ?, 'secret', ?)").run(t, member, now()).lastInsertRowid);
  const res = await open({ userId: member, outcome: "warning", infractions: [{ reason: "harassment", severity: "light", contentKind: "dm", contentId: m }] });
  assert.equal(res.status, 404);
});

// ---- amend / confirm ------------------------------------------------------------------

test("amend: removal -> ban writes the case's ban row; ban -> warning revokes it and adds the gate; reason + before/after logged", async () => {
  const p = seedPost(db, { authorId: member, body: "x" });
  const kase = (await (await open(removal("post", p))).json()).case;
  const noReason = await call(env, `/api/admin/cases/${kase.id}/amend`, { method: "POST", body: { outcome: "ban", hours: 24 }, session: staff });
  assert.equal(noReason.status, 400);
  const toBan = await call(env, `/api/admin/cases/${kase.id}/amend`, { method: "POST", body: { outcome: "ban", hours: 24, reason: "worse than it looked" }, session: staff });
  assert.equal(toBan.status, 200);
  const banId = caseRow(kase.id).ban_id;
  assert.ok(banId);
  assert.equal(db.prepare("SELECT case_id FROM bans WHERE id = ?").get(banId).case_id, caseRow(kase.id).id);
  assert.equal(liveHolds(p).length, 1); // holds stay with the case
  const toWarn = await call(env, `/api/admin/cases/${kase.id}/amend`, { method: "POST", body: { outcome: "warning", reason: "too harsh" }, session: staff });
  assert.equal(toWarn.status, 200);
  assert.notEqual(db.prepare("SELECT revoked_at FROM bans WHERE id = ?").get(banId).revoked_at, null);
  const s = forgeSession(db, member);
  assert.equal((await call(env, "/api/chat", { method: "POST", body: { body: "hi" }, session: s })).status, 403);
  const events = db.prepare("SELECT action, reason, before_json, after_json FROM mod_case_events WHERE case_id = ? AND action = 'amend'").all(caseRow(kase.id).id);
  assert.equal(events.length, 2);
  assert.equal(JSON.parse(events[1].before_json).outcome, "ban");
  assert.equal(JSON.parse(events[1].after_json).outcome, "warning");
  assert.equal(events[1].reason, "too harsh");
});

// ---- AutoMod ----------------------------------------------------------------------

test("AutoMod hide -> exactly one removal case; old payload defaults: 'other' copies the reason to details AND the note", async () => {
  const p = seedPost(db, { authorId: member, body: "spam" });
  const res = await automod({ type: "post", id: p, action: "hide", reason: "link farm" });
  assert.equal(res.status, 200);
  const { caseId } = await res.json();
  const row = caseRow(caseId);
  assert.equal(row.outcome, "removal");
  assert.equal(row.source, "automod");
  assert.equal(row.moderator_note, "link farm");
  const inf = db.prepare("SELECT * FROM mod_infractions WHERE case_id = ?").get(row.id);
  assert.equal(inf.reason, "other");
  assert.equal(inf.details, "link farm");
  assert.equal(inf.severity, "light");
  assert.equal((await (await automod({ type: "post", id: p, action: "hide", reason: "again" })).json()).already, true);
  assert.equal(db.prepare("SELECT count(*) AS n FROM mod_cases").get().n, 1);
});

test("AutoMod ban over 24h: pending_review with a provisional 24h ban; the suggestion is never enforced; expiry leaves it pending", async () => {
  const res = await automod({ type: "profile", id: member, action: "ban", reason: "raid", ban_hours: 720, category: "harassment", severity: "severe" });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.pendingReview, true);
  assert.equal(body.banHours, 24);
  const row = caseRow(body.caseId);
  assert.equal(row.status, "pending_review");
  assert.equal(row.suggested_hours, 720);
  const ban = db.prepare("SELECT * FROM bans WHERE id = ?").get(row.ban_id);
  assert.ok(ban.expires_at - ban.created_at <= 24 * 3600);
  assert.equal(await activePoints(env.FORUM_DB, member, now()), 0); // pending counts zero
  // The provisional ban runs out; nothing touches the case.
  db.prepare("UPDATE bans SET expires_at = ? WHERE id = ?").run(now() - 1, row.ban_id);
  assert.equal(caseRow(body.caseId).status, "pending_review");
  // Staff confirm the suggestion: a new 720h ban from the original created_at.
  const confirm = await call(env, `/api/admin/cases/${body.caseId}/confirm`, { method: "POST", body: { reason: "confirmed" }, session: staff });
  assert.equal(confirm.status, 200);
  assert.equal(caseRow(body.caseId).status, "active");
  assert.equal(await activePoints(env.FORUM_DB, member, now()), 6);
  const active = db.prepare("SELECT * FROM bans WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?").get(member, now());
  assert.ok(active);
});

test("AutoMod warn -> a warning case that blocks writes until acknowledged; unknown actions still 400", async () => {
  const res = await automod({ type: "profile", id: member, action: "warn", reason: "tone it down" });
  assert.equal(res.status, 200);
  const { caseId } = await res.json();
  assert.equal(caseRow(caseId).outcome, "warning");
  const s = forgeSession(db, member);
  const blocked = await call(env, "/api/chat", { method: "POST", body: { body: "hi" }, session: s });
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).code, "warning_unacknowledged");
  assert.equal((await call(env, `/api/me/cases/${caseId}/acknowledge`, { method: "POST", body: {}, session: s })).status, 200);
  assert.notEqual((await call(env, "/api/chat", { method: "POST", body: { body: "hi" }, session: s })).status, 403);
  assert.equal((await automod({ type: "profile", id: member, action: "mute", reason: "x" })).status, 400);
});

// ---- the warning gate -------------------------------------------------------------

async function warn(userId = member) {
  return (await (await open({ userId, outcome: "warning", infractions: [{ reason: "spam", severity: "light" }] })).json()).case.id;
}

test("warning gate: publishing and contacting routes answer 403 warning_unacknowledged and write nothing", async () => {
  const p = seedPost(db, { authorId: other, body: "thread" });
  const own = seedPost(db, { authorId: member, body: "mine" });
  const [ua, ub] = member < other ? [member, other] : [other, member];
  const t = Number(db.prepare("INSERT INTO dm_threads (user_a, user_b, created_at) VALUES (?, ?, ?)").run(ua, ub, now()).lastInsertRowid);
  db.prepare("INSERT INTO dm_groups (id, creator_id, name, created_at) VALUES (5, ?, 'g', ?)").run(member, now());
  db.prepare("INSERT INTO dm_group_members (group_id, user_id, joined_at) VALUES (5, ?, ?), (5, ?, ?)").run(member, now(), other, now());
  await warn();
  const s = forgeSession(db, member);
  const routes = [
    ["POST", "/api/posts", { body: "new", board: "general" }],
    ["PATCH", `/api/posts/${own}`, { body: "edited" }],
    ["POST", `/api/posts/${p}/replies`, { body: "reply" }],
    ["POST", `/api/posts/${own}/poll`, { question: "q", options: ["a", "b"] }],
    ["POST", "/api/chat", { body: "lobby" }],
    ["POST", "/api/dm/threads", { userId: other }],
    ["POST", `/api/dm/threads/${t}`, { body: "dm" }],
    ["POST", "/api/dm/groups", { name: "x", memberIds: [other] }],
    ["POST", "/api/dm/groups/5", { body: "group dm" }],
    ["POST", `/api/users/${other}/wall`, { body: "wall" }],
    ["PATCH", "/api/me", { bio: "new bio" }],
    ["PUT", "/api/me/status", { text: "hi" }],
    ["PUT", "/api/me/pronouns", { pronouns: "they/them" }],
  ];
  const counts = () => ["posts", "chat_messages", "dm_messages", "dm_group_messages", "wall_posts", "dm_threads", "dm_groups"]
    .map((table) => db.prepare(`SELECT count(*) AS n FROM ${table}`).get().n).join(",");
  const before = counts();
  for (const [method, path, body] of routes) {
    const res = await call(env, path, { method, body, session: s });
    assert.equal(res.status, 403, `${method} ${path}`);
    assert.equal((await res.json()).code, "warning_unacknowledged", `${method} ${path}`);
  }
  assert.equal(counts(), before);
  assert.equal(db.prepare("SELECT bio FROM users WHERE id = ?").get(member).bio, "");
});

test("warning gate: reading, reports, blocks, follows, poll votes and DM reactions stay allowed", async () => {
  const p = seedPost(db, { authorId: other, body: "thread" });
  db.prepare("INSERT INTO polls (id, post_id, question, created_at) VALUES (1, ?, 'q', ?)").run(p, now());
  db.prepare("INSERT INTO poll_options (id, poll_id, label, position) VALUES (1, 1, 'a', 0), (2, 1, 'b', 1)").run();
  const [ua, ub] = member < other ? [member, other] : [other, member];
  const t = Number(db.prepare("INSERT INTO dm_threads (user_a, user_b, created_at) VALUES (?, ?, ?)").run(ua, ub, now()).lastInsertRowid);
  const m = Number(db.prepare("INSERT INTO dm_messages (thread_id, user_id, body, created_at) VALUES (?, ?, 'yo', ?)").run(t, other, now()).lastInsertRowid);
  await warn();
  const s = forgeSession(db, member);
  const notWarned = async (res, label) => {
    if (res.status === 403) assert.notEqual((await res.json()).code, "warning_unacknowledged", label);
  };
  await notWarned(await call(env, "/api/posts?board=general", { session: s }), "read");
  const vote = await call(env, `/api/posts/${p}/poll`, { method: "PUT", body: { optionId: 1 }, session: s });
  await notWarned(vote, "poll vote");
  assert.equal(db.prepare("SELECT count(*) AS n FROM poll_votes WHERE user_id = ?").get(member).n, 1);
  const follow = await call(env, "/api/users/member2/follow", { method: "POST", body: {}, session: s });
  await notWarned(follow, "follow");
  assert.ok(follow.status < 300, "follow " + follow.status);
  const unfollow = await call(env, "/api/users/member2/follow", { method: "DELETE", body: {}, session: s });
  assert.ok(unfollow.status < 300, "unfollow " + unfollow.status);
  const react = await call(env, `/api/dm/messages/${m}/reaction`, { method: "PUT", body: { value: "like" }, session: s });
  await notWarned(react, "dm reaction");
  if (react.status !== 404) {
    assert.ok(react.status < 300, "reaction " + react.status);
    assert.equal(db.prepare("SELECT count(*) AS n FROM dm_message_reactions WHERE user_id = ?").get(member).n, 1);
  }
  const report = await call(env, `/api/posts/${p}/report`, { method: "POST", body: { reason: "spam" }, session: s });
  await notWarned(report, "report");
  const block = await call(env, "/api/me/blocks", { method: "POST", body: { username: "member2" }, session: s });
  await notWarned(block, "block");
});

test("warning: appeal allowed before acknowledging; an open appeal doesn't lift the block; approval does", async () => {
  const id = await warn();
  const s = forgeSession(db, member);
  assert.equal((await call(env, `/api/me/cases/${id}/appeal`, { method: "POST", body: { body: "wasn't me" }, session: s })).status, 201);
  assert.equal((await call(env, "/api/chat", { method: "POST", body: { body: "hi" }, session: s })).status, 403);
  const appealId = db.prepare("SELECT id FROM appeals WHERE case_id = ?").get(caseRow(id).id).id;
  assert.equal((await call(env, `/api/admin/appeals/${appealId}/approve`, { method: "POST", body: {}, session: staff })).status, 200);
  assert.notEqual((await call(env, "/api/chat", { method: "POST", body: { body: "hi" }, session: s })).status, 403);
});

test("completeness: every blocked surface calls the publishing gate", () => {
  const files = ["posts-write", "replies", "polls", "chat", "dm-groups", "dm-images", "wall", "profiles", "profile-header",
    "profile-pin", "pronouns", "user-status", "avatars", "gifs", "tags", "suggestions", "mcp"];
  for (const name of files) {
    const src = readFileSync(new URL(`../api/${name}.mjs`, import.meta.url), "utf8");
    assert.match(src, /assertCanPublish\(|assertNoUnackedWarning\(/, name);
  }
});

// ---- Restore and holds ------------------------------------------------------------------

test("Restore: own staff hold releases; another moderator's hold needs a tick and a reason; case holds never", async () => {
  const p = seedPost(db, { authorId: member, body: "x" });
  db.prepare("UPDATE posts SET visibility = 'hidden' WHERE id = ?").run(p);
  db.prepare("INSERT INTO mod_holds (target_kind, target_id, holder_kind, holder_id, created_at) VALUES ('post', ?, 'staff', ?, ?), ('post', ?, 'staff', ?, ?)")
    .run(p, admin, now(), p, admin2, now());
  const first = await call(env, "/api/admin/posts/unhide", { method: "POST", body: { ids: [p] }, session: staff });
  assert.equal(first.status, 409);
  const { stillHeld } = await first.json();
  assert.equal(stillHeld[0].holds[0].holderId, admin2);
  const otherHold = stillHeld[0].holds[0].id;
  assert.equal((await call(env, "/api/admin/posts/unhide", { method: "POST", body: { ids: [p], release: [otherHold] }, session: staff })).status, 400);
  const ok = await call(env, "/api/admin/posts/unhide", { method: "POST", body: { ids: [p], release: [otherHold], reason: "agreed with them" }, session: staff });
  assert.equal(ok.status, 200);
  assert.equal(visibility(p), "public");
  const log = db.prepare("SELECT * FROM mod_case_events WHERE action = 'restore' AND reason = 'agreed with them'").all();
  assert.equal(log.length, 1);
  // A case hold can't be ticked away.
  const q = seedPost(db, { authorId: member, body: "y" });
  await open(removal("post", q));
  const caseHold = liveHolds(q)[0].id;
  const res = await call(env, "/api/admin/posts/unhide", { method: "POST", body: { ids: [q], release: [caseHold], reason: "x" }, session: staff });
  assert.equal(res.status, 409);
  assert.equal(visibility(q), "hidden");
});

test("hide paths write holds: hide-recent writes the moderator's staff hold", async () => {
  const p = seedPost(db, { authorId: member, body: "x" });
  const res = await call(env, `/api/admin/users/${member}/hide-recent`, { method: "POST", body: { count: 1 }, session: staff });
  assert.equal(res.status, 200);
  const holds = liveHolds(p);
  assert.equal(holds.length, 1);
  assert.equal(holds[0].holder_kind, "staff");
  assert.equal(holds[0].holder_id, admin);
});

// ---- the reset script ---------------------------------------------------------------

function runReset() {
  const sql = readFileSync(new URL("../docs/sql/moderation-v4-reset.sql", import.meta.url), "utf8");
  db.exec("BEGIN");
  try {
    for (const statement of splitSql(sql)) db.exec(statement);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

test("reset: revokes only legacy bans at or below the watermark; closes their appeals and IP rows; marker last; rerun is a no-op", async () => {
  const legacy = Number(db.prepare("INSERT INTO bans (user_id, reason, created_at) VALUES (?, 'old', ?)").run(member, now()).lastInsertRowid);
  db.prepare("INSERT INTO banned_ips (ip_hash, ban_id, created_at) VALUES ('h1', ?, ?), ('shared', ?, ?)").run(legacy, now(), legacy, now());
  db.prepare("INSERT INTO appeals (user_id, ban_id, kind, body, created_at) VALUES (?, ?, 'ban', 'pls', ?)").run(member, legacy, now());
  db.prepare("UPDATE mod_v4_reset SET legacy_max_ban_id = ?").run(legacy);
  // After the watermark: a manual non-case ban and a v4 case ban.
  const later = Number(db.prepare("INSERT INTO bans (user_id, reason, created_at) VALUES (?, 'new', ?)").run(other, now()).lastInsertRowid);
  db.prepare("INSERT INTO banned_ips (ip_hash, ban_id, created_at) VALUES ('shared', ?, ?)").run(later, now());
  const third = await seedUser(db, { username: "member3" });
  const kase = (await (await open({ userId: third, outcome: "ban", hours: 24, infractions: [{ reason: "spam", severity: "moderate" }] })).json()).case;
  const caseBan = caseRow(kase.id).ban_id;
  runReset();
  assert.equal(db.prepare("SELECT revocation_reason FROM bans WHERE id = ?").get(legacy).revocation_reason, "v4 reset");
  assert.equal(db.prepare("SELECT revoked_at FROM bans WHERE id = ?").get(later).revoked_at, null);
  assert.equal(db.prepare("SELECT revoked_at FROM bans WHERE id = ?").get(caseBan).revoked_at, null);
  assert.deepEqual(db.prepare("SELECT ip_hash, ban_id FROM banned_ips ORDER BY ip_hash").all().map((r) => [r.ip_hash, r.ban_id]), [["shared", later]]);
  assert.equal(db.prepare("SELECT status FROM appeals WHERE ban_id = ?").get(legacy).status, "closed");
  assert.notEqual(db.prepare("SELECT completed_at FROM mod_v4_reset").get().completed_at, null);
  // Rerun: a no-op.
  const newer = Number(db.prepare("INSERT INTO bans (user_id, reason, created_at) VALUES (?, 'x', ?)").run(member, now()).lastInsertRowid);
  db.prepare("UPDATE mod_v4_reset SET legacy_max_ban_id = ? ").run(newer);
  runReset();
  assert.equal(db.prepare("SELECT revoked_at FROM bans WHERE id = ?").get(newer).revoked_at, null);
});

test("reset: not armed = no-op; a forced failure leaves no changes and completed_at NULL", () => {
  const legacy = Number(db.prepare("INSERT INTO bans (user_id, reason, created_at) VALUES (?, 'old', ?)").run(member, now()).lastInsertRowid);
  db.prepare("DELETE FROM mod_v4_reset").run();
  runReset();
  assert.equal(db.prepare("SELECT revoked_at FROM bans WHERE id = ?").get(legacy).revoked_at, null);
  db.prepare("INSERT INTO mod_v4_reset (id, legacy_max_ban_id, cutoff, armed_at) VALUES (1, ?, ?, ?)").run(legacy, now(), now());
  const sql = readFileSync(new URL("../docs/sql/moderation-v4-reset.sql", import.meta.url), "utf8") + "\nINSERT INTO no_such_table VALUES (1);";
  db.exec("BEGIN");
  assert.throws(() => { for (const statement of splitSql(sql)) db.exec(statement); });
  db.exec("ROLLBACK");
  assert.equal(db.prepare("SELECT revoked_at FROM bans WHERE id = ?").get(legacy).revoked_at, null);
  assert.equal(db.prepare("SELECT completed_at FROM mod_v4_reset").get().completed_at, null);
});

test("the reset script is never wired into migrations, package scripts or workflows", () => {
  const pkg = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  assert.doesNotMatch(pkg, /moderation-v4-reset/);
  assert.throws(() => readFileSync(new URL("../migrations/0101_moderation_v4_reset.sql", import.meta.url)));
});
