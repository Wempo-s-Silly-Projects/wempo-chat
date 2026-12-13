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

// Moderation v4, member side: the warning notice (with "I understand"), the
// removal notice, and "My moderation history" in account settings. Loaded
// lazily by app.js once a member is signed in, and by the settings route.
// Everything is painted with textContent; requests go through api().
import { api } from "./api.js";
import { addText, createForm, createTextarea } from "./forms.js";
import { currentLocale, t } from "./i18n.js";

const MOUNT_ID = "mod-notices";
const APPEAL_MAX = 1000;

const when = (iso) => (iso ? new Date(iso).toLocaleString(currentLocale()) : "");
// Locale keys are camelCase; the API's codes are snake_case.
const camel = (code) => String(code).replace(/_([a-z])/g, (whole, next) => next.toUpperCase());

export const reasonLabel = (reason) => t("modnotice.reason." + camel(reason));
export const outcomeLabel = (outcome) => t("modnotice.outcome." + camel(outcome));
export const statusLabel = (status) => t("modnotice.status." + camel(status));
export const reasonList = (infractions) =>
  [...new Set((infractions || []).map((inf) => reasonLabel(inf.reason)))].join(", ");

function button(document, label, className = "button") {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.textContent = label;
  return node;
}

// One appeal form per case (warnings may be appealed before "I understand").
function appealForm(document, item, request, onDone) {
  const form = createForm(document, "case-appeal", [
    createTextarea(document, {
      id: "case-appeal-" + item.id,
      name: "body",
      label: t("modnotice.appealLabel"),
      required: true,
      maxLength: APPEAL_MAX,
      rows: 3,
    }),
  ], t("modnotice.appeal"));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = form.querySelector("textarea").value.trim();
    if (!body) return;
    await request("/api/me/cases/" + item.id + "/appeal", { method: "POST", body: { body } });
    onDone(t("modnotice.appealSent"));
  });
  return form;
}

function appealState(document, item) {
  if (!item.appeal) return null;
  const key = item.appeal.status === "pending"
    ? "modnotice.appealPending"
    : item.appeal.status === "approved" ? "appeals.approved" : "appeals.denied";
  const line = document.createElement("p");
  line.className = "muted";
  line.textContent = t(key);
  return line;
}

// Body shared by the notices and the history: reasons, the note the mods
// left, what was removed (or that it can't come back), the appeal state.
function caseBody(document, item) {
  const parts = [];
  const reasons = reasonList(item.infractions);
  if (reasons) parts.push(Object.assign(document.createElement("p"), { textContent: t("modnotice.reasons", { list: reasons }) }));
  if (item.moderatorNote) {
    parts.push(Object.assign(document.createElement("p"), { textContent: t("modnotice.note", { note: item.moderatorNote }) }));
  }
  for (const inf of item.infractions || []) {
    if (!inf.snapshot) continue;
    const quote = document.createElement("blockquote");
    quote.className = "mod-case-snapshot";
    quote.textContent = inf.snapshot;
    parts.push(quote);
  }
  if ((item.effects || []).some((effect) => effect.skipped === "not_restorable")) {
    parts.push(Object.assign(document.createElement("p"), { className: "muted", textContent: t("modnotice.notRestorable") }));
  }
  const appeal = appealState(document, item);
  if (appeal) parts.push(appeal);
  return parts;
}

function noticeCard(document, item, request, refresh) {
  const card = document.createElement("section");
  card.className = "panel mod-notice";
  card.dataset.caseId = item.id;
  const warning = item.outcome === "warning";
  card.setAttribute("role", warning ? "alert" : "status");
  addText(document, card, "h2", t(warning ? "modnotice.warningTitle" : "modnotice.removalTitle"));
  if (warning) addText(document, card, "p", t("modnotice.warningBody"));
  card.append(...caseBody(document, item));
  addText(document, card, "p", t("modnotice.caseLine", { id: item.id, when: when(item.createdAt) }), "muted");
  const actions = document.createElement("div");
  actions.className = "form-actions";
  const done = button(document, t(warning ? "modnotice.understand" : "modnotice.gotIt"), "button button-primary");
  done.addEventListener("click", async () => {
    done.disabled = true;
    try {
      await request("/api/me/cases/" + item.id + (warning ? "/acknowledge" : "/seen"), { method: "POST", body: {} });
      await refresh();
    } finally {
      done.disabled = false;
    }
  });
  actions.append(done);
  card.append(actions);
  // After an appeal the refresh repaints this card with "waiting for a mod".
  if (!item.appeal) card.append(appealForm(document, item, request, () => refresh()));
  return card;
}

// createModerationNotices(data, document, request, refresh) -> the notices
// for GET /api/me/cases: the unread warning first, then unseen removals.
export function createModerationNotices(data, document, request = api, refresh = async () => {}) {
  const wrap = document.createElement("div");
  wrap.className = "mod-notices";
  const cases = Array.isArray(data?.cases) ? data.cases : [];
  const ids = [...(data?.blockingWarning ? [data.blockingWarning] : []), ...(Array.isArray(data?.notices) ? data.notices : [])];
  for (const id of ids) {
    const item = cases.find((entry) => entry.id === id);
    if (item) wrap.append(noticeCard(document, item, request, refresh));
  }
  return wrap;
}

// Paint (or repaint) the notices above the page. Safe to call often.
export async function showModerationNotices(document, request = api) {
  const main = document.getElementById("main-content");
  if (!main) return;
  let mount = document.getElementById(MOUNT_ID);
  if (!mount) {
    mount = document.createElement("div");
    mount.id = MOUNT_ID;
    main.before(mount);
  }
  const refresh = () => showModerationNotices(document, request);
  const data = await request("/api/me/cases");
  mount.replaceChildren(createModerationNotices(data, document, request, refresh));
}

// "My moderation history" for the settings hub: every case, newest first.
export function createModerationHistory(data, document, request = api) {
  const section = document.createElement("section");
  section.className = "panel mod-history";
  section.id = "moderation-history";
  addText(document, section, "h2", t("modnotice.historyTitle"));
  const cases = Array.isArray(data?.cases) ? data.cases : [];
  if (!cases.length) {
    addText(document, section, "p", t("modnotice.historyEmpty"), "empty-state");
    return section;
  }
  const list = document.createElement("ul");
  list.className = "mod-history-list";
  for (const item of cases) {
    const row = document.createElement("li");
    row.className = "mod-history-item";
    addText(document, row, "h3", outcomeLabel(item.outcome));
    addText(document, row, "p", t("modnotice.caseLine", { id: item.id, when: when(item.createdAt) }), "muted");
    if (item.status !== "active") addText(document, row, "p", statusLabel(item.status), "muted");
    row.append(...caseBody(document, item));
    if (item.status === "active" && !item.appeal && item.outcome !== "ban" && item.outcome !== "permanent_ban") {
      row.append(appealForm(document, item, request, (message) => {
        row.querySelector("form")?.remove();
        addText(document, row, "p", message, "muted");
      }));
    }
    list.append(row);
  }
  section.append(list);
  return section;
}

export async function renderModerationHistory(parent, request = api) {
  const document = parent.ownerDocument;
  try {
    const data = await request("/api/me/cases");
    parent.append(createModerationHistory(data, document, request));
  } catch {
    // Offline or signed out: the rest of the settings still render.
  }
}
