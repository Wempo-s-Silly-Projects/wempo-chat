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

// Moderation v4, client side: the member notices and history, the ban
// screen's case id, the desk's Cases page and the Restore hold picker.
// Fake DOM + a recording request(); no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeNode, makeFakeDocument } from "./helpers/fake-dom.mjs";
import { readFileSync } from "node:fs";
import { createModerationHistory, createModerationNotices } from "../public/js/mod-notices.js";
import { createCaseDetail, createCasesPanel, createReleaseHoldsForm } from "../public/js/desk/cases.js";
import { renderBannedScreen } from "../public/js/banned.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const recorder = (reply = {}) => {
  const calls = [];
  const request = async (path, options) => {
    calls.push([path, options]);
    return typeof reply === "function" ? reply(path, options) : reply;
  };
  return { calls, request };
};
const named = (root, name) =>
  [...root.querySelectorAll("input, select, textarea")].find((element) => element.name === name);
const buttons = (root) => [...root.querySelectorAll("button")];
const submit = async (form) => { await form.fire("submit"); await tick(); };

const warning = {
  id: "A1B2C3D4E5", outcome: "warning", status: "active", createdAt: "2026-12-13T03:00:00.000Z",
  moderatorNote: "please be kind", infractions: [{ reason: "harassment", severity: "light", snapshot: null }],
  effects: [], appeal: null, acknowledgedAt: null, noticeSeen: false,
};
const removal = {
  id: "0F0F0F0F0F", outcome: "removal", status: "active", createdAt: "2026-12-13T03:01:00.000Z",
  moderatorNote: null, infractions: [{ reason: "spam", severity: "light", snapshot: "buy stuff" }],
  effects: [{ kind: "remove_message", targetId: 9, reverted: false, skipped: "not_restorable" }],
  appeal: null, noticeSeen: false,
};

test("notices: the unread warning comes first as an alert; I understand posts acknowledge, then refreshes", async () => {
  const { calls, request } = recorder({ ok: true });
  let refreshed = 0;
  const wrap = createModerationNotices(
    { cases: [removal, warning], blockingWarning: warning.id, notices: [removal.id] },
    makeFakeDocument(), request, async () => { refreshed += 1; },
  );
  const cards = [...wrap.querySelectorAll("section")];
  assert.deepEqual(cards.map((card) => card.dataset.caseId), [warning.id, removal.id]);
  assert.equal(cards[0].getAttribute("role"), "alert");
  assert.equal(cards[1].getAttribute("role"), "status");
  assert.equal(cards[0].querySelectorAll("p").length, 4, "warning copy, reasons, the note, the case line, no appeal state yet");
  assert.ok(cards[1].textContent.includes("buy stuff"), "the removed content's snapshot is shown");
  await buttons(cards[0]).find((b) => b.type === "button").fire("click");
  await buttons(cards[1]).find((b) => b.type === "button").fire("click");
  assert.deepEqual(calls.map(([path]) => path), [
    "/api/me/cases/" + warning.id + "/acknowledge",
    "/api/me/cases/" + removal.id + "/seen",
  ]);
  assert.equal(refreshed, 2);
});

test("notices: a warning can be appealed before I understand", async () => {
  const { calls, request } = recorder({ appeal: { status: "pending" } });
  let refreshed = 0;
  const wrap = createModerationNotices({ cases: [warning], blockingWarning: warning.id, notices: [] }, makeFakeDocument(), request,
    async () => { refreshed += 1; });
  const form = wrap.querySelector("form");
  named(form, "body").value = "i was joking with a friend";
  await submit(form);
  assert.deepEqual(calls, [["/api/me/cases/" + warning.id + "/appeal",
    { method: "POST", body: { body: "i was joking with a friend" } }]]);
  assert.equal(refreshed, 1, "the notice repaints with the appeal state");
});

test("history: empty state, not-restorable line, appeal only on open non-ban cases", () => {
  const doc = makeFakeDocument();
  const empty = createModerationHistory({ cases: [] }, doc, async () => ({}));
  assert.ok(empty.querySelector(".empty-state"));
  const ban = { ...warning, id: "BBBBBBBBBB", outcome: "ban" };
  const overturned = { ...warning, id: "CCCCCCCCCC", status: "overturned" };
  const list = createModerationHistory({ cases: [removal, ban, overturned] }, doc, async () => ({}));
  const rows = [...list.querySelectorAll("li")];
  assert.equal(rows.length, 3);
  assert.equal(rows[0].querySelectorAll("form").length, 1, "an open removal can be appealed here");
  assert.equal(rows[1].querySelectorAll("form").length, 0, "bans are appealed from the ban screen");
  assert.equal(rows[2].querySelectorAll("form").length, 0, "an overturned case has nothing to appeal");
  assert.ok(rows[0].querySelector(".muted"), "the not-restorable line is painted");
});

test("ban screen names the case so an appeal can point at it", () => {
  const doc = makeFakeDocument();
  const main = new FakeNode("main");
  main.ownerDocument = doc;
  renderBannedScreen(main, { reason: "spam", expiresAt: null, caseId: "A1B2C3D4E5" });
  assert.ok(main.querySelector(".banned-case"), "the case line is painted");
  const plain = new FakeNode("main");
  plain.ownerDocument = doc;
  renderBannedScreen(plain, { reason: "old ban", expiresAt: null });
  assert.equal(plain.querySelector(".banned-case"), null, "legacy bans show no case line");
});

test("desk Cases: open-case form sends username, outcome, hours and parsed infractions", async () => {
  const opened = { ...warning, id: "DDDDDDDDDD", outcome: "ban", user: { id: 2, username: "pat" } };
  const { calls, request } = recorder({ case: opened, suggestion: { outcome: "ban", hours: 24 } });
  const panel = createCasesPanel({ pending: [], events: [] }, makeFakeDocument(), request, { role: "owner" });
  const form = panel.querySelector(".desk-cases-open").querySelector("form");
  named(form, "username").value = "pat";
  named(form, "outcome").value = "ban";
  named(form, "hours").value = "24";
  named(form, "infReason").value = "spam";
  named(form, "infSeverity").value = "moderate";
  named(form, "infContent").value = "post:42";
  named(form, "staffNote").value = "";
  named(form, "ipBan").checked = true;
  await submit(form);
  assert.deepEqual(calls, [["/api/admin/cases", { method: "POST", body: {
    username: "pat", outcome: "ban", hours: 24,
    infractions: [{ reason: "spam", severity: "moderate", contentKind: "post", contentId: 42 }],
    moderatorNote: null, staffNote: null, removeContent: false, ipBan: true,
  } }]]);
  assert.ok(panel.querySelector(".case-card"), "the new case is shown");
});

test("desk Cases: a bad content reference stops the form before any request", async () => {
  const { calls, request } = recorder({});
  const panel = createCasesPanel({ pending: [], events: [] }, makeFakeDocument(), request, { role: "admin" });
  const form = panel.querySelector(".desk-cases-open").querySelector("form");
  assert.equal(named(form, "ipBan"), undefined, "only the owner sees the network ban box");
  named(form, "username").value = "pat";
  named(form, "outcome").value = "warning";
  named(form, "infReason").value = "spam";
  named(form, "infSeverity").value = "light";
  named(form, "infContent").value = "nonsense";
  await submit(form);
  assert.deepEqual(calls, []);
});

test("desk Cases: pending queue, mod log, and a case's overturn and confirm forms", async () => {
  const pending = { ...warning, id: "EEEEEEEEEE", outcome: "ban", status: "pending_review", suggestedHours: 168,
    user: { id: 3, username: "sam" } };
  const panel = createCasesPanel({
    pending: [pending],
    events: [{ caseId: "EEEEEEEEEE", action: "open", actor: "AutoMod", target: "sam", reason: null, createdAt: "2026-12-13T03:00:00.000Z" }],
  }, makeFakeDocument(), async () => ({}));
  assert.equal(panel.querySelectorAll(".case-row").length, 1);
  assert.equal(panel.querySelector(".desk-cases-log").querySelectorAll("li").length, 1);

  const { calls, request } = recorder((path) => ({ case: { ...pending, status: path.endsWith("overturn") ? "overturned" : "active" } }));
  const holder = new FakeNode("div");
  holder.append(createCaseDetail({ ...pending, events: [] }, makeFakeDocument(), request));
  const forms = () => [...holder.querySelectorAll("form")];
  assert.equal(forms().length, 4, "confirm, amend, overturn, notes");
  const confirm = forms()[0];
  named(confirm, "hours").value = "72";
  named(confirm, "reason").value = "checked the posts";
  await submit(confirm);
  assert.equal(forms().length, 3, "a confirmed case drops its confirm form: amend, overturn, notes");
  const overturn = forms()[1];
  named(overturn, "reason").value = "wrong person";
  await submit(overturn);
  assert.deepEqual(calls, [
    ["/api/admin/cases/EEEEEEEEEE/confirm", { method: "POST", body: { reason: "checked the posts", hours: 72 } }],
    ["/api/admin/cases/EEEEEEEEEE/overturn", { method: "POST", body: { reason: "wrong person" } }],
  ]);
  assert.equal(forms().length, 1, "an overturned case keeps only its notes form");
});

test("Restore: case holds can't be ticked; ticked holds go out with the reason", async () => {
  let sent = null;
  const form = createReleaseHoldsForm(makeFakeDocument(), [{ postId: 5, holds: [
    { id: 11, holderKind: "case", holderId: 1 },
    { id: 12, holderKind: "automod", holderId: null },
    { id: 13, holderKind: "staff", holderId: 9 },
  ] }], async (choice) => { sent = choice; });
  const boxes = [...form.querySelectorAll("input")].filter((input) => input.type === "checkbox");
  assert.equal(boxes.length, 2, "the case hold has no checkbox");
  boxes[0].checked = true;
  named(form, "reason").value = "false positive";
  await submit(form.querySelector("form"));
  assert.deepEqual(sent, { release: [12], reason: "false positive" });
});

test("the Cases desk and the member notices load lazily", () => {
  // Source pins (the import-graph walk needs the vendored files on disk).
  const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const app = read("public/js/app.js");
  assert.match(app, /import\("\.\/mod-notices\.js"\)/, "app.js loads the notices with a dynamic import()");
  assert.doesNotMatch(app, /^import [^;]*mod-notices/m, "and never statically");
  assert.match(read("public/js/routes/admin.js"), /from "\.\.\/desk\/cases\.js"/, "the desk route (itself lazy) owns the Cases page");
  assert.match(read("public/js/routes/feed.js"), /from "\.\.\/mod-notices\.js"/, "the settings route renders the history");
  assert.match(read("public/js/routes/admin.js"), /\{ slug: "cases", labelKey: "admin\.section\.cases" \}/);
});
